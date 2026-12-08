import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-review-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('Ctrl+Shift+G affiche les fichiers modifiés et leur diff, Alt+↓ passe au suivant', async () => {
  const repo = join(dir, 'proj')
  const unavailable = join(dir, 'ancien-projet')
  mkdirSync(repo)
  mkdirSync(unavailable)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: unavailable })
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 1 + 1\n')
  writeFileSync(join(repo, 'vieux.md'), 'à supprimer\n')
  git('add', '.')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  git('commit', '-qm', 'base')
  git('switch', '-q', '-c', 'feat/1-calc')
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 40 + 2\n')
  git('commit', '-qam', 'calcul')
  writeFileSync(join(repo, 'nouveau.ts'), 'export const neuf = true\n') // non suivi
  unlinkSync(join(repo, 'vieux.md')) // non commité

  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
  }))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), unavailable)
  renameSync(unavailable, join(dir, 'projet-deplace'))
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Terminal dans proj' }).click()
  await page.locator('.terminal-host').first().click()

  await page.keyboard.press('Control+Shift+G')
  const review = page.getByRole('region', { name: 'Diff du worktree' })
  await expect(review.getByRole('heading', { level: 2 })).toHaveText('Diff par rapport à main')
  await expect(review.getByRole('list', { name: 'Fichiers modifiés' })).toHaveCSS('width', '250px')
  const files = review.getByRole('list', { name: 'Fichiers modifiés' }).getByRole('listitem')
  await expect(files).toHaveText(['M calc.ts', 'A nouveau.ts', 'D vieux.md'])
  await expect(files.first().locator('[data-file-status]')).toHaveAttribute('data-file-status', 'modified')
  const comment = review.getByRole('textbox', { name: 'Commentaire', exact: true })
  await expect.poll(async () => (await comment.boundingBox())?.width ?? 0).toBeGreaterThan(220)

  // Monaco rend du texte dans le DOM : avant à gauche, après à droite .
  await expect(review.locator('.editor.original')).toContainText('1 + 1')
  await expect(review.locator('.editor.modified')).toContainText('40 + 2')

  const modifiedEditor = review.getByRole('textbox', { name: 'Après les modifications' })
  await modifiedEditor.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(files.nth(1).getByRole('button')).toHaveAttribute('aria-current', 'true')
  await expect(review.locator('.editor.modified')).toContainText('neuf')

  unlinkSync(join(repo, 'calc.ts'))
  await expect(files.nth(1).getByRole('button')).toBeFocused()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(files.first().getByRole('button')).toHaveAttribute('aria-current', 'true')
  await expect(files.first().getByRole('button')).toBeFocused()
  await expect(review.getByRole('alert')).toContainText('ENOENT')
  await expect(review.locator('.editor.modified')).not.toContainText('neuf')
  writeFileSync(join(repo, 'calc.ts'), 'export const total = 40 + 2\n')

  // Commit partiel : seul vieux.md (décoché) reste non commité. La liste, elle, compare au point de
  // départ de la branche : les fichiers commités y restent, c'est voulu.
  await review.getByRole('checkbox', { name: 'Inclure vieux.md dans le commit' }).uncheck()
  await review.getByRole('textbox', { name: 'Message de commit' }).fill('feat: calcul et nouveau fichier')
  await review.getByRole('button', { name: 'Commiter' }).click()
  await expect(review.getByRole('status').last()).toContainText(/Commit [0-9a-f]{7} créé/)
  expect(git('status', '--porcelain').toString().trim()).toBe('D vieux.md')

  await expect(review.getByRole('checkbox', { name: 'Inclure vieux.md dans le commit' })).toBeChecked()
  writeFileSync(join(repo, 'tardif.txt'), 'écrit après l’ouverture\n')
  await review.getByRole('textbox', { name: 'Message de commit' }).fill('chore: supprimer le fichier obsolète')
  await review.getByRole('button', { name: 'Commiter' }).click()
  await expect.poll(() => git('log', '-1', '--format=%s').toString().trim()).toBe('chore: supprimer le fichier obsolète')
  await expect.poll(() => git('status', '--porcelain').toString().trim()).toBe('?? tardif.txt')

  // Sans dépôt distant, l'erreur de git s'affiche telle quelle.
  await review.getByRole('button', { name: 'Pousser' }).click()
  await expect(review.getByRole('form', { name: 'Commit' }).getByRole('alert')).toContainText('origin')

  await review.getByRole('button', { name: 'Demander un message à un agent' }).click()
  await expect(review).not.toBeVisible()
  await expect(page.getByRole('tab', { name: /Message de commit/ })).toBeVisible()
  await expect.poll(async () => (await page.evaluate(() => window.wu.invoke('agents:list', {}))).map((s) => s.cwd))
    .toEqual([repo])
  expect(git('status', '--porcelain').toString().trim()).toBe('?? tardif.txt')
  await app.close()
})

