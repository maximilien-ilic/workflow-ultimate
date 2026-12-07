import { lstat, realpath } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { MigrationRow, RestructureResult } from '../../../shared/ipc'
import { pushBranch } from '../review/commit'
import { createPullRequest } from '../review/pull-request'
import { NO_FSMONITOR, runGit } from './git-env'
import { ensureDirectory, freeBranch } from './project-branch'
import { readRegularBytes, resolveBaseRevision, rewriteRegular } from './project-read'
import { checkRows, decodeUtf8, rewriteReferences } from './restructure-map'
import { createWorktree, removeWorktree } from './worktrees'

const BRANCH = 'chore/restructure-icm'
const TITLE = 'chore: restructurer le projet selon la méthode ICM'
const COMMIT_TIMEOUT_MS = 60_000

export type Publish = (worktree: string, branch: string, title: string, body: string) => Promise<string>

async function publishPullRequest(worktree: string, branch: string, title: string, body: string): Promise<string> {
  await pushBranch(worktree, branch)
  return (await createPullRequest(worktree, branch, title, body)).url
}

const cell = (text: string) => text.replaceAll('|', '\\|')

function pullRequestBody(rows: MigrationRow[]): string {
  const lines = rows.map((row) =>
    `| ${cell(row.oldPath)} | ${cell(row.newPath)} | ${row.role} | ${row.referrers.map(cell).join(', ') || '—'} |`)
  return [
    'Restructuration proposée par un agent selon la méthode ICM, puis validée ligne par ligne dans l’application.',
    '| Ancien chemin | Nouveau chemin | Rôle | Référents mis à jour |\n| --- | --- | --- | --- |\n' + lines.join('\n'),
    'Rien n’est supprimé : les fichiers « dead » sont rangés dans `_archive/`. Les consommateurs hors du dépôt (autres dépôts, tâches planifiées, configurations d’agent) ne sont pas connus : vérifiez-les avant de fusionner.',
  ].join('\n\n')
}

// Écrit d'abord les référents à leur ancien emplacement, puis déplace : un référent déplacé garde ses liens à jour.
// Les référents sont relus dans le worktree par une ouverture sans lien symbolique, bornée en taille, puis décodés
// en UTF-8 strict : ce que Git a vérifié à la base n'est pas une garantie sur le disque au moment de la lecture.
async function migrate(root: string, rows: MigrationRow[]): Promise<string[]> {
  const moved = new Map(rows.map(({ oldPath, newPath }) => [oldPath, newPath]))
  const changed: string[] = []
  for (const referrer of new Set(rows.flatMap((row) => row.referrers))) {
    const file = await readRegularBytes(root, referrer)
    if (typeof file === 'string') throw new Error(`${referrer} n’est pas un fichier ordinaire lisible dans le worktree (lien, inode partagé, taille ou type).`)
    const text = decodeUtf8(file.bytes)
    const final = moved.get(referrer) ?? referrer
    const next = rewriteReferences(text, referrer, final, rows)
    if (next === text) continue
    if (!(await rewriteRegular(root, referrer, next, file.identity))) throw new Error(`${referrer} n’a pas pu être réécrit (fichier remplacé ou lien).`)
    changed.push(final)
  }
  for (const { oldPath, newPath } of rows) {
    if (!(await ensureDirectory(root, posix.dirname(newPath)))) throw new Error(`${newPath} passe par un lien symbolique ou un fichier.`)
    // `git mv` déplacerait le fichier dans une destination déjà dossier : la destination exacte doit être libre.
    if (await lstat(join(root, newPath)).then(() => true, () => false)) throw new Error(`${newPath} existe déjà dans le worktree.`)
    await runGit(root, [...NO_FSMONITOR, 'mv', '--', oldPath, newPath])
    if (!(await lstat(join(root, newPath))).isFile()) throw new Error(`${oldPath} n’a pas été déplacé vers ${newPath}.`)
  }
  if (changed.length) await runGit(root, [...NO_FSMONITOR, 'add', '--', ...changed])
  return [...new Set([...moved.values(), ...changed])]
}

// Seule écriture de la restructuration : une branche neuve dans son worktree, issue de la branche par défaut.
// `baseRevision` est le SHA analysé : on refuse si la base a bougé. Les lignes sont revérifiées ici, le renderer ne fait pas autorité.
export async function applyRestructure(
  repo: string, workspaces: string, baseRevision: string, rows: MigrationRow[], publish: Publish = publishPullRequest,
): Promise<RestructureResult> {
  if (!rows.length) throw new Error('Aucune ligne à appliquer.')
  if ((await resolveBaseRevision(repo)) !== baseRevision)
    throw new Error('La branche de base a changé depuis l’analyse : relancez l’analyse avant d’appliquer.')
  await checkRows(repo, baseRevision, rows)
  const branch = await freeBranch(repo, BRANCH)
  const worktreePath = await createWorktree(repo, workspaces, { branch, create: true, base: baseRevision })
  let files: string[]
  try {
    const root = await realpath(worktreePath)
    files = await migrate(root, rows)
    await runGit(root, [...NO_FSMONITOR, 'commit', '-q', '-m', TITLE], COMMIT_TIMEOUT_MS)
  } catch (error) {
    // Rien n'a été publié : la branche neuve et son worktree ne contiennent que ce qui vient d'échouer.
    await removeWorktree(repo, worktreePath, { force: true }).catch(() => {})
    await runGit(repo, [...NO_FSMONITOR, 'branch', '-D', branch]).catch(() => {})
    throw error
  }
  try {
    const pullRequestUrl = await publish(worktreePath, branch, TITLE, pullRequestBody(rows))
    return { worktreePath, branch, files, pullRequestUrl, pullRequestError: null }
  } catch (error) {
    return { worktreePath, branch, files, pullRequestUrl: null, pullRequestError: (error as Error).message }
  }
}
