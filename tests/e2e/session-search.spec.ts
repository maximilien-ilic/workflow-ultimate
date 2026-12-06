import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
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

const RECENT_SESSIONS = 200

// Une base où `sessionId` est la plus ancienne des sessions reprenables, et un faux rg qui retrouve son journal.
async function seedOldSession(profileDir: string) {
  const first = await _electron.launch(electronOptions(profileDir))
  await first.firstWindow()
  await first.close()
  const db = new DatabaseSync(join(profileDir, 'data/workflow-ultimate/app.db'))
  db.exec('PRAGMA busy_timeout = 5000')
  const insert = db.prepare("INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at) VALUES (?, 'claude-code', ?, 'done', ?, ?)")
  insert.run(sessionId, profileDir, 1, 1)
  for (let at = 0; at < RECENT_SESSIONS; at++) insert.run(crypto.randomUUID(), profileDir, at + 2, at + 2)
  const journal = join(profileDir, 'home/.claude/projects/-x-demo', `${sessionId}.jsonl`)
  mkdirSync(join(journal, '..'), { recursive: true })
  const line = JSON.stringify({ cwd: '/x/demo', message: 'la migration a échoué' })
  writeFileSync(journal, `${line}\n`)
  const event = JSON.stringify({ type: 'match', data: { path: { text: journal }, lines: { text: `${line}\n` } } })
  const bin = join(profileDir, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'rg'), `#!/bin/sh\nprintf '%s\\n' '${event}'\n`)
  chmodSync(join(bin, 'rg'), 0o755)
  return { db, bin }
}

test('opens a session older than the 200 most recent from its search result', async ({ profileDir }) => {
  const { db, bin } = await seedOldSession(profileDir)
  db.close()
  const app = await _electron.launch(electronOptions(profileDir, { PATH: bin, WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: 'question' }))
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'Barre latérale' })).toBeEnabled()
    const resumable = () => page.evaluate((id) => window.wu.invoke('agents:resumable', { sessionId: id }), sessionId)
    await expect.poll(async () => (await resumable()).length).toBe(1)
    await page.keyboard.press('Control+Shift+p')
    const palette = page.getByRole('dialog', { name: 'Palette de commandes' })
    await palette.getByRole('combobox').fill('?migration')
    await palette.getByRole('option').click()
    await expect.poll(resumable).toEqual([])
  } finally {
    await app.close()
  }
})

test('tells the user when the session of a search result can no longer be resumed', async ({ profileDir }) => {
  const { db, bin } = await seedOldSession(profileDir)
  const { app, palette } = await openSessionSearch(profileDir, bin, '?migration')
  try {
    await expect(palette.getByRole('option')).toContainText('la migration a échoué')
    db.prepare('DELETE FROM agent_sessions WHERE id = ?').run(sessionId)
    await palette.getByRole('option').click()
    await expect(app.windows()[0]!.getByRole('alert')).toContainText('introuvable ou ne peut pas être reprise')
  } finally {
    db.close()
    await app.close()
  }
})