test('le diff suit la sélection dans la barre latérale et le worktree du terminal depuis xterm', async () => {
  const repo = join(dir, 'proj')
  const linked = join(dir, 'lié')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'base')
  git('worktree', 'add', '-qb', 'feat/lié', linked)
  writeFileSync(join(repo, 'principal.txt'), 'principal\n')
  writeFileSync(join(linked, 'secondaire.txt'), 'secondaire\n')

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const main = page.getByRole('treeitem', { name: 'main', exact: true })
    const branch = page.getByRole('treeitem', { name: 'feat/lié', exact: true })
    const review = page.getByRole('region', { name: 'Diff du worktree' })
    const files = review.getByRole('list', { name: 'Fichiers modifiés' })
    const close = () => page.getByRole('navigation', { name: 'Espaces de travail' }).getByRole('button', { name: /Atelier/ }).click()

    await branch.click()
    await page.keyboard.press('Control+Shift+G')
    await expect(files).toHaveText('A secondaire.txt')
    await close()

    await main.click()
    await page.getByRole('button', { name: 'Terminal dans proj' }).click()
    // Après le chargement différé, xterm prend le focus à l’ouverture de son onglet.
    await expect(page.getByRole('textbox', { name: 'Terminal input' })).toBeFocused()
    await branch.click()
    await expect(branch).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Control+Shift+P')
    await page.getByRole('option', { name: /Voir le diff du worktree/ }).click()
    await expect(files).toHaveText('A secondaire.txt')
    await close()

    await page.locator('.terminal-host').first().click()
    await page.keyboard.press('Control+Shift+G')
    await expect(files).toHaveText('A principal.txt')
    const breadcrumb = page.locator('.shell-branch')
    await expect(breadcrumb).toHaveText('projmain')

    const commit = review.getByRole('form', { name: 'Commit' })
    const message = commit.getByRole('textbox', { name: 'Message de commit' })
    const comment = review.getByRole('textbox', { name: 'Commentaire' })
    await message.fill('chore: principal uniquement')
    await comment.fill('Commentaire pour principal.txt')
    const selectWorktree = async (title: string) => {
      await page.keyboard.press('Control+Shift+O')
      await page.getByRole('option', { name: title, exact: true }).click()
    }
    await selectWorktree('proj · feat/lié')
    await expect(breadcrumb).toHaveText('projfeat/lié')
    await expect(files).toHaveText('A secondaire.txt')
    await expect(message).toHaveValue('')
    await expect(comment).toHaveValue('')
    await expect(commit.getByRole('button', { name: 'Commiter' })).toBeDisabled()

    await selectWorktree('proj · main')
    await expect(files).toHaveText('A principal.txt')
    await expect(message).toHaveValue('chore: principal uniquement')
    await expect(comment).toHaveValue('Commentaire pour principal.txt')
    await review.getByRole('button', { name: 'Ajouter le commentaire' }).click()
    await expect(review.getByRole('listitem').filter({ hasText: 'Commentaire pour principal.txt' })).toContainText('principal.txt:1')
    await selectWorktree('proj · feat/lié')
    await expect(files).toHaveText('A secondaire.txt')
    await expect(review.getByText('Commentaire pour principal.txt', { exact: false })).not.toBeVisible()

    const requests = await app.evaluateHandle(({ BrowserWindow }) => {
      const { ipc } = BrowserWindow.getAllWindows()[0]!.webContents
      const commit = Promise.withResolvers<void>()
      const push = Promise.withResolvers<void>()
      const paths: string[] = []
      ipc.handle('review:commit', async (_event, { worktreePath }: { worktreePath: string }) => {
        paths.push(worktreePath)
        await commit.promise
        throw new Error('Commit refusé')
      })
      ipc.handle('review:push', async (_event, { worktreePath }: { worktreePath: string }) => {
        paths.push(worktreePath)
        await push.promise
        return { output: 'Push terminé' }
      })
      return { commit: commit.resolve, push: push.resolve, paths }
    })
    await selectWorktree('proj · main')
    await commit.getByRole('button', { name: 'Commiter' }).click()
    await expect(message).toBeDisabled()
    await selectWorktree('proj · feat/lié')
    await commit.getByRole('button', { name: 'Pousser' }).click()
    await expect(message).toBeDisabled()
    await selectWorktree('proj · main')
    await expect(message).toBeDisabled()
    await expect.poll(() => requests.evaluate(({ paths }) => paths)).toEqual([repo, linked])
    await requests.evaluate(({ commit, push }) => {
      commit()
      push()
    })
    await expect(commit.getByRole('alert')).toContainText('Commit refusé')
    await expect(message).toHaveValue('chore: principal uniquement')
    await expect(commit.getByRole('status')).not.toBeVisible()
    await selectWorktree('proj · feat/lié')
    await expect(commit.getByRole('status')).toHaveText('Push terminé')
  } finally {
    await app.close()
  }
})

