import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runGit } from '../projects/git-env'
import { guardAnalysis } from './guard-analysis'
import { reviewGuards } from './guards'

let repo: string
const git = (...args: string[]) => runGit(repo, args)
const write = (path: string, value: string | Buffer) => writeFileSync(join(repo, path), value)
const commit = async () => {
  await git('add', '.')
  await git('commit', '-qm', 'test')
}

beforeEach(async () => {
  repo = mkdtempSync(join(tmpdir(), 'wu-guards-'))
  await git('init', '-qb', 'main')
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'test@example.invalid')
  write('normal.ts', 'test.skip("ancien", () => {})\n')
  await commit()
})

afterEach(() => rmSync(repo, { recursive: true, force: true }))

describe('garde-fous de revue', () => {
  it.each([
    ['clé privée', () => '-----BEGIN ' + 'OPENSSH PRIVATE KEY-----'],
    ['GitHub', () => 'ghp' + '_' + 'a'.repeat(36)],
    ['GitHub', () => 'github' + '_pat_' + 'a'.repeat(22) + '_' + 'b'.repeat(59)],
    ['AWS', () => 'AK' + 'IA' + 'B'.repeat(16)],
    ['AWS', () => 'AWS_SECRET_ACCESS_KEY=' + 'c'.repeat(40)],
    ['OpenAI', () => 'sk-' + 'proj-' + 'd'.repeat(60)],
    ['OpenAI', () => 'sk-' + 'd'.repeat(48)],
    ['Anthropic', () => 'sk-' + 'ant-api03-' + 'e'.repeat(95)],
  ] as const)('détecte %s dans un fichier sélectionné sans renvoyer sa valeur', async (label, fake) => {
    write('config.txt', fake())
    const alerts = await reviewGuards(repo, ['config.txt'])
    expect(alerts).toEqual([{ path: 'config.txt', reason: expect.stringContaining(label) }])
    expect(JSON.stringify(alerts)).not.toContain(fake())
  })

  it.each([
    ['terminal.ts', 'x.fit()'],
    ['terminal.ts', 'fitAddon.fit()'],
    ['terminal.ts', 'model.fit(x)'],
    ['terminal.ts', 'const pending = queue.isPending\npending()'],
    ['spinner.css', '.sk-circle-fade-animation-slow { opacity: 0 }'],
  ])('ignore les appels et sélecteurs ordinaires dans %s (%s)', async (path, content) => {
    write(path, content)
    expect(await reviewGuards(repo, [path])).toEqual([])
  })

  it.each(['  fit("seul", () => {})', '  pending()', '  xit("désactivé", () => {})'])(
    'signale toujours un marqueur de test autonome (%s)', async (content) => {
      write('suite.spec.ts', content)
      expect(await reviewGuards(repo, ['suite.spec.ts'])).toEqual([
        { path: 'suite.spec.ts', reason: expect.stringContaining('test') },
      ])
    },
  )

  it('ne bloque pas les fichiers d’exemple .env mais bloque un .env réel', async () => {
    const names = ['.env.example', '.env.sample', '.env.template']
    for (const name of names) write(name, 'VARIABLE=exemple\n')
    write('.env', 'VARIABLE=exemple\n')
    expect(await reviewGuards(repo, [...names, '.env'])).toEqual([
      { path: '.env', reason: expect.stringContaining('.env') },
    ])
  })

  it('analyse toujours le contenu d’un .env.example', async () => {
    write('.env.example', 'TOKEN=ghp' + '_' + 'a'.repeat(36) + '\n')
    expect(await reviewGuards(repo, ['.env.example'])).toEqual([
      { path: '.env.example', reason: expect.stringContaining('GitHub') },
    ])
  })

  it('limite le commit aux fichiers cochés et aux lignes ajoutées', async () => {
    write('.env.local', 'VARIABLE=exemple\n')
    write('normal.ts', 'test.skip("ancien", () => {})\nconst ok = true\n')
    write('disabled.test.ts', 'xit("désactivé", () => {})\ntest.only("seul", () => {})\n')
    write('big.bin', Buffer.alloc(5_000_001))
    write('limit.bin', Buffer.alloc(5_000_000))
    expect(await reviewGuards(repo, ['normal.ts', 'limit.bin'])).toEqual([])
    expect(await reviewGuards(repo, ['.env.local', 'disabled.test.ts', 'big.bin'])).toEqual([
      { path: '.env.local', reason: expect.stringContaining('.env') },
      { path: 'big.bin', reason: expect.stringContaining('5 Mo') },
      { path: 'disabled.test.ts', reason: expect.stringContaining('test') },
    ])
    await git('add', 'disabled.test.ts')
    write('disabled.test.ts', 'test("actif", () => {})\n')
    expect(await reviewGuards(repo, ['disabled.test.ts'])).toEqual([])
  })

  it('inspecte un fichier recréé après une suppression indexée', async () => {
    await git('rm', 'normal.ts')
    write('normal.ts', 'test.only("nouveau", () => {})\n')
    expect(await reviewGuards(repo, ['normal.ts'])).toEqual([
      { path: 'normal.ts', reason: expect.stringContaining('test') },
    ])
  })

  it('signale un patch suivi de plus de 16 Mio avant le commit puis le push', async () => {
    await git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    write('normal.ts', 'x'.repeat(17 * 1024 * 1024) + '\n')
    const alerts = [{ path: 'normal.ts', reason: expect.stringMatching(/Analyse partielle.*16 Mio/) }]

    expect((await guardAnalysis(repo, ['normal.ts'])).alerts).toEqual(alerts)
    await commit()
    expect((await guardAnalysis(repo)).alerts).toEqual(alerts)
  })

  it('identifie le contenu coché même sans alerte et ignore les fichiers décochés', async () => {
    const paths = ['normal.ts', 'nouveau.txt']
    write('normal.ts', 'première version\n')
    write('nouveau.txt', 'fichier non suivi\n')
    const original = await guardAnalysis(repo, paths)
    expect(original.alerts).toEqual([])

    write('hors-sélection.txt', 'changement ordinaire\n')
    expect(await guardAnalysis(repo, paths)).toEqual(original)
    write('nouveau.txt', 'autre fichier non suivi\n')
    const untracked = await guardAnalysis(repo, paths)
    expect(untracked.alerts).toEqual([])
    expect(untracked.fingerprint).not.toBe(original.fingerprint)
    write('normal.ts', 'seconde version\n')
    expect((await guardAnalysis(repo, paths)).fingerprint).not.toBe(untracked.fingerprint)
  })

  it('cherche dans les commits sortants, même si un ajout est ensuite supprimé', async () => {
    await git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    await git('config', 'remote.origin.url', repo)
    await git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
    await git('branch', '--set-upstream-to=origin/main')
    write('.env', 'VARIABLE=exemple\n')
    await commit()
    rmSync(join(repo, '.env'))
    await commit()
    write('local.test.ts', 'test.only("local", () => {})\n')
    expect(await reviewGuards(repo)).toEqual([{ path: '.env', reason: expect.stringContaining('.env') }])
    await git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    expect(await reviewGuards(repo)).toEqual([])
  })
})
