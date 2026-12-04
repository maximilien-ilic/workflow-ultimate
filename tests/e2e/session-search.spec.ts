import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

const sessionId = '3b241101-e2bb-4255-8caf-4136c566a962'

async function openSessionSearch(profileDir: string, bin: string, text: string) {
  const app = await _electron.launch(electronOptions(profileDir, { PATH: bin }))
  const page = await app.firstWindow()
  await expect(page.getByRole('button', { name: 'Barre latérale' })).toBeEnabled()
  await page.keyboard.press('Control+Shift+p')
  const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
  await palette.getByRole('combobox').fill(text)
  return { app, palette }
}

test('searches the CLI journals from the palette with a fake journal', async ({ profileDir }) => {
  const journal = join(profileDir, 'home/.claude/projects/-home-x-demo', `${sessionId}.jsonl`)
  mkdirSync(join(journal, '..'), { recursive: true })
  const line = JSON.stringify({ cwd: '/home/x/demo', message: 'la migration a échoué' })
  writeFileSync(journal, `${line}\n`)
  const event = JSON.stringify({ type: 'match', data: { path: { text: journal }, lines: { text: `${line}\n` } } })
  const bin = join(profileDir, 'bin')
  mkdirSync(bin)
  // Faux rg : le vrai n'est pas garanti sur le runner. Il rejoue un résultat --json (le PATH du test ne contient que ce dossier : printf est un builtin).
  writeFileSync(join(bin, 'rg'), `#!/bin/sh\nprintf '%s\\n' '${event}'\n`)
  chmodSync(join(bin, 'rg'), 0o755)

  const { app, palette } = await openSessionSearch(profileDir, bin, '?migration')
  try {
    await expect(palette.getByRole('option')).toContainText('Claude Code · demo')
    await expect(palette.getByRole('option')).toContainText('la migration a échoué')
    await expect(palette.getByRole('option')).toContainText('hors de l’appli')
  } finally {
    await app.close()
  }
})

test('explains that ripgrep is missing', async ({ profileDir }) => {
  const bin = join(profileDir, 'empty-bin')
  mkdirSync(bin)
  const { app, palette } = await openSessionSearch(profileDir, bin, '?migration')
  try {
    await expect(palette.getByRole('status')).toContainText('ripgrep (rg) est introuvable')
  } finally {
    await app.close()
  }
})
