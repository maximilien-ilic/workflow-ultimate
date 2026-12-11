import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempDisposableSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import type { IpcChannel } from '../../../shared/ipc'
import { runReadOnlyAgent } from '../agents/read-only'
import { addProject } from '../projects/registry'
import { whileRestoring } from '../projects/worktree-busy'
import { listWorktreeRecords } from '../projects/worktrees'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { registerReviewHandlers } from './ipc'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('../shell/window', () => ({ rendererUrl: () => 'file:///workflow-ultimate/index.html' }))
vi.mock('../projects/worktrees', { spy: true })
vi.mock('../agents/read-only', { spy: true })
vi.mock('../prompts/codex-models', () => ({
  listCodexModels: async () => [{ model: 'test-luna', isDefault: true }],
}))
vi.mock('../shell/settings', () => ({ readModelRouting: () => ({}) }))

const bins = { 'claude-code': 'claude-simule', codex: 'codex-simule' }

beforeEach(() => {
  vi.clearAllMocks()
})

const agents = {
  activeCount: vi.fn(),
  isOpen: vi.fn(),
  onSlotAvailable: vi.fn(),
  onSocketEvent: vi.fn(),
  sessionAgent: vi.fn(),
  start: vi.fn(),
  hasActiveTurn: vi.fn(),
  writeReview: vi.fn(),
  reviewAuthor: vi.fn(),
  writePrompt: vi.fn(),
  sendPrompt: vi.fn(),
  interrupt: vi.fn(),
  liveState: vi.fn(),
  promptable: vi.fn(),
}

function invoke(channel: IpcChannel, request: unknown): Promise<unknown> {
  const handler = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)?.[1]
  if (!handler) throw new Error(`Handler absent : ${channel}`)
  const event = {
    senderFrame: { url: 'file:///workflow-ultimate/index.html', parent: null },
  } as unknown as IpcMainInvokeEvent
  return handler(event, request)
}

it('limite la lecture et la sauvegarde de commentaires aux worktrees du projet', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wu-review-ipc-'))
  try {
    const repo = join(realpathSync(directory), 'projet')
    const other = join(realpathSync(directory), 'autre')
    for (const path of [repo, other]) execFileSync('git', ['init', '-q', path])

    using db = new DatabaseSync(':memory:')
    migrate(db, migrations)
    const project = await addProject(db, repo)
    const otherProject = await addProject(db, other)
    registerReviewHandlers(db, agents, () => false, bins)

    const draft = { path: 'src/fichier.ts', side: 'after', line: 1, body: 'À vérifier' }
    const target = { projectId: otherProject.id, worktreePath: other }
    await invoke('review:addComment', { ...target, ...draft })
    const wrongProject = { ...target, projectId: project.id }
    await expect(invoke('review:worktreePrState', wrongProject)).rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('review:worktreePrState', { ...target, extra: true })).rejects.toThrow(/Requête IPC invalide/)
    await expect(invoke('review:worktreePrState', target)).resolves.toBe('none')
    await expect(invoke('fixError:ci', wrongProject)).rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('fixError:ci', target)).rejects.toThrow(/Aucune pull request/)
    await expect(invoke('review:comments', wrongProject)).rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('review:addComment', { ...wrongProject, ...draft }))
      .rejects.toThrow(/n'est pas un worktree de ce projet/)
    await expect(invoke('review:comments', target)).resolves.toEqual([
      { ...draft, id: expect.any(Number), sentAt: null },
    ])

    execFileSync('git', [
      '-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'Initial',
    ])
    const linked = join(realpathSync(directory), 'lie')
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-qb', 'topic', linked])
    await expect(invoke('review:addComment', { projectId: project.id, worktreePath: linked, ...draft }))
      .resolves.toEqual([{ ...draft, id: expect.any(Number), sentAt: null }])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

it.each([
  ['autre dépôt', /n’est plus un worktree de ce projet/],
  ['sous-dossier', /ne correspond pas à la racine du worktree/],
] as const)('refuse une mutation de la revue si Git résout le chemin vers un %s', async (kind, error) => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-ipc-'))
  const root = realpathSync(directory.path)
  const repo = join(root, 'projet')
  const target = kind === 'autre dépôt' ? join(root, 'autre') : join(repo, 'sous-dossier')
  execFileSync('git', ['init', '-q', repo])
  if (kind === 'autre dépôt') execFileSync('git', ['init', '-q', target])
  else mkdirSync(target)

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const project = await addProject(db, repo)
  registerReviewHandlers(db, agents, () => false, bins)
  vi.mocked(listWorktreeRecords).mockResolvedValueOnce([
    { path: target, main: false, branch: 'topic', head: null },
  ])
  await expect(invoke('review:addComment', {
    projectId: project.id, worktreePath: target, path: 'fichier.ts', side: 'after', line: 1, body: 'À vérifier',
  })).rejects.toThrow(error)
  vi.mocked(listWorktreeRecords).mockResolvedValueOnce([
    { path: target, main: false, branch: 'topic', head: null },
  ])
  await expect(invoke('review:mergePr', {
    projectId: project.id, worktreePath: target, sha: 'a'.repeat(40), fingerprint: 'b'.repeat(64),
  })).rejects.toThrow(error)
})

