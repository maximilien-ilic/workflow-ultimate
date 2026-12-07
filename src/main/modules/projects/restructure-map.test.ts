import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MigrationRow } from '../../../shared/ipc'
import { checkRows, parseMigrationMap, rewriteReferences } from './restructure-map'

const row = (overrides: Partial<MigrationRow> = {}): MigrationRow =>
  ({ oldPath: 'notes/a.md', newPath: 'docs/a.md', role: 'product', referrers: [], ...overrides })
const fenced = (value: unknown) => `Voici la carte :\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\nFin.`

describe('parseMigrationMap', () => {
  it.each([
    ['du JSON nu', JSON.stringify([row()])],
    ['un bloc de code entouré de texte', fenced([row()])],
    ['un objet { migration }', JSON.stringify({ migration: [row()] })],
  ])('accepte %s', (_, output) => expect(parseMigrationMap(output)).toEqual([row()]))

  it.each([
    ['du texte sans JSON', 'Je ne peux pas.'],
    ['du JSON cassé', '[{"oldPath": '],
    ['une liste vide', '[]'],
    ['un rôle inconnu', JSON.stringify([row({ role: 'autre' as never })])],
    ['un champ en trop', JSON.stringify([{ ...row(), extra: 1 }])],
    ['un chemin absolu', JSON.stringify([row({ newPath: '/etc/passwd' })])],
    ['un chemin qui sort du dépôt', JSON.stringify([row({ newPath: '../dehors/a.md' })])],
    ['un chemin dans .git', JSON.stringify([row({ newPath: 'sub/.git/config' })])],
    ['un chemin avec un segment vide', JSON.stringify([row({ newPath: 'docs//a.md' })])],
    ['un ancien chemin égal au nouveau', JSON.stringify([row({ newPath: 'notes/a.md' })])],
  ])('refuse %s avec un message clair', (_, output) => {
    expect(() => parseMigrationMap(output)).toThrow(/^Carte de migration invalide/)
  })

  it('range une ligne « dead » dans _archive/ au lieu de la supprimer', () => {
    expect(parseMigrationMap(JSON.stringify([row({ role: 'dead', newPath: 'poubelle/a.md' })]))[0]).toMatchObject({
      newPath: '_archive/notes/a.md',
    })
    expect(parseMigrationMap(JSON.stringify([row({ role: 'dead', newPath: '_archive/x.md' })]))[0]?.newPath).toBe('_archive/x.md')
  })
})

describe('rewriteReferences', () => {
  const moves = [row({ oldPath: 'docs/guide.md', newPath: 'docs/guides/usage.md' })]

  it('remplace le chemin depuis la racine et le lien explicite du même dossier', () => {
    const text = 'voir docs/guide.md et [lien](./guide.md) et [nu](guide.md)\n'
    expect(rewriteReferences(text, 'docs/index.md', 'docs/index.md', moves))
      .toBe('voir docs/guides/usage.md et [lien](./guides/usage.md) et [nu](guide.md)\n')
  })

  it('suit un lien relatif quand le référent est dans un autre dossier', () => {
    const text = '[lien](../docs/guide.md) puis `docs/guide.md`'
    expect(rewriteReferences(text, 'src/lisezmoi.md', 'src/lisezmoi.md', moves))
      .toBe('[lien](../docs/guides/usage.md) puis `docs/guides/usage.md`')
  })

  it('recalcule le lien d’un référent qui est lui-même déplacé', () => {
    const both = [...moves, row({ oldPath: 'docs/index.md', newPath: 'site/index.md' })]
    expect(rewriteReferences('[g](./guide.md)', 'docs/index.md', 'site/index.md', both)).toBe('[g](../docs/guides/usage.md)')
  })

  it('suit un lien ./ vers un sous-dossier, avec ou sans préfixe, avec ancre', () => {
    const up = [row({ oldPath: 'docs/guides/usage.md', newPath: 'docs/usage.md' })]
    const text = '[a](./guides/usage.md) [b](guides/usage.md) [c](./guides/usage.md#début) `docs/guides/usage.md`'
    expect(rewriteReferences(text, 'docs/index.md', 'docs/index.md', up))
      .toBe('[a](./usage.md) [b](usage.md) [c](./usage.md#début) `docs/usage.md`')
  })

  it('suit un lien ./ depuis ou vers un dossier masqué, sans le prendre pour un préfixe ../', () => {
    const out = [row({ oldPath: 'docs/.guides/usage.md', newPath: 'docs/usage.md' })]
    expect(rewriteReferences('[a](./.guides/usage.md#début) [b](.guides/usage.md)', 'docs/index.md', 'docs/index.md', out))
      .toBe('[a](./usage.md#début) [b](usage.md)')
    const into = [row({ oldPath: 'docs/usage.md', newPath: 'docs/.guides/usage.md' })]
    expect(rewriteReferences('[a](./usage.md#début)', 'docs/index.md', 'docs/index.md', into)).toBe('[a](./.guides/usage.md#début)')
  })

  it('suit un lien ./ qui descend dans un sous-dossier et un lien ./ vers un dossier voisin', () => {
    const down = [row({ oldPath: 'docs/guide.md', newPath: 'docs/guides/usage.md' }), row({ oldPath: 'docs/a/x.md', newPath: 'docs/b/x.md' })]
    expect(rewriteReferences('[g](./guide.md#a) [x](./a/x.md)', 'docs/index.md', 'docs/index.md', down))
      .toBe('[g](./guides/usage.md#a) [x](./b/x.md)')
  })

  it('suit un lien ./ d’un référent déplacé en même temps que sa cible', () => {
    const both = [row({ oldPath: 'docs/guides/usage.md', newPath: 'docs/usage.md' }), row({ oldPath: 'docs/index.md', newPath: 'site/index.md' })]
    expect(rewriteReferences('[g](./guides/usage.md)', 'docs/index.md', 'site/index.md', both)).toBe('[g](../docs/usage.md)')
  })

  it('ne touche ni un nom plus long ni un nom collé à un autre chemin', () => {
    const text = 'docs/guide.md.bak mon-docs/guide.md docs/guide.mdx x/docs/guide.md'
    expect(rewriteReferences(text, 'a.md', 'a.md', moves)).toBe(text)
  })

  it('traite les caractères spéciaux d’un chemin comme du texte', () => {
    const special = [row({ oldPath: 'a+b (1)/c.md', newPath: 'z/c.md' })]
    expect(rewriteReferences('voir a+b (1)/c.md.', 'r.md', 'r.md', special)).toBe('voir z/c.md.')
  })
})

