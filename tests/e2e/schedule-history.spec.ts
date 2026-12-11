import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test, type Page } from '@playwright/test'
import { electronOptions } from './electron-profile'

// Délai laissé avant l'heure prévue : le planificateur refuse une heure déjà passée.
const SCHEDULE_DELAY_MS = 1_000

let dir: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-schedule-')))
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

// La fenêtre modale rend l'onglet inaccessible : l'état est lu auprès du main.
const sessionState = (page: Page) => page.evaluate(async () => (await window.wu.invoke('agents:list', {}))[0]?.state)
const schedule = (page: Page, sessionId: string, prompt: string) =>
  page.evaluate(([id, text, delay]) => window.wu.invoke('schedule:add', { sessionId: id, prompt: text, runAt: Date.now() + delay }),
    [sessionId, prompt, SCHEDULE_DELAY_MS] as const)

test('l’historique enregistre chaque exécution programmée et interrompt celle en cours', async () => {
  const project = join(dir, 'projet')
  execFileSync('git', ['init', '-q', project])
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
    WU_FAKE_AGENT_SCENARIO: 'scheduled',
  }))
  try {
    const page = await app.firstWindow()
    await page.evaluate((path) => window.wu.invoke('projects:add', { path }), project)
    await page.reload()
    await page.getByRole('button', { name: 'Claude Code dans projet' }).click()
    const tab = page.getByRole('tab', { name: /Claude Code · projet/ })
    await expect(tab).toContainText('terminé')
    const [session] = await page.evaluate(() => window.wu.invoke('agents:list', {}))
    await page.getByRole('button', { name: 'Ouvrir l’accueil' }).click()
    await page.getByRole('region', { name: 'Prompts programmés' }).getByRole('button', { name: 'Historique' }).click()
    const history = page.getByRole('dialog', { name: 'Historique des automatisations' })

    await schedule(page, session!.id, 'Travail long')
    const long = history.getByRole('row').filter({ hasText: 'Travail long' })
    await expect(long).toContainText('En attente')
    await expect(long).toContainText('En cours')
    await expect.poll(() => sessionState(page)).toBe('working')
    await long.getByRole('button', { name: 'Interrompre' }).click()
    await expect(long).toContainText('Interrompu')
    await expect(long.getByRole('button')).toHaveCount(0)
    // Échap est arrivé à l'agent : il a fini son tour.
    await expect.poll(() => sessionState(page)).toBe('done')

    await schedule(page, session!.id, 'Relis la PR')
    const short = history.getByRole('row').filter({ hasText: 'Relis la PR' })
    await expect(short).toContainText('Terminé')
    await expect(short).toContainText(/\(\d+ s\)/)
  } finally {
    await app.close()
  }
})
