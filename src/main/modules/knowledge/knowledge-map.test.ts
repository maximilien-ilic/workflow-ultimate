import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, symlinkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, access: vi.fn(actual.access), rename: vi.fn(actual.rename) }
})
const { access, rename } = await import('node:fs/promises')
const { createKnowledgeMap } = await import('./knowledge-map')

const fake = resolve('tests/fixtures/fake-graphify')
let dir: string
let log: string
const extractions = () => readFileSync(log, 'utf8').split('\n').filter((line) => line.startsWith('extract'))
const create = () => createKnowledgeMap({
  bin: fake, root: join(dir, 'knowledge'), projectPath: async (id) => join(dir, id),
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wu-knowledge-'))
  for (const id of ['a', 'b']) mkdirSync(join(dir, id))
  log = join(dir, 'appels.log')
  writeFileSync(log, '')
  process.env['FAKE_GRAPHIFY_LOG'] = log
})
afterEach(() => {
  delete process.env['FAKE_GRAPHIFY_LOG']
  delete process.env['FAKE_GRAPHIFY_SLEEP']
  delete process.env['FAKE_GRAPHIFY_FAIL']
  rmSync(dir, { recursive: true, force: true })
})

it('écrit la carte dans le dossier de données, jamais dans le projet', async () => {
  const map = create()
  expect(await map.openable('a')).toBeNull()
  await map.build('a')
  expect(await map.openable('a')).toBe(join(dir, 'knowledge/a/graphify-out/graph.html'))
  expect(extractions()[0]).toContain(`--out ${join(dir, 'knowledge/a/build-')}`)
})

it('garde l’ancienne carte si la nouvelle ne peut pas prendre sa place', async () => {
  const map = create()
  await map.build('a')
  const html = join(dir, 'knowledge/a/graphify-out/graph.html')
  writeFileSync(html, 'ancienne carte')
  const actual = vi.mocked(rename).getMockImplementation()!
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (String(from).includes('/build-')) throw new Error('renommage refusé')
    return actual(from, to)
  })
  try {
    await expect(map.build('a')).rejects.toThrow('renommage refusé')
  } finally {
    vi.mocked(rename).mockImplementation(actual)
  }
  expect(readFileSync(html, 'utf8')).toBe('ancienne carte')
  expect(await map.openable('a')).toBe(html)
})

// Plantage entre la mise de côté de l'ancienne carte et l'arrivée de la nouvelle.
const crashDuringReplace = () => renameSync(join(dir, 'knowledge/a/graphify-out'), join(dir, 'knowledge/a/graphify-out.old'))

it('rouvre la carte mise de côté par une construction interrompue', async () => {
  const map = create()
  await map.build('a')
  crashDuringReplace()
  const html = join(dir, 'knowledge/a/graphify-out/graph.html')
  expect(await map.openable('a')).toBe(html)
  expect(existsSync(join(dir, 'knowledge/a/graphify-out.old'))).toBe(false)
})

it('restaure la carte mise de côté avant une nouvelle construction qui échoue', async () => {
  const map = create()
  await map.build('a')
  const html = join(dir, 'knowledge/a/graphify-out/graph.html')
  writeFileSync(html, 'ancienne carte')
  crashDuringReplace()
  process.env['FAKE_GRAPHIFY_FAIL'] = '1'
  await expect(create().build('a')).rejects.toThrow()
  expect(readFileSync(html, 'utf8')).toBe('ancienne carte')
})

it('supprime une copie mise de côté restée à côté d’une carte valide', async () => {
  const map = create()
  await map.build('a')
  cpSync(join(dir, 'knowledge/a/graphify-out'), join(dir, 'knowledge/a/graphify-out.old'), { recursive: true })
  expect(await map.openable('a')).toBe(join(dir, 'knowledge/a/graphify-out/graph.html'))
  expect(existsSync(join(dir, 'knowledge/a/graphify-out.old'))).toBe(false)
})

// Laisse à l'autre côté le temps d'agir ; sans verrou commun, il agit avant la fin de ce délai.
const RACE_WINDOW_MS = 200
const settled = (signal: Promise<void>) => Promise.race([signal, new Promise((done) => setTimeout(done, RACE_WINDOW_MS))])

it('une lecture pendant le remplacement de la carte trouve toujours une carte', async () => {
  const map = create()
  await map.build('a')
  const html = join(dir, 'knowledge/a/graphify-out/graph.html')
  const realAccess = vi.mocked(access).getMockImplementation()!
  const realRename = vi.mocked(rename).getMockImplementation()!
  let movedAside!: () => void
  const aside = new Promise<void>((done) => { movedAside = done })
  let readDone!: () => void
  const read = new Promise<void>((done) => { readDone = done })
  let reading: Promise<string | null> | undefined
  let readerChecking!: () => void
  const checking = new Promise<void>((done) => { readerChecking = done })
  vi.mocked(access).mockImplementation(async (path, mode) => {
    // La construction a fini sa carte et va la mettre en place : un lecteur arrive à ce moment.
    if (String(path).endsWith('graphify-out/graph.json') && String(path).includes('/build-') && !reading) {
      reading = map.openable('a')
      void reading.finally(readDone)
      await settled(checking)
    }
    if (String(path) === html) {
      readerChecking()
      await settled(aside)
    }
    return realAccess(path, mode)
  })
  vi.mocked(rename).mockImplementation(async (from, to) => {
    await realRename(from, to)
    if (String(to).endsWith('.old')) {
      movedAside()
      await settled(read)
    }
  })
  try {
    await map.build('a')
  } finally {
    vi.mocked(access).mockImplementation(realAccess)
    vi.mocked(rename).mockImplementation(realRename)
  }
  expect(await reading).toBe(html)
})

