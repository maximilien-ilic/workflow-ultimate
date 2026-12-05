import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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

it('filtre l’environnement du serveur de quota Codex', async () => {
  const capture = join(dir, 'env.json')
  const bin = fakeCodex(`
require('node:fs').writeFileSync(${JSON.stringify(capture)}, JSON.stringify(process.env))
${server(`console.log(JSON.stringify({ id: m.id, result: ${JSON.stringify(rateLimits)} }))`)}
`)
  await readCodexQuota({
    bin,
    env: { PATH: process.env.PATH, CODEX_HOME: dir, WU_DEPLOY_TOKEN: 'factice', ANTHROPIC_API_KEY: 'factice' },
  })
  const childEnv = JSON.parse(readFileSync(capture, 'utf8'))
  expect(childEnv).toMatchObject({ PATH: process.env.PATH, CODEX_HOME: dir })
  expect(childEnv).not.toHaveProperty('WU_DEPLOY_TOKEN')
  expect(childEnv).not.toHaveProperty('ANTHROPIC_API_KEY')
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

it('traite une réponse JSON valide mais inattendue comme « inconnu », sans exception', async () => {
  const bin = fakeCodex(server('console.log("null")'))
  await expect(readCodexQuota({ bin })).rejects.toThrow(/inattendue/)
})

it('abandonne une réponse qui ne finit jamais sa ligne', async () => {
  const bin = fakeCodex(server(`process.stdout.write('x'.repeat(2 * 1024 * 1024))`))
  await expect(readCodexQuota({ bin })).rejects.toThrow(/trop longue/)
})

// Faux serveur qui note son pid, puis ne répond plus à rien.
const silentServer = (pidFile: string) => `
require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
const rl = require('node:readline').createInterface({ input: process.stdin })
rl.on('line', (line) => { if (JSON.parse(line).method === 'initialize') console.log(JSON.stringify({ id: 1, result: {} })) })
setInterval(() => {}, 1000)`
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

it('arrête le processus quand l’appli ferme pendant une lecture', async () => {
  const pidFile = join(dir, 'pid')
  const bin = fakeCodex(silentServer(pidFile))
  const controller = new AbortController()
  const reading = readCodexQuota({ bin, signal: controller.signal })
  await vi.waitFor(() => expect(existsSync(pidFile)).toBe(true))
  const pid = Number(readFileSync(pidFile, 'utf8'))
  controller.abort()
  await expect(reading).rejects.toThrow(/annulée/)
  expect(alive(pid)).toBe(false)
})

it('ne rend le délai dépassé qu’une fois le processus terminé', async () => {
  const pidFile = join(dir, 'pid')
  const bin = fakeCodex(silentServer(pidFile))
  await expect(readCodexQuota({ bin, timeoutMs: 300 })).rejects.toThrow(/à temps/)
  expect(alive(Number(readFileSync(pidFile, 'utf8')))).toBe(false)
})

it('ne lance rien si la fermeture a déjà eu lieu', async () => {
  await expect(readCodexQuota({ bin: join(dir, 'codex'), signal: AbortSignal.abort() })).rejects.toThrow(/annulée/)
})

it('force l’arrêt d’un serveur qui ignore SIGTERM, et ne rend la main qu’après', async () => {
  const pidFile = join(dir, 'pid')
  const bin = fakeCodex(`process.on('SIGTERM', () => {})\n${silentServer(pidFile)}`)
  const controller = new AbortController()
  const reading = readCodexQuota({ bin, signal: controller.signal, killGraceMs: 200 })
  await vi.waitFor(() => expect(existsSync(pidFile)).toBe(true))
  const pid = Number(readFileSync(pidFile, 'utf8'))
  controller.abort()
  await expect(reading).rejects.toThrow(/annulée/)
  expect(alive(pid)).toBe(false)
})
