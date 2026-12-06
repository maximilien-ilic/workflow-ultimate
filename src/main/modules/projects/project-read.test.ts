import { appendFileSync, chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_READ_BYTES, readRegularBytes, rewriteRegular } from './project-read'

let dir: string
let root: string
const file = (name: string) => join(root, name)

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-read-')))
  root = join(dir, 'worktree')
  mkdirSync(join(root, 'docs'), { recursive: true })
  writeFileSync(file('docs/a.md'), 'avant\n')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const identityOf = async (path: string) => {
  const read = await readRegularBytes(root, path)
  if (typeof read === 'string') throw new Error(read)
  return read
}

describe('readRegularBytes', () => {
  it('rend les octets et l’identité du fichier lu', async () => {
    const read = await identityOf('docs/a.md')
    expect(read.bytes.toString()).toBe('avant\n')
    const info = statSync(file('docs/a.md'))
    expect(read.identity).toMatchObject({ dev: info.dev, ino: info.ino, size: 6, mtimeMs: info.mtimeMs })
    expect(read.identity.digest).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuse un fichier dont l’inode est partagé par un lien physique', async () => {
    linkSync(file('docs/a.md'), join(dir, 'dehors.md'))
    expect(await readRegularBytes(root, 'docs/a.md')).toBe('unreadable')
  })

  it('refuse un fichier trop gros', async () => {
    writeFileSync(file('docs/gros.md'), Buffer.alloc(MAX_READ_BYTES + 1, 97))
    expect(await readRegularBytes(root, 'docs/gros.md')).toBe('unreadable')
  })
})

describe('rewriteRegular', () => {
  it('remplace le contenu par un fichier temporaire renommé, avec le même mode, sans reste', async () => {
    chmodSync(file('docs/a.md'), 0o755)
    const { identity } = await identityOf('docs/a.md')
    expect(await rewriteRegular(root, 'docs/a.md', 'après\n', identity)).toBe(true)
    expect(readFileSync(file('docs/a.md'), 'utf8')).toBe('après\n')
    expect(statSync(file('docs/a.md')).mode & 0o777).toBe(0o755)
    expect(readdirSync(file('docs'))).toEqual(['a.md'])
  })

  it('ne touche pas un fichier remplacé entre la lecture et l’écriture', async () => {
    const { identity } = await identityOf('docs/a.md')
    // Le remplaçant existe avant le renommage : son inode ne peut pas être celui, libéré, du fichier lu.
    writeFileSync(file('docs/autre.md'), 'autre fichier\n')
    renameSync(file('docs/autre.md'), file('docs/a.md'))
    expect(await rewriteRegular(root, 'docs/a.md', 'après\n', identity)).toBe(false)
    expect(readFileSync(file('docs/a.md'), 'utf8')).toBe('autre fichier\n')
    expect(readdirSync(file('docs'))).toEqual(['a.md'])
  })

  it('refuse un fichier modifié en place avec la même taille et la même date', async () => {
    const { identity } = await identityOf('docs/a.md')
    const before = statSync(file('docs/a.md'))
    writeFileSync(file('docs/a.md'), 'APRES\n')
    utimesSync(file('docs/a.md'), before.atime, before.mtime)
    expect(await rewriteRegular(root, 'docs/a.md', 'réécrit\n', identity)).toBe(false)
    expect(readFileSync(file('docs/a.md'), 'utf8')).toBe('APRES\n')
    expect(readdirSync(file('docs'))).toEqual(['a.md'])
  })

  it('refuse un fichier dont seule la date de modification a changé', async () => {
    const { identity } = await identityOf('docs/a.md')
    utimesSync(file('docs/a.md'), new Date(0), new Date(1_000_000))
    expect(await rewriteRegular(root, 'docs/a.md', 'réécrit\n', identity)).toBe(false)
    expect(readFileSync(file('docs/a.md'), 'utf8')).toBe('avant\n')
  })

  it('refuse un fichier agrandi après la lecture', async () => {
    const { identity } = await identityOf('docs/a.md')
    appendFileSync(file('docs/a.md'), 'ajout\n')
    expect(await rewriteRegular(root, 'docs/a.md', 'réécrit\n', identity)).toBe(false)
    expect(readFileSync(file('docs/a.md'), 'utf8')).toBe('avant\najout\n')
  })

  it('ne modifie jamais l’inode partagé d’un lien physique créé après la lecture', async () => {
    const { identity } = await identityOf('docs/a.md')
    linkSync(file('docs/a.md'), join(dir, 'dehors.md'))
    expect(await rewriteRegular(root, 'docs/a.md', 'après\n', identity)).toBe(false)
    expect(readFileSync(join(dir, 'dehors.md'), 'utf8')).toBe('avant\n')
  })
})
