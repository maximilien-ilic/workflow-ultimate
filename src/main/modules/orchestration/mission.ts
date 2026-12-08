import { z } from 'zod'
import type { Mission } from '../../../shared/ipc'
import { readMissionFile, parseMission } from '../projects/mission-file'
import { gh } from '../review/pull-request'
import { readGithubRepo } from './github-sync'

const MILESTONES_PER_PAGE = 100
const GITHUB_HOST = 'github.com'
const milestones = z.array(z.object({ title: z.string(), open_issues: z.number().int(), closed_issues: z.number().int() }))

async function readBoss(root: string, title: string): Promise<Mission['boss']> {
  if (!title) return null
  try {
    const repo = await readGithubRepo(root)
    const query = `repos/${repo}/milestones?state=all&per_page=${MILESTONES_PER_PAGE}`
    const result = await gh(root, ['api', '--hostname', GITHUB_HOST, query, '--jq', '[.[] | {title, open_issues, closed_issues}]'])
    if (result.code !== 0) return null
    const found = milestones.parse(JSON.parse(result.stdout)).find((item) => item.title.toLowerCase() === title.toLowerCase())
    return found ? { title: found.title, open: found.open_issues, closed: found.closed_issues } : null
  } catch {
    return null
  }
}

export async function readMission(root: string): Promise<Mission | null> {
  const text = await readMissionFile(root)
  if (text === null) return null
  const parsed = parseMission(text)
  return { ...parsed, boss: await readBoss(root, parsed.bossTitle) }
}
