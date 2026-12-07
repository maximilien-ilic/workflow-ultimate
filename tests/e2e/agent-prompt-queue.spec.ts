import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, test } from '@playwright/test'
import type { PromptSendResult } from '../../src/shared/ipc'
import { electronOptions } from './electron-profile'

let dir: string
let repo: string
test.beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-e2e-queue-')))
  repo = join(dir, 'proj')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', repo])
})
test.afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function launch(scenario: string, capture = join(dir, 'capture.txt')) {
  const app = await _electron.launch(electronOptions(dir, {
    WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'), WU_FAKE_AGENT_SCENARIO: scenario, WU_FAKE_AGENT_REVIEW_CAPTURE: capture,
    WU_CODEX_BIN: resolve('tests/fixtures/fake-agent'),
  }))
  const page = await app.firstWindow()
  await page.evaluate((path) => window.wu.invoke('projects:add', { path }), repo)
  await page.reload()
  await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
  await page.keyboard.press('Control+Shift+A')
  return { app, page, overview: page.getByRole('dialog', { name: 'Vue d’ensemble des agents' }) }
}

test('envoi à plusieurs agents : le nombre est confirmé puis chaque agent a son résultat', async () => {
  const capture = join(dir, 'capture.txt')
  const { app, page, overview } = await launch('review', capture)
  await expect(overview.getByText('terminé', { exact: true })).toBeVisible()
  await overview.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Corrige la CI')
  await expect(overview.getByRole('button', { name: 'Envoyer aux agents cochés (0)' })).toBeDisabled()
  await overview.getByRole('checkbox', { name: /Choisir Claude Code · proj/ }).check()
  await overview.getByRole('button', { name: 'Envoyer aux agents cochés (1)' }).click()
  await expect(overview.getByRole('alertdialog', { name: 'Confirmer l’envoi' })).toContainText('1 agent ?')
  await overview.getByRole('button', { name: 'Confirmer l’envoi à 1' }).click()
  await expect(overview.getByRole('list', { name: 'Résultat par agent' })).toContainText('envoyé')
  await expect(overview.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue('')
  await expect.poll(() => { try { return readFileSync(capture, 'utf8') } catch { return '' } }).toContain('Corrige la CI')
  await page.keyboard.press('Escape')
  await app.close()
})

test('le résultat différé et un refus préservent le nouveau brouillon', async () => {
  const { app, overview } = await launch('review')
  try {
    await expect(overview.getByText('terminé', { exact: true })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('agentQueue:sendMany')
      ipcMain.handle('agentQueue:sendMany', async (_event, { sessionIds, body }: { sessionIds: string[]; body: string }) => {
        if (body === 'Corrige la CI') {
          await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-send', () => resolve()))
          return sessionIds.map((sessionId): PromptSendResult => ({ sessionId, status: 'sent' }))
        }
        return sessionIds.map((sessionId): PromptSendResult => ({ sessionId, status: 'refused', message: 'Session fermée' }))
      })
    })
    const prompt = overview.getByRole('textbox', { name: 'Prompt', exact: true })
    const send = overview.getByRole('button', { name: 'Envoyer aux agents cochés (1)' })
    const confirm = overview.getByRole('button', { name: 'Confirmer l’envoi à 1' })
    const result = overview.getByRole('list', { name: 'Résultat par agent' })
    await overview.getByRole('checkbox', { name: /Choisir Claude Code · proj/ }).check()
    await prompt.fill('Corrige la CI')
    await send.click()
    await confirm.click()
    await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-send'))).toBe(1)
    await expect(send).toBeDisabled()
    await prompt.fill('Relis la documentation')
    await expect(send).toBeDisabled()
    await send.click({ force: true })
    await expect(confirm).toHaveCount(0)
    expect(await app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-send'))).toBe(1)
    await app.evaluate(({ ipcMain }) => { ipcMain.emit('e2e:confirm-send') })
    await expect(result).toHaveText('Claude Code · proj : envoyé')
    await expect(send).toBeEnabled()
    await expect(prompt).toHaveValue('Relis la documentation')

    await send.click()
    await confirm.click()
    await expect(result).toHaveText('Claude Code · proj : refusé — Session fermée')
    await expect(prompt).toHaveValue('Relis la documentation')
  } finally {
    await app.close()
  }
})

test('l’envoi groupé en attente reste verrouillé quand le formulaire est remonté', async () => {
  const { app, page, overview } = await launch('review')
  try {
    await expect(overview.getByText('terminé', { exact: true })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('agentQueue:sendMany')
      ipcMain.handle('agentQueue:sendMany', async (_event, { sessionIds }: { sessionIds: string[] }) => {
        await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-send', () => resolve()))
        return sessionIds.map((sessionId): PromptSendResult => ({ sessionId, status: 'sent' }))
      })
    })
    const send = overview.getByRole('button', { name: 'Envoyer aux agents cochés (1)' })
    await overview.getByRole('checkbox', { name: /Choisir Claude Code · proj/ }).check()
    await overview.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Corrige la CI')
    await send.click()
    await overview.getByRole('button', { name: 'Confirmer l’envoi à 1' }).click()
    await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-send'))).toBe(1)

    // Le formulaire est démonté quand le dernier volet d’agent se ferme, puis recréé par un nouvel agent.
    await page.keyboard.press('Escape')
    await page.getByRole('region', { name: 'Agent Claude Code' }).getByRole('button', { name: 'Fermer' }).click()
    await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
    await page.keyboard.press('Control+Shift+A')
    await overview.getByRole('checkbox', { name: /Choisir Claude Code · proj/ }).check()
    await expect(overview.getByRole('textbox', { name: 'Prompt', exact: true })).toHaveValue('Corrige la CI')
    await expect(send).toBeDisabled()

    await app.evaluate(({ ipcMain }) => { ipcMain.emit('e2e:confirm-send') })
    const prompt = overview.getByRole('textbox', { name: 'Prompt', exact: true })
    await expect(prompt).toHaveValue('')
    await prompt.fill('Relis la documentation')
    await expect(send).toBeEnabled()
  } finally {
    await app.close()
  }
})

