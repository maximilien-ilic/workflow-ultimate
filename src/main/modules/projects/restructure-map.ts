import { posix } from 'node:path'
import { z } from 'zod'
import { ARCHIVE_FOLDER, MAX_MIGRATION_ROWS, migrationRowSchema, type MigrationRow } from '../../../shared/ipc'
import { jsonBlocks } from '../orchestration/planner'
import { NO_FSMONITOR, runGit } from './git-env'
import { refReader } from './project-read'

const INVALID = 'Carte de migration invalide'
const LIST_TREE_TIMEOUT_MS = 30_000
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
    const bare = !oldRelative.includes('/')
    const target = bare && !newRelative.startsWith('.') ? `./${newRelative}` : newRelative
    return replacePath(replacePath(current, bare ? `./${oldRelative}` : oldRelative, target), oldPath, newPath)
  }, text)
}

const lower = (path: string) => path.toLowerCase()

function parentsOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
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

async function checkReferrers(repo: string, revision: string, rows: MigrationRow[]) {
  const read = refReader(repo, revision)
  for (const { oldPath, referrers } of rows) {
    for (const referrer of referrers) {
      const text = await read(referrer)
      if (text === null || text.includes('\0'))
        throw new Error(`${referrer} (référent de ${oldPath}) n’est pas un fichier texte ordinaire de la base.`)
    }
  }
}

// Vérifie la carte contre la branche de base, jamais contre le dossier de travail.
export async function checkRows(repo: string, revision: string, rows: MigrationRow[]): Promise<void> {
  const parsed = mapSchema.safeParse(rows)
  if (!parsed.success) throw new Error(`${INVALID} : ${z.prettifyError(parsed.error)}`)
  checkShape(rows)
  checkPaths(await readTree(repo, revision), rows)
  await checkReferrers(repo, revision, rows)
}