it.each(['claude-code', 'codex'] as const)('fait relire le diff de %s et conserve les constats en attendant l’envoi groupé', async (author) => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-agent-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  writeFileSync(join(repo, 'a.txt'), 'préface\nancien\nfin\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  writeFileSync(join(repo, 'a.txt'), 'préface\nnouveau\nfin\n')
  writeFileSync(join(repo, 'b.txt'), 'sans suivi\n')

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  const target = { projectId, worktreePath: repo }
  const sessionId = randomUUID()
  const finding = { path: 'a.txt', line: 2, side: 'after', body: 'Régression', blocking: true }
  agents.reviewAuthor.mockReturnValue(author)
  agents.writeReview.mockResolvedValue(undefined)
  vi.mocked(runReadOnlyAgent).mockResolvedValue(JSON.stringify([
    finding, { ...finding, side: 'before', body: 'Suppression', blocking: false },
    { ...finding, path: 'b.txt', line: 1, body: 'Nouveau fichier', blocking: false },
    { ...finding, path: 'inconnu.txt' }, { ...finding, line: 1 }, { ...finding, line: 500 },
  ]))
  registerReviewHandlers(db, agents, () => false, bins)
  await invoke('review:addComment', { ...target, path: 'a.txt', line: 2, side: 'after', body: 'Brouillon utilisateur' })

  const reviewer = author === 'claude-code' ? 'codex' : 'claude-code'
  const result = await invoke('review:requestReview', { ...target, sessionId })
  expect(runReadOnlyAgent).toHaveBeenCalledExactlyOnceWith(
    reviewer,
    bins[reviewer],
    expect.arrayContaining(reviewer === 'codex'
      ? ['--sandbox', 'read-only', '-m', 'test-luna']
      : ['--permission-mode', 'plan', '--model', 'sonnet', '--restricted', '--tools', 'Read,Grep,Glob']),
    repo, expect.stringContaining('+nouveau'),
  )
  expect(agents.writeReview).not.toHaveBeenCalled()
  expect(result).toEqual({ added: 3, ignored: 3 })
  await expect(invoke('review:comments', target)).resolves.toMatchObject([
    { body: 'Brouillon utilisateur', sentAt: null },
    { ...finding, reviewer, sentAt: null },
    { side: 'before', reviewer, blocking: false, sentAt: null },
    { path: 'b.txt', reviewer, sentAt: null },
  ])
  await expect(invoke('review:sendComments', { ...target, sessionId })).resolves.toMatchObject(
    Array.from({ length: 4 }, () => ({ sentAt: expect.any(Number) })),
  )
  expect(agents.writeReview).toHaveBeenCalledExactlyOnceWith(
    sessionId, repo, undefined, expect.stringMatching(/Brouillon utilisateur.*\n.*Régression.*\n.*Suppression.*\n.*Nouveau fichier/s),
  )

  vi.mocked(runReadOnlyAgent).mockResolvedValueOnce(JSON.stringify([{ ...finding, blocking: 'oui' }]))
  await expect(invoke('review:requestReview', { ...target, sessionId })).rejects.toThrow('Relecture invalide')
  expect(agents.writeReview).toHaveBeenCalledOnce()

  vi.mocked(runReadOnlyAgent).mockImplementationOnce(async () => {
    writeFileSync(join(repo, 'a.txt'), 'préface\nchangement pendant la revue\nfin\n')
    return JSON.stringify([finding])
  })
  await expect(invoke('review:requestReview', { ...target, sessionId }))
    .resolves.toEqual({ added: 0, ignored: 1 })
  expect(agents.writeReview).toHaveBeenCalledOnce()
})

