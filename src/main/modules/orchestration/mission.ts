import { z } from 'zod'
import type { Mission, MissionBoss } from '../../../shared/ipc'
import { readMissionFile, parseMission } from '../projects/mission-file'
import { gh } from '../review/pull-request'
import { readGithubRepo } from './github-sync'

const MILESTONES_PER_PAGE = 100
const GITHUB_HOST = 'github.com'
const milestones = z.array(z.object({ title: z.string(), open_issues: z.number().int(), closed_issues: z.number().int() }))

// shortcut: au-delà de 10 pages (1000 jalons), les suivants sont ignorés ; augmenter si un projet en a plus.
const MAX_MILESTONE_PAGES = 10
const MILESTONE_FIELDS = '[.[] | {title, open_issues, closed_issues}]'

async function fetchMilestonePage(root: string, repo: string, page: number) {
  const query = `repos/${repo}/milestones?state=all&per_page=${MILESTONES_PER_PAGE}&page=${page}`
  const result = await gh(root, ['api', '--hostname', GITHUB_HOST, query, '--jq', MILESTONE_FIELDS])
  if (result.code !== 0) throw new Error(result.error)
  return milestones.parse(JSON.parse(result.stdout))
}

// Lit les pages jusqu'au jalon cherché ; toute erreur, ou une page manquante au-delà de la borne, laisse le boss à null.
async function readBoss(root: string, title: string): Promise<MissionBoss | null> {
  if (!title) return null
  try {
    const repo = await readGithubRepo(root)
    for (let page = 1; page <= MAX_MILESTONE_PAGES; page++) {
      const items = await fetchMilestonePage(root, repo, page)
      const found = items.find((item) => item.title.toLowerCase() === title.toLowerCase())
      if (found) return { title: found.title, open: found.open_issues, closed: found.closed_issues }
      if (items.length < MILESTONES_PER_PAGE) return null
    }
    return null
  } catch {
    return null
  }
}

// Dernière lecture par dossier : le boss cherché est celui du texte affiché, même si le fichier change entre-temps.
// Bornée : au-delà, la plus ancienne est oubliée et le boss de ce dossier relit le fichier.
const MAX_KEPT_READS = 32
const lastReads = new Map<string, Promise<Mission | null>>()

async function readMissionText(root: string): Promise<Mission | null> {
  const text = await readMissionFile(root)
  return text === null ? null : parseMission(text)
}

export function readMission(root: string): Promise<Mission | null> {
  const read = readMissionText(root)
  lastReads.delete(root)
  lastReads.set(root, read)
  if (lastReads.size > MAX_KEPT_READS) lastReads.delete(lastReads.keys().next().value!)
  return read
}

// Sans lecture préalable du texte, le fichier est lu ici.
export async function readMissionBoss(root: string): Promise<MissionBoss | null> {
  const mission = await (lastReads.get(root) ?? readMission(root))
  return mission && readBoss(root, mission.bossTitle)
}
