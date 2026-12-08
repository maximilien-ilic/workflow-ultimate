import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../shell/db'
import { migrations } from '../shell/migrations'
import { addChosenFolder, createProject, initProject, inspectFolder, validateProjectName } from './project-create'
import { listProjects } from './registry'

let dir: string
let db: DatabaseSync
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim()

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-create-')))
  db = openDatabase(join(dir, 'app.db'), migrations)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('validateProjectName', () => {
  it.each(['CV_Stage', 'mon projet', 'été-2026', 'app.v2'])('accepte « %s »', (name) => {
    expect(validateProjectName(name)).toBe(name)
  })

  it('retire les espaces autour du nom', () => {
    expect(validateProjectName('  app  ')).toBe('app')
  })

  it.each(['', '   ', '.', '..', '.caché', 'a/b', 'a\\b', 'a\0b', 'a\nb', 'x'.repeat(101), 'fin.', 'a:b', 'app\n', '\napp', '\tapp', 'app\r', 'a\u2028b'])(
    'refuse %j',
    (name) => {
      expect(() => validateProjectName(name)).toThrow(/nom/i)
    },
  )
})

describe('inspectFolder', () => {
  it('reconnaît la racine d’un dépôt', async () => {
    const repo = join(dir, 'app')
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    await expect(inspectFolder(repo)).resolves.toEqual({ kind: 'git', repoRoot: repo })
  })

  it('distingue un sous-dossier d’un vrai dépôt et donne la racine', async () => {
    const repo = join(dir, 'app')
    mkdirSync(join(repo, 'src'), { recursive: true })
    git(repo, 'init', '-q', '-b', 'main')
    await expect(inspectFolder(join(repo, 'src'))).resolves.toEqual({ kind: 'inside', repoRoot: repo })
  })

  it('reconnaît la racine d’un worktree lié comme un dépôt', async () => {
    const repo = join(dir, 'app')
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    git(repo, 'worktree', 'add', '-q', join(dir, 'app-feat'), '-b', 'feat')
    await expect(inspectFolder(join(dir, 'app-feat'))).resolves.toEqual({ kind: 'git', repoRoot: repo })
  })

  it('reconnaît un dossier ordinaire sans dépôt parent', async () => {
    const folder = join(dir, 'CV_Stage')
    mkdirSync(folder)
    await expect(inspectFolder(folder)).resolves.toEqual({ kind: 'plain', repoRoot: null })
  })

  it('reconnaît un dépôt nu', async () => {
    const bare = join(dir, 'nu.git')
    mkdirSync(bare)
    git(bare, 'init', '-q', '--bare')
    await expect(inspectFolder(bare)).resolves.toMatchObject({ kind: 'bare' })
  })

  it('signale le dépôt parent d’un dossier que git ne lit pas', async () => {
    const parent = join(dir, 'parent')
    mkdirSync(join(parent, '.git'), { recursive: true }) // .git factice : git ne le reconnaît pas
    const folder = join(parent, 'sous', 'dossier')
    mkdirSync(folder, { recursive: true })
    await expect(inspectFolder(folder)).resolves.toEqual({ kind: 'plain', repoRoot: parent })
  })

  it('refuse un dossier introuvable', async () => {
    await expect(inspectFolder(join(dir, 'absent'))).rejects.toThrow(/introuvable/)
  })
})

