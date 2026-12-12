import { BrowserWindow, dialog } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { IpcResponse, PickResult } from '../../../shared/ipc'
import { handle } from '../shell/ipc'
import { readAppSettings } from '../shell/settings'
import { gitStatus } from './git-status'
import { registerOrcaImport } from './orca-import-ipc'
import { addChosenFolder, createProject, initProject, inspectFolder } from './project-create'
import { applyAuditFix, auditProject } from './project-audit'
import { applyTemplate, previewTemplate } from './project-template'
import { checkedProjectPath, getProject, listProjects, removeProject, scanForRepos } from './registry'
import { previewCleanup, runCleanup } from './worktree-cleanup'
import { assertWorktreeIdle, type WorktreeActivity } from './worktree-busy'
import {
  issueBranch,
  createWorktree,
  defaultWorkspaces,
  DirtyWorktreeError,
  listWorktrees,
  removeWorktree,
} from './worktrees'
import { addLink, forgetLinks, listLinks, removeLink } from './workspace-links'

export const projectWorkspaces = () => readAppSettings().orcaImport?.workspaces ?? defaultWorkspaces()
let closeBrowserProject: (id: string) => Promise<void> | void = () => {}
export const setProjectBrowserCleanup = (cleanup: typeof closeBrowserProject) => { closeBrowserProject = cleanup }

// Dossier parent proposé pour un nouveau projet : les workspaces configurés, sinon ~/orca/projects.
export const newProjectParent = () => readAppSettings().orcaImport?.workspaces ?? join(homedir(), 'orca', 'projects')

// Lancer tous les sous-processus d'un coup retarde le traitement des autres IPC.
const WORKTREE_STATUS_CONCURRENCY = 8

async function worktreeSnapshot(repo: string): Promise<IpcResponse<'worktrees:snapshot'>> {
  const worktrees = await listWorktrees(repo)
  const snapshot: IpcResponse<'worktrees:snapshot'> = []
  let nextIndex = 0

  async function readStatuses() {
    while (nextIndex < worktrees.length) {
      const index = nextIndex++
      const worktree = worktrees[index]!
      const status = await gitStatus(worktree.path).catch(() => null)
      snapshot[index] = { ...worktree, status }
    }
  }

  await Promise.all(Array.from({ length: Math.min(WORKTREE_STATUS_CONCURRENCY, worktrees.length) }, readStatuses))
  return snapshot
}

async function addAll(db: DatabaseSync, paths: string[]): Promise<PickResult> {
  const result: PickResult = { added: [], rejected: [] }
  for (const path of paths) {
    try {
      result.added.push(await addChosenFolder(db, path))
    } catch (error) {
      result.rejected.push({ path, reason: (error as Error).message })
    }
  }
  return result
}

// Enregistré après les agents et les terminaux : la suppression vérifie d'abord que rien ne tourne dans ce worktree.
export function registerWorktreeRemoval(db: DatabaseSync, activity: WorktreeActivity): void {
  handle('worktrees:remove', async ({ projectId, path, force }) => {
    // shortcut: un agent ou un terminal lancé entre ce contrôle et la suppression n'est pas vu, faute de verrou ; en poser un si ce cas se produit.
    assertWorktreeIdle(path, activity)
    try {
      await removeWorktree(getProject(db, projectId).path, path, { force })
      forgetLinks(db, [path])
      return { removed: true, dirtyFiles: 0 }
    } catch (error) {
      if (error instanceof DirtyWorktreeError) return { removed: false, dirtyFiles: error.files }
      throw error
    }
  })
}

export function registerWorktreeCleanup(db: DatabaseSync, activity: WorktreeActivity): void {
  handle('worktrees:cleanupPreview', ({ projectId, merged, inactiveDays }) =>
    previewCleanup(getProject(db, projectId).path, { merged, inactiveDays }),
  )
  handle('worktrees:cleanupRun', async ({ projectId, merged, inactiveDays, paths }) => {
    const report = await runCleanup(getProject(db, projectId).path, { merged, inactiveDays }, paths, activity)
    forgetLinks(db, report.removed)
    return report
  })
}

