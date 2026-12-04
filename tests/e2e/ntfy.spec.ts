import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { _electron, expect } from '@playwright/test'
import { electronOptions, test } from './electron-profile'

test('enregistre le sujet ntfy et publie une erreur en arrière-plan', async ({ profileDir }) => {
  const posts: unknown[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    posts.push([req.method, req.url, req.headers.authorization, Buffer.concat(chunks).toString()])
    res.end()
  }).listen(0, '127.0.0.1')
  let app
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Port introuvable')
    const url = `http://127.0.0.1:${address.port}/sujet`
    const repo = join(profileDir, 'projet')
    const cwd = join(profileDir, 'worktree')
    execFileSync('git', ['init', '-q', repo])
    execFileSync('git', [
      '-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
      'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'Initial',
    ])
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '-b', 'test-ntfy', cwd])
    app = await _electron.launch(electronOptions(profileDir, {
      WU_CLAUDE_BIN: resolve('tests/fixtures/fake-agent'),
      WU_FAKE_AGENT_SCENARIO: 'error',
    }))
    const page = await app.firstWindow()
    const openSettings = async () => {
      await page.getByRole('button', { name: /^Commandes/ }).click()
      const search = page.getByRole('combobox', { name: /commande/i })
      await search.fill('Notifications ntfy')
      await search.press('Enter')
    }
    await openSettings()
    const dialog = page.getByRole('dialog', { name: 'Notifications ntfy' })
    const topic = dialog.getByLabel('URL du sujet ntfy')
    const token = dialog.getByLabel('Jeton ntfy', { exact: false })
    await topic.fill(url)
    await token.fill('test-token')
    await dialog.getByRole('button', { name: 'Enregistrer' }).click()
    await expect(dialog).toBeHidden()

    await page.reload()
    await openSettings()
    await expect(topic).toHaveValue(url)
    await expect(token).toHaveValue('')
    expect(await page.evaluate(() => window.wu.invoke('settings:getNtfy', {}))).toEqual({ url, hasToken: true })
    expect(await page.evaluate(() => window.wu.invoke('settings:get', {}))).not.toHaveProperty('ntfy')
    await dialog.getByRole('button', { name: 'Fermer' }).click()

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide())
    await page.evaluate(({ cwd, terminalId }) => window.wu.invoke('agents:start', {
      cwd, terminalId, agent: 'claude-code', cols: 80, rows: 24, prompt: 'Prompt privé',
    }), { cwd, terminalId: randomUUID() })
    await expect.poll(() => posts).toEqual([
      ['POST', '/sujet', 'Bearer test-token', 'projet · Claude Code · a terminé en erreur'],
    ])
  } finally {
    await app?.close()
    await new Promise<void>((done) => server.close(() => done()))
  }
})