describe('initProject', () => {
  it('initialise git sur main, sans aucun commit, et ajoute le projet', async () => {
    const folder = join(dir, 'CV_Stage')
    mkdirSync(folder)
    writeFileSync(join(folder, 'cv.txt'), 'mon cv')

    const project = await initProject(db, folder, { allowNested: false })

    expect(project).toMatchObject({ path: folder, name: 'CV_Stage' })
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(() => git(folder, 'rev-parse', '--verify', 'HEAD')).toThrow()
    expect(git(folder, 'status', '--porcelain')).toBe('?? cv.txt')
    expect(readFileSync(join(folder, 'cv.txt'), 'utf8')).toBe('mon cv')
    expect(listProjects(db)).toHaveLength(1)
  })

  it('refuse un dossier déjà dépôt Git', async () => {
    const repo = join(dir, 'app')
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    await expect(initProject(db, repo, { allowNested: false })).rejects.toThrow(/déjà un dépôt/)
  })

  it('refuse un dépôt nu', async () => {
    const bare = join(dir, 'nu.git')
    mkdirSync(bare)
    git(bare, 'init', '-q', '--bare')
    await expect(initProject(db, bare, { allowNested: false })).rejects.toThrow(/nu/)
  })

  it('refuse un dossier introuvable', async () => {
    await expect(initProject(db, join(dir, 'absent'), { allowNested: false })).rejects.toThrow(/introuvable/)
  })

  it('refuse un dossier dans un dépôt parent sans accord, puis l’accepte avec', async () => {
    const parent = join(dir, 'parent')
    mkdirSync(join(parent, '.git'), { recursive: true })
    const folder = join(parent, 'sous')
    mkdirSync(folder)

    await expect(initProject(db, folder, { allowNested: false })).rejects.toThrow(/dépôt parent/)
    expect(existsSync(join(folder, '.git'))).toBe(false)

    await initProject(db, folder, { allowNested: true })
    expect(existsSync(join(folder, '.git'))).toBe(true)
  })

  it('initialise un sous-dossier d’un vrai dépôt seulement avec accord', async () => {
    const repo = join(dir, 'app')
    const folder = join(repo, 'src')
    mkdirSync(folder, { recursive: true })
    git(repo, 'init', '-q', '-b', 'main')

    await expect(initProject(db, folder, { allowNested: false })).rejects.toThrow(/dépôt parent/)
    expect(existsSync(join(folder, '.git'))).toBe(false)

    const project = await initProject(db, folder, { allowNested: true })
    expect(project.path).toBe(folder)
    expect(git(folder, 'rev-parse', '--show-toplevel')).toBe(folder)
  })

  it('refuse un lien symbolique et n’y écrit rien', async () => {
    const real = join(dir, 'reel')
    mkdirSync(real)
    symlinkSync(real, join(dir, 'lien'))
    await expect(initProject(db, join(dir, 'lien'), { allowNested: false })).rejects.toThrow(/lien symbolique/)
    expect(existsSync(join(real, '.git'))).toBe(false)
  })

  it.each(['/', '/.', '//'])('refuse un lien symbolique écrit avec « %s » en fin de chemin', async (suffix) => {
    const real = join(dir, 'reel')
    mkdirSync(real)
    symlinkSync(real, join(dir, 'lien'))
    await expect(initProject(db, `${join(dir, 'lien')}${suffix}`, { allowNested: false }))
      .rejects.toThrow(/lien symbolique/)
    await expect(initProject(db, join(dir, 'lien', '..', 'lien'), { allowNested: false })).rejects.toThrow(/lien symbolique/)
    expect(existsSync(join(real, '.git'))).toBe(false)
  })

  it.each(['dossier vide', 'fichier'])('refuse une entrée .git que git ne reconnaît pas (%s)', async (kind) => {
    const folder = join(dir, 'app')
    mkdirSync(folder)
    if (kind === 'fichier') writeFileSync(join(folder, '.git'), 'gitdir: /absent')
    else mkdirSync(join(folder, '.git'))
    await expect(initProject(db, folder, { allowNested: true })).rejects.toThrow(/\.git/)
    expect(listProjects(db)).toHaveLength(0)
  })

  it('ignore les variables GIT_* héritées', async () => {
    const folder = join(dir, 'app')
    mkdirSync(folder)
    const outside = join(dir, 'autre')
    mkdirSync(outside)
    const previous = process.env.GIT_DIR
    process.env.GIT_DIR = join(outside, '.git')
    try {
      await initProject(db, folder, { allowNested: false })
    } finally {
      if (previous === undefined) delete process.env.GIT_DIR
      else process.env.GIT_DIR = previous
    }
    expect(existsSync(join(folder, '.git'))).toBe(true)
    expect(existsSync(join(outside, '.git'))).toBe(false)
  })
})

