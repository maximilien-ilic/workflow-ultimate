import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { SessionHit, SessionSearchResult } from '../../../shared/ipc'

const run = promisify(execFile)

export const MAX_RESULTS = 20
const RG_TIMEOUT_MS = 5_000
const RG_MAX_BUFFER = 32 * 1024 * 1024
const EXCERPT_RADIUS = 60
const CODEX_META_BYTES = 64 * 1024
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/
const ESCAPE = String.fromCharCode(0x1b)
const ANSI = new RegExp(`${ESCAPE}\\[[0-9;?]*[ -/]*[@-~]`, 'g')

export type SearchRoots = { claude: string; codex: string; scrollback: string }
type Candidate = { path: string; text: string }

async function runRipgrep(query: string, roots: string[], rg: string): Promise<string | 'missing'> {
  // -F : motif littéral ; -m 1 : une ligne par fichier ; --sortr : les sessions récentes d'abord.
  const args = ['--json', '-F', '-i', '-m', '1', '--sortr', 'modified', '-g', '*.json', '-g', '*.jsonl', '-e', query, ...roots]
  try {
    return (await run(rg, args, { timeout: RG_TIMEOUT_MS, maxBuffer: RG_MAX_BUFFER })).stdout
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stdout?: string | Buffer }
    if (failure.code === 'ENOENT') return 'missing'
    // Code 1 : aucun résultat. Délai ou volume dépassé : on garde ce qui est déjà lu.
    return failure.stdout?.toString() ?? ''
  }
}

function parseMatches(stdout: string): Candidate[] {
  const matches: Candidate[] = []
  for (const line of stdout.split('\n')) {
    try {
      const event = JSON.parse(line)
      if (event.type === 'match' && event.data.lines.text) {
        matches.push({ path: event.data.path.text, text: event.data.lines.text })
      }
    } catch {
      // Dernière ligne coupée par le délai, ou sortie qui n'est pas un match.
    }
  }
  return matches
}

function excerptAround(text: string, query: string): string {
  const flat = text.replace(/\\[nrt"]/g, ' ').replace(/\s+/g, ' ')
  const at = Math.max(0, flat.toLowerCase().indexOf(query.toLowerCase()))
  return flat.slice(Math.max(0, at - EXCERPT_RADIUS), at + query.length + EXCERPT_RADIUS).trim()
}

const projectName = (cwd: unknown) => (typeof cwd === 'string' ? basename(cwd) : '')

function parseObject(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function codexProject(path: string): Promise<string> {
  const file = await open(path, 'r')
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(CODEX_META_BYTES), 0, CODEX_META_BYTES, 0)
    const cwd = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buffer.toString('utf8', 0, bytesRead))?.[1]
    return cwd ? projectName(JSON.parse(cwd)) : ''
  } catch {
    return ''
  } finally {
    await file.close()
  }
}

async function describe({ path, text }: Candidate, query: string, roots: SearchRoots): Promise<SessionHit | undefined> {
  const id = UUID.exec(basename(path))?.[0]
  if (!id) return
  const date = (await stat(path).catch(() => undefined))?.mtime.toISOString()
  if (!date) return
  if (path.endsWith('.jsonl') && dirname(dirname(path)) === roots.claude) {
    const project = projectName(parseObject(text)['cwd']) || basename(dirname(path))
    return { source: 'claude-code', id, project, date, excerpt: excerptAround(text, query) }
  }
  if (path.endsWith('.jsonl') && path.startsWith(roots.codex)) {
    return { source: 'codex', id, project: await codexProject(path), date, excerpt: excerptAround(text, query) }
  }
  if (path.endsWith('.json') && dirname(path) === roots.scrollback) {
    const saved = parseObject(text)
    const screen = typeof saved['data'] === 'string' ? saved['data'].replace(ANSI, '') : ''
    return { source: 'terminal', id, project: projectName(saved['cwd']), date, excerpt: excerptAround(screen, query) }
  }
}

export async function searchSessions(
  query: string,
  roots: SearchRoots,
  rg = 'rg',
): Promise<SessionSearchResult> {
  const existing = [roots.claude, roots.codex, roots.scrollback].filter((root) => existsSync(root))
  const stdout = await runRipgrep(query, existing, rg)
  if (stdout === 'missing') return { hits: [], unavailable: true }
  const hits: SessionHit[] = []
  for (const match of parseMatches(stdout)) {
    const hit = await describe(match, query, roots)
    if (hit) hits.push(hit)
    if (hits.length === MAX_RESULTS) break
  }
  return { hits, unavailable: false }
}

export const sessionRoots = (home: string, scrollback: string): SearchRoots => ({
  claude: join(home, '.claude', 'projects'),
  codex: join(home, '.codex', 'sessions'),
  scrollback,
})
