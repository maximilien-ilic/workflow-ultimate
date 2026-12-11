import type { DatabaseSync } from 'node:sqlite'
import type { WorkspaceLink } from '../../../shared/ipc'
import { LINK_URL_ERROR, parseGithubLink } from '../../../shared/workspace-link'
import { getProject } from './registry'
import { listWorktrees } from './worktrees'

type LinkTarget = { projectId: string; path: string; url: string }

function canonical(input: string): string {
  const url = parseGithubLink(input)
  if (!url) throw new Error(LINK_URL_ERROR)
  return url
}

export async function addLink(db: DatabaseSync, { projectId, path, url: input }: LinkTarget): Promise<string> {
  const url = canonical(input)
  const worktrees = await listWorktrees(getProject(db, projectId).path)
  if (!worktrees.some((worktree) => worktree.path === path)) throw new Error(`${path} n'est pas un worktree de ce projet`)
  db.prepare('INSERT OR IGNORE INTO workspace_links (project_id, worktree_path, url, created_at) VALUES (?, ?, ?, ?)')
    .run(projectId, path, url, Date.now())
  return url
}

export function removeLink(db: DatabaseSync, { projectId, path, url }: LinkTarget): void {
  db.prepare('DELETE FROM workspace_links WHERE project_id = ? AND worktree_path = ? AND url = ?').run(projectId, path, url)
}

// shortcut: un worktree retiré hors de l'appli garde ses liens, repris s'il renaît au même chemin ; purger à la lecture si cela gêne.
export function forgetLinks(db: DatabaseSync, paths: string[]): void {
  const forget = db.prepare('DELETE FROM workspace_links WHERE worktree_path = ?')
  for (const path of paths) forget.run(path)
}

export function listLinks(db: DatabaseSync): WorkspaceLink[] {
  return db.prepare('SELECT project_id AS projectId, worktree_path AS worktreePath, url FROM workspace_links ORDER BY created_at, url')
    .all() as WorkspaceLink[]
}

export function linkedPaths(db: DatabaseSync, input: string): Set<string> {
  const rows = db.prepare('SELECT worktree_path AS path FROM workspace_links WHERE url = ?').all(canonical(input))
  return new Set(rows.map((row) => String(row['path'])))
}
