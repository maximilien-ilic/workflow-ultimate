import { execFileSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkpointDiff, createCheckpoint, listCheckpoints, MAX_CHECKPOINTS, restoreCheckpoint,
} from './checkpoints'

let dir: string
let repo: string
const session = randomUUID()
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString()
const write = (name: string, content: string) => writeFileSync(join(repo, name), content)
const read = (name: string) => readFileSync(join(repo, name), 'utf8')

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-checkpoints-')))
  repo = join(dir, 'app')
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  write('suivi.txt', 'v1\n')
  write('.gitignore', 'ignore.log\n')
  git('add', '.')
  git('commit', '-qm', 'base')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

describe('createCheckpoint', () => {
  it('enregistre fichiers suivis et non suivis dans refs/wu/checkpoints/<session>, sans les ignorés', async () => {
    write('suivi.txt', 'v2\n')
    write('nouveau.txt', 'neuf\n')
    write('ignore.log', 'bruit\n')
    const point = await createCheckpoint(repo, session)
    expect(point).not.toBeNull()
    expect(git('for-each-ref', '--format=%(refname)', `refs/wu/checkpoints/${session}`).trim()).toMatch(
      new RegExp(`^refs/wu/checkpoints/${session}/\\d+$`),
    )
    const files = git('ls-tree', '-r', '--name-only', point!.sha).trim().split('\n')
    expect(files).toEqual(['.gitignore', 'nouveau.txt', 'suivi.txt'])
    expect(git('show', `${point!.sha}:suivi.txt`)).toBe('v2\n')
  })

  it('ne touche ni la branche, ni l’index réel, ni le stash, ni le dossier de travail', async () => {
    write('suivi.txt', 'v2\n')
    git('add', 'suivi.txt')
    write('suivi.txt', 'v3\n')
    write('nouveau.txt', 'neuf\n')
    const snapshot = () => ({
      head: git('rev-parse', 'HEAD'),
      branch: git('symbolic-ref', 'HEAD'),
      index: readFileSync(join(repo, '.git/index')).toString('hex'),
      status: git('status', '--porcelain=v2'),
      stash: git('stash', 'list'),
      files: [read('suivi.txt'), read('nouveau.txt')],
    })
    snapshot() // `git status` rafraîchit l’index : on part d’un état stable
    const before = snapshot()
    await createCheckpoint(repo, session)
    expect(snapshot()).toEqual(before)
  })

  it('ne relance pas le point précédent quand rien n’a changé', async () => {
    write('a.txt', 'a\n')
    const first = await createCheckpoint(repo, session)
    expect(await createCheckpoint(repo, session)).toBeNull()
    write('a.txt', 'b\n')
    const second = await createCheckpoint(repo, session)
    expect(second?.sha).not.toBe(first?.sha)
    expect(await listCheckpoints(repo, session)).toHaveLength(2)
  })

  it('ne lance jamais le programme fsmonitor du dépôt', async () => {
    const marker = join(dir, 'fsmonitor-lance')
    const hook = join(dir, 'fsmonitor.sh')
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\nprintf '\\0'\n`, { mode: 0o755 })
    git('config', 'core.fsmonitor', hook)
    write('a.txt', 'a\n')
    const point = await createCheckpoint(repo, session)
    await listCheckpoints(repo, session)
    await checkpointDiff(repo, session, point!.id)
    expect(existsSync(marker)).toBe(false)
  })

  it('ne garde que les MAX_CHECKPOINTS plus récents', async () => {
    for (let i = 0; i <= MAX_CHECKPOINTS + 2; i++) {
      write('a.txt', `${i}\n`)
      await createCheckpoint(repo, session)
    }
    const points = await listCheckpoints(repo, session)
    expect(points).toHaveLength(MAX_CHECKPOINTS)
    expect(git('show', `${points[0]!.sha}:a.txt`)).toBe(`${MAX_CHECKPOINTS + 2}\n`)
    expect(git('show', `${points.at(-1)!.sha}:a.txt`)).toBe('3\n')
  })

  it('garde séparés les points de deux sessions', async () => {
    write('a.txt', 'a\n')
    await createCheckpoint(repo, session)
    expect(await listCheckpoints(repo, randomUUID())).toEqual([])
  })

  it('fonctionne dans un dépôt sans commit', async () => {
    const empty = join(dir, 'vide')
    mkdirSync(empty)
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: empty })
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null') // aucune identité configurée, comme sur le runner de CI
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    vi.stubEnv('HOME', dir)
    writeFileSync(join(empty, 'a.txt'), 'a\n')
    expect(await createCheckpoint(empty, session)).not.toBeNull()
  })
})

describe('listCheckpoints', () => {
  it('liste du plus récent au plus ancien', async () => {
    write('a.txt', '1\n')
    const first = await createCheckpoint(repo, session)
    write('a.txt', '2\n')
    const second = await createCheckpoint(repo, session)
    const points = await listCheckpoints(repo, session)
    expect(points.map(({ sha }) => sha)).toEqual([second!.sha, first!.sha])
    expect(points[0]!.createdAt).toBeGreaterThan(0)
  })
})

describe('checkpointDiff', () => {
  it('montre ce qui change entre le point et le dossier de travail', async () => {
    write('suivi.txt', 'v2\n')
    const point = await createCheckpoint(repo, session)
    write('suivi.txt', 'v3\n')
    write('apres.txt', 'après\n')
    const { files, patch } = await checkpointDiff(repo, session, point!.id)
    expect(files).toEqual([
      { status: 'deleted', path: 'apres.txt' },
      { status: 'modified', path: 'suivi.txt' },
    ])
    expect(patch).toContain('-v3')
    expect(patch).toContain('+v2')
  })

  it('refuse un identifiant qui n’est pas un point de la session', async () => {
    await expect(checkpointDiff(repo, session, '999')).rejects.toThrow('Point de reprise introuvable')
    await expect(checkpointDiff(repo, session, '../x')).rejects.toThrow('Point de reprise introuvable')
  })
})

describe('restoreCheckpoint', () => {
  it('remet fichiers modifiés, supprimés et ajoutés comme au point, sans toucher branche ni index', async () => {
    write('suivi.txt', 'v2\n')
    write('garde.txt', 'garde\n')
    const point = await createCheckpoint(repo, session)
    await createCheckpoint(repo, session)
    write('suivi.txt', 'v3\n')
    rmSync(join(repo, 'garde.txt'))
    mkdirSync(join(repo, 'sous'))
    write('sous/apres.txt', 'après\n')
    await createCheckpoint(repo, session) // tout est sauvé : aucune alerte
    const head = git('rev-parse', 'HEAD')
    const index = readFileSync(join(repo, '.git/index')).toString('hex')

    await restoreCheckpoint(repo, session, point!.id, { discardUnsaved: false })

    expect(read('suivi.txt')).toBe('v2\n')
    expect(read('garde.txt')).toBe('garde\n')
    expect(existsSync(join(repo, 'sous/apres.txt'))).toBe(false)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(git('symbolic-ref', 'HEAD').trim()).toBe('refs/heads/main')
    expect(readFileSync(join(repo, '.git/index')).toString('hex')).toBe(index)
    expect(git('stash', 'list')).toBe('')
  })

  it('refuse quand des changements non sauvés seraient perdus, sauf confirmation explicite', async () => {
    write('suivi.txt', 'v2\n')
    const point = await createCheckpoint(repo, session)
    write('suivi.txt', 'non sauvé\n')
    await expect(restoreCheckpoint(repo, session, point!.id, { discardUnsaved: false })).rejects.toThrow(
      'changements non sauvés',
    )
    expect(read('suivi.txt')).toBe('non sauvé\n')
    await restoreCheckpoint(repo, session, point!.id, { discardUnsaved: true })
    expect(read('suivi.txt')).toBe('v2\n')
  })

  it('n’écrit pas à travers un lien symbolique qui a remplacé un dossier', async () => {
    const outside = join(dir, 'dehors')
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.txt'), 'à garder\n')
    mkdirSync(join(repo, 'lien'))
    write('lien/secret.txt', 'dedans\n')
    const point = await createCheckpoint(repo, session)
    rmSync(join(repo, 'lien'), { recursive: true })
    symlinkSync(outside, join(repo, 'lien'))
    await createCheckpoint(repo, session)
    await restoreCheckpoint(repo, session, point!.id, { discardUnsaved: false })
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('à garder\n')
  })
})