for (const outcome of ['refus partiel', 'rejet IPC']) {
  test(`le formulaire remonté affiche le résultat différé (${outcome})`, async () => {
    const { app, page, overview } = await launch('review')
    try {
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Codex dans proj' }).click()
      await page.keyboard.press('Control+Shift+A')
      const form = overview.getByRole('region', { name: 'Envoyer un prompt' })
      const prompt = form.getByRole('textbox', { name: 'Prompt', exact: true })
      const sessions = await page.evaluate(() => window.wu.invoke('agents:list', {}))
      const codexId = sessions.find(({ agent }) => agent === 'codex')!.id
      await app.evaluate(({ ipcMain }, { codexId, outcome }) => {
        ipcMain.removeHandler('agentQueue:sendMany')
        ipcMain.handle('agentQueue:sendMany', async (_event, { sessionIds }: { sessionIds: string[] }) => {
          await new Promise<void>((resolve) => ipcMain.once('e2e:confirm-send', () => resolve()))
          if (outcome === 'rejet IPC') throw new Error('Envoi indisponible')
          return sessionIds.map((sessionId): PromptSendResult => sessionId === codexId
            ? { sessionId, status: 'refused', message: 'Session fermée' }
            : { sessionId, status: 'sent' })
        })
      }, { codexId, outcome })
      await overview.getByRole('checkbox', { name: 'Choisir Claude Code · proj' }).check()
      await overview.getByRole('checkbox', { name: 'Choisir Codex · proj' }).check()
      await prompt.fill('Corrige la CI')
      await form.getByRole('button', { name: 'Envoyer aux agents cochés (2)' }).click()
      await form.getByRole('button', { name: 'Confirmer l’envoi à 2' }).click()
      await expect.poll(() => app.evaluate(({ ipcMain }) => ipcMain.listenerCount('e2e:confirm-send'))).toBe(1)

      await page.keyboard.press('Escape')
      for (const agent of ['Codex', 'Claude Code'])
        await page.getByRole('region', { name: `Agent ${agent}`, exact: true }).getByRole('button', { name: 'Fermer' }).click()
      await page.keyboard.press('Control+Shift+A')
      await expect(form).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Claude Code dans proj' }).click()
      await page.keyboard.press('Control+Shift+A')
      await expect(prompt).toHaveValue('Corrige la CI')
      await prompt.fill('Relis la documentation')
      await app.evaluate(({ ipcMain }) => { ipcMain.emit('e2e:confirm-send') })

      if (outcome === 'rejet IPC') {
        await expect(form.getByRole('alert')).toContainText('Envoi indisponible')
      } else {
        const results = form.getByRole('list', { name: 'Résultat par agent' })
        await expect(results.getByRole('listitem')).toHaveCount(2)
        await expect(results).toContainText('Claude Code · proj : envoyé')
        await expect(results).toContainText('Codex · proj : refusé — Session fermée')
      }
      await expect(prompt).toHaveValue('Relis la documentation')
    } finally {
      await app.close()
    }
  })
}

test('file : rien n’est envoyé pendant une demande de l’agent, le prompt reste visible et modifiable', async () => {
  const { app, overview } = await launch('question')
  await expect(overview.getByText('attend une réponse', { exact: true })).toBeVisible()
  await overview.getByRole('textbox', { name: 'Prompt', exact: true }).fill('Ensuite, lance les tests')
  await overview.getByRole('button', { name: /Mettre le prompt en file pour Claude Code · proj/ }).click()
  const queue = overview.getByRole('region', { name: 'File de Claude Code · proj' })
  await expect(queue.getByRole('textbox', { name: 'Prompt en file' })).toHaveValue('Ensuite, lance les tests')
  await expect(queue.getByRole('status')).toContainText('En pause')
  await queue.getByRole('textbox', { name: 'Prompt en file' }).fill('Ensuite, lance les tests puis la CI')
  await queue.getByRole('textbox', { name: 'Prompt en file' }).blur()
  await expect(queue.getByRole('textbox', { name: 'Prompt en file' })).toHaveValue('Ensuite, lance les tests puis la CI')
  await queue.getByRole('button', { name: 'Retirer' }).click()
  await expect(queue.getByRole('textbox', { name: 'Prompt en file' })).toHaveCount(0)
  await app.close()
})
