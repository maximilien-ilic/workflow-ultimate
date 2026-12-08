import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Mission } from '../../../shared/ipc'
import { gh } from '../review/pull-request'
import { readGithubRepo } from './github-sync'

// docs/MISSION.md : une section « ## Vision », « ## Anti-vision », « ## Mission » et « ## Boss » (titre du jalon GitHub).
const MISSION_DIR = 'docs'
const MISSION_FILE = 'MISSION.md'
const MAX_FILE_BYTES = 16 * 1024
export const MAX_SECTION_CHARS = 2000
const MILESTONES_PER_PAGE = 100
const GITHUB_HOST = 'github.com'
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
const SECTIONS = { vision: 'vision', 'anti vision': 'antiVision', mission: 'mission', boss: 'boss' } as const
const milestones = z.array(z.object({ title: z.string(), open_issues: z.number().int(), closed_issues: z.number().int() }))

type Parsed = Omit<Mission, 'boss'>

const sectionKey = (heading: string) =>
  SECTIONS[heading.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[-\s]+/g, ' ').trim() as keyof typeof SECTIONS]

export function parseMission(text: string): Parsed {
  const found: Partial<Record<(typeof SECTIONS)[keyof typeof SECTIONS], string[]>> = {}
  let current: string[] | undefined
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line)
    if (heading) {
      const key = sectionKey(heading[1]!)
      current = key && (found[key] ??= [])
    } else current?.push(line)
  }
  const body = (key: keyof typeof found) => (found[key] ?? []).join('\n').trim().slice(0, MAX_SECTION_CHARS)
  const bossLine = body('boss').split('\n', 1)[0]!.replace(/^[-*]\s+/, '').trim()
  return { vision: body('vision'), antiVision: body('antiVision'), mission: body('mission'), bossTitle: bossLine }
}

// Aucun lien symbolique n'est suivi (docs/ ni le fichier) : un projet ne peut pas faire lire un fichier extérieur.
// shortcut: /proc/self/fd ancre docs/ sous Linux ; prévoir un équivalent pour un autre système.
async function readMissionFile(root: string): Promise<string | null> {
  await using docs = await open(join(root, MISSION_DIR), directoryFlags).catch(() => undefined)
  if (!docs) return null
  await using file = await open(join(`/proc/self/fd/${docs.fd}`, MISSION_FILE), readFlags).catch(() => undefined)
  if (!file || !(await file.stat()).isFile()) return null
  const { buffer, bytesRead } = await file.read(Buffer.alloc(MAX_FILE_BYTES), 0, MAX_FILE_BYTES, 0)
  return buffer.toString('utf8', 0, bytesRead)
}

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