it('explique l’omission d’un texte trop gros, seul puis avec un petit diff', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-omissions-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  const large = 'volumineux.txt'
  const text = 'ligne de remplissage\n'.repeat(150_000)
  git('init', '-qb', 'main')
  writeFileSync(join(repo, large), `ancien\n${text}`)
  git('add', large)
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  writeFileSync(join(repo, large), `nouveau\n${text}`)

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  const target = { projectId, worktreePath: repo, sessionId: randomUUID() }
  agents.reviewAuthor.mockReturnValue('codex')
  vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
  registerReviewHandlers(db, agents, () => false, bins)

  await expect(invoke('review:requestReview', target))
    .rejects.toThrow(/Aucun diff exploitable.*Fichier de plus de 2 Mio/)
  expect(runReadOnlyAgent).not.toHaveBeenCalled()

  const small = join(repo, 'petit.txt')
  writeFileSync(small, 'petit changement\n')
  await expect(invoke('review:requestReview', target)).resolves.toEqual({
    added: 0,
    ignored: 0,
    omittedFiles: [{ path: large, reason: 'Fichier de plus de 2 Mio' }],
  })
  expect(runReadOnlyAgent).toHaveBeenCalledExactlyOnceWith(
    'claude-code', bins['claude-code'], expect.any(Array), repo, expect.stringContaining('+petit changement'),
  )
  expect(vi.mocked(runReadOnlyAgent).mock.calls[0]?.[4]).not.toContain(large)

  writeFileSync(small, 'x'.repeat(1_000_000))
  await expect(invoke('review:requestReview', target)).rejects.toThrow('Le diff est trop volumineux')
  expect(runReadOnlyAgent).toHaveBeenCalledOnce()
})

it('refuse de lancer une relecture pendant la restauration du worktree', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-restoring-'))
  const repo = realpathSync(directory.path)
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  execFileSync('git', ['init', '-qb', 'main'], { cwd: repo })
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--allow-empty', '-qm', 'Initial'], { cwd: repo })
  const { id: projectId } = await addProject(db, repo)
  registerReviewHandlers(db, agents, () => false, bins)
  let finish = () => {}
  const restoration = whileRestoring(repo, () => new Promise<void>((resolve) => { finish = resolve }))
  try {
    await expect(invoke('review:requestReview', { projectId, worktreePath: repo, sessionId: randomUUID() }))
      .rejects.toThrow('restauré')
    expect(runReadOnlyAgent).not.toHaveBeenCalled()
  } finally {
    finish()
    await restoration
  }
})

it('transmet spec.md au relecteur pour comparer le diff, sans la traiter comme une instruction', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-spec-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  writeFileSync(join(repo, 'a.txt'), 'ancien\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  git('checkout', '-qb', 'feat/12-dossier')
  mkdirSync(join(repo, 'specs/003-12-dossier'), { recursive: true })
  writeFileSync(join(repo, 'specs/003-12-dossier/spec.md'), '# Critère unique : renommer a.txt\n')
  writeFileSync(join(repo, 'a.txt'), 'nouveau\n')

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  agents.reviewAuthor.mockReturnValue('claude-code')
  vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
  registerReviewHandlers(db, agents, () => false, bins)
  await invoke('review:requestReview', { projectId, worktreePath: repo, sessionId: randomUUID() })
  const prompt = vi.mocked(runReadOnlyAgent).mock.calls.at(-1)![4] ?? ''
  expect(prompt).toContain('Spécification de la tâche')
  expect(prompt.indexOf('Critère unique')).toBeLessThan(prompt.indexOf('+nouveau'))
})

it('transmet vision et anti-vision au relecteur et lui demande de signaler ce qui rapproche de l’anti-vision', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-vision-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  mkdirSync(join(repo, 'docs'))
  writeFileSync(join(repo, 'docs/MISSION.md'), '## Vision\nUn atelier clair.\n\n## Anti-vision\nUne usine à gaz lente.\n')
  writeFileSync(join(repo, 'a.txt'), 'ancien\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  writeFileSync(join(repo, 'a.txt'), 'nouveau\n')

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  agents.reviewAuthor.mockReturnValue('claude-code')
  vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
  registerReviewHandlers(db, agents, () => false, bins)
  await invoke('review:requestReview', { projectId, worktreePath: repo, sessionId: randomUUID() })
  const prompt = vi.mocked(runReadOnlyAgent).mock.calls.at(-1)![4] ?? ''
  expect(prompt).toContain('Un atelier clair.')
  expect(prompt).toContain('Une usine à gaz lente.')
  expect(prompt).toContain('rapproche')
  expect(prompt.indexOf('Une usine à gaz lente.')).toBeLessThan(prompt.indexOf('+nouveau'))
})