describe('createProject', () => {
  const request = (overrides: Partial<Parameters<typeof createProject>[1]> = {}) => ({
    parent: join(dir, 'projects'),
    name: 'nouveau',
    template: false,
    allowNested: false,
    ...overrides,
  })

  async function createWithFakeGit(script: string): Promise<void> {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nset -e\n${script}\n`, { mode: 0o755 })
    const previous = process.env.PATH
    process.env.PATH = `${bin}:${previous}`
    try {
      await createProject(db, request())
    } finally {
      process.env.PATH = previous
    }
  }

  it('crée le dossier et le parent absent, initialise main et ajoute le projet', async () => {
    const project = await createProject(db, request())
    const folder = join(dir, 'projects', 'nouveau')
    expect(project).toMatchObject({ path: folder, name: 'nouveau' })
    expect(git(folder, 'symbolic-ref', '--short', 'HEAD')).toBe('main')
    expect(() => git(folder, 'rev-parse', '--verify', 'HEAD')).toThrow()
    expect(git(folder, 'status', '--porcelain')).toBe('')
    expect(readdirSync(join(dir, 'projects'))).toEqual(['nouveau'])
  })

  it('écrit le gabarit minimal sans le commiter', async () => {
    const project = await createProject(db, request({ template: true }))
    expect(readFileSync(join(project.path, 'CLAUDE.md'), 'utf8')).toContain('@AGENTS.md')
    expect(readFileSync(join(project.path, 'AGENTS.md'), 'utf8')).toContain('nouveau')
    expect(existsSync(join(project.path, 'docs/SPEC.md'))).toBe(true)
    expect(() => git(project.path, 'rev-parse', '--verify', 'HEAD')).toThrow()
    expect(git(project.path, 'status', '--porcelain', '-uall')).toContain('?? AGENTS.md')
  })

  it('refuse un dossier qui existe déjà et n’y touche pas', async () => {
    const folder = join(dir, 'projects', 'nouveau')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'AGENTS.md'), 'à moi')

    await expect(createProject(db, request({ template: true }))).rejects.toThrow(/existe déjà/)

    expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toBe('à moi')
    expect(existsSync(join(folder, '.git'))).toBe(false)
    expect(listProjects(db)).toHaveLength(0)
  })

  it('refuse un nom invalide avant de créer quoi que ce soit', async () => {
    await expect(createProject(db, request({ name: '../evasion' }))).rejects.toThrow(/nom/i)
    expect(existsSync(join(dir, 'projects'))).toBe(false)
  })

  it('refuse un parent qui est un fichier', async () => {
    writeFileSync(join(dir, 'projects'), 'fichier')
    await expect(createProject(db, request())).rejects.toThrow(/dossier/)
  })

  it('refuse un parent situé dans un dépôt sans accord, puis crée avec', async () => {
    const outer = join(dir, 'outer')
    mkdirSync(outer)
    git(outer, 'init', '-q', '-b', 'main')

    await expect(createProject(db, request({ parent: outer }))).rejects.toThrow(/dépôt parent/)
    expect(existsSync(join(outer, 'nouveau'))).toBe(false)

    const project = await createProject(db, request({ parent: outer, allowNested: true }))
    expect(project.path).toBe(join(outer, 'nouveau'))
    expect(git(project.path, 'rev-parse', '--show-toplevel')).toBe(project.path)
  })

  it('refuse un dossier parent qui est un lien symbolique', async () => {
    const real = join(dir, 'reel')
    mkdirSync(real)
    symlinkSync(real, join(dir, 'projects'))
    await expect(createProject(db, request())).rejects.toThrow(/lien symbolique/)
    expect(existsSync(join(real, 'nouveau'))).toBe(false)
  })

  it('refuse un parent lien symbolique écrit avec une barre finale ou « .. »', async () => {
    const real = join(dir, 'reel')
    mkdirSync(real)
    symlinkSync(real, join(dir, 'projects'))
    await expect(createProject(db, request({ parent: `${join(dir, 'projects')}/` }))).rejects.toThrow(/lien symbolique/)
    await expect(createProject(db, request({ parent: join(dir, 'projects', '..', 'projects') }))).rejects.toThrow(/lien symbolique/)
    expect(existsSync(join(real, 'nouveau'))).toBe(false)
  })

  it('retire les artefacts de Git et permet de réessayer si git init échoue', async () => {
    await expect(createWithFakeGit('mkdir "$2/.git"\nexit 1')).rejects.toThrow()
    expect(readdirSync(request().parent)).toEqual([])
    await expect(createProject(db, request())).resolves.toMatchObject({ name: 'nouveau' })
  })

  it('conserve un fichier ajouté à la destination pendant un git init qui échoue', async () => {
    await expect(createWithFakeGit(`
folder="\${0%/*}/../projects/nouveau"
mkdir -p "$folder"
printf 'à moi' > "$folder/note.txt"
echo 'git init a échoué' >&2
exit 1
`)).rejects.toThrow('git init a échoué')

    expect(readFileSync(join(dir, 'projects', 'nouveau', 'note.txt'), 'utf8')).toBe('à moi')
    expect(readdirSync(join(dir, 'projects'))).toEqual(['nouveau'])
    expect(listProjects(db)).toHaveLength(0)
  })

  it('refuse un dossier vide créé à la destination pendant la préparation', async () => {
    await expect(createWithFakeGit(`
mkdir "$2/.git"
mkdir -p "\${0%/*}/../projects/nouveau"
`)).rejects.toThrow(/existe déjà/)

    expect(readdirSync(join(dir, 'projects'))).toEqual(['nouveau'])
    expect(readdirSync(join(dir, 'projects', 'nouveau'))).toEqual([])
    expect(listProjects(db)).toHaveLength(0)
  })

  it('signale le dossier temporaire restant et la cause initiale si le nettoyage échoue', async () => {
    const error = await createWithFakeGit(`
mkdir "$2/.git"
touch "$2/.git/HEAD"
chmod 000 "$2/.git"
echo 'git init a échoué' >&2
exit 1
`).catch((error: unknown) => error)
    const parent = request().parent
    const remaining = readdirSync(parent)
    for (const entry of remaining) chmodSync(join(parent, entry, 'nouveau', '.git'), 0o700)

    expect(remaining).toHaveLength(1)
    expect(error).toHaveProperty('message', expect.stringContaining('git init a échoué'))
    expect(error).toHaveProperty('message', expect.stringContaining(`Le dossier temporaire ${join(parent, remaining[0]!)}`))
    expect(error).toHaveProperty('cause', expect.any(Error))
    expect(listProjects(db)).toHaveLength(0)
  })
})

describe('addChosenFolder', () => {
  it('ajoute la racine d’un dépôt', async () => {
    const repo = join(dir, 'app')
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    await expect(addChosenFolder(db, repo)).resolves.toMatchObject({ path: repo })
  })

  it('refuse un sous-dossier au lieu d’ajouter silencieusement le dépôt parent', async () => {
    const repo = join(dir, 'app')
    mkdirSync(join(repo, 'src'), { recursive: true })
    git(repo, 'init', '-q', '-b', 'main')
    await expect(addChosenFolder(db, join(repo, 'src'))).rejects.toThrow(/dépôt parent/)
    expect(listProjects(db)).toHaveLength(0)
  })
})

describe('appels Git', () => {
  it('passent tous par -c core.fsmonitor=false', async () => {
    const bin = join(dir, 'bin')
    const log = join(dir, 'git.log')
    mkdirSync(bin)
    const real = execFileSync('which', ['git']).toString().trim()
    writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$@" >> '${log}'\nexec ${real} "$@"\n`, { mode: 0o755 })
    const previous = process.env.PATH
    process.env.PATH = `${bin}:${previous}`
    try {
      const folder = join(dir, 'existant')
      mkdirSync(folder)
      await initProject(db, folder, { allowNested: false })
      await createProject(db, { parent: join(dir, 'p'), name: 'neuf', template: true, allowNested: false })
      await inspectFolder(folder)
      await addChosenFolder(db, folder)
    } finally {
      process.env.PATH = previous
    }
    const calls = readFileSync(log, 'utf8').trim().split('\n')
    expect(calls.length).toBeGreaterThan(4)
    for (const call of calls) expect(call).toContain('-c core.fsmonitor=false')
  })
})

