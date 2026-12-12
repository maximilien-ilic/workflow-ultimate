import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readWorktreeFile, writeWorktreeFile } from './worktree-files'

// Fait grossir ce fichier juste après le fstat du descripteur, comme le ferait un autre programme.
const growth = vi.hoisted(() => ({ path: '', failWrite: false, afterSync: undefined as (() => void) | undefined }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const open: typeof actual.open = async (...args) => {
    const handle = await actual.open(...args)
    const stat = handle.stat.bind(handle)
    const writeFile = handle.writeFile.bind(handle)
    const sync = handle.sync.bind(handle)
    // Simule un autre programme qui agit juste après la préparation du temporaire.
    handle.sync = async () => {
      await sync()
      growth.afterSync?.()
    }
    handle.writeFile = (async (...args: Parameters<typeof handle.writeFile>) => {
      if (growth.failWrite && String(args[0]).includes('nouveau')) {
        await writeFile('nouveau')
        throw new Error('ENOSPC')
      }
      return writeFile(...args)
    }) as typeof handle.writeFile
    handle.stat = (async () => {
      const info = await stat()
      if (growth.path && info.isFile()) appendFileSync(growth.path, 'x'.repeat(2 * 1024 * 1024))
      return info
    }) as typeof handle.stat
    return handle
  }
  return { ...actual, open }
})

const sha256 = (content: string) => createHash('sha256').update(content).digest('hex')

let repo: string
beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'wu-worktree-files-')))
  mkdirSync(join(repo, 'src'))
  writeFileSync(join(repo, 'src', 'a.ts'), 'const a = 1\n')
})
afterEach(() => {
  growth.path = ''
  growth.failWrite = false
  growth.afterSync = undefined
  rmSync(repo, { recursive: true, force: true })
})

it('lit un fichier texte du worktree', async () => {
  expect(await readWorktreeFile(repo, 'src/a.ts')).toEqual({ binary: false, content: 'const a = 1\n', fingerprint: sha256('const a = 1\n') })
})

it('signale un fichier binaire sans son contenu', async () => {
  writeFileSync(join(repo, 'img.bin'), Buffer.from([1, 0, 2]))
  expect(await readWorktreeFile(repo, 'img.bin')).toMatchObject({ binary: true, content: '' })
})

it('refuse les octets UTF-8 invalides sans les modifier', async () => {
  const path = join(repo, 'src', 'a.ts')
  const bytes = Buffer.from([0x61, 0x80, 0x62])
  writeFileSync(path, bytes)
  const read = await readWorktreeFile(repo, 'src/a.ts')
  expect(read).toMatchObject({ binary: true, content: '' })
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'edited', read.fingerprint)).rejects.toThrow()
  expect(readFileSync(path)).toEqual(bytes)
})

it('refuse un NUL après le bloc échantillonné sans modifier les octets', async () => {
  const path = join(repo, 'src', 'a.ts')
  const bytes = Buffer.concat([Buffer.alloc(8000, 0x61), Buffer.from([0, 0x62])])
  writeFileSync(path, bytes)
  const read = await readWorktreeFile(repo, 'src/a.ts')
  expect(read).toMatchObject({ binary: true, content: '' })
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'edited', read.fingerprint)).rejects.toThrow()
  expect(readFileSync(path)).toEqual(bytes)
})

it('lit et enregistre UTF-8 accentué', async () => {
  const path = join(repo, 'src', 'a.ts')
  const initial = 'café\n'
  writeFileSync(path, initial)
  const read = await readWorktreeFile(repo, 'src/a.ts')
  expect(read).toMatchObject({ binary: false, content: initial })
  await writeWorktreeFile(repo, 'src/a.ts', 'été\n', read.fingerprint)
  expect(readFileSync(path)).toEqual(Buffer.from('été\n'))
})