test('annonce le chargement du diff puis du fichier sélectionné', async () => {
  const repo = join(dir, 'chargement-diff')
  execFileSync('git', ['init', '-q', repo])
  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    const requests = await app.evaluateHandle(({ BrowserWindow }) => {
      const { ipc } = BrowserWindow.getAllWindows()[0]!.webContents
      const comparison = Promise.withResolvers<void>()
      const file = Promise.withResolvers<void>()
      ipc.handle('review:comparison', async () => {
        await comparison.promise
        return {
          base: 'main',
          head: 'head',
          mergeBase: 'base',
          headFiles: [],
          files: [{ path: 'fichier.txt', status: 'modified' }],
        }
      })
      ipc.handle('review:file', async () => {
        await file.promise
        return { binary: false, before: 'avant', after: 'après' }
      })
      return { comparison: comparison.resolve, file: file.resolve }
    })

    await page.keyboard.press('Control+Shift+g')
    const review = page.getByRole('region', { name: 'Diff du worktree' })
    const status = review.getByRole('status')
    await expect(status).toHaveText('Chargement des fichiers modifiés…')
    await requests.evaluate(({ comparison }) => comparison())
    await expect(status).toHaveText('Chargement du diff de fichier.txt…')
    await requests.evaluate(({ file }) => file())
    await expect(review.locator('.editor.modified')).toContainText('après')
    await expect(status).toHaveText('')
  } finally {
    await app.close()
  }
})

