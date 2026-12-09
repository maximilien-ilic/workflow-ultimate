import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('compose au clavier et conserve les préférences locales', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'Barre latérale' })).toBeEnabled()
    await page.getByRole('button', { name: 'Composer un prompt' }).click()
    const dialog = page.getByRole('dialog', { name: 'Composer un prompt' })
    await dialog.getByRole('button', { name: 'Corriger un bug' }).click()
    const editor = dialog.getByRole('textbox', { name: 'Prompt', exact: true })
    await page.keyboard.type('la fuite')
    await editor.press('Tab')
    await page.keyboard.type('socket.ts')
    await expect(editor).toHaveValue(/Corrige la fuite dans @socket.ts/)
    await editor.press('Control+Enter')
    await expect(dialog.getByRole('alert')).toHaveText('Il reste un champ à remplir.')
    await dialog.getByText('Historique local', { exact: true }).click()
    await dialog.getByLabel('Conserver les prompts envoyés').click()
    await expect.poll(() => page.evaluate(() => window.wu.invoke('prompts:catalog', {}).then(c => c.enabled))).toBe(false)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  } finally {
    await app.close()
  }
})

test('lance le modèle choisi et insère une réponse modifiée sans la soumettre', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-q', '-b', 'branche-composeur', repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
  execFileSync('git', ['-C', repo, 'branch', 'main'])
  writeFileSync(join(repo, 'note.txt'), 'nouvelle ligne\n')
  execFileSync('git', ['-C', repo, 'add', 'note.txt'])
  const app = await _electron.launch(electronOptions(profileDir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: 'question',
    WU_FAKE_AGENT_PROMPT: join(profileDir, 'prompt'), // le faux agent lit le collage avant de poser sa question
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate(path => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: 'branche-composeur', exact: true }).click()
    await page.keyboard.press('Control+Alt+Shift+k')
    const dialog = page.getByRole('dialog', { name: 'Composer un prompt' })
    const editor = dialog.getByLabel('Prompt', { exact: true })
    await dialog.getByRole('button', { name: '@diff' }).click()
    await expect(editor).toHaveValue(/\+nouvelle ligne/)
    await editor.fill('Relis ce changement.')
    await dialog.getByLabel('Taille de la tâche').selectOption('large')
    await dialog.getByRole('button', { name: /Envoyer/ }).click()
    const tab = page.getByRole('tab', { name: /Claude Code · projet/ })
    await expect(tab).toContainText('attend une réponse')
    expect(await page.evaluate(() => window.wu.invoke('agents:list', {}))).toMatchObject([{ model: 'opus', effort: 'high' }])
    expect(await page.evaluate(() => window.wu.invoke('prompts:history', { query: 'Relis' }))).toMatchObject([{ body: 'Relis ce changement.' }])
    await page.locator('.terminal-host').click()
    await page.keyboard.press('Control+Alt+Shift+k')
    await dialog.getByText('Réponses rapides', { exact: true }).click()
    await dialog.getByRole('button', { name: 'Modifier « Oui, continue »' }).click()
    await dialog.getByLabel('Réponse', { exact: true }).fill('Vérifie le résultat')
    await dialog.getByRole('button', { name: 'Enregistrer', exact: true }).click()
    await dialog.getByRole('button', { name: 'Vérifie le résultat', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(tab).toContainText('attend une réponse')
    await page.locator('.terminal-host').click()
    await page.keyboard.press('Enter')
    await expect(tab).toContainText('terminé')
  } finally {
    await app.close()
  }
})

function repoWithChange(dir: string, name: string, branch: string, line: string) {
  const repo = join(dir, name)
  execFileSync('git', ['init', '-q', '-b', branch, repo])
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init'])
  execFileSync('git', ['-C', repo, 'branch', 'main'])
  writeFileSync(join(repo, 'note.txt'), `${line}\n`)
  execFileSync('git', ['-C', repo, 'add', 'note.txt'])
  return repo
}

test('@diff indique un worktree propre et tronque un patch de plus de 16 Mio', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args])
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'init')

  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate(path => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    await page.keyboard.press('Control+Alt+Shift+k')
    const dialog = page.getByRole('dialog', { name: 'Composer un prompt' })
    const diff = dialog.getByRole('button', { name: '@diff' })
    await diff.click()
    await expect(dialog.getByRole('alert')).toContainText('Aucun fichier modifié.')

    writeFileSync(join(repo, 'note.txt'), 'ligne témoin\n')
    const largeLine = 'x'.repeat(1023) + '\n'
    writeFileSync(join(repo, 'volume.txt'), largeLine.repeat(17 * 1024))
    git('add', 'note.txt', 'volume.txt')
    await diff.click()
    await expect(dialog.getByLabel('Prompt', { exact: true }))
      .toHaveValue(/\+ligne témoin[\s\S]+\[… diff tronqué\]\s*$/)
  } finally {
    await app.close()
  }
})

