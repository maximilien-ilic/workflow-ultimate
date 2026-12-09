import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Boss, EveningReview, MorningBriefing, ProposedQuest } from '../../../shared/briefing'
import type { AgentState } from '../../../shared/ipc'
import { dailyNotePath, writeDailyNote } from '../memory/ipc'
import { createTasks } from '../orchestration/tasks'
import { checkedProjectPath, repoInfo } from '../projects/registry'
import { gh } from '../review/pull-request'
import { handle } from '../shell/ipc'
import { appDirectory } from '../shell/paths'
import { writeAtomicJson } from '../shell/settings'
import { prBranchSuffix, type ActivityLog } from './activity-log'

export const MAX_PROPOSED_QUESTS = 3
// Sans acquittement connu, le briefing couvre la dernière journée.
export const MORNING_FALLBACK_MS = 24 * 3_600_000
const SECTION_LIMIT = 5
const MAX_BOSS_TITLE = 200
const GITHUB_HOST = 'github.com'
// Le jalon ouvert à l'échéance la plus proche ; `null` quand le dépôt n'en a aucun.
const BOSS_FILTER = '.[0] | if . then {title, url: .html_url, closed: .closed_issues, open: .open_issues} else null end'
const BLOCKED_LABELS: Partial<Record<AgentState, string>> = { waiting: 'attend une réponse', error: 'en erreur' }

const bossSchema = z.object({
  title: z.string().transform((title) => title.slice(0, MAX_BOSS_TITLE)),
  url: z.url({ protocol: /^https$/ }),
  closed: z.number().int().min(0),
  open: z.number().int().min(0),
}).nullable()

const acknowledgedFile = () => join(appDirectory('config'), 'briefing.json')
// `acknowledgedAt` : le journal est acquitté jusqu'à cet instant. `clickedAt` : quand « Briefing lu » a été cliqué, ce qui
// masque le briefing jusqu'à la fin de la journée (absent des anciens fichiers : on prend `acknowledgedAt`).
const stateSchema = z.object({ acknowledgedAt: z.number().int().nonnegative(), clickedAt: z.number().int().nonnegative().optional() })

function readAcknowledgement(): { acknowledgedAt: number; clickedAt: number } | null {
  try {
    const { acknowledgedAt, clickedAt } = stateSchema.parse(JSON.parse(readFileSync(acknowledgedFile(), 'utf8')))
    return { acknowledgedAt, clickedAt: clickedAt ?? acknowledgedAt }
  } catch {
    return null
  }
}