it('conserve le BOM UTF-8 après lecture et enregistrement', async () => {
  const path = join(repo, 'src', 'a.ts')
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('café\n')])
  writeFileSync(path, bytes)
  const read = await readWorktreeFile(repo, 'src/a.ts')
  await writeWorktreeFile(repo, 'src/a.ts', read.content, read.fingerprint)
  expect(readFileSync(path)).toEqual(bytes)
})

it('refuse un chemin hors du worktree, dans .git ou un lien symbolique', async () => {
  symlinkSync('/etc/hostname', join(repo, 'lien'))
  await expect(readWorktreeFile(repo, '../x')).rejects.toThrow('hors du worktree')
  await expect(readWorktreeFile(repo, '.git/config')).rejects.toThrow('hors du worktree')
  await expect(readWorktreeFile(repo, 'lien')).rejects.toThrow()
  await expect(writeWorktreeFile(repo, 'lien', 'x', sha256('x'))).rejects.toThrow()
})

it('écrit un fichier existant et ne crée pas de fichier', async () => {
  const { fingerprint } = await writeWorktreeFile(repo, 'src/a.ts', 'const a = 2\n', sha256('const a = 1\n'))
  expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe('const a = 2\n')
  await expect(writeWorktreeFile(repo, 'src/neuf.ts', 'x', fingerprint)).rejects.toThrow()
})

it('préserve le fichier et son mode si une écriture temporaire échoue', async () => {
  const path = join(repo, 'src', 'a.ts')
  writeFileSync(path, 'original')
  chmodSync(path, 0o755)
  const mode = (await import('node:fs')).statSync(path).mode & 0o777
  growth.failWrite = true
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'nouveau contenu', sha256('original'))).rejects.toThrow('ENOSPC')
  expect(readFileSync(path, 'utf8')).toBe('original')
  expect((await import('node:fs')).statSync(path).mode & 0o777).toBe(mode)
  expect((await import('node:fs')).readdirSync(join(repo, 'src'))).toEqual(['a.ts'])
})

it('préserve le mode et renvoie l’empreinte des octets enregistrés', async () => {
  const path = join(repo, 'src', 'a.ts')
  const content = 'nouveau contenu\n'
  chmodSync(path, 0o755)
  const mode = (await import('node:fs')).statSync(path).mode & 0o777
  const result = await writeWorktreeFile(repo, 'src/a.ts', content, sha256('const a = 1\n'))
  expect(result.fingerprint).toBe(sha256(content))
  expect((await import('node:fs')).statSync(path).mode & 0o777).toBe(mode)
})

it('refuse d’enregistrer un fichier en lecture seule, sans le toucher', async () => {
  const path = join(repo, 'src', 'a.ts')
  chmodSync(path, 0o444)
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'const a = 2\n', sha256('const a = 1\n'))).rejects.toThrow('lecture seule')
  expect(readFileSync(path, 'utf8')).toBe('const a = 1\n')
  expect((await import('node:fs')).statSync(path).mode & 0o777).toBe(0o444)
  expect(readdirSync(join(repo, 'src'))).toEqual(['a.ts'])
})

it('refuse un contenu trop gros', async () => {
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'x'.repeat(2 * 1024 * 1024 + 1), sha256('const a = 1\n'))).rejects.toThrow('trop gros')
})

it('refuse un dossier parent qui est un lien symbolique, sans toucher sa cible', async () => {
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'wu-outside-')))
  try {
    writeFileSync(join(outside, 'secret'), 'intact')
    symlinkSync(outside, join(repo, 'dossier'))
    await expect(readWorktreeFile(repo, 'dossier/secret')).rejects.toThrow('hors du worktree')
    await expect(writeWorktreeFile(repo, 'dossier/secret', 'x', sha256('intact'))).rejects.toThrow('hors du worktree')
    expect(readFileSync(join(outside, 'secret'), 'utf8')).toBe('intact')
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})

