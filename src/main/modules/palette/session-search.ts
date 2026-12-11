import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { terminalHistorySchema, type SessionHit, type SessionSearchResult } from '../../../shared/ipc'

export const MAX_RESULTS = 20
const RG_TIMEOUT_MS = 5_000
const RG_MAX_BUFFER = 32 * 1024 * 1024
// Le JSON échappe chaque caractère de l'historique en six octets au maximum.
const MAX_SCROLLBACK_BYTES = 32 * 1024 * 1024
const EXCERPT_RADIUS = 60
const CODEX_META_BYTES = 64 * 1024
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

export type SearchRoots = { claude: string; codex: string; scrollback: string; accounts?: string }
type Candidate = { path: string; text: string }

// Le journal stocke le texte échappé en JSON : on cherche aussi la forme échappée de la requête.
function patterns(query: string): string[] {
  const escaped = JSON.stringify(query).slice(1, -1)
  return [...new Set([query, escaped])].flatMap((pattern) => ['-e', pattern])
}

function runRipgrep(query: string, roots: string[], rg: string, signal?: AbortSignal): Promise<string> {
  // -F : motif littéral ; -m 1 : une ligne par fichier ; --sortr : les sessions récentes d'abord.
  const args = ['--no-config', '--no-follow']
  if (roots.length) args.push('--json', '-F', '-i', '-m', '1', '--sortr', 'modified', '-g', '*.jsonl', ...patterns(query), '--', ...roots)
  else args.push('--version') // Sans chemin, vérifier seulement la présence de rg.
  return new Promise((resolve) => {
    let output = ''
    const child = execFile(rg, args, {
      signal, killSignal: 'SIGKILL', timeout: RG_TIMEOUT_MS, maxBuffer: RG_MAX_BUFFER,
    }, (error, stdout) => {
      // Délai ou volume dépassé : on garde ce qui est déjà lu.
      output = error?.code === 'ENOENT' ? 'missing' : stdout
    })
    // L'annulation peut appeler le callback avant que le processus soit arrêté.
    child.once('close', () => resolve(output))
  })
}

function* parseMatches(stdout: string): Iterable<Candidate> {
  for (const line of stdout.split('\n')) {
    try {
      const event = JSON.parse(line)
      if (event.type === 'match' && typeof event.data?.path?.text === 'string' && typeof event.data.lines?.text === 'string') {
        yield { path: event.data.path.text, text: event.data.lines.text }
      }
    } catch {
      // Dernière ligne coupée par le délai, ou sortie qui n'est pas un match.
    }
  }
}

function excerptAround(text: string, query: string): string {
  const flat = text.replace(/\s+/g, ' ')
  const at = Math.max(0, flat.toLowerCase().indexOf(query.toLowerCase().replace(/\s+/g, ' ')))
  return flat.slice(Math.max(0, at - EXCERPT_RADIUS), at + query.length + EXCERPT_RADIUS).trim()
}

// Les valeurs texte de la ligne JSON, décodées ; la ligne brute si elle n'est pas du JSON.
function decodedText(line: string): string {
  const parsed = parseJson(line)
  if (parsed === undefined) return line
  const strings: string[] = []
  JSON.stringify(parsed, (_key, value: unknown) => {
    if (typeof value === 'string') strings.push(value)
    return value
  })
  return strings.join('\n')
}

const projectName = (cwd: unknown) => (typeof cwd === 'string' ? basename(cwd) : '')

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

async function codexProject(path: string): Promise<string> {
  try {
    await using file = await open(path, READ_FLAGS)
    if (!(await file.stat()).isFile()) return ''
    const { buffer, bytesRead } = await file.read(Buffer.alloc(CODEX_META_BYTES), 0, CODEX_META_BYTES, 0)
    const cwd = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buffer.toString('utf8', 0, bytesRead))?.[1]
    return cwd ? projectName(parseJson(cwd)) : ''
  } catch {
    return ''
  }
}

async function realDirectory(path: string): Promise<string> {
  const info = await lstat(path).catch(() => undefined)
  return info?.isDirectory() ? realpath(path).catch(() => '') : ''
}

async function accountRoots(root: string, agent: string, directory: string): Promise<string[]> {
  if (!root) return []
  const accounts = await realDirectory(join(root, agent))
  if (!accounts) return []
  const entries = await readdir(accounts, { withFileTypes: true }).catch(() => [])
  const paths = await Promise.all(entries.filter((entry) => entry.isDirectory())
    .map((entry) => realDirectory(join(accounts, entry.name, directory))))
  return paths.filter(Boolean)
}

function isWithinAny(roots: string[], path: string): boolean {
  return roots.some((root) => isWithin(root, path))
}

function uniqueRoots(roots: string[]): string[] {
  const unique = [...new Set(roots)]
  return unique.filter((root) => !unique.some((parent) => parent !== root && isWithin(parent, root)))
}

function isWithin(root: string, path: string): boolean {
  if (!root || !isAbsolute(path)) return false
  const child = relative(root, path)
  return Boolean(child && child !== '..' && !child.startsWith(`..${sep}`))
}

