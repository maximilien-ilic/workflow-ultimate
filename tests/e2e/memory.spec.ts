import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('quitter la mémoire garde l’espace demandé affiché', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-qb', 'main', repo])
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.reload()
    await page.getByRole('treeitem', { name: 'main', exact: true }).click()
    const context = page.getByRole('complementary', { name: 'Contexte' })
    await expect(context).toBeVisible()

    const spaces = page.getByRole('navigation', { name: 'Espaces de travail' })
    const memory = spaces.getByRole('button', { name: 'Mémoire' })
    const atelier = spaces.getByRole('button', { name: 'Atelier' })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    for (const name of ['Atelier', 'Diff', 'Tâches', 'Ville', 'Thèmes']) {
      await memory.click()
      await expect(page.getByLabel('Dossier du coffre')).toBeVisible()
      const destination = spaces.getByRole('button', { name })
      await destination.click()
      await expect.soft(destination).toHaveAttribute('aria-current', 'page')
      expect(errors).toEqual([])
    }

    await memory.click()
    await expect(page.getByLabel('Dossier du coffre')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(atelier).toHaveAttribute('aria-current', 'page')
    await expect(context).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('le coffre se crée uniquement après activation explicite', async ({ profileDir }) => {
  const app = await _electron.launch(electronOptions(profileDir))
  try {
    const page = await app.firstWindow()
    const vault = join(profileDir, 'home/Documents/Obsidian')
    await page
      .getByRole('navigation', { name: 'Espaces de travail' })
      .getByRole('button', { name: 'Mémoire' })
      .click()
    await expect(page.getByLabel('Dossier du coffre')).toHaveValue(vault)
    expect(existsSync(vault)).toBe(false)
    await page.getByLabel('Activer la mémoire').check()
    await page.getByRole('button', { name: 'Enregistrer les réglages' }).click()
    await expect.poll(() => existsSync(vault)).toBe(true)
    await page.reload()
    await page
      .getByRole('navigation', { name: 'Espaces de travail' })
      .getByRole('button', { name: 'Mémoire' })
      .click()
    await expect(page.getByLabel('Activer la mémoire')).toBeChecked()
  } finally {
    await app.close()
  }
})

test('une proposition Codex validée rejoint le contexte du prochain agent', async ({ profileDir }) => {
  const repo = join(profileDir, 'projet')
  execFileSync('git', ['init', '-qb', 'main', repo])
  const binary = join(profileDir, 'agent.cjs')
  const capture = join(profileDir, 'args.json')
  const notify = JSON.stringify(resolve('resources/wu-notify'))
  writeFileSync(
    binary,
    [
      '#!/usr/bin/env node',
      "const fs = require('node:fs')",
      // Écriture atomique : le test relit ce fichier pendant que l'agent suivant le remplace (#452).
      `const save = (prompt) => { const temporary = ${JSON.stringify(capture)} + '.' + process.pid; fs.writeFileSync(temporary, JSON.stringify({ args: process.argv.slice(2), prompt })); fs.renameSync(temporary, ${JSON.stringify(capture)}) }`,
      'save()',
      "const agent = process.argv[2] === '-c' ? 'codex' : 'claude-code'",
      // Comme un vrai CLI : mode brut avant d'être prêt (hook SessionStart ou OSC idle), puis le prompt arrive en collage par le PTY.
      'process.stdin.setRawMode(true)',
      'process.stdin.setEncoding("utf8")',
      `if (agent === 'codex') process.stdout.write('\\x1b]7501;state=idle:app=codex\\x1b\\\\')`,
      `else require('node:child_process').execFileSync(${notify}, ['claude-code', 'session-ready'])`,
      'let input = ""',
      'process.stdin.on("data", (data) => {',
      '  input += data',
      '  if (!input.endsWith("\\x1b[201~\\r")) return',
      '  save(input.slice("\\x1b[200~".length, -"\\x1b[201~\\r".length))',
      `  require('node:child_process').execFileSync(${notify}, ['codex','turn-finished', JSON.stringify({`,
      "  type:'agent-turn-complete','last-assistant-message':'Message privé\\n```wu-memory\\ndécision | SQLite\\nActiver WAL.\\n```'})])",
      '  process.exit(0)',
      '})',
    ].join('\n'),
    { mode: 0o700 },
  )
  const app = await _electron.launch(
    electronOptions(profileDir, {
      WU_CODEX_BIN: binary,
      WU_CLAUDE_BIN: binary,
    }),
  )
  try {
    const page = await app.firstWindow()
    const { id: projectId } = await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
    await page.evaluate(async () => {
      const config = await window.wu.invoke('memory:config', {})
      await window.wu.invoke('memory:configure', { ...config, enabled: true })
    })
    const start = (agent: 'codex' | 'claude-code', prompt = 'Configurer SQLite') =>
      page.evaluate(
        ({ agent, prompt, repo }) =>
          window.wu.invoke('agents:start', {
            terminalId: crypto.randomUUID(),
            cwd: repo,
            agent,
            prompt,
            cols: 80,
            rows: 24,
          }),
        { agent, prompt, repo },
      )
    const captured = (): { args: string[]; prompt?: string } => JSON.parse(readFileSync(capture, 'utf8'))
    const view = () => page.evaluate((projectId) => window.wu.invoke('memory:view', { projectId }), projectId)
    await start('codex')
    await expect.poll(async () => (await view()).inbox.length).toBe(1)
    const snapshot = await view()
    expect(snapshot.notes).toEqual([])
    expect(snapshot.inbox[0]?.body).not.toContain('Message privé')
    await page.evaluate(
      ({ projectId, id }) => window.wu.invoke('memory:decide', { projectId, id, accept: true }),
      { projectId, id: snapshot.inbox[0]!.id },
    )
    await start('claude-code')
    await expect.poll(() => captured().prompt).toMatch(/Activer WAL.*Configurer SQLite/s)
    // Le contexte mémoire et la tâche arrivent par le collage, jamais dans les arguments du processus.
    expect(JSON.stringify(captured().args)).not.toMatch(/SQLite|WAL/)
    expect(captured().args).not.toContain('--append-system-prompt')
    await start('codex', 'Vérifier SQLite')
    await expect.poll(() => captured().prompt).toMatch(/Activer WAL.*Vérifier SQLite/s)
    expect((await view()).attached).toBeLessThanOrEqual(1200)

    const moved = snapshot.directory + '-déplacé'
    renameSync(snapshot.directory, moved)
    symlinkSync(moved, snapshot.directory, 'dir')
    await start('claude-code', 'Continuer SQLite')
    await expect.poll(() => captured().prompt).toBe('Continuer SQLite')
  } finally {
    await app.close()
  }
})