export function registerProjectHandlers(db: DatabaseSync): void {
  registerOrcaImport(db)
  handle('projects:list', () => listProjects(db))
  handle('projects:add', ({ path }) => addChosenFolder(db, path))
  const taskCount = db.prepare('SELECT COUNT(*) AS total FROM tasks WHERE project_id = ?')
  const countTasks = (id: string) => Number(taskCount.get(id)?.total)
  handle('projects:inspectFolder', ({ path }) => inspectFolder(path))
  handle('projects:init', ({ path, allowNested }) => initProject(db, path, { allowNested }))
  handle('projects:newDefaults', () => ({ parent: newProjectParent() }))
  handle('projects:create', (request) => createProject(db, request))
  handle('projects:pickFolder', async () => {
    const options: Electron.OpenDialogOptions = { title: 'Choisir le dossier parent', properties: ['openDirectory', 'createDirectory'] }
    const parent = BrowserWindow.getFocusedWindow()
    const { canceled, filePaths } = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return canceled ? null : (filePaths[0] ?? null)
  })
  handle('projects:remove', async ({ id }) => {
    if (countTasks(id) > 0) throw new Error('Il faut confirmer la suppression des tâches de ce projet.')
    removeProject(db, id)
    await closeBrowserProject(id)
    return null
  })
  handle('projects:removeChecked', async ({ id, confirmedTaskCount }) => {
    const taskCount = countTasks(id)
    if (taskCount > 0 && taskCount !== confirmedTaskCount) return { removed: false, taskCount }
    removeProject(db, id)
    await closeBrowserProject(id)
    return { removed: true, taskCount }
  })
  // Le renderer donne un id de projet, jamais un chemin de dépôt : le main le retrouve lui-même.
  const repoOf = (projectId: string) => getProject(db, projectId).path

  handle('worktrees:list', ({ projectId }) => listWorktrees(repoOf(projectId)))
  handle('worktrees:snapshot', ({ projectId }) => worktreeSnapshot(repoOf(projectId)))
  handle('worktrees:status', async ({ projectId }) =>
    (await worktreeSnapshot(repoOf(projectId))).map(({ path, status }) => ({ path, status })),
  )
  handle('worktrees:create', ({ projectId, branch, create }) =>
    createWorktree(repoOf(projectId), projectWorkspaces(), { branch, create }),
  )
  handle('worktrees:createFromIssue', async ({ projectId, issue }) => {
    const repo = repoOf(projectId)
    const branch = await issueBranch(repo, issue)
    return createWorktree(repo, projectWorkspaces(), { branch })
  })

  handle('worktrees:links', () => listLinks(db))
  handle('worktrees:link', (target) => addLink(db, target))
  handle('worktrees:unlink', (target) => {
    removeLink(db, target)
    return null
  })

  // Lecture seule : l'aperçu ne crée rien. L'application écrit sur une branche neuve, jamais dans le dépôt.
  handle('projects:templatePreview', async ({ projectId }) => previewTemplate(await checkedProjectPath(db, projectId)))
  handle('projects:templateApply', async ({ projectId }) =>
    applyTemplate(await checkedProjectPath(db, projectId), projectWorkspaces()),
  )
  handle('projects:structureAudit', async ({ projectId }) => auditProject(await checkedProjectPath(db, projectId)))
  handle('projects:structureFix', async ({ projectId, id, files }) =>
    applyAuditFix(await checkedProjectPath(db, projectId), projectWorkspaces(), id, files),
  )

  handle('projects:pick', async ({ mode }) => {
    const options: Electron.OpenDialogOptions = {
      title: mode === 'repo' ? 'Ajouter des dépôts' : 'Scanner un dossier de projets',
      properties: mode === 'repo' ? ['openDirectory', 'multiSelections'] : ['openDirectory'],
    }
    const parent = BrowserWindow.getFocusedWindow()
    const { canceled, filePaths } = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (canceled || filePaths.length === 0) return { added: [], rejected: [] }
    if (mode === 'repo') return addAll(db, filePaths)
    const [root = ''] = filePaths
    return addAll(db, await scanForRepos(root))
  })
}
