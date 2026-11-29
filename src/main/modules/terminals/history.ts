import {
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { BrowserWindow } from 'electron'
import type { z } from 'zod'
import {
  terminalHistorySchema,
  terminalLayoutSchema,
  type TerminalHistory,
  type TerminalLayout,
} from '../../../shared/ipc'
import { paneIds } from '../../../shared/terminal-history'
import { handle } from '../shell/ipc'
import type { registerTerminalHandlers } from './ipc'

const PRIVATE_FILE_MODE = 0o600
const PRIVATE_DIRECTORY_MODE = 0o700
const CLOSE_TIMEOUT_MS = 3_000
const MAX_HISTORY_READ_ATTEMPTS = 3
const LAYOUT_FILE = 'layout.json'

function readSaved<T>(path: string, schema: z.ZodType<T>): T | undefined {
  try {
    return schema.parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch (error) {
    reportUnreadable(path, error)
  }
}

function reportUnreadable(path: string, error: unknown): void {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
    console.error(`Fichier de terminaux illisible : ${path}`)
}

function writeSaved(path: string, value: TerminalLayout | TerminalHistory) {
  const temporary = `${path}.tmp`
  mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIRECTORY_MODE })
  // Un arrêt pendant l'écriture laisse la version précédente lisible.
  rmSync(temporary, { force: true })
  try {
    writeFileSync(temporary, JSON.stringify(value), { mode: PRIVATE_FILE_MODE, flag: 'wx' })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

function paneDirectories({ tabs }: TerminalLayout): Map<string, string> {
  return new Map(tabs.flatMap((tab) => paneIds(tab.tree).map((id) => [id, tab.cwd])))
}

function currentDirectory(pid: number | undefined): string | undefined {
  if (!pid) return
  try {
    const cwd = readlinkSync(`/proc/${pid}/cwd`)
    if (directoryExists(cwd)) return cwd
  } catch {
    // Un shell peut se terminer entre la lecture du PID et celle de son dossier.
  }
}

function directoryExists(cwd: string): boolean {
  try {
    return statSync(cwd, { throwIfNoEntry: false })?.isDirectory() ?? false
  } catch {
    return false
  }
}

function readHistories(file: (id: string) => string, panes: Map<string, string>) {
  const restored = new Map<string, TerminalHistory>()
  for (const [id, cwd] of panes) {
    const saved = readSaved(file(id), terminalHistorySchema)
    if (saved) restored.set(id, { ...saved, cwd: directoryExists(saved.cwd) ? saved.cwd : cwd })
  }
  return restored
}

async function readLatestHistory(path: string, fallbackDirectory: string): Promise<TerminalHistory | undefined> {
  try {
    const saved = terminalHistorySchema.parse(JSON.parse(await readFile(path, 'utf8')))
    const directory = await stat(saved.cwd).catch(() => undefined)
    return { ...saved, cwd: directory?.isDirectory() ? saved.cwd : fallbackDirectory }
  } catch (error) {
    reportUnreadable(path, error)
  }
}

function removeOrphanedHistories(directory: string, panes: ReadonlyMap<string, string>): void {
  try {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() || entry.name === LAYOUT_FILE) continue
      const id = entry.name.replace(/(?:\.json)?\.tmp$|\.json$/, '')
      if (id !== entry.name && !panes.has(id)) rmSync(join(directory, entry.name), { force: true })
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.error('Nettoyage des historiques de terminaux impossible', error)
  }
}

export function registerTerminalHistory(
  directory: string,
  terminals: Pick<ReturnType<typeof registerTerminalHandlers>, 'isOpen' | 'processId'>,
) {
  const layoutFile = join(directory, LAYOUT_FILE)
  const historyFile = (id: string) => join(directory, `${id}.json`)
  let layout = readSaved(layoutFile, terminalLayoutSchema) ?? { tabs: [], activeTab: null }
  let panes = paneDirectories(layout)
  removeOrphanedHistories(directory, panes)
  const lastDirectories = new Map<string, string>()
  // Le rejeu du renderer ajoute le flux du PTY courant à cette base fixe, y compris après un split.
  const restored = readHistories(historyFile, panes)

  let revision = 0

  handle('terminal:workspace', async (_, { sender }) => {
    const listLivePanes = () => [...panes.keys()].filter((id) => terminals.isOpen(id, sender))
    for (let attempt = 0; attempt < MAX_HISTORY_READ_ATTEMPTS; attempt++) {
      const readingRevision = revision
      const livePanes = listLivePanes()
      const live = new Set(livePanes)
      const pending = [...panes].filter(([id]) => !live.has(id) && lastDirectories.has(id))
      if (pending.length === 0) return { layout, livePanes, historyPanes: [...restored.keys()] }

      const histories = await Promise.all(
        pending.map(async ([id, cwd]) => ({ id, history: await readLatestHistory(historyFile(id), cwd) })),
      )
      // Un volet peut être fermé, sauvegardé ou perdre son PTY pendant la lecture.
      if (readingRevision !== revision) continue
      const currentLive = listLivePanes()
      if (currentLive.length !== live.size || currentLive.some((id) => !live.has(id))) continue

      // Sans PTY à rejouer, le dernier instantané durable devient la base du prochain shell.
      for (const { id, history } of histories) if (history) restored.set(id, history)
      return { layout, livePanes, historyPanes: [...restored.keys()] }
    }
    // Des changements répétés ne doivent pas bloquer la restauration du renderer.
    return { layout, livePanes: listLivePanes(), historyPanes: [...restored.keys()] }
  })
  handle('terminal:loadHistory', ({ id }) => restored.get(id) ?? null)
  handle('terminal:saveLayout', (next) => {
    const nextPanes = paneDirectories(next)
    const removed = [...panes.keys()].filter((id) => !nextPanes.has(id))
    // Conserver les historiques de la dernière disposition durable tant que l’écriture peut échouer.
    writeSaved(layoutFile, next)
    layout = next
    panes = nextPanes
    revision++
    for (const id of removed) {
      restored.delete(id)
      lastDirectories.delete(id)
      rmSync(historyFile(id), { force: true })
      rmSync(`${historyFile(id)}.tmp`, { force: true })
      rmSync(join(directory, `${id}.tmp`), { force: true })
    }
    return null
  })
  handle('terminal:saveHistory', ({ id, ...screen }) => {
    const originalDirectory = panes.get(id)
    if (!originalDirectory) return null // Un instantané en vol peut arriver après la fermeture du volet.
    const cwd =
      currentDirectory(terminals.processId(id)) ??
      lastDirectories.get(id) ??
      restored.get(id)?.cwd ??
      originalDirectory
    writeSaved(historyFile(id), { ...screen, cwd })
    lastDirectories.set(id, cwd)
    revision++
    return null
  })

  return (window: BrowserWindow) => flushBeforeClose(window, () => panes.size > 0)
}

function flushBeforeClose(window: BrowserWindow, hasPanes: () => boolean) {
  let finishFlush: (() => void) | undefined
  let flushed = false
  window.on('close', (event) => {
    if (flushed || !hasPanes() || window.webContents.isCrashed()) return
    event.preventDefault()
    if (finishFlush) return
    const timeout = setTimeout(() => finishFlush?.(), CLOSE_TIMEOUT_MS)
    finishFlush = () => {
      clearTimeout(timeout)
      finishFlush = undefined
      flushed = true
      window.close()
    }
    window.webContents.send('terminal:flush-history')
  })
  handle('terminal:historyFlushed', (_, { sender }) => {
    if (sender === window.webContents) finishFlush?.()
    return null
  })
}