test('le diff suit à chaud les thèmes de l’application et de KDE', async () => {
  const repo = join(dir, 'proj')
  const config = join(dir, 'config')
  mkdirSync(repo)
  mkdirSync(config)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  writeFileSync(join(repo, 'exemple.txt'), 'avant\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base')
  writeFileSync(join(repo, 'exemple.txt'), 'après\n')

  const kdeglobals = join(config, 'kdeglobals')
  function writePalette(background: string, foreground: string) {
    writeFileSync(kdeglobals + '.new', `[Colors:Window]
BackgroundNormal=${background}
ForegroundNormal=${foreground}
`)
    renameSync(kdeglobals + '.new', kdeglobals)
  }
  writePalette('24,32,48', '235,238,245')

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+G')
    const review = page.getByRole('region', { name: 'Diff du worktree' })
    await expect(review.locator('.editor.original')).toContainText('avant')
    await expect(review.locator('.editor.modified')).toContainText('après')

    async function expectColors(background: string, foreground: string) {
      for (const side of ['original', 'modified']) {
        const pane = review.locator(`.editor.${side}`)
        await expect(pane.locator('.monaco-editor-background')).toHaveCSS('background-color', background)
        await expect(pane.locator('.view-line span span').first()).toHaveCSS('color', foreground)
      }
    }

    async function runCommand(name: string) {
      await page.keyboard.press('Control+Shift+P')
      const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
      await palette.getByRole('combobox').fill(name)
      await palette.getByRole('option', { name, exact: true }).click()
      await expect(review).toBeVisible()
    }

    await expectColors('rgb(255, 250, 251)', 'rgb(51, 24, 32)')
    await expect(review.locator('.line-insert').first()).toHaveCSS('background-color', 'rgb(217, 241, 230)')
    await runCommand('Passer au thème sombre')
    await expectColors('rgb(25, 14, 23)', 'rgb(253, 238, 241)')
    await expect(review.locator('.line-insert').first()).toHaveCSS('background-color', 'rgb(20, 53, 40)')
    await runCommand('Passer au thème clair')
    await expectColors('rgb(255, 250, 251)', 'rgb(51, 24, 32)')
    await runCommand('Suivre le thème KDE')
    await expectColors('rgb(24, 32, 48)', 'rgb(235, 238, 245)')
    writePalette('246,240,228', '25,38,50')
    await expectColors('rgb(246, 240, 228)', 'rgb(25, 38, 50)')
    await runCommand('Utiliser le thème de l’application')
    await expectColors('rgb(255, 250, 251)', 'rgb(51, 24, 32)')
  } finally {
    await app.close()
  }
})

test('demande confirmation avant de commiter ou pousser un patch trop volumineux à analyser', async () => {
  const repo = join(dir, 'rapport')
  const remote = join(dir, 'distant.git')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo }).toString().trim()
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  const report = join(repo, 'rapport.txt')
  writeFileSync(report, 'Rapport initial\n')
  git('add', 'rapport.txt')
  git('commit', '-qm', 'base')
  execFileSync('git', ['init', '-q', '--bare', remote])
  git('remote', 'add', 'origin', remote)
  git('push', '-qu', 'origin', 'main')
  const base = git('rev-parse', 'HEAD')
  writeFileSync(report, 'x'.repeat(17 * 1024 * 1024) + '\n')

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+G')
    const form = page.getByRole('form', { name: 'Commit' })
    const warning = /rapport\.txt.*Analyse partielle.*16 Mio/
    await form.getByRole('textbox', { name: 'Message de commit' }).fill('chore: mettre à jour le rapport')
    await form.getByRole('button', { name: 'Commiter', exact: true }).click()
    await expect(form.getByRole('alert')).toContainText(warning)
    expect(git('rev-parse', 'HEAD')).toBe(base)
    await form.getByRole('button', { name: 'Commiter quand même' }).click()
    await expect(form.getByRole('status')).toContainText('créé')

    await form.getByRole('button', { name: 'Pousser', exact: true }).click()
    await expect(form.getByRole('alert')).toContainText(warning)
    expect(git('rev-parse', 'origin/main')).toBe(base)
    await form.getByRole('button', { name: 'Pousser quand même' }).click()
    await expect(form.getByRole('status')).toHaveText('Branche poussée.')
    expect(execFileSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/main']).toString().trim())
      .toBe(git('rev-parse', 'HEAD'))
  } finally {
    await app.close()
  }
})