describe('checkRows', () => {
  let dir: string
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: dir }).toString().trim()
  const write = (path: string, content = 'x\n') => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  const check = async (...rows: MigrationRow[]) => {
    git('add', '-A')
    git('commit', '-qm', 'base', '--allow-empty')
    return checkRows(dir, git('rev-parse', 'HEAD'), rows)
  }

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-map-')))
    git('init', '-qb', 'main')
    git('config', 'user.name', 't')
    git('config', 'user.email', 't@t')
    write('notes/a.md')
    write('README.md', 'voir notes/a.md\n')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('accepte une carte cohérente', async () => {
    await expect(check(row({ referrers: ['README.md'] }))).resolves.toBeUndefined()
  })

  it('lit les référents dans la révision de base, pas dans le dossier de travail', async () => {
    git('add', '-A')
    git('commit', '-qm', 'base')
    write('nouveau.md', 'pas encore commité\n')
    await expect(checkRows(dir, git('rev-parse', 'HEAD'), [row({ referrers: ['nouveau.md'] })])).rejects.toThrow(/nouveau\.md/)
  })

  it('refuse un référent binaire', async () => {
    write('image.dat', 'a\0b')
    await expect(check(row({ referrers: ['image.dat'] }))).rejects.toThrow(/image\.dat/)
  })

  it('refuse un ancien chemin absent de la base', async () => {
    await expect(check(row({ oldPath: 'notes/absent.md' }))).rejects.toThrow(/notes\/absent\.md.*absent/)
  })

  it('refuse un lien symbolique, même vers un fichier du dépôt', async () => {
    symlinkSync('a.md', join(dir, 'notes/lien.md'))
    await expect(check(row({ oldPath: 'notes/lien.md' }))).rejects.toThrow(/lien\.md.*fichier ordinaire/)
  })

  it('refuse un chemin qui passe par un dossier lien symbolique', async () => {
    symlinkSync('notes', join(dir, 'raccourci'))
    await expect(check(row({ oldPath: 'raccourci/a.md' }))).rejects.toThrow(/raccourci\/a\.md/)
  })

  it('refuse un référent qui est un lien symbolique ou absent', async () => {
    symlinkSync('README.md', join(dir, 'LIEN.md'))
    await expect(check(row({ referrers: ['LIEN.md'] }))).rejects.toThrow(/LIEN\.md/)
    await expect(check(row({ referrers: ['nulle-part.md'] }))).rejects.toThrow(/nulle-part\.md/)
  })

  it('refuse une destination qui existe déjà, même avec une autre casse', async () => {
    write('docs/A.md')
    await expect(check(row({ newPath: 'docs/a.md' }))).rejects.toThrow(/docs\/a\.md.*existe/)
  })

  it('refuse une destination qui est un dossier existant', async () => {
    write('docs/a.md/dedans.md')
    await expect(check(row({ newPath: 'docs/a.md' }))).rejects.toThrow(/existe/)
  })

  it('refuse deux lignes vers la même destination ou depuis le même fichier', async () => {
    write('notes/b.md')
    await expect(check(row(), row({ oldPath: 'notes/b.md' }))).rejects.toThrow(/même destination/)
    await expect(check(row(), row({ newPath: 'docs/autre.md' }))).rejects.toThrow(/plusieurs fois/)
  })

  it('refuse qu’une destination soit l’ancien chemin d’une autre ligne', async () => {
    write('notes/b.md')
    await expect(check(row({ newPath: 'notes/b.md' }), row({ oldPath: 'notes/b.md', newPath: 'docs/b.md' }))).rejects.toThrow(/chaîne/)
  })

  it.each([
    ['le fichier d’abord', 'cible/plan.md', 'cible'],
    ['le dossier d’abord', 'cible', 'cible/plan.md'],
    ['sans tenir compte de la casse', 'Cible/plan.md', 'cible'],
  ])('refuse deux destinations qui se recouvrent (parent et enfant) : %s', async (_, first, second) => {
    write('notes/b.md')
    await expect(check(row({ newPath: first }), row({ oldPath: 'notes/b.md', newPath: second }))).rejects.toThrow(/recouvre/)
  })

  it('refuse un référent qui n’est pas de l’UTF-8 valide', async () => {
    mkdirSync(join(dir, 'doc'), { recursive: true })
    writeFileSync(join(dir, 'doc/latin1.md'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x6e, 0x6f, 0x74, 0x65, 0x73, 0x2f, 0x61, 0x2e, 0x6d, 0x64]))
    await expect(check(row({ referrers: ['doc/latin1.md'] }))).rejects.toThrow(/latin1\.md.*UTF-8/)
  })

  it('refuse une ligne « dead » qui n’est pas rangée dans _archive/', async () => {
    await expect(check(row({ role: 'dead' }))).rejects.toThrow(/_archive/)
  })
})
