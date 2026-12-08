import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Boss, EveningReview, MorningBriefing, Quest } from '../../../shared/briefing'
import type { AgentState } from '../../../shared/ipc'
import { writeDailyNote } from '../memory/ipc'
import { createTasks } from '../orchestration/tasks'
import { checkedProjectPath } from '../projects/registry'
import { gh } from '../review/pull-request'
import { handle } from '../shell/ipc'
import { appDirectory } from '../shell/paths'
import { writeAtomicJson } from '../shell/settings'
import type { ActivityLog } from './activity-log'

export const MAX_QUESTS = 3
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
const stateSchema = z.object({ acknowledgedAt: z.number().int().nonnegative() })

function readAcknowledgedAt(): number | null {
  try {
    return stateSchema.parse(JSON.parse(readFileSync(acknowledgedFile(), 'utf8'))).acknowledgedAt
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

function quests(db: DatabaseSync, projectId: string): Quest[] {
  return createTasks(db).list(projectId)
    .filter(({ status }) => status === 'todo')
    .slice(0, MAX_QUESTS)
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

function blockedSessions(db: DatabaseSync, since: number): string[] {
  const rows = db.prepare("SELECT cwd, state FROM agent_sessions WHERE state IN ('waiting', 'error') AND updated_at >= ? ORDER BY updated_at DESC")
    .all(since) as { cwd: string; state: AgentState }[]
  return rows.slice(0, SECTION_LIMIT).map(({ cwd, state }) => `${basename(cwd)} : ${BLOCKED_LABELS[state]}`)
}

const bulletList = (lines: string[], empty: string) => (lines.length > 0 ? lines : [empty]).map((line) => `- ${line}`)

function eveningText({ done, blocked, lever }: Pick<EveningReview, 'done' | 'blocked' | 'lever'>): string {
  return [
    '## Bilan du soir', '',
    '### Fait', ...bulletList(done, 'Rien de terminé aujourd’hui.'), '',
    '### Bloqué', ...bulletList(blocked, 'Rien ne bloque.'), '',
    '### Levier de demain', ...bulletList(lever ? [lever] : [], 'Aucune tâche à faire.'),
  ].join('\n')
}

export function registerBriefing(db: DatabaseSync, activity: ActivityLog, now: () => number = Date.now) {
  handle('briefing:morning', async ({ projectId }) => {
    const at = now()
    const acknowledgedAt = readAcknowledgedAt()
    const briefing: MorningBriefing = {
      due: acknowledgedAt === null || acknowledgedAt < startOfDay(at),
      away: activity.summary(acknowledgedAt ?? at - MORNING_FALLBACK_MS),
      boss: null,
      bossError: null,
      quests: quests(db, projectId),
    }
    try {
      briefing.boss = await readBoss(db, projectId)
    } catch (error) {
      briefing.bossError = error instanceof Error ? error.message : String(error)
    }
    return briefing
  })
  handle('briefing:acknowledge', () => {
    writeAtomicJson(acknowledgedFile(), { acknowledgedAt: now() })
    return null
  })
  handle('briefing:evening', ({ projectId }) => {
    const at = now()
    const day = startOfDay(at)
    const done = activity.summary(day).items
      .flatMap(({ kind, subject }) => (kind === 'pr' ? [subject] : kind === 'done' ? [`${subject} : agent terminé`] : []))
      .slice(0, SECTION_LIMIT)
    const parts = { done, blocked: blockedSessions(db, day), lever: quests(db, projectId)[0]?.title ?? null }
    const review: EveningReview = { ...parts, text: eveningText(parts), note: null, noteError: null }
    try {
      review.note = writeDailyNote(db, projectId, localDate(at), review.text)
    } catch (error) {
      review.noteError = error instanceof Error ? error.message : String(error)
    }
    return review
  })
}
