import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { createNtfyPublisher } from './ntfy'

it('publie seulement le projet, l’agent et l’état et limite le débit', async () => {
  const posts: unknown[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    posts.push([req.method, req.url, req.headers.authorization, Buffer.concat(chunks).toString()])
    res.end()
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Port introuvable')
    const publish = createNtfyPublisher(() => ({
      url: `http://127.0.0.1:${address.port}/sujet`, token: 'test-token',
    }), async () => 'Projet')
    const session = { agent: 'codex', cwd: '/tmp/worktree', prompt: 'privé' } as const
    await publish(session, 'waiting')
    expect(posts).toEqual([['POST', '/sujet', 'Bearer test-token', 'Projet · Codex · attend une réponse']])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('regroupe les alertes de deux sessions reçues dans la fenêtre en une notification', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] })
  const bodies: string[] = []
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body))
    return new Response(null)
  })
  vi.stubGlobal('fetch', fetchMock)
  try {
    const publish = createNtfyPublisher(() => ({ url: 'http://127.0.0.1/sujet' }), async (cwd) => cwd)
    await publish({ agent: 'codex', cwd: 'premier' }, 'waiting')
    await publish({ agent: 'codex', cwd: 'deuxième' }, 'waiting')
    await publish({ agent: 'claude-code', cwd: 'troisième' }, 'error')
    expect(bodies).toEqual(['premier · Codex · attend une réponse'])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toMatch(/^1 agent attend, 1 en erreur\n/)
    expect(bodies[1]).toContain('deuxième · Codex · attend une réponse')
    expect(bodies[1]).toContain('troisième')
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('ne suit pas les redirections et journalise un échec sans ses détails', async () => {
  const paths: (string | undefined)[] = []
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const server = createServer((req, res) => {
    paths.push(req.url)
    res.writeHead(307, { Location: '/autre-sujet' }).end()
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Port introuvable')
    const publish = createNtfyPublisher(() => ({
      url: `http://127.0.0.1:${address.port}/sujet`, token: 'test-token',
    }), async () => 'Projet')
    await publish({ agent: 'codex', cwd: '/tmp/projet' }, 'error')
    expect(paths).toEqual(['/sujet'])
    expect(log.mock.calls).toEqual([['Échec de l’envoi de la notification ntfy.']])
  } finally {
    log.mockRestore()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

function stubFetch() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] })
  const posts: [string, string][] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    posts.push([url, String(init.body)])
    return new Response(null)
  }))
  return posts
}

it('écarte une alerte en attente après un changement de sujet et garde la fenêtre globale', async () => {
  const posts = stubFetch()
  try {
    let settings: { url: string; token?: string } | undefined = { url: 'http://127.0.0.1/ancien' }
    const publish = createNtfyPublisher(() => settings, async (cwd) => cwd)
    await publish({ agent: 'codex', cwd: 'premier' }, 'waiting')
    await publish({ agent: 'codex', cwd: 'secret' }, 'waiting')
    settings = { url: 'http://127.0.0.1/nouveau' }
    await publish({ agent: 'claude-code', cwd: 'public' }, 'error')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(posts).toEqual([['http://127.0.0.1/ancien', 'premier · Codex · attend une réponse']])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(posts[1]).toEqual(['http://127.0.0.1/nouveau', 'public · Claude Code · a terminé en erreur'])
    expect(posts).toHaveLength(2)
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('ne ressuscite pas une alerte en attente après une désactivation puis une réactivation', async () => {
  const posts = stubFetch()
  try {
    const enabled = { url: 'http://127.0.0.1/sujet' }
    let settings: typeof enabled | undefined = enabled
    const publish = createNtfyPublisher(() => settings, async (cwd) => cwd)
    await publish({ agent: 'codex', cwd: 'premier' }, 'waiting')
    await publish({ agent: 'codex', cwd: 'avant' }, 'waiting')
    settings = undefined
    await publish({ agent: 'codex', cwd: 'pendant' }, 'waiting')
    settings = enabled
    await vi.advanceTimersByTimeAsync(10_000)
    expect(posts.map(([, body]) => body)).toEqual(['premier · Codex · attend une réponse'])
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('écarte les alertes en attente quand les réglages changent sans qu’aucune alerte ne passe', async () => {
  const posts = stubFetch()
  try {
    const publish = createNtfyPublisher(() => ({ url: 'http://127.0.0.1/sujet' }), async (cwd) => cwd)
    await publish({ agent: 'codex', cwd: 'premier' }, 'waiting')
    await publish({ agent: 'codex', cwd: 'avant' }, 'waiting')
    publish.discardPending()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(posts).toHaveLength(1)
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})
