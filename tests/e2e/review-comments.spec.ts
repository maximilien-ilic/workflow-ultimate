import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempDisposableSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

test('les commentaires persistent et arrivent dans le PTY en un seul message', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-comments-')))
  const repo = join(dir, 'proj')
  const capture = join(dir, 'message')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  const file = join(repo, 'a.txt')
  writeFileSync(file, 'première ligne\nà supprimer\ndernière ligne\n')
  git('add', 'a.txt')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base')
  writeFileSync(file, 'nouvelle ligne\nune autre insertion\npremière ligne\ndernière ligne\n')
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: 'review',
    WU_FAKE_AGENT_REVIEW_CAPTURE: capture,
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    const review = page.getByRole('region', { name: 'Diff du worktree' })
    const focusTerminal = () => page.locator('.terminal-host').first().click()
    const openReview = async () => {
      await focusTerminal()
      await page.keyboard.press('Control+Shift+G')
    }
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · proj/ })).toContainText('terminé')
    await openReview()
    const comments = review.getByRole('region', { name: 'Commentaires de revue' })
    const add = async (line: string, message: string) => {
      await comments.getByLabel('Ligne', { exact: true }).fill(line)
      await comments.getByRole('textbox', { name: 'Commentaire', exact: true }).fill(message)
      await comments.getByRole('button', { name: 'Ajouter le commentaire' }).click()
      await expect(comments.getByText(message, { exact: false })).toBeVisible()
    }
    const lineInput = comments.getByLabel('Ligne', { exact: true })
    // Le calcul du diff aligne les deux panneaux et décale la ligne supprimée.
    await expect(review.locator('.editor.original .line-delete').first()).toBeVisible()
    await review.locator('.editor.original .view-line').filter({ hasText: /supprimer/ })
      .click({ position: { x: 10, y: 7 } })
    await expect(lineInput).toHaveValue('2')
    await expect(comments.getByText('Avant', { exact: true })).toBeVisible()
    await add('2', 'Vérifier la suppression.')
    await review.locator('.editor.modified .view-line').filter({ hasText: /première\s+ligne/ })
      .click({ position: { x: 10, y: 7 } })
    await expect(lineInput).toHaveValue('3')
    await expect(comments.getByText('Après', { exact: true })).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(lineInput).toHaveValue('4')
    await add('4', 'Ajouter un exemple.')
    const longComments = Array.from({ length: 6 }, (_, index) =>
      `${index + 1}. ${'界'.repeat(3_996)}`,
    )
    const [project] = await page.evaluate(() => window.wu.invoke('projects:list', {}))
    await page.evaluate(async ({ projectId, worktreePath, bodies }) => {
      for (const body of bodies)
        await window.wu.invoke('review:addComment', { projectId, worktreePath, path: 'a.txt', side: 'after', line: 4, body })
    }, { projectId: project!.id, worktreePath: repo, bodies: longComments })
    await page.reload()
    await openReview()
    await expect(comments.getByText('a.txt:2 (avant) — Vérifier la suppression.', { exact: false })).toBeVisible()
    await expect(comments.getByText('a.txt:4 (après) — Ajouter un exemple.', { exact: false })).toBeVisible()
    const commitMessage = review.getByRole('textbox', { name: 'Message de commit' })
    const commitButton = review.getByRole('button', { name: 'Commiter', exact: true })
    for (const width of [1280, 680]) {
      await app.evaluate(({ BrowserWindow }, width) => {
        BrowserWindow.getAllWindows()[0]!.setContentSize(width, 800)
      }, width)
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width)
      await expect(commitMessage).toBeInViewport({ ratio: 1 })
      await expect(commitButton).toBeInViewport({ ratio: 1 })
      await comments.focus()
      await expect(comments).toBeFocused()
      await page.keyboard.press('Home')
      const scrollTop = () => comments.evaluate((element) => element.scrollTop)
      await expect.poll(scrollTop).toBe(0)
      await page.keyboard.press('PageDown')
      await expect.poll(scrollTop).toBeGreaterThan(0)
      await expect(commitMessage).toBeInViewport({ ratio: 1 })
      await expect(commitButton).toBeInViewport({ ratio: 1 })
    }
    await comments.getByRole('button', { name: "Envoyer à l’agent" }).click()
    const expected = '\x1b[200~Commentaires de revue :\na.txt:2 (avant) — Vérifier la suppression.\na.txt:4 (après) — Ajouter un exemple.\n' +
      longComments.map((body) => `a.txt:4 (après) — ${body}`).join('\n') + '\x1b[201~\r'
    expect(Buffer.byteLength(expected)).toBeGreaterThan(64 * 1024)
    await expect.poll(() => existsSync(capture)).toBe(true)
    const received = readFileSync(capture, 'utf8')
    expect(Buffer.byteLength(received)).toBe(Buffer.byteLength(expected))
    expect(received === expected).toBe(true)
    await expect(comments.getByText('Envoyé', { exact: true })).toHaveCount(2 + longComments.length)
    await page.reload()
    await openReview()
    await expect(comments.getByText('Envoyé', { exact: true })).toHaveCount(2 + longComments.length)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('le brouillon et sa ligne restent propres à chaque fichier pendant la revue', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-comment-drafts-')))
  const repo = join(dir, 'proj')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'base')
  writeFileSync(join(repo, 'a.txt'), 'a1\na2\na3\n')
  writeFileSync(join(repo, 'b.txt'), 'b1\nb2\nb3\n')

  const app = await _electron.launch(electronOptions(dir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    await page.keyboard.press('Control+Shift+G')
    const review = page.getByRole('region', { name: 'Diff du worktree' })
    const comments = review.getByRole('region', { name: 'Commentaires de revue' })
    const files = review.getByRole('list', { name: 'Fichiers modifiés' })
    const line = comments.getByLabel('Ligne', { exact: true })
    const draft = comments.getByRole('textbox', { name: 'Commentaire', exact: true })
    const select = (name: string) => files.getByRole('button', { name, exact: true }).click()

    await line.fill('2')
    await draft.fill('Brouillon A')
    await review.locator('.editor.modified .view-line').filter({ hasText: /^a3$/ }).click({ position: { x: 5, y: 7 } })
    await expect(line).toHaveValue('3')
    await expect(draft).toHaveValue('Brouillon A')
    await line.fill('2')
    await select('b.txt')
    await expect(draft).toHaveValue('')
    await line.fill('3')
    await draft.fill('Brouillon B')
    await select('a.txt')
    await expect(draft).toHaveValue('Brouillon A')
    await expect(line).toHaveValue('2')
    await comments.getByRole('button', { name: 'Ajouter le commentaire' }).click()
    await expect(comments.getByText(/a\.txt:2 \(après\) — Brouillon A/)).toBeVisible()
    await expect(draft).toHaveValue('')

    await select('b.txt')
    await expect(draft).toHaveValue('Brouillon B')
    await expect(line).toHaveValue('3')
    await select('a.txt')
    await expect(draft).toHaveValue('')
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('transmet les constats et les commentaires utilisateur ensemble sur demande', async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), 'wu-e2e-review-'))
  const dir = realpathSync(profile.path)
  const repo = join(dir, 'projet')
  const capture = join(dir, 'message')
  const fakeCodex = join(dir, 'fake-codex')
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', [
    '-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--allow-empty', '-qm', 'Base',
  ])
  writeFileSync(join(repo, 'a.txt'), 'nouvelle ligne\n')
  writeFileSync(join(repo, 'volumineux.txt'), 'ligne de remplissage\n'.repeat(150_000))
  writeFileSync(fakeCodex, `#!/bin/sh
[ "$1" = exec ] || exit 1
[ "$2" = --sandbox ] && [ "$3" = read-only ] || exit 2
[ -z "$WU_DEPLOY_TOKEN" ] && [ "$CODEX_HOME" = "$CODEX_EXPECTED_HOME" ] || exit 3
cat >/dev/null
printf '%s\\n' '[{"path":"a.txt","line":1,"side":"after","body":"Régression simulée","blocking":true},{"path":"a.txt","line":4,"side":"after","body":"Hors du diff","blocking":false}]'
`, { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_CODEX_BIN: fakeCodex,
    CODEX_EXPECTED_HOME: join(dir, 'codex'),
    WU_FAKE_AGENT_SCENARIO: 'review', WU_FAKE_AGENT_REVIEW_CAPTURE: capture,
    WU_DEPLOY_TOKEN: 'factice',
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · projet/ })).toContainText('terminé')
    await page.locator('.terminal-host').first().click()
    await page.keyboard.press('Control+Shift+G')
    const comments = page.getByRole('region', { name: 'Commentaires de revue' })
    await comments.getByRole('textbox', { name: 'Commentaire', exact: true }).fill('Commentaire utilisateur')
    await comments.getByRole('button', { name: 'Ajouter le commentaire' }).click()
    await expect(comments.getByText('Commentaire utilisateur', { exact: false })).toBeVisible()
    await comments.getByRole('button', { name: 'Faire relire' }).click()
    await expect(comments.getByText('1 constat(s), 1 ignoré(s).', { exact: true })).toBeVisible()
    await expect(comments.getByRole('list', { name: 'Fichiers omis de la relecture' }))
      .toContainText('volumineux.txt — Fichier de plus de 2 Mio')
    const finding = comments.getByRole('listitem').filter({ hasText: 'Régression simulée' })
    await expect(finding).toContainText('Relecteur Codex')
    await expect(finding).toContainText('Bloquant')
    await expect(finding).toContainText('À envoyer')
    expect(existsSync(capture)).toBe(false)
    await comments.getByRole('button', { name: 'Envoyer à l’agent' }).click()
    await expect(comments.getByText('Envoyé', { exact: true })).toHaveCount(2)
    await expect.poll(() => existsSync(capture) ? readFileSync(capture, 'utf8') : '').toBe(
      '\x1b[200~Commentaires de revue :\na.txt:1 (après) — Commentaire utilisateur\na.txt:1 (après) — [Relecteur Codex · Bloquant] Régression simulée\x1b[201~\r',
    )
    await page.reload()
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    await page.keyboard.press('Control+Shift+G')
    await expect(finding).toContainText('Relecteur Codex')
    await expect(finding).toContainText('Envoyé')
  } finally {
    await app.close()
  }
})