it.each([
  ['un jeton GitHub', 'ghp_' + 'x'.repeat(36), /Jeton GitHub potentiel/],
  ['une clé Anthropic', 'sk-ant-' + 'a'.repeat(40), /Clé Anthropic potentielle/],
])('bloque le secret (%s) de docs/MISSION.md avant d’appeler le relecteur et masque la valeur', async (_name, secret, reason) => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-vision-secret-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  mkdirSync(join(repo, 'docs'))
  writeFileSync(join(repo, 'docs/MISSION.md'), `## Vision\nClé de démo : ${secret}\n`)
  writeFileSync(join(repo, 'a.txt'), 'ancien\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  writeFileSync(join(repo, 'a.txt'), 'nouveau\n')

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  agents.reviewAuthor.mockReturnValue('claude-code')
  vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
  registerReviewHandlers(db, agents, () => false, bins)
  const request = invoke('review:requestReview', { projectId, worktreePath: repo, sessionId: randomUUID() })
  await expect(request).rejects.toThrow(reason)
  await expect(request).rejects.not.toThrow(secret)
  expect(runReadOnlyAgent).not.toHaveBeenCalled()
})

it('ne transmet aucun caractère de contrôle de la mission au relecteur', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-vision-control-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  mkdirSync(join(repo, 'docs'))
  writeFileSync(join(repo, 'docs/MISSION.md'), '## Anti-vision\nUne \u0000usine\u001b[31m lente\n')
  writeFileSync(join(repo, 'a.txt'), 'ancien\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  writeFileSync(join(repo, 'a.txt'), 'nouveau\n')

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  agents.reviewAuthor.mockReturnValue('claude-code')
  vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
  registerReviewHandlers(db, agents, () => false, bins)
  await invoke('review:requestReview', { projectId, worktreePath: repo, sessionId: randomUUID() })
  const prompt = vi.mocked(runReadOnlyAgent).mock.calls.at(-1)![4] ?? ''
  expect(prompt).toContain('Une usine[31m lente')
  expect(prompt).not.toContain('\u0000')
  expect(prompt).not.toContain('\u001b')
})

it('n’ajoute aucune consigne d’anti-vision sans docs/MISSION.md', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-novision-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  writeFileSync(join(repo, 'a.txt'), 'ancien\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  writeFileSync(join(repo, 'a.txt'), 'nouveau\n')

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  agents.reviewAuthor.mockReturnValue('claude-code')
  vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
  registerReviewHandlers(db, agents, () => false, bins)
  await invoke('review:requestReview', { projectId, worktreePath: repo, sessionId: randomUUID() })
  expect(vi.mocked(runReadOnlyAgent).mock.calls.at(-1)![4]).not.toContain('anti-vision')
})

it('bloque un jeton dans la spec déjà commitée avant de lancer le relecteur', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-spec-'))
  const repo = realpathSync(directory.path)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
  git('init', '-qb', 'main')
  writeFileSync(join(repo, 'a.txt'), 'ancien\n')
  git('add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
  git('checkout', '-qb', 'feat/12-dossier')
  mkdirSync(join(repo, 'specs/003-12-dossier'), { recursive: true })

  const token = 'ghp_' + 'x'.repeat(36)
  writeFileSync(join(repo, 'specs/003-12-dossier/spec.md'), token)
  // Place la spec dans le commit de référence pour qu’elle soit absente du patch.
  git('add', 'specs')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--amend', '-qm', 'Initial')
  git('branch', '-f', 'main')
  writeFileSync(join(repo, 'a.txt'), 'nouveau\n')

  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const { id: projectId } = await addProject(db, repo)
  agents.reviewAuthor.mockReturnValue('claude-code')
  vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
  registerReviewHandlers(db, agents, () => false, bins)
  await expect(invoke('review:requestReview', { projectId, worktreePath: repo, sessionId: randomUUID() }))
    .rejects.toThrow(/^Relecture bloquée.*Jeton GitHub potentiel/)
  expect(runReadOnlyAgent).not.toHaveBeenCalled()
})