async function fileInfo(path: string) {
  // Les racines passées à rg sont déjà résolues. Un autre chemin réel indique un lien ou une substitution.
  if (await realpath(path).catch(() => undefined) !== path) return
  const info = await lstat(path).catch(() => undefined)
  if (info?.isFile()) return info
}

async function describe({ path, text }: Candidate, query: string, claude: string[], codex: string[]): Promise<SessionHit | undefined> {
  const id = UUID.exec(basename(path))?.[0]
  if (!id || !path.endsWith('.jsonl')) return
  const claudeRoot = claude.find((root) => isWithin(root, path) && dirname(dirname(path)) === root)
  const claudeJournal = Boolean(claudeRoot)
  if (!claudeJournal && !isWithinAny(codex, path)) return
  const info = await fileInfo(path)
  if (!info) return
  const date = info.mtime.toISOString()
  const decoded = decodedText(text)
  // Un guillemet ou un antislash de la requête peut correspondre à la structure JSON seule.
  if (!decoded.toLowerCase().includes(query.toLowerCase())) return
  const excerpt = excerptAround(decoded, query)
  if (claudeJournal) {
    const line = parseJson(text) as { cwd?: unknown } | null | undefined
    const project = projectName(line?.cwd) || basename(dirname(path))
    return { source: 'claude-code', id, project, date, excerpt }
  }
  return { source: 'codex', id, project: await codexProject(path), date, excerpt }
}

async function readScrollback(path: string, signal: AbortSignal) {
  try {
    await using file = await open(path, READ_FLAGS)
    const info = await file.stat()
    if (!info.isFile() || info.size > MAX_SCROLLBACK_BYTES) return
    const text = await file.readFile({ encoding: 'utf8', signal })
    const history = terminalHistorySchema.safeParse(parseJson(text))
    if (history.success) return history.data
  } catch {
    // Le volet peut avoir été fermé ou l'instantané supprimé pendant la recherche.
  }
}

async function searchScrollback(query: string, root: string, signal?: AbortSignal): Promise<SessionHit[]> {
  if (!root) return []
  const timeout = AbortSignal.timeout(RG_TIMEOUT_MS)
  const readSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const files = []
  for (const entry of entries) {
    if (readSignal.aborted) break
    const id = UUID.exec(entry.name)?.[0]
    if (!id || entry.name !== `${id}.json` || !entry.isFile()) continue
    const path = join(root, entry.name)
    const info = await fileInfo(path)
    if (info) files.push({ id, path, date: info.mtime.toISOString() })
  }

  const hits: SessionHit[] = []
  const needle = query.toLowerCase()
  for (const { id, path, date } of files.sort((a, b) => b.date.localeCompare(a.date))) {
    if (readSignal.aborted || hits.length === MAX_RESULTS) break
    const saved = await readScrollback(path, readSignal)
    if (!saved) continue
    const screen = stripVTControlCharacters(saved.data)
    if (screen.toLowerCase().includes(needle)) {
      hits.push({ source: 'terminal', id, project: projectName(saved.cwd), date, excerpt: excerptAround(screen, query) })
    }
  }
  return hits
}

export async function searchSessions(
  query: string,
  roots: SearchRoots,
  rg = 'rg',
  signal?: AbortSignal,
): Promise<SessionSearchResult> {
  const [claudeDefault, codexDefault, scrollback, claudeAccounts, codexAccounts] = await Promise.all([
    realDirectory(roots.claude), realDirectory(roots.codex), realDirectory(roots.scrollback),
    accountRoots(roots.accounts ?? '', 'claude-code', 'projects'),
    accountRoots(roots.accounts ?? '', 'codex', 'sessions'),
  ])
  const claude = [claudeDefault, ...claudeAccounts].filter(Boolean)
  const codex = [codexDefault, ...codexAccounts].filter(Boolean)
  signal?.throwIfAborted()
  const stdout = await runRipgrep(query, uniqueRoots([...claude, ...codex]), rg, signal)
  signal?.throwIfAborted()
  if (stdout === 'missing') return { hits: [], unavailable: true }
  const hits: SessionHit[] = []
  for (const match of parseMatches(stdout)) {
    signal?.throwIfAborted()
    const hit = await describe(match, query, claude, codex)
    if (hit) hits.push(hit)
    if (hits.length === MAX_RESULTS) break
  }
  hits.push(...await searchScrollback(query, scrollback, signal))
  signal?.throwIfAborted()
  return { hits: hits.sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_RESULTS), unavailable: false }
}

export const sessionRoots = (
  home: string,
  scrollback: string,
  env: NodeJS.ProcessEnv = process.env,
  accounts?: string,
): SearchRoots => {
  const claudeConfig = env.CLAUDE_CONFIG_DIR ?? ''
  const codexHome = env.CODEX_HOME ?? ''
  return {
    claude: join(isAbsolute(claudeConfig) ? claudeConfig : join(home, '.claude'), 'projects'),
    codex: join(isAbsolute(codexHome) ? codexHome : join(home, '.codex'), 'sessions'),
    scrollback,
    accounts,
  }
}
