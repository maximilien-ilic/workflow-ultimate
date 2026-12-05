import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { listCodexModels, parseModelList } from './codex-models'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'wu-codex-models-')) })
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

function fakeCodex(body: string): string {
  const file = join(dir, 'codex')
  writeFileSync(file, `#!${process.execPath}\n${body}`)
  chmodSync(file, 0o700)
  return file
}

it('garde les modèles visibles avec leur statut par défaut', () => {
  const data = [
    { model: 'gpt-6.2-sol', hidden: false, isDefault: true },
    { model: 'gpt-old', hidden: true, isDefault: false },
    { model: 'gpt-6.2-astra', hidden: false },
    { model: 42 },
    null,
  ]
  expect(parseModelList({ data })).toEqual([
    { model: 'gpt-6.2-sol', isDefault: true },
    { model: 'gpt-6.2-astra', isDefault: false },
  ])
})

it.each([undefined, null, 'x', {}, { data: 'x' }])('renvoie une liste vide pour %j', (value) => {
  expect(parseModelList(value)).toEqual([])
})

it('interroge app-server par JSON-RPC puis le termine', async () => {
  vi.stubEnv('DEPLOY_SECRET', 'factice')
  vi.stubEnv('CLAUDE_CONFIG_DIR', 'claude-factice')
  vi.stubEnv('CODEX_HOME', 'codex-factice')
  const bin = fakeCodex(`
    if (process.argv[2] !== 'app-server') process.exit(2)
    if (process.env.DEPLOY_SECRET !== undefined || process.env.CLAUDE_CONFIG_DIR !== undefined) process.exit(3)
    if (process.env.CODEX_HOME !== 'codex-factice') process.exit(4)
    let buffer = ''
    process.stdin.on('data', (chunk) => {
      buffer += chunk
      for (const line of buffer.split('\\n').slice(0, -1)) {
        const message = JSON.parse(line)
        if (message.method === 'initialize') console.log(JSON.stringify({ id: message.id, result: {} }))
        if (message.method === 'model/list')
          console.log(JSON.stringify({ id: message.id, result: { data: [{ model: 'gpt-x-sol', isDefault: true, hidden: false }] } }))
      }
      buffer = buffer.slice(buffer.lastIndexOf('\\n') + 1)
    })
  `)
  await expect(listCodexModels(bin, 5000)).resolves.toEqual([{ model: 'gpt-x-sol', isDefault: true }])
})

it('renvoie une liste vide si le CLI est absent', async () => {
  await expect(listCodexModels(join(dir, 'absent'), 1000)).resolves.toEqual([])
})

it('renvoie une liste vide si le CLI ne répond pas à temps', async () => {
  const bin = fakeCodex('setInterval(() => {}, 1000)')
  await expect(listCodexModels(bin, 200)).resolves.toEqual([])
})
