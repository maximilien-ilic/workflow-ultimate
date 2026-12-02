import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { parseCodexRateLimits, readCodexQuota } from './codex-quota'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'wu-codex-quota-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const rateLimits = {
  rateLimits: {
    primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1_800_000_000 },
    secondary: { usedPercent: 10, windowDurationMins: 10_080, resetsAt: null },
  },
}

// Faux `codex` : un script Node qui parle le protocole ligne à ligne.
function fakeCodex(body: string): string {
  const file = join(dir, 'codex')
  writeFileSync(file, `#!/usr/bin/env node\n${body}`)
  chmodSync(file, 0o755)
  return file
}
const server = (onRateLimits: string) => `
const rl = require('node:readline').createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') console.log(JSON.stringify({ id: m.id, result: {} }))
  if (m.method === 'account/rateLimits/read') ${onRateLimits}
})`

it('convertit les fenêtres Codex (secondes → millisecondes)', () => {
  expect(parseCodexRateLimits(rateLimits)).toEqual([
    { usedPercent: 40, resetsAt: 1_800_000_000_000, windowMinutes: 300 },
    { usedPercent: 10, resetsAt: null, windowMinutes: 10_080 },
  ])
})

it('refuse une réponse de forme inattendue', () => {
  expect(() => parseCodexRateLimits({})).toThrow(/rateLimits/)
  expect(() => parseCodexRateLimits({ rateLimits: { primary: null } })).toThrow(/fenêtre/)
})

it('lit le quota par le serveur local', async () => {
  const bin = fakeCodex(server(`console.log(JSON.stringify({ id: m.id, result: ${JSON.stringify(rateLimits)} }))`))
  await expect(readCodexQuota({ bin })).resolves.toHaveLength(2)
})

it('échoue proprement si la méthode est refusée', async () => {
  const bin = fakeCodex(server(`console.log(JSON.stringify({ id: m.id, error: { message: 'méthode inconnue' } }))`))
  await expect(readCodexQuota({ bin })).rejects.toThrow('méthode inconnue')
})

it('échoue si le serveur ne répond pas à temps', async () => {
  const bin = fakeCodex(server('{}'))
  await expect(readCodexQuota({ bin, timeoutMs: 300 })).rejects.toThrow(/à temps/)
})

it("échoue si le binaire est absent", async () => {
  await expect(readCodexQuota({ bin: join(dir, 'absent') })).rejects.toThrow()
})
