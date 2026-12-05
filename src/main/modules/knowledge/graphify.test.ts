import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildGraph, GraphifyMissingError, GRAPHIFY_TIMEOUT_MS } from './graphify'

const fake = resolve('tests/fixtures/fake-graphify')
let dir: string
let log: string
const options = (overrides = {}) => ({
  bin: fake, projectPath: join(dir, 'projet'), outDir: join(dir, 'sortie'), background: false, ...overrides,
})
const calls = () => readFileSync(log, 'utf8').trim().split('\n')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-graphify-'))
  mkdirSync(join(dir, 'projet'))
  log = join(dir, 'appels.log')
  writeFileSync(log, '')
  process.env['FAKE_GRAPHIFY_LOG'] = log
})
afterEach(() => {
  delete process.env['FAKE_GRAPHIFY_LOG']
  delete process.env['FAKE_GRAPHIFY_FAIL']
  rmSync(dir, { recursive: true, force: true })
})

it('extrait le code puis regroupe, avec la sortie hors du projet', async () => {
  await buildGraph(options())
  const [version, extract, cluster] = calls()
  expect(version).toMatch(/^--version/)
  expect(extract).toMatch(new RegExp(`^extract ${join(dir, 'projet')} --code-only --out ${join(dir, 'sortie')} `))
  expect(cluster).toMatch(new RegExp(`^cluster-only ${join(dir, 'sortie')} --no-label `))
  expect(readFileSync(join(dir, 'sortie/graphify-out/graph.html'), 'utf8')).toContain('carte')
})

it('lance graphify à priorité normale à la demande et à faible priorité en arrière-plan', async () => {
  await buildGraph(options())
  const normal = Number(/nice=(\d+)/.exec(calls()[1] ?? '')?.[1])
  await buildGraph(options({ background: true }))
  const low = Number(/nice=(\d+)/.exec(calls().at(-2) ?? '')?.[1])
  expect(low).toBeGreaterThan(normal)
})

it('dit clairement que graphify est absent', async () => {
  await expect(buildGraph(options({ bin: join(dir, 'absent') }))).rejects.toThrow(GraphifyMissingError)
  await expect(buildGraph(options({ bin: join(dir, 'absent') }))).rejects.toThrow(/graphify est introuvable/)
})

it('remonte l’échec de graphify avec sa sortie d’erreur', async () => {
  process.env['FAKE_GRAPHIFY_FAIL'] = '1'
  await expect(buildGraph(options())).rejects.toThrow(/extraction impossible/)
})

it('borne la durée par une constante', () => {
  expect(GRAPHIFY_TIMEOUT_MS).toBe(10 * 60_000)
})

it('partage le délai de la version, de l’extraction et du regroupement', async () => {
  const clock = vi.spyOn(performance, 'now').mockImplementation(() =>
    calls().some((line) => line.startsWith('extract')) ? GRAPHIFY_TIMEOUT_MS : 0,
  )
  try {
    await expect(buildGraph(options())).rejects.toThrow(/délai de 10 min dépassé/)
    expect(calls().map((line) => line.split(' ')[0])).toEqual(['--version', 'extract'])
  } finally {
    clock.mockRestore()
  }
})
