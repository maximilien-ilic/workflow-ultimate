import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcRequest, MigrationRow } from '../../../shared/ipc'
import type { Effort } from '../../../shared/model-routing'
import { defaultRoute } from '../../../shared/model-routing'
import type { TaskSize } from '../../../shared/task-size'
import { readOnlyArgs, restrictedArgs, runReadOnlyAgent, stdinPromptArgs } from '../agents/read-only'
import { checkRows, isRegular, parseMigrationMap, readTree } from './restructure-map'
import { NO_FSMONITOR, runGit } from './git-env'
import { resolveBaseRevision } from './project-read'

type Agent = IpcRequest<'projects:restructurePlan'>['agent']

// Seuils de taille du projet (fichiers suivis) pour choisir le modèle.
const SMALL_PROJECT_FILES = 100
const LARGE_PROJECT_FILES = 1000
// La liste passe dans l'argument de l'agent, limité à 128 Kio (MAX_ARG_STRLEN) : au-delà de ce budget en octets UTF-8,
// l'agent explore lui-même. Les instructions (< 4 Kio) tiennent dans la marge.
export const MAX_LIST_BYTES = 100_000

const sizeOf = (files: number): TaskSize => (files <= SMALL_PROJECT_FILES ? 'small' : files <= LARGE_PROJECT_FILES ? 'medium' : 'large')

// Le modèle suit la taille du projet ; Codex garde le sien tant que son catalogue n'est pas lu.
export function restructureChoice(agent: Agent, files: number): { model?: string; effort: Effort } {
  const { model, effort } = defaultRoute(agent, sizeOf(files), [])
  return { ...(model && { model }), effort }
}

const fileLine = (file: string) => `- ${file}`

// Garde les premiers chemins dont les lignes (avec leur retour à la ligne) tiennent dans MAX_LIST_BYTES.
function fitInBudget(files: string[]): string[] {
  let bytes = 0
  const fitting = files.findIndex((file) => (bytes += Buffer.byteLength(fileLine(file)) + 1) > MAX_LIST_BYTES)
  return fitting === -1 ? files : files.slice(0, fitting)
}

// La méthode ICM (mode Restructure) est reprise ici ; les scripts du skill ne sont jamais lancés.
export function restructurePrompt(files: string[]): string {
  const listed = fitInBudget(files)
  const truncated = files.length > listed.length ? `\n(liste tronquée : ${files.length - listed.length} fichiers de plus)` : ''
  return [
    'Tu restructures ce dépôt avec la méthode ICM (mode Restructure), en lecture seule. Ne modifie aucun fichier, ' +
      'et ne lance jamais de script du skill icm-architect ni aucune commande qui écrit.',
    '1. Inventaire : lis l’arborescence ci-dessous sans rien toucher ; pour chaque zone, vois ce que c’est et ce qui y renvoie.',
    '2. Classe chaque fichier à déplacer : "catalog" (identité et routage : AGENTS.md, index), "contract" (comment une étape ' +
      'travaille : un CONTEXT.md), "factory" (référence stable : règles, schémas, gabarits), "product" (artefact propre à une exécution) ' +
      'ou "dead" (périmé, dupliqué ou remplacé).',
    '3. Pour chaque fichier, cherche ses référents, c’est-à-dire ce qui pointe vers lui : liens, chemins `../`, scripts, configurations, CI. ' +
      'Une absence d’usage apparent n’est pas une preuve : ne propose "dead" que si rien ne le référence.',
    '4. Propose une carte de migration minimale : ne liste que les fichiers à déplacer, jamais ceux qui restent en place. ' +
      'Un fichier "dead" va dans `_archive/` sous son chemin d’origine : rien n’est jamais supprimé. Un dossier = un rôle ; ' +
      'les noms d’étape sont numérotés (`01_`, `02_`) seulement quand l’ordre compte.',
    'Réponds uniquement par un tableau JSON, sans autre texte. Chaque élément a quatre champs : "oldPath" et "newPath" ' +
      '(chemins relatifs à la racine du dépôt, jamais absolus ni avec `..`), "role" (catalog, contract, factory, product ou dead) ' +
      'et "referrers" (chemins des fichiers du dépôt qui pointent vers oldPath, [] s’il n’y en a pas). Les chemins sont ceux de la branche par défaut.',
    `Fichiers :\n${listed.map(fileLine).join('\n')}${truncated}`,
  ].join('\n\n')
}

const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null']

// L'agent lit une copie détachée de la révision validée : le checkout courant (branche, modifications) n'est ni lu ni touché.
async function withRevisionCopy<T>(repo: string, revision: string, use: (dir: string) => Promise<T>): Promise<T> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'wu-restructure-')))
  const dir = join(parent, 'revision')
  try {
    // Aucun hook du dépôt (post-checkout…) ne doit s'exécuter pendant une analyse en lecture seule.
    await runGit(repo, [...NO_FSMONITOR, ...NO_HOOKS, 'worktree', 'add', '--detach', dir, revision])
    return await use(dir)
  } finally {
    await runGit(repo, [...NO_FSMONITOR, 'worktree', 'remove', '--force', dir]).catch(() => {})
    await rm(parent, { recursive: true, force: true })
  }
}

// Lecture seule (outils restreints, sans hook) : l'agent propose une carte, rien n'est déplacé. Chaque ligne est revérifiée contre la branche de base.
export async function planRestructure(
  repo: string,
  agent: Agent,
  bins: Record<Agent, string>,
  run = runReadOnlyAgent,
): Promise<{ baseRevision: string; rows: MigrationRow[] }> {
  const revision = await resolveBaseRevision(repo)
  const tree = await readTree(repo, revision)
  const files = [...tree].filter(([, entry]) => isRegular(entry)).map(([path]) => path).sort()
  const args = [...readOnlyArgs(agent, restructureChoice(agent, files.length)), ...restrictedArgs(agent), ...stdinPromptArgs(agent)]
  const prompt = restructurePrompt(files)
  const rows = parseMigrationMap(await withRevisionCopy(repo, revision, (dir) => run(agent, bins[agent], args, dir, prompt)))
  await checkRows(repo, revision, rows)
  return { baseRevision: revision, rows }
}