test('demande une nouvelle confirmation si le contenu, la tête ou la destination change', async () => {
  const repo = join(dir, 'garde-fous')
  const remote = join(dir, 'distant.git')
  const secondRemote = join(dir, 'autre-distant.git')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo }).toString().trim()
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('commit', '--allow-empty', '-qm', 'base')
  execFileSync('git', ['init', '-q', '--bare', remote])
  execFileSync('git', ['init', '-q', '--bare', secondRemote])
  git('remote', 'add', 'origin', remote)
  git('push', '-qu', 'origin', 'main')
  const base = git('rev-parse', 'HEAD')
  writeFileSync(join(repo, '.env.local'), 'MODE=exemple\n')

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+G')
    const form = page.getByRole('form', { name: 'Commit' })
    const message = form.getByRole('textbox', { name: 'Message de commit' })
    await message.fill('chore: config locale')
    await form.getByRole('button', { name: 'Commiter', exact: true }).click()
    await expect(form.getByRole('alert')).toContainText('Fichier .env')
    expect(git('rev-parse', 'HEAD')).toBe(base)
    await form.getByRole('button', { name: 'Annuler' }).click()
    await expect(form.getByRole('alert')).not.toBeVisible()
    await expect(message).toHaveValue('chore: config locale')
    await form.getByRole('button', { name: 'Commiter', exact: true }).click()
    await expect(form.getByRole('alert')).toContainText('Fichier .env')
    writeFileSync(join(repo, '.env.local'), 'MODE=modifié\n')
    await form.getByRole('button', { name: 'Commiter quand même' }).click()
    await expect(form.getByRole('alert')).toContainText('Vérifiez à nouveau les changements')
    expect(git('rev-parse', 'HEAD')).toBe(base)
    await form.getByRole('button', { name: 'Commiter quand même' }).click()
    await expect(form.getByRole('status')).toContainText('créé')

    await form.getByRole('button', { name: 'Pousser', exact: true }).click()
    await expect(form.getByRole('alert')).toContainText('Fichier .env')
    expect(git('rev-parse', 'origin/main')).toBe(base)
    git('commit', '--allow-empty', '-qm', 'mise à jour de la branche')
    await form.getByRole('button', { name: 'Pousser quand même' }).click()
    await expect(form.getByRole('alert')).toContainText('Vérifiez à nouveau les changements')
    expect(git('rev-parse', 'origin/main')).toBe(base)

    git('remote', 'set-url', '--push', 'origin', secondRemote)
    await form.getByRole('button', { name: 'Pousser quand même' }).click()
    await expect(form.getByRole('alert')).toContainText('Vérifiez à nouveau les changements')
    expect(execFileSync('git', ['--git-dir', secondRemote, 'for-each-ref']).toString()).toBe('')
    await form.getByRole('button', { name: 'Pousser quand même' }).click()
    await expect(form.getByRole('status')).toHaveText('Branche poussée.')
    expect(execFileSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/main']).toString().trim()).toBe(base)
    expect(execFileSync('git', ['--git-dir', secondRemote, 'rev-parse', 'refs/heads/main']).toString().trim())
      .toBe(git('rev-parse', 'HEAD'))
  } finally {
    await app.close()
  }
})

test('affiche la sortie d’un hook pendant un commit qui dépasse dix secondes', async () => {
  const repo = join(dir, 'hook-lent')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo }).toString().trim()
  git('init', '-qb', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'core.hooksPath', '.git/hooks')
  git('commit', '--allow-empty', '-qm', 'base')
  writeFileSync(join(repo, 'exemple.txt'), 'nouveau\n')
  const hook = join(repo, '.git', 'hooks', 'pre-commit')
  writeFileSync(hook, '#!/bin/sh\necho "Vérifications en échec" >&2\nexit 1\n', { mode: 0o755 })

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await expect(page.getByRole('treeitem', { selected: true })).toBeVisible()
    await page.keyboard.press('Control+Shift+G')
    const form = page.getByRole('form', { name: 'Commit' })
    const commit = form.getByRole('button', { name: 'Commiter', exact: true })
    await form.getByRole('textbox', { name: 'Message de commit' }).fill('chore: hook lent')
    await commit.click()
    await expect(form.getByRole('alert')).toContainText('Vérifications en échec')
    expect(git('log', '-1', '--format=%s')).toBe('base')

    writeFileSync(hook, '#!/bin/sh\necho « Vérifications du hook »\nsleep 11\n')
    await commit.click()
    await expect(form.getByRole('status')).toContainText('Hook en cours')
    await expect(form.getByText('« Vérifications du hook »', { exact: true })).toBeVisible()
    expect(git('log', '-1', '--format=%s')).toBe('base')
    await expect(form.getByRole('status')).toContainText('créé', { timeout: 15_000 })
    expect(git('log', '-1', '--format=%s')).toBe('chore: hook lent')
  } finally {
    await app.close()
  }
})
