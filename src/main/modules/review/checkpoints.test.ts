import { execFileSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isRestoring } from '../projects/worktree-busy'
import {
  checkpointDiff, createCheckpoint, hasUnsavedChanges, listCheckpoints, MAX_CHECKPOINTS,
  prepareCheckpointRestore, restoreCheckpoint, type RestoreOptions,
} from './checkpoints'

let dir: string
let repo: string
const session = randomUUID()
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString()
const write = (name: string, content: string) => writeFileSync(join(repo, name), content)
const read = (name: string) => readFileSync(join(repo, name), 'utf8')

async function restore(id: string, options: Omit<RestoreOptions, 'expectedTree'>) {
  const { expectedTree } = await prepareCheckpointRestore(repo, session, id)
  return restoreCheckpoint(repo, session, id, { ...options, expectedTree })
}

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
    write('a.txt', '3\n')
    const old = await createCheckpoint(repo, session)
    for (let i = 2; i <= MAX_CHECKPOINTS + 2; i++)
      git('update-ref', `refs/wu/checkpoints/${session}/${String(i).padStart(6, '0')}`, old!.sha)
    write('a.txt', `${MAX_CHECKPOINTS + 2}\n`)
    await createCheckpoint(repo, session)
    const points = await listCheckpoints(repo, session)
    expect(points).toHaveLength(MAX_CHECKPOINTS)
    expect(git('show', `${points[0]!.sha}:a.txt`)).toBe(`${MAX_CHECKPOINTS + 2}\n`)
    expect(points.at(-1)?.id).toBe('000004')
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

it('lance chaque commande git du module avec core.fsmonitor=false', async () => {
  const log = join(dir, 'git-calls.log')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const realGit = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$(printf '%s' "$*" | tr '\\n' ' ')" >> '${log}'\nexec '${realGit}' "$@"\n`, { mode: 0o755 })
  vi.stubEnv('PATH', `${bin}:${process.env['PATH']}`)
  write('a.txt', 'a\n')
  const point = await createCheckpoint(repo, session)
  write('a.txt', 'b\n')
  await createCheckpoint(repo, session)
  await listCheckpoints(repo, session)
  await hasUnsavedChanges(repo, session)
  await checkpointDiff(repo, session, point!.id)
  await restore(point!.id, { discardUnsaved: true })
  const calls = readFileSync(log, 'utf8').trim().split('\n')
  expect(calls.length).toBeGreaterThan(10)
  expect(calls.filter((call) => !call.includes('core.fsmonitor=false'))).toEqual([])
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
    const { files, patch, truncated } = await checkpointDiff(repo, session, point!.id)
    expect(files).toEqual([
      { status: 'deleted', path: 'apres.txt' },
      { status: 'modified', path: 'suivi.txt' },
    ])
    expect(patch).toContain('-v3')
    expect(patch).toContain('+v2')
    expect(truncated).toBe(false)
  })

  it('rend un aperçu borné et tous les fichiers quand le patch dépasse 16 Mio', async () => {
    const point = await createCheckpoint(repo, session)
    write('a.txt', 'x'.repeat(17 * 1024 * 1024) + '\n')
    write('suivi.txt', 'changé\n')

    const { files, patch, truncated } = await checkpointDiff(repo, session, point!.id)
    expect(files).toEqual([
      { status: 'deleted', path: 'a.txt' },
      { status: 'modified', path: 'suivi.txt' },
    ])
    expect(truncated).toBe(true)
    expect(patch).toContain('-xxxx')
    expect(patch).toHaveLength(200_000)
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

    await restore(point!.id, { discardUnsaved: false })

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
    await expect(restore(point!.id, { discardUnsaved: false })).rejects.toThrow(
      'changements non sauvés',
    )
    expect(read('suivi.txt')).toBe('non sauvé\n')
    await restore(point!.id, { discardUnsaved: true })
    expect(read('suivi.txt')).toBe('v2\n')
  })

  it('retire l’ancien nom d’un fichier renommé depuis le point, sans détection de renommage', async () => {
    write('avant.txt', 'contenu assez long pour être reconnu comme renommé\n'.repeat(5))
    const point = await createCheckpoint(repo, session)
    rmSync(join(repo, 'avant.txt'))
    write('apres.txt', 'contenu assez long pour être reconnu comme renommé\n'.repeat(5))
    await createCheckpoint(repo, session)
    await restore(point!.id, { discardUnsaved: false })
    expect(existsSync(join(repo, 'avant.txt'))).toBe(true)
    expect(existsSync(join(repo, 'apres.txt'))).toBe(false)
  })

  it('refuse d’écraser des fichiers ignorés qui gêneraient la restauration, sans rien écrire', async () => {
    write('.gitignore', '*.log\n')
    write('rapport', 'un fichier\n')
    write('autre.txt', 'v1\n')
    const point = await createCheckpoint(repo, session)
    rmSync(join(repo, 'rapport'))
    mkdirSync(join(repo, 'rapport'))
    write('rapport/notes.log', 'notes ignorées\n')
    write('autre.txt', 'v2\n')
    await createCheckpoint(repo, session) // l’instantané n'a aucune trace du dossier ignoré
    await expect(restore(point!.id, { discardUnsaved: true })).rejects.toThrow('ignorés')
    expect(read('rapport/notes.log')).toBe('notes ignorées\n')
    expect(read('autre.txt')).toBe('v2\n')
  })

  it('garde les fichiers ignorés sans conflit, comme node_modules', async () => {
    write('.gitignore', 'cache/\n')
    const point = await createCheckpoint(repo, session)
    mkdirSync(join(repo, 'cache'))
    write('cache/x', 'x\n')
    write('suivi.txt', 'v9\n')
    await createCheckpoint(repo, session)
    await restore(point!.id, { discardUnsaved: false })
    expect(read('cache/x')).toBe('x\n')
    expect(read('suivi.txt')).toBe('v1\n')
  })

  it('contrôle l’activité de l’agent une fois le verrou obtenu et bloque les lancements pendant la restauration', async () => {
    write('a.txt', 'a\n')
    const point = await createCheckpoint(repo, session)
    write('a.txt', 'b\n')
    await createCheckpoint(repo, session)
    const { expectedTree } = await prepareCheckpointRestore(repo, session, point!.id)
    const slow = createCheckpoint(repo, randomUUID()) // tient le verrou du dépôt
    const seen: boolean[] = []
    const assertIdle = () => { seen.push(isRestoring(repo)) }
    const restoring = restoreCheckpoint(repo, session, point!.id, { discardUnsaved: false, expectedTree, assertIdle })
    await Promise.resolve()
    expect(seen).toEqual([]) // pas avant l'obtention du verrou
    await slow
    await restoring
    expect(seen).toEqual([true]) // les lancements sont déjà refusés quand on contrôle
    expect(isRestoring(repo)).toBe(false)
  })

  it('n’écrit rien quand le contrôle d’activité refuse la restauration', async () => {
    write('a.txt', 'a\n')
    const point = await createCheckpoint(repo, session)
    write('a.txt', 'b\n')
    await createCheckpoint(repo, session)
    const assertIdle = () => { throw new Error('agent au travail') }
    await expect(
      restore(point!.id, { discardUnsaved: false, assertIdle }),
    ).rejects.toThrow('agent au travail')
    expect(read('a.txt')).toBe('b\n')
    expect(isRestoring(repo)).toBe(false)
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
    await restore(point!.id, { discardUnsaved: false })
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('à garder\n')
  })
})
