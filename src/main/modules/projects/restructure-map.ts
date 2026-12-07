import { execFile } from 'node:child_process'
import { posix } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { ARCHIVE_FOLDER, MAX_MIGRATION_ROWS, migrationRowSchema, type MigrationRow } from '../../../shared/ipc'
import { jsonBlocks } from '../orchestration/planner'
import { gitEnv, NO_FSMONITOR, runGit } from './git-env'
import { MAX_READ_BYTES } from './project-read'

const INVALID = 'Carte de migration invalide'
const LIST_TREE_TIMEOUT_MS = 30_000
const READ_BLOB_TIMEOUT_MS = 10_000
const exec = promisify(execFile)
const REGULAR_FILE_MODES = new Set(['100644', '100755'])
// Un chemin n'est remplacé que s'il n'est ni la fin d'un autre chemin ni le début d'un autre nom.
const NOT_AFTER_PATH = '(?<![\\w./-])'
const NOT_BEFORE_NAME = '(?![\\w-]|\\.\\w)'

type TreeEntry = { mode: string; sha: string }

// Tous les fichiers de la révision, sans jamais passer par le dossier de travail ni suivre un lien.
export async function readTree(repo: string, revision: string): Promise<Map<string, TreeEntry>> {
  const listed = await runGit(repo, [...NO_FSMONITOR, 'ls-tree', '-r', '-z', '--full-tree', revision], LIST_TREE_TIMEOUT_MS)
  const entries = listed.split('\0').filter(Boolean).map((line): [string, TreeEntry] => {
    const tab = line.indexOf('\t')
    const [mode = '', , sha = ''] = line.slice(0, tab).split(' ')
    return [line.slice(tab + 1), { mode, sha }]
  })
  return new Map(entries)
}

export const isRegular = (entry: TreeEntry | undefined) => entry !== undefined && REGULAR_FILE_MODES.has(entry.mode)

// Rien n'est supprimé : un fichier « dead » va toujours dans _archive/, sous son chemin d'origine.
const archivePath = (oldPath: string, newPath: string) =>
  newPath.startsWith(`${ARCHIVE_FOLDER}/`) ? newPath : `${ARCHIVE_FOLDER}/${oldPath}`

function archiveDead(item: unknown): unknown {
  const row = item as Partial<Record<keyof MigrationRow, unknown>> | null
  if (row?.role !== 'dead' || typeof row.oldPath !== 'string' || typeof row.newPath !== 'string') return item
  return { ...row, newPath: archivePath(row.oldPath, row.newPath) }
}

const mapSchema = z.array(migrationRowSchema).min(1, 'aucune ligne').max(MAX_MIGRATION_ROWS, `plus de ${MAX_MIGRATION_ROWS} lignes`)

const mapOf = (block: unknown) => {
  const list = Array.isArray(block) ? block : (block as { migration?: unknown } | null)?.migration
  return Array.isArray(list) ? list.map(archiveDead) : list
}

