import { basename } from 'node:path'
import type { ReviewGuardAlert } from '../../../shared/ipc'
import { GIT_MAX_OUTPUT_MIB, NO_FSMONITOR, runGit } from '../projects/git-env'
import { insideWorktree, parseNameStatus, readAfter, type ChangedFile } from './changes'

const LARGE_FILE_BYTES = 5_000_000
const DOTENV_FILE = /^\.env(?:\.|$)(?!(?:example|sample|template)$)/
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/
const GITHUB_TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/
const AWS_KEY = /\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}\b|aws_secret_access_key\s*['"]?\s*[:=]\s*['"]?[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/]))/i
const OPENAI_KEY = /\bsk-(?:(?:proj-|svcacct-|admin-)[A-Za-z0-9_-]{48,}|[A-Za-z0-9]{48}(?![A-Za-z0-9_-]))/
const ANTHROPIC_KEY = /\bsk-ant-[A-Za-z0-9_-]{20,}/
const DISABLED_TEST = /\b(?:(?:test|it|describe|suite|specify|context)\.(?:skip|only|todo|fixme|skipIf|runIf|concurrent\.(?:skip|only)|serial\.(?:skip|only))|(?:xit|xtest|xdescribe|xspecify|fdescribe))\s*(?:\(|\.each\b|\??\.)|\b(?:pytest\.mark\.(?:skip|skipif)|unittest\.skip(?:If|Unless)?|(?:t|this)\.skip\s*\()/
const FOCUSED_TEST = /(?:^|;)[ \t]*fit[ \t]*(?:\(|\.each\b)/m
const PENDING_TEST = /(?:^|;)[ \t]*pending[ \t]*\(/m
const TEST_PATH = /(?:^|\/)(?:tests?|specs?|__tests__)\/|\.(?:test|spec)\.[^/]+$/
const SECRET_RULES = [
  [PRIVATE_KEY, 'En-tête de clé privée'],
  [GITHUB_TOKEN, 'Jeton GitHub potentiel'],
  [AWS_KEY, 'Clé AWS potentielle'],
  [OPENAI_KEY, 'Clé OpenAI potentielle'],
  [ANTHROPIC_KEY, 'Clé Anthropic potentielle'],
] as const

export function assertSafeReviewPatch({ path, oldPath, patch }: { path: string; oldPath?: string; patch: string }): void {
  const dotenv = [path, oldPath].find((candidate) => candidate !== undefined && DOTENV_FILE.test(basename(candidate)))
  const reason = dotenv ? 'Fichier .env' : SECRET_RULES.find(([pattern]) => pattern.test(patch))?.[1]
  if (!reason) return
  const safePath = SECRET_RULES.reduce((display, [pattern]) =>
    display.replace(new RegExp(pattern.source, pattern.flags + 'g'), '[masqué]'), dotenv ?? path)
  throw new Error(`Relecture bloquée pour ${JSON.stringify(safePath)} : ${reason}.`)
}

const DIFF = [
  ...NO_FSMONITOR, '--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv',
  '--no-color', '--no-renames', '--ignore-submodules=all',
]

function addedLines(patch: string): string {
  let inHunk = false
  return patch.split('\n').flatMap((line) => {
    if (line.startsWith('@@ ')) inHunk = true
    return inHunk && line.startsWith('+') ? [line.slice(1)] : []
  }).join('\n')
}

async function newFileText(repo: string, path: string, ref?: string): Promise<string | undefined> {
  if (ref) {
    const entry = await runGit(repo, ['--literal-pathspecs', 'ls-tree', '-l', '-z', ref, '--', path])
    const size = /^\d{6} blob [a-f0-9]+ +(\d+)\t/.exec(entry)?.[1]
    if (size === undefined) return ''
    if (Number(size) > LARGE_FILE_BYTES) return undefined
    const text = await runGit(repo, ['cat-file', 'blob', `${ref}:${path}`])
    return text.includes('\0') ? '' : text
  }
  const bytes = await readAfter(repo, path, LARGE_FILE_BYTES)
  if (!bytes || bytes.length > LARGE_FILE_BYTES) return undefined
  return bytes.includes(0) ? '' : bytes.toString('utf8')
}

async function modifiedFileText(repo: string, path: string, refs: string[]): Promise<string | undefined> {
  try {
    return addedLines(await runGit(repo, [
      ...DIFF, '--unified=0', '--output-indicator-new=+', ...refs, '--', path,
    ]))
  } catch (cause) {
    const error = cause as NodeJS.ErrnoException
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && error.message.startsWith('stdout ')) return undefined
    throw cause
  }
}

async function inspectFile(repo: string, file: ChangedFile, refs: string[]): Promise<ReviewGuardAlert[]> {
  const { path, status } = file
  if (status === 'deleted') return []
  const alerts: ReviewGuardAlert[] = []
  const add = (reason: string) => alerts.push({ path, reason })
  if (DOTENV_FILE.test(basename(path))) add('Fichier .env')
  const text = status === 'added'
    ? await newFileText(repo, path, refs[1])
    : await modifiedFileText(repo, path, refs)
  if (text === undefined) {
    add(status === 'added'
      ? 'Nouveau fichier de plus de 5 Mo'
      : `Analyse partielle : le patch dépasse la limite de ${GIT_MAX_OUTPUT_MIB} Mio.`)
    return alerts
  }
  for (const [pattern, reason] of SECRET_RULES) {
    if (pattern.test(text)) add(reason)
  }
  // Jasmine appelle pending() sans argument, comme peuvent le faire des fonctions ordinaires.
  if (DISABLED_TEST.test(text) || FOCUSED_TEST.test(text) || (TEST_PATH.test(path) && PENDING_TEST.test(text))) {
    add('Marqueur de test désactivé ou exclusif')
  }
  return alerts
}

async function inspectDiff(repo: string, refs: string[], selected?: string[]): Promise<ReviewGuardAlert[]> {
  const files = parseNameStatus(await runGit(repo, [...DIFF, '--name-status', '-z', ...refs, '--', ...(selected ?? [])]))
  if (selected) {
    const untracked = await runGit(repo, [
      ...NO_FSMONITOR, '--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', ...selected,
    ])
    for (const path of untracked.split('\0').filter(Boolean)) {
      const index = files.findIndex((file) => file.path === path)
      const added = { path, status: 'added' } as const
      if (index === -1) files.push(added)
      // Une suppression indexée suivie d’une recréation ne produit pas de patch pour le nouveau contenu.
      else if (files[index]?.status === 'deleted') files[index] = added
    }
  }
  const alerts: ReviewGuardAlert[] = []
  for (const file of files) {
    insideWorktree(repo, file.path)
    alerts.push(...await inspectFile(repo, file, refs))
  }
  return alerts
}

export async function reviewGuards(repo: string, selected?: string[]): Promise<ReviewGuardAlert[]> {
  const emptyTree = () => runGit(repo, ['hash-object', '-t', 'tree', '/dev/null'])
  if (selected) {
    const head = await runGit(repo, ['rev-parse', '--verify', 'HEAD']).catch(emptyTree)
    return inspectDiff(repo, [head], selected)
  }
  const upstream = await runGit(repo, ['rev-parse', '--symbolic-full-name', '@{upstream}']).catch(() => '')
  // shortcut: le push s'appuie sur le dernier état distant connu localement, à revoir si la revue rafraîchit les refs avant un push.
  const excluded = upstream ? [`^${upstream}`] : ['--not', '--remotes=origin']
  const commits = await runGit(repo, ['rev-list', '--parents', 'HEAD', ...excluded])
  const unique = new Map<string, ReviewGuardAlert>()
  for (const line of commits.split('\n').filter(Boolean)) {
    const [sha, parent] = line.split(' ') as [string, string?]
    for (const alert of await inspectDiff(repo, [parent ?? await emptyTree(), sha])) {
      unique.set(JSON.stringify(alert), alert)
    }
  }
  return [...unique.values()]
}