describe('échec de l’inscription après l’écriture du dépôt', () => {
  const breakRegistry = () => db.exec('ALTER TABLE projects RENAME TO projects_off')
  const fixRegistry = () => db.exec('ALTER TABLE projects_off RENAME TO projects')

  it('initProject indique où reprendre, puis « Ajouter un dépôt… » inscrit le dossier', async () => {
    const folder = join(dir, 'a-initialiser')
    mkdirSync(folder)
    writeFileSync(join(folder, 'notes.txt'), 'à garder')
    breakRegistry()
    await expect(initProject(db, folder, { allowNested: false })).rejects.toThrow(/Git est déjà initialisé dans .*a-initialiser.*Ajouter un dépôt/s)
    fixRegistry()
    await addChosenFolder(db, folder)
    expect(listProjects(db)).toHaveLength(1)
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('à garder')
  })

  it('createProject avec gabarit indique où reprendre, garde les fichiers et ne se réutilise pas', async () => {
    const request = { parent: dir, name: 'nouveau', template: true, allowNested: false }
    breakRegistry()
    await expect(createProject(db, request)).rejects.toThrow(/Git est déjà initialisé dans .*nouveau.*Ajouter un dépôt/s)
    fixRegistry()
    const files = readdirSync(join(dir, 'nouveau')).sort()
    expect(files.length).toBeGreaterThan(1)
    await expect(createProject(db, request)).rejects.toThrow(/existe déjà/)
    await addChosenFolder(db, join(dir, 'nouveau'))
    expect(listProjects(db)).toHaveLength(1)
    expect(readdirSync(join(dir, 'nouveau')).sort()).toEqual(files)
  })
})
