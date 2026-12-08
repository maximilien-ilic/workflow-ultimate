import { shell } from 'electron'
import { homedir } from 'node:os'
import { join, normalize } from 'node:path'
import { readFileSync } from 'node:fs'
import { type DatabaseSync } from 'node:sqlite'
import { memoryConfigSchema, type Project } from '../../../shared/ipc'
import type { MemoryConfig } from '../../../shared/memory'
import { getProject, repoInfo } from '../projects/registry'
import { handle } from '../shell/ipc'
import { appDirectory } from '../shell/paths'
import { writeAtomicJson } from '../shell/settings'
import { context, decide, notes, proposals, propose, tokenBound, withDirectory, writeJournal } from './vault'

const proposalGuide =
  'Proposition facultative en fin de réponse :\n```wu-memory\ntype | titre\ntexte de la note\n```'
const configFile = () => join(appDirectory('config'), 'memory.json')
function config(): MemoryConfig {
  try {
    return memoryConfigSchema.parse(JSON.parse(readFileSync(configFile(), 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { enabled: false, vault: join(homedir(), 'Documents', 'Obsidian'), budget: 1200 }
  }
}

function directory(settings: MemoryConfig, project: Project) {
  if (!settings.enabled) throw new Error('Mémoire désactivée')
  const slug = project.name.replace(/[^\p{L}\p{N}_-]/gu, '-').slice(0, 64)
  return join(settings.vault, 'Projets', slug + '-' + project.id)
}

const journalFile = (path: string, date: string) => join(path, 'Journal', date + '.md')

// Note du jour du projet où le bilan peut s'écrire, ou null si la mémoire est désactivée.
export function dailyNotePath(db: DatabaseSync, projectId: string, date: string): string | null {
  const settings = config()
  return settings.enabled ? journalFile(directory(settings, getProject(db, projectId)), date) : null
}

// Ajoute le bilan à la note du jour du projet. Renvoie le chemin de la note, ou null si la mémoire est désactivée.
export function writeDailyNote(db: DatabaseSync, projectId: string, date: string, text: string): string | null {
  const settings = config()
  if (!settings.enabled) return null
  const path = directory(settings, getProject(db, projectId))
  const written = withDirectory(path, true, (dir) => writeJournal(dir, date, text))
  if (!written) throw new Error('Le bilan du soir est déjà dans la note du jour.')
  return journalFile(path, date)
}

export function registerMemory(db: DatabaseSync) {
  const measurements = new Map<string, { baseline: number; attached: number }>()
  handle('memory:config', config)
  handle('memory:configure', (settings) => {
    if (settings.vault !== normalize(settings.vault) || settings.vault === '/')
      throw new Error('Coffre invalide')
    if (settings.enabled) withDirectory(settings.vault, true, () => null)
    writeAtomicJson(configFile(), settings)
    return settings
  })
  const folder = (id: string) => directory(config(), getProject(db, id))
  handle('memory:view', ({ projectId }) => {
    const path = folder(projectId)
    return withDirectory(path, true, (dir) => ({
      directory: path,
      notes: notes(dir),
      inbox: proposals(dir),
      ...(measurements.get(path) ?? { baseline: 0, attached: 0 }),
    }))
  })
  handle('memory:decide', ({ projectId, id, accept }) => {
    withDirectory(folder(projectId), false, (dir) => decide(dir, id, accept))
    return null
  })
  handle('memory:open', async ({ projectId, id }) => {
    const path = folder(projectId)
    withDirectory(path, false, (dir) => {
      if (!notes(dir).some((note) => note.id === id)) throw new Error('Note inconnue')
    })
    await shell.openExternal('obsidian://open?path=' + encodeURIComponent(join(path, id)))
    return null
  })
  return async (cwd: string, prompt: string) => {
    const settings = config()
    if (!settings.enabled) return
    const info = await repoInfo(cwd).catch(() => null)
    if (!info) return
    const row = db.prepare('SELECT id FROM projects WHERE git_dir=?').get(info.gitDir)
    if (!row) return
    const id = String(row.id)
    const path = directory(settings, getProject(db, id))
    const archive = withDirectory(path, true, (dir) =>
      context(notes(dir), prompt, settings.budget - tokenBound(proposalGuide + '\n\n\n')),
    )
    const text = [proposalGuide, archive].filter(Boolean).join('\n')
    // Un petit budget garde le lancement utilisable et ne dépasse jamais le plafond.
    const attached = tokenBound(text + '\n\n') <= settings.budget ? text : ''
    return {
      text: attached,
      started() {
        measurements.set(path, {
          baseline: tokenBound(prompt),
          attached: tokenBound(attached ? attached + '\n\n' : ''),
        })
      },
      propose(value: string) {
        if (config().enabled && folder(id) === path) withDirectory(path, false, (dir) => propose(dir, value))
      },
    }
  }
}