function startOfDay(at: number): number {
  const day = new Date(at)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

function localDate(at: number): string {
  const day = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
}

function proposedQuests(db: DatabaseSync, projectId: string): ProposedQuest[] {
  return createTasks(db).list(projectId)
    .filter(({ status }) => status === 'todo')
    .slice(0, MAX_PROPOSED_QUESTS)
    .map(({ id, title }) => ({ id, title }))
}

async function readBoss(db: DatabaseSync, projectId: string): Promise<Boss | null> {
  const row = db.prepare('SELECT github_repo AS repo FROM projects WHERE id = ?').get(projectId) as { repo: string | null } | undefined
  if (!row?.repo) return null
  const query = `repos/${row.repo}/milestones?state=open&sort=due_on&direction=asc&per_page=1`
  const result = await gh(await checkedProjectPath(db, projectId), ['api', '--hostname', GITHUB_HOST, query, '--jq', BOSS_FILTER])
  if (result.code !== 0) throw new Error(result.error)
  const milestone = bossSchema.parse(JSON.parse(result.stdout))
  return milestone && { title: milestone.title, url: milestone.url, closed: milestone.closed, total: milestone.closed + milestone.open }
}

// Les dossiers de travail (principal ou worktrees liés) qui appartiennent au dépôt du projet.
async function projectCwds(db: DatabaseSync, projectId: string, cwds: (string | null)[]): Promise<Set<string>> {
  const { gitDir } = db.prepare('SELECT git_dir AS gitDir FROM projects WHERE id = ?').get(projectId) as { gitDir: string }
  const known = [...new Set(cwds)].filter((cwd): cwd is string => cwd !== null)
  const owned = await Promise.all(known.map(async (cwd) => ((await repoInfo(cwd).catch(() => null))?.gitDir === gitDir ? cwd : null)))
  return new Set(owned.filter((cwd): cwd is string => cwd !== null))
}

const projectBranches = (db: DatabaseSync, projectId: string) =>
  (db.prepare('SELECT agent_branch AS branch FROM tasks WHERE project_id = ? AND agent_branch IS NOT NULL').all(projectId) as { branch: string }[])
    .map(({ branch }) => branch)

const bulletList = (lines: string[], empty: string) => (lines.length > 0 ? lines : [empty]).map((line) => `- ${line}`)

function eveningText({ done, blocked, lever }: Pick<EveningReview, 'done' | 'blocked' | 'lever'>): string {
  return [
    '## Bilan du soir', '',
    '### Fait', ...bulletList(done, 'Rien de terminé aujourd’hui.'), '',
    '### Bloqué', ...bulletList(blocked, 'Rien ne bloque.'), '',
    '### Levier de demain', ...bulletList(lever ? [lever] : [], 'Aucune tâche à faire.'),
  ].join('\n')
}

// Fait, bloqué et levier du jour pour ce projet seulement : le journal d'activité et les sessions couvrent tous les projets.
async function eveningReview(db: DatabaseSync, activity: ActivityLog, projectId: string, at: number): Promise<EveningReview> {
  const day = startOfDay(at)
  const finished = activity.finished(day)
  const blockedRows = db.prepare("SELECT cwd, state FROM agent_sessions WHERE state IN ('waiting', 'error') AND updated_at >= ? ORDER BY updated_at DESC")
    .all(day) as { cwd: string; state: AgentState }[]
  const owned = await projectCwds(db, projectId, [...finished.map(({ cwd }) => cwd), ...blockedRows.map(({ cwd }) => cwd)])
  const branches = projectBranches(db, projectId)
  const done = finished
    .flatMap(({ kind, subject, cwd }) => {
      if (kind === 'pr') return branches.some((branch) => subject.endsWith(prBranchSuffix(branch))) ? [subject] : []
      return cwd && owned.has(cwd) ? [`${subject} : agent terminé`] : []
    })
    .slice(0, SECTION_LIMIT)
  const blocked = blockedRows.filter(({ cwd }) => owned.has(cwd)).slice(0, SECTION_LIMIT)
    .map(({ cwd, state }) => `${basename(cwd)} : ${BLOCKED_LABELS[state]}`)
  const parts = { done, blocked, lever: proposedQuests(db, projectId)[0]?.title ?? null }
  return { ...parts, text: eveningText(parts), target: dailyNotePath(db, projectId, localDate(at)), note: null, noteError: null }
}

export function registerBriefing(db: DatabaseSync, activity: ActivityLog, now: () => number = Date.now) {
  handle('briefing:morning', async ({ projectId }) => {
    const at = now()
    const acknowledgement = readAcknowledgement()
    const briefing: MorningBriefing = {
      due: acknowledgement === null || acknowledgement.clickedAt < startOfDay(at),
      computedAt: at,
      away: activity.summary(acknowledgement?.acknowledgedAt ?? at - MORNING_FALLBACK_MS),
      boss: null,
      bossError: null,
      proposedQuests: proposedQuests(db, projectId),
    }
    try {
      briefing.boss = await readBoss(db, projectId)
    } catch (error) {
      briefing.bossError = error instanceof Error ? error.message : String(error)
    }
    return briefing
  })
  handle('briefing:acknowledge', ({ through }) => {
    const clickedAt = now()
    // L'acquittement ne recule jamais : un `through` plus ancien que le précédent ne rend pas les événements lus.
    const acknowledgedAt = Math.max(Math.min(through ?? clickedAt, clickedAt), readAcknowledgement()?.acknowledgedAt ?? 0)
    writeAtomicJson(acknowledgedFile(), { acknowledgedAt, clickedAt })
    return null
  })
  // Aperçu : rien n'est écrit tant que l'utilisateur ne valide pas. Le clic écrit cet aperçu, avec sa date et sa destination.
  const previews = new Map<string, { date: string; review: EveningReview }>()
  handle('briefing:evening', async ({ projectId }) => {
    const at = now()
    const review = await eveningReview(db, activity, projectId, at)
    previews.set(projectId, { date: localDate(at), review })
    return review
  })
  handle('briefing:writeEvening', ({ projectId }) => {
    const preview = previews.get(projectId)
    if (!preview) throw new Error('Aucun aperçu à écrire : ouvrez le bilan du soir.')
    const { date, review } = preview
    const written: EveningReview = { ...review }
    try {
      if (dailyNotePath(db, projectId, date) !== review.target)
        throw new Error('Le coffre a changé depuis l’aperçu : ouvrez un nouvel aperçu du bilan du soir.')
      written.note = writeDailyNote(db, projectId, date, review.text)
    } catch (error) {
      written.noteError = error instanceof Error ? error.message : String(error)
    }
    return written
  })
}