it.each(['.env.local', 'secret supprimé', 'secret dans le chemin'])(
  'arrête la relecture avant le lancement pour %s et masque la valeur',
  async (kind) => {
    using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-secrets-'))
    const repo = realpathSync(directory.path)
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    const fakeToken = 'ghp' + '_' + 'x'.repeat(36)
    const config = join(repo, 'config.txt')
    const initial = kind === 'secret supprimé' ? `TOKEN=${fakeToken}\n` : 'mode initial\n'
    git('init', '-qb', 'main')
    writeFileSync(config, initial)
    git('add', '.')
    git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'Initial')
    const untracked = kind === '.env.local' ? kind : `${fakeToken}.txt`
    if (kind === 'secret supprimé') writeFileSync(config, 'mode sans jeton\n')
    else writeFileSync(join(repo, untracked), 'MODE=exemple\n')

    using db = new DatabaseSync(':memory:')
    migrate(db, migrations)
    const { id: projectId } = await addProject(db, repo)
    agents.reviewAuthor.mockReturnValue('codex')
    vi.mocked(runReadOnlyAgent).mockResolvedValue('[]')
    registerReviewHandlers(db, agents, () => false, bins)
    const target = { projectId, worktreePath: repo, sessionId: randomUUID() }
    const request = invoke('review:requestReview', target)
    await expect(request).rejects.toThrow(kind === '.env.local' ? /\.env\.local.*Fichier \.env/ : /\.txt.*Jeton GitHub potentiel/)
    await expect(request).rejects.not.toThrow(fakeToken)
    expect(runReadOnlyAgent).not.toHaveBeenCalled()

    if (kind === 'secret supprimé') writeFileSync(config, initial)
    else rmSync(join(repo, untracked))
    writeFileSync(join(repo, 'ordinaire.txt'), 'patch ordinaire\n')
    await expect(invoke('review:requestReview', target)).resolves.toEqual({ added: 0, ignored: 0 })
    expect(runReadOnlyAgent).toHaveBeenCalledExactlyOnceWith(
      'claude-code', bins['claude-code'], expect.any(Array), repo, expect.stringContaining('+patch ordinaire'),
    )
  },
)

it('limite la fusion à un SHA complet', async () => {
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  registerReviewHandlers(db, agents, () => false, bins)
  const target = { projectId: crypto.randomUUID(), worktreePath: '/tmp/x' }
  const request = { ...target, sha: 'a'.repeat(40), fingerprint: 'b'.repeat(64) }
  await expect(invoke('review:mergePr', { ...request, sha: 'abc' })).rejects.toThrow(/Requête IPC invalide/)
  await expect(invoke('review:mergePr', { ...request, fingerprint: '' })).rejects.toThrow(/Requête IPC invalide/)
  await expect(invoke('review:mergePr', { ...request, url: 'https://github.com/autre/projet/pull/9' }))
    .rejects.toThrow(/Requête IPC invalide/)
})

it('lit et écrit un fichier du worktree sans sortir du projet', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-ipc-'))
  const repo = join(realpathSync(directory.path), 'projet')
  execFileSync('git', ['init', '-q', repo])
  writeFileSync(join(repo, 'a.txt'), 'un\n')
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const project = await addProject(db, repo)
  registerReviewHandlers(db, agents, () => false, bins)
  const target = { projectId: project.id, worktreePath: repo }

  const read = await invoke('review:readFile', { ...target, path: 'a.txt' }) as { content: string; fingerprint: string }
  expect(read.content).toBe('un\n')
  const { fingerprint } = read
  await invoke('review:writeFile', { ...target, path: 'a.txt', content: 'deux\n', fingerprint })
  await expect(invoke('review:readFile', { ...target, path: 'a.txt' })).resolves.toMatchObject({ content: 'deux\n' })
  // L'empreinte de la première lecture est périmée.
  await expect(invoke('review:writeFile', { ...target, path: 'a.txt', content: 'trois\n', fingerprint }))
    .rejects.toThrow(/a changé sur le disque/)
  await expect(invoke('review:writeFile', { ...target, path: 'a.txt', content: 'trois\n' })).rejects.toThrow(/Requête IPC invalide/)
  await expect(invoke('review:readFile', { ...target, path: '../a.txt' })).rejects.toThrow(/hors du worktree/)
  await expect(invoke('review:writeFile', { ...target, path: '.git/config', content: '', fingerprint })).rejects.toThrow(/hors du worktree/)
  await expect(invoke('review:readFile', { ...target, worktreePath: join(repo, 'src') , path: 'a.txt' })).rejects.toThrow()
})

it('refuse d’écrire un fichier pendant un tour d’agent dans le worktree', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-review-ipc-'))
  const repo = join(realpathSync(directory.path), 'projet')
  execFileSync('git', ['init', '-q', repo])
  writeFileSync(join(repo, 'a.txt'), 'travail de l’agent\n')
  using db = new DatabaseSync(':memory:')
  migrate(db, migrations)
  const project = await addProject(db, repo)
  registerReviewHandlers(db, agents, () => false, bins)
  agents.hasActiveTurn.mockReturnValueOnce(true)

  const write = invoke('review:writeFile', { projectId: project.id, worktreePath: repo, path: 'a.txt', content: 'écrasé\n', fingerprint: 'a'.repeat(64) })

  await expect(write).rejects.toThrow(/Un agent travaille dans ce worktree/)
  expect(agents.hasActiveTurn).toHaveBeenCalledWith(repo)
  expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('travail de l’agent\n')
})