it('retombe sur le rapport quand le HTML manque', async () => {
  const map = create()
  await map.build('a')
  rmSync(join(dir, 'knowledge/a/graphify-out/graph.html'))
  expect(await map.openable('a')).toBe(join(dir, 'knowledge/a/graphify-out/GRAPH_REPORT.md'))
})

it('ne lance qu’une construction à la fois et fusionne les demandes d’un même projet', async () => {
  process.env['FAKE_GRAPHIFY_SLEEP'] = '0.2'
  const map = create()
  const first = map.build('a')
  const same = map.build('a')
  const other = map.build('b')
  await Promise.all([first, same, other])
  const log = readFileSync(join(dir, 'appels.log'), 'utf8').split('\n').filter(Boolean)
  expect(extractions()).toHaveLength(2)
  // a termine (extract puis cluster-only) avant que b ne commence.
  expect(log.map((line) => line.split(' ')[0] === 'extract' ? line.split(' ')[1]?.slice(-1) : line.split(' ')[0]))
    .toEqual(['--version', 'a', 'cluster-only', '--version', 'b', 'cluster-only'])
})

it('reconstruit en arrière-plan seulement une carte existante', async () => {
  initRemote()
  const map = create()
  await map.rebuildIfBuilt('a')
  expect(extractions()).toHaveLength(0)
  await map.build('a')
  await map.rebuildIfBuilt('a')
  expect(extractions()).toHaveLength(2)
  expect(readFileSync(log, 'utf8').split('\n').filter((line) => line.startsWith('extract')).at(-1)).toMatch(/nice=19/)
})

it('journalise sans lever l’échec d’une reconstruction en arrière-plan', async () => {
  initRemote()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const map = createKnowledgeMap({ bin: join(dir, 'absent'), root: join(dir, 'knowledge'), projectPath: async (id) => join(dir, id) })
  mkdirSync(join(dir, 'knowledge/a/graphify-out'), { recursive: true })
  writeFileSync(join(dir, 'knowledge/a/graphify-out/graph.json'), '{}')
  await expect(map.rebuildIfBuilt('a')).resolves.toBeUndefined()
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('graphify est introuvable'))
  warn.mockRestore()
})

it('ouvre la carte construite, ou demande de la construire', async () => {
  const map = create()
  const openPath = vi.fn(async () => '')
  await expect(map.open('a', openPath)).rejects.toThrow(/Construisez d’abord la carte/)
  await map.build('a')
  await map.open('a', openPath)
  expect(openPath).toHaveBeenCalledExactlyOnceWith(join(dir, 'knowledge/a/graphify-out/graph.html'))
  await expect(map.open('a', async () => 'pas de navigateur')).rejects.toThrow(/pas de navigateur/)
})

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, encoding: 'utf8' }).trim()

it('refuse une sortie qui pointe dans un dépôt par un lien symbolique', async () => {
  const repo = join(dir, 'a')
  git(repo, 'init', '-q')
  const root = join(dir, 'knowledge')
  symlinkSync(repo, root)
  const map = create()
  await expect(map.build('a')).rejects.toThrow(/hors du dépôt/)
  expect(extractions()).toEqual([])
  expect(existsSync(join(repo, 'a'))).toBe(false)
  expect(existsSync(join(repo, 'graphify-out'))).toBe(false)
  expect(git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe('')
})

function initRemote() {
  const remote = join(dir, 'b')
  const repo = join(dir, 'a')
  git(remote, 'init', '-q', '-b', 'stable')
  git(remote, 'commit', '-qm', 'Initial', '--allow-empty')
  git(dir, 'clone', '-q', remote, repo)
  return { remote, repo }
}

it('reconstruit depuis la branche par défaut distante avec un checkout local périmé', async () => {
  const { remote, repo } = initRemote()
  const map = create()
  await map.build('a')

  writeFileSync(join(remote, 'merged.ts'), 'export const merged = true')
  git(remote, 'add', 'merged.ts')
  git(remote, 'commit', '-qm', 'Merged')
  process.env['FAKE_GRAPHIFY_EXPECT_FILE'] = 'merged.ts'
  try {
    await map.rebuildIfBuilt('a')
    expect(readFileSync(join(dir, 'knowledge/a/graphify-out/graph.json'), 'utf8')).toContain('merged.ts')
  } finally {
    delete process.env['FAKE_GRAPHIFY_EXPECT_FILE']
  }
  expect(existsSync(join(repo, 'merged.ts'))).toBe(false)
  expect(git(repo, 'status', '--porcelain')).toBe('')
})