it('refuse d’écraser un fichier devenu trop gros sur le disque', async () => {
  const grown = 'x'.repeat(2 * 1024 * 1024 + 1)
  writeFileSync(join(repo, 'src', 'a.ts'), grown)
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'court', sha256('const a = 1\n'))).rejects.toThrow('trop gros')
  expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe(grown)
})

it('refuse d’enregistrer un fichier modifié depuis sa lecture, sans le toucher', async () => {
  const { fingerprint } = await readWorktreeFile(repo, 'src/a.ts')
  writeFileSync(join(repo, 'src', 'a.ts'), 'const a = 9 // écrit ailleurs\n')
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'const a = 2\n', fingerprint))
    .rejects.toThrow('Le fichier a changé sur le disque')
  expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe('const a = 9 // écrit ailleurs\n')
})

it('enregistre deux fois de suite avec l’empreinte rendue, y compris quand le contenu raccourcit', async () => {
  const read = await readWorktreeFile(repo, 'src/a.ts')
  const first = await writeWorktreeFile(repo, 'src/a.ts', 'a\n', read.fingerprint)
  await writeWorktreeFile(repo, 'src/a.ts', 'bb\n', first.fingerprint)
  expect(readFileSync(join(repo, 'src', 'a.ts'), 'utf8')).toBe('bb\n')
})

it('refuse un fichier qui dépasse la limite après le fstat, à la lecture comme avant l’écriture', async () => {
  growth.path = join(repo, 'src', 'a.ts')
  await expect(readWorktreeFile(repo, 'src/a.ts')).rejects.toThrow('trop gros')
  writeFileSync(growth.path, 'const a = 1\n')
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'court', sha256('const a = 1\n'))).rejects.toThrow('trop gros')
  expect(readFileSync(growth.path, 'utf8').startsWith('const a = 1\nxxx')).toBe(true)
})

it('signale un conflit et préserve une modification externe faite pendant la sauvegarde', async () => {
  const path = join(repo, 'src', 'a.ts')
  growth.afterSync = () => writeFileSync(path, 'const a = 9 // écrit ailleurs\n')
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'const a = 2\n', sha256('const a = 1\n')))
    .rejects.toThrow('Le fichier a changé sur le disque')
  expect(readFileSync(path, 'utf8')).toBe('const a = 9 // écrit ailleurs\n')
  expect(readdirSync(join(repo, 'src'))).toEqual(['a.ts'])
})

it('ne recrée pas un fichier supprimé pendant la sauvegarde', async () => {
  const path = join(repo, 'src', 'a.ts')
  growth.afterSync = () => rmSync(path)
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'const a = 2\n', sha256('const a = 1\n')))
    .rejects.toThrow('Le fichier a changé sur le disque')
  expect(existsSync(path)).toBe(false)
  expect(readdirSync(join(repo, 'src'))).toEqual([])
})

it('enregistre normalement après un refus pour modification externe', async () => {
  const path = join(repo, 'src', 'a.ts')
  growth.afterSync = () => writeFileSync(path, 'externe\n')
  await expect(writeWorktreeFile(repo, 'src/a.ts', 'a\n', sha256('const a = 1\n'))).rejects.toThrow()
  growth.afterSync = undefined
  await writeWorktreeFile(repo, 'src/a.ts', 'b\n', sha256('externe\n'))
  expect(readFileSync(path, 'utf8')).toBe('b\n')
  expect(readdirSync(join(repo, 'src'))).toEqual(['a.ts'])
})

it('enregistre un fichier dont le nom fait 255 octets et ne laisse aucun temporaire', async () => {
  const name = `${'a'.repeat(252)}.ts`
  writeFileSync(join(repo, 'src', name), 'avant')
  const result = await writeWorktreeFile(repo, `src/${name}`, 'après', sha256('avant'))
  expect(readFileSync(join(repo, 'src', name), 'utf8')).toBe('après')
  expect(result.fingerprint).toBe(sha256('après'))
  expect(readdirSync(join(repo, 'src')).filter((entry) => entry !== 'a.ts')).toEqual([name])
})
