import { createHash } from 'node:crypto'
import { mkdtempDisposable, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ReviewCommentSide, ReviewOmittedFile } from '../../../shared/ipc'
import type { TaskSize } from '../../../shared/task-size'
import { runGit } from '../projects/git-env'
import { changedFiles, fileVersions } from './changes'

type Hunk = Record<ReviewCommentSide, { start: number; count: number }>
type DiffFile = { path: string; oldPath?: string; patch: string; hunks: Hunk[]; signature: string }
const MAX_DIFF_BYTES = 1_000_000
const SMALL_DIFF = { files: 3, lines: 100 }
const MEDIUM_DIFF = { files: 10, lines: 500 }

function diffSize(files: DiffFile[], lines: number): TaskSize {
  if (files.length <= SMALL_DIFF.files && lines <= SMALL_DIFF.lines) return 'small'
  if (files.length <= MEDIUM_DIFF.files && lines <= MEDIUM_DIFF.lines) return 'medium'
  return 'large'
}

function readHunks(patch: string): Hunk[] {
  const headers = patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)
  return Array.from(headers, ([, before, deleted, after, added]) => ({
    before: { start: Number(before), count: Number(deleted ?? 1) },
    after: { start: Number(after), count: Number(added ?? 1) },
  }))
}

function signature({ before, after }: { before: string; after: string }): string {
  return createHash('sha256').update(JSON.stringify([before, after])).digest('hex')
}

async function gitPatch(directory: string, versions: { before: string; after: string }): Promise<string> {
  await Promise.all([
    writeFile(join(directory, 'before'), versions.before, { mode: 0o600 }),
    writeFile(join(directory, 'after'), versions.after, { mode: 0o600 }),
  ])
  // --no-index compare les mêmes contenus que Monaco, y compris les fichiers non suivis.
  return runGit(directory, [
    'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--text', '--no-color', '--unified=0',
    '--output-indicator-new=+', '--output-indicator-old=-', '--output-indicator-context= ',
    '--', 'before', 'after',
  ]).catch((error: { code?: number; stdout?: string }) => {
    if (error.code === 1 && error.stdout !== undefined) return error.stdout
    throw new Error('Impossible de lire le diff pour la relecture.')
  })
}

export async function readReviewDiff(repo: string) {
  const { mergeBase, head, headFiles, files } = await changedFiles(repo)
  const againstHead = new Set(headFiles)
  const diff: DiffFile[] = []
  const omittedFiles: ReviewOmittedFile[] = []
  let bytes = 0
  let lines = 0
  await using directory = await mkdtempDisposable(join(tmpdir(), 'wu-review-diff-'))
  for (const file of files) {
    const versions = await fileVersions(repo, againstHead.has(file.path) ? head : mergeBase, file)
    if (versions.binary) {
      omittedFiles.push({ path: file.path, reason: versions.omissionReason })
      continue
    }
    const raw = versions.before === versions.after ? '' : await gitPatch(directory.path, versions)
    const hunks = readHunks(raw)
    if (!hunks.length) {
      omittedFiles.push({ path: file.path, reason: 'Aucune ligne modifiée' })
      continue
    }
    const patch = `Fichier du diff : ${JSON.stringify(file.path)}\n${raw.slice(raw.indexOf('@@'))}`
    bytes += Buffer.byteLength(patch)
    if (bytes > MAX_DIFF_BYTES) throw new Error('Le diff est trop volumineux pour la relecture.')
    lines += hunks.reduce((total, hunk) => total + hunk.before.count + hunk.after.count, 0)
    diff.push({ path: file.path, oldPath: file.oldPath, patch, hunks, signature: signature(versions) })
  }
  return { diff, size: diffSize(diff, lines), omittedFiles }
}

// Un constat n’est ancré que si les versions affichées pour son fichier sont encore les mêmes.
export async function unchangedReviewFiles(repo: string, reviewed: DiffFile[], paths: Set<string>) {
  const { mergeBase, head, headFiles, files } = await changedFiles(repo)
  const againstHead = new Set(headFiles)
  const signatures = new Map(reviewed.map(({ path, signature }) => [path, signature]))
  const unchanged = new Set<string>()
  for (const file of files) {
    if (!paths.has(file.path)) continue
    const versions = await fileVersions(repo, againstHead.has(file.path) ? head : mergeBase, file)
    if (!versions.binary && signatures.get(file.path) === signature(versions)) unchanged.add(file.path)
  }
  return unchanged
}