test('une sélection d’auteur devenue indisponible bloque l’envoi jusqu’à un nouveau choix', async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), 'wu-e2e-author-'))
  const dir = realpathSync(profile.path)
  const repo = join(dir, 'proj')
  const capture = join(dir, 'message')
  execFileSync('git', ['init', '-qb', 'main', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'Base'])
  writeFileSync(join(repo, 'a.txt'), 'nouvelle ligne\n')
  const fake = resolve('tests/fixtures/fake-agent')
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: fake, WU_CODEX_BIN: fake, WU_FAKE_AGENT_SCENARIO: 'review', WU_FAKE_AGENT_REVIEW_CAPTURE: capture,
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · proj/ })).toContainText('terminé')
    await page.getByRole('button', { name: 'Codex dans proj' }).click()
    await expect(page.getByRole('tab', { name: /Codex · proj/ })).toContainText('terminé')
    await page.keyboard.press('Control+Shift+G')
    const comments = page.getByRole('region', { name: 'Commentaires de revue' })
    await comments.getByRole('textbox', { name: 'Commentaire', exact: true }).fill('Commentaire en attente')
    await comments.getByRole('button', { name: 'Ajouter le commentaire' }).click()
    const author = comments.getByLabel('Auteur')
    await author.selectOption({ label: await comments.getByRole('option', { name: /Codex/ }).innerText() })

    // Le tour de Codex démarre : sa session n'est plus disponible.
    await page.evaluate(async () => {
      const codex = (await window.wu.invoke('agents:list', {})).find(({ agent }) => agent === 'codex')
      await window.wu.invoke('terminal:write', { id: codex!.terminalId!, data: '\r' })
    })
    await expect(comments.getByText('L’auteur choisi est indisponible', { exact: false })).toBeVisible()
    await expect(comments.getByRole('button', { name: 'Envoyer à l’agent' })).toBeDisabled()
    await expect(comments.getByRole('button', { name: 'Faire relire' })).toBeDisabled()
    await expect(comments.getByText('Commentaire en attente', { exact: false })).toBeVisible()
    expect(existsSync(capture)).toBe(false)

    // Un choix explicite rétablit l'envoi, vers cette session seulement.
    await author.selectOption({ label: await comments.getByRole('option', { name: /Claude Code/ }).innerText() })
    await comments.getByRole('button', { name: 'Envoyer à l’agent' }).click()
    await expect.poll(() => existsSync(capture) ? readFileSync(capture, 'utf8') : '').toContain('Commentaire en attente')
  } finally {
    await app.close()
  }
})
