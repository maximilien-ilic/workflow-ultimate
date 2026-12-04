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
    await publish(session, 'error')
    expect(posts).toEqual([['POST', '/sujet', 'Bearer test-token', 'Projet · Codex · attend une réponse']])
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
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