// Le premier bloc JSON qui respecte le schéma gagne ; sinon on rend l'erreur du premier bloc trouvé.
export function parseMigrationMap(output: string): MigrationRow[] {
  let firstError: z.ZodError | undefined
  for (const block of jsonBlocks(output)) {
    const parsed = mapSchema.safeParse(mapOf(block))
    if (parsed.success) return parsed.data
    firstError ??= parsed.error
  }
  if (firstError) throw new Error(`${INVALID} : ${z.prettifyError(firstError)}`)
  throw new Error(`${INVALID} : aucune liste JSON valide dans la réponse de l’agent.`)
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const replacePath = (text: string, from: string, to: string) =>
  text.replace(new RegExp(NOT_AFTER_PATH + escapeRegExp(from) + NOT_BEFORE_NAME, 'g'), () => to)

// `../x` est déjà explicite ; un nom qui commence par un point (`.guides/x`) reçoit le préfixe comme les autres.
const isParent = (relative: string) => relative.startsWith('../')
const explicit = (relative: string) => (isParent(relative) ? relative : `./${relative}`)

// shortcut: seuls le chemin depuis la racine et les liens relatifs explicites (`./x`, `../x`, `dossier/x`) sont suivis ;
// un nom nu (`x.md`), une URL ou un chemin construit par du code restent à relire dans la PR. À revoir si cela manque.
export function rewriteReferences(
  text: string, referrerOld: string, referrerNew: string, moves: Pick<MigrationRow, 'oldPath' | 'newPath'>[],
): string {
  const oldDir = posix.dirname(referrerOld)
  const newDir = posix.dirname(referrerNew)
  return moves.reduce((current, { oldPath, newPath }) => {
    const oldRelative = posix.relative(oldDir, oldPath)
    const newRelative = posix.relative(newDir, newPath)
    const dotted = replacePath(current, explicit(oldRelative), explicit(newRelative))
    // Sans préfixe, seul un lien avec dossier (`dossier/x`) est suivi : un nom nu reste à relire.
    const plain = oldRelative.includes('/') && !isParent(oldRelative) ? replacePath(dotted, oldRelative, newRelative) : dotted
    return replacePath(plain, oldPath, newPath)
  }, text)
}

const lower = (path: string) => path.toLowerCase()

function parentsOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

// Un chemin ne peut pas être à la fois un fichier et le dossier d'une autre destination (casse ignorée).
function checkOverlaps(rows: MigrationRow[]) {
  const targets = rows.map(({ newPath }) => ({ path: newPath, folded: lower(newPath) }))
  for (const parent of targets) {
    const child = targets.find(({ folded }) => folded.startsWith(`${parent.folded}/`))
    if (child) throw new Error(`${parent.path} et ${child.path} se recouvrent : une destination est le dossier de l’autre.`)
  }
}

function checkShape(rows: MigrationRow[]) {
  const olds = new Set(rows.map(({ oldPath }) => oldPath))
  const news = new Set<string>()
  const seen = new Set<string>()
  for (const { oldPath, newPath, role } of rows) {
    if (seen.has(oldPath)) throw new Error(`${oldPath} apparaît plusieurs fois dans la carte.`)
    seen.add(oldPath)
    if (news.has(lower(newPath))) throw new Error(`${newPath} est la même destination que celle d’une autre ligne.`)
    news.add(lower(newPath))
    if (olds.has(newPath)) throw new Error(`${newPath} est l’ancien chemin d’une autre ligne : chaîne de déplacements refusée.`)
    if (role === 'dead' && !newPath.startsWith(`${ARCHIVE_FOLDER}/`))
      throw new Error(`${oldPath} est « dead » : il se range dans ${ARCHIVE_FOLDER}/, jamais ailleurs.`)
  }
  checkOverlaps(rows)
}

function checkPaths(tree: Map<string, TreeEntry>, rows: MigrationRow[]) {
  const tracked = [...tree.keys()].map(lower)
  const trackedFiles = new Set(tracked)
  for (const { oldPath, newPath } of rows) {
    if (!tree.has(oldPath)) throw new Error(`${oldPath} est absent de la branche de base.`)
    if (!isRegular(tree.get(oldPath))) throw new Error(`${oldPath} n’est pas un fichier ordinaire (lien symbolique ou sous-module).`)
    const target = lower(newPath)
    if (tracked.some((path) => path === target || path.startsWith(`${target}/`)))
      throw new Error(`${newPath} existe déjà dans la branche de base (à la casse près).`)
    if (parentsOf(target).some((parent) => trackedFiles.has(parent)))
      throw new Error(`${newPath} passe par un fichier ou un lien symbolique existant.`)
  }
}

// Décodage strict : une réécriture ne doit jamais remplacer silencieusement un octet invalide. Le BOM est conservé.
export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}

async function readBlob(repo: string, sha: string): Promise<Buffer> {
  const { stdout } = await exec('git', ['-C', repo, ...NO_FSMONITOR, 'cat-file', 'blob', sha], {
    env: gitEnv(), encoding: 'buffer', maxBuffer: MAX_READ_BYTES, timeout: READ_BLOB_TIMEOUT_MS,
  })
  return stdout
}

// Un référent n'est réécrit que s'il est du texte UTF-8 valide ; sinon la ligne n'est pas applicable.
async function checkReferrers(repo: string, tree: Map<string, TreeEntry>, rows: MigrationRow[]) {
  for (const { oldPath, referrers } of rows) {
    for (const referrer of referrers) {
      const entry = tree.get(referrer)
      const reason = !isRegular(entry) ? 'n’est pas un fichier ordinaire de la base'
        : await readBlob(repo, entry!.sha).then((bytes) => {
          if (bytes.includes(0)) return 'est binaire'
          try {
            decodeUtf8(bytes)
            return ''
          } catch {
            return 'n’est pas de l’UTF-8 valide'
          }
        }, () => `dépasse ${MAX_READ_BYTES} octets ou est illisible`)
      if (reason) throw new Error(`${referrer} (référent de ${oldPath}) ${reason} : la carte ne peut pas être appliquée : traitez ce référent à la main, puis relancez l’analyse.`)
    }
  }
}

// Vérifie la carte contre la branche de base, jamais contre le dossier de travail.
export async function checkRows(repo: string, revision: string, rows: MigrationRow[]): Promise<void> {
  const parsed = mapSchema.safeParse(rows)
  if (!parsed.success) throw new Error(`${INVALID} : ${z.prettifyError(parsed.error)}`)
  checkShape(rows)
  const tree = await readTree(repo, revision)
  checkPaths(tree, rows)
  await checkReferrers(repo, tree, rows)
}
