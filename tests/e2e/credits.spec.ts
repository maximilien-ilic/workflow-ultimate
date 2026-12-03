import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import { electronOptions } from './electron-profile'

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-credits-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

test("l'accueil affiche le quota Codex et laisse Claude inconnu sans barre d'état fournie", async () => {
  const app = await _electron.launch(electronOptions(dir, { WU_CODEX_BIN: resolve('tests/fixtures/fake-codex-quota') }))
  try {
    const page = await app.firstWindow()
    const credits = page.getByRole('region', { name: 'Crédits' })
    await expect(credits.getByText('Épuisés')).toBeVisible()
    await expect(credits.getByText(/5 h : 100 %/)).toBeVisible()
    await expect(credits.getByText(/Inconnus : Aucune limite reçue/)).toBeVisible()
    // Sans session ouverte, rien à programmer ni à reprendre.
    await expect(page.getByRole('region', { name: 'Prompts programmés' }).getByRole('button', { name: 'Programmer' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})

function stopQuotaFixture(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}

test('deux demandes de fermeture attendent l’arrêt du serveur de quota Codex', async () => {
  const pidFile = join(dir, 'quota.pid')
  const bin = join(dir, 'codex-quota-silencieux')
  writeFileSync(bin, [
    '#!/usr/bin/env node',
    "process.on('SIGTERM', () => {})",
    "require('node:fs').writeFileSync(process.env.QUOTA_PID_FILE, String(process.pid))",
    'setInterval(() => {}, 1000)',
    '',
  ].join('\n'), { mode: 0o700 })
  const app = await _electron.launch(electronOptions(dir, { WU_CODEX_BIN: bin, QUOTA_PID_FILE: pidFile }))
  let pid: number | undefined
  try {
    await app.firstWindow()
    await expect.poll(() => {
      try { return Number(readFileSync(pidFile, 'utf8')) } catch { return undefined }
    }).toBeGreaterThan(0)
    pid = Number(readFileSync(pidFile, 'utf8'))
    const closed = app.waitForEvent('close', { timeout: 8000 })
    await app.evaluate(({ app }) => {
      app.once('will-quit', () => setTimeout(() => app.quit(), 100))
      setImmediate(() => app.quit())
    })
    await closed
    expect(() => process.kill(pid!, 0)).toThrow(/ESRCH/)
  } finally {
    if (pid) stopQuotaFixture(pid)
    await app.close()
  }
})
