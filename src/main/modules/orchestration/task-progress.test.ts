import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ensureTaskFolder } from '../projects/task-folder'
import { readTaskProgress } from './task-progress'

it('lit la ligne d’avancement de chaque branche qui a un worktree et un dossier de tâche', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wu-task-progress-')))
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
    git('init', '-qb', 'main')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test',
      'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'Initial')
    const worktree = join(root, 'feat')
    git('worktree', 'add', '-qb', 'feat/12-x', worktree)
    const folder = await ensureTaskFolder(worktree, 'feat/12-x', { title: 'X', body: '' }, join(root, '.git'))
    writeFileSync(join(worktree, folder, 'progress.md'), 'En cours : tests écrits\n')

    const progress = await readTaskProgress(root, ['feat/12-x', 'feat/sans-worktree', 'main'])
    expect([...progress]).toEqual([['feat/12-x', 'En cours : tests écrits']])
    await expect(readTaskProgress(join(root, 'absent'), ['feat/12-x'])).resolves.toEqual(new Map())
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
