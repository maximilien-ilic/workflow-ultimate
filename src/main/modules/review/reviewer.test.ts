import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../agents/read-only', { spy: true })
vi.mock('../prompts/codex-models', () => ({ listCodexModels: vi.fn(async () => []) }))
vi.mock('../shell/settings', () => ({ readModelRouting: () => ({}) }))
const { runReadOnlyAgent } = await import('../agents/read-only')
const { requestReview } = await import('./reviewer')

const bins = { 'claude-code': '/bin/claude', codex: '/bin/codex' }
// Git isolé de la configuration de la machine. runGit retire les variables GIT_* : pour ses appels,
// HOME et XDG_CONFIG_HOME temporaires écartent la configuration globale, et l'identité vient du dépôt.
const isolateGit = (home: string) => {
  const env = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', HOME: home, XDG_CONFIG_HOME: join(home, '.config') }
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
}
let dir: string
let repo: string
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
const reply = (findings: unknown) => vi.mocked(runReadOnlyAgent).mockResolvedValueOnce(JSON.stringify(findings))
const finding = { path: 'a.txt', line: 2, side: 'after', body: 'Régression', blocking: true } as const

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'wu-reviewer-')))
  isolateGit(dir)
  repo = join(dir, 'app')
  mkdirSync(repo)
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 't')
  git('config', 'user.email', 't@t')
  writeFileSync(join(repo, 'a.txt'), 'un\ndeux\ntrois\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('switch', '-q', '-c', 'feat/x')
  writeFileSync(join(repo, 'a.txt'), 'un\nDEUX\ntrois\n')
  vi.mocked(runReadOnlyAgent).mockReset()
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

it('ne garde que les constats ancrés sur une ligne modifiée du bon côté d’un fichier du diff', async () => {
  reply([
    finding,
    { ...finding, side: 'before', body: 'Suppression' },
    { ...finding, line: 1 },
    { ...finding, line: 3 },
    { ...finding, path: 'inconnu.txt' },
  ])
  const result = await requestReview(repo, 'claude-code', bins)
  expect(result).toEqual({ accepted: [finding, { ...finding, side: 'before', body: 'Suppression' }], ignored: 3, omittedFiles: [] })
  expect(runReadOnlyAgent).toHaveBeenCalledWith('claude-code', bins['claude-code'], expect.any(Array), repo, expect.stringContaining('+DEUX'))
})

it('accepte une réponse entourée d’un bloc de code JSON', async () => {
  vi.mocked(runReadOnlyAgent).mockResolvedValueOnce('```json\n' + JSON.stringify([finding]) + '\n```')
  expect((await requestReview(repo, 'claude-code', bins)).accepted).toEqual([finding])
})

it.each([
  ['du texte libre', 'Rien à signaler', 'pas du JSON valide'],
  ['un constat mal formé', JSON.stringify([{ ...finding, blocking: 'oui' }]), 'format des constats incorrect'],
  ['un champ en trop', JSON.stringify([{ ...finding, extra: 1 }]), 'format des constats incorrect'],
])('refuse %s', async (_label, output, message) => {
  vi.mocked(runReadOnlyAgent).mockResolvedValueOnce(output)
  await expect(requestReview(repo, 'claude-code', bins)).rejects.toThrow(message)
})

it('ignore les constats d’un fichier modifié pendant la relecture', async () => {
  vi.mocked(runReadOnlyAgent).mockImplementationOnce(async () => {
    writeFileSync(join(repo, 'a.txt'), 'un\nDEUX modifié\ntrois\n')
    return JSON.stringify([finding])
  })
  expect(await requestReview(repo, 'claude-code', bins)).toEqual({ accepted: [], ignored: 1, omittedFiles: [] })
})

it('n’appelle pas l’agent sans ligne modifiée', async () => {
  git('checkout', '--', 'a.txt')
  await expect(requestReview(repo, 'claude-code', bins)).rejects.toThrow('Aucune ligne modifiée à faire relire.')
  expect(runReadOnlyAgent).not.toHaveBeenCalled()
})