test('le contexte du composeur suit le worktree du destinataire', async ({ profileDir }) => {
  const repoA = repoWithChange(profileDir, 'projet-a', 'branche-a', 'ligne alpha')
  const repoB = repoWithChange(profileDir, 'projet-b', 'branche-b', 'ligne bravo')
  const app = await _electron.launch(electronOptions(profileDir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: 'question',
    WU_FAKE_AGENT_PROMPT: join(profileDir, 'prompt'), // le faux agent lit le collage avant de poser sa question
  }))
  try {
    const page = await app.firstWindow()
    const projectA = await page.evaluate(path => window.wu.invoke('projects:add', { path }), repoA)
    await page.evaluate(path => window.wu.invoke('projects:add', { path }), repoB)
    await page.evaluate(projectId => window.wu.invoke('tasks:create', {
      projectId, title: 'Ticket de A', body: 'Contenu de A',
    }), projectA.id)
    await page.reload()
    await page.getByRole('treeitem', { name: 'branche-a', exact: true }).click()
    await page.keyboard.press('Control+Alt+Shift+k')
    const dialog = page.getByRole('dialog', { name: 'Composer un prompt' })
    const editor = dialog.getByLabel('Prompt', { exact: true })
    await editor.fill('Démarre.')
    await dialog.getByRole('button', { name: /Envoyer/ }).click()
    await expect(page.getByRole('tab', { name: /Claude Code · projet-a/ })).toContainText('attend une réponse')

    await page.getByRole('treeitem', { name: 'branche-b', exact: true }).click()
    await page.locator('.terminal-host').click()
    await page.keyboard.press('Control+Alt+Shift+k')
    const source = dialog.getByLabel('Source des contextes')
    await expect(dialog.getByText(/Worktree du destinataire : projet-a/)).toBeVisible()
    await expect(source).toHaveValue(repoA)
    await dialog.getByRole('button', { name: '@diff' }).click()
    await expect(editor).toHaveValue(/ligne alpha/)
    await expect(editor).not.toHaveValue(/ligne bravo/)

    await dialog.getByRole('button', { name: '@ticket' }).click()
    const ticket = dialog.getByRole('combobox', { name: 'Choisir un ticket' })
    await expect(ticket.getByRole('option', { name: 'Ticket de A' })).toBeAttached()

    await dialog.getByRole('button', { name: 'Structurer', exact: true }).click()
    await page.keyboard.insertText('Contexte du test')
    await editor.press('Tab')
    await page.keyboard.insertText('Vérifier la provenance')
    await expect(editor).toHaveValue(/ligne alpha/)

    await dialog.getByLabel('Destinataire').selectOption('claude-code')
    await expect(source).toHaveValue(repoB)
    await expect.soft(ticket).toBeHidden({ timeout: 1_500 })
    await dialog.getByRole('button', { name: /Envoyer/ }).click()
    await expect(dialog.getByRole('alert')).toContainText('autre worktree')

    await editor.fill('')
    await source.selectOption(repoA)
    await expect(dialog.getByText(/Contexte d’un autre worktree/)).toBeVisible()
    await dialog.getByRole('button', { name: '@diff' }).click()
    await expect(editor).toHaveValue(/ligne alpha/)
    await dialog.getByRole('button', { name: /Envoyer/ }).click()
    await expect(dialog).toBeHidden()
  } finally {
    await app.close()
  }
})
