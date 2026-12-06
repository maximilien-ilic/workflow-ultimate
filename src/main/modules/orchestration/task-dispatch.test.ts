import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import type { AgentSession } from '../../../shared/ipc'
import { addProject } from '../projects/registry'
import { migrate } from '../shell/db'
import { migrations } from '../shell/migrations'
import { createTaskDispatch } from './task-dispatch'
import { createTasks } from './tasks'

vi.mock('electron', () => ({}))

it('rattache la session précédente après un lancement refusé et réutilise le worktree au réessai', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wu-task-dispatch-'))
  try {
    const root = realpathSync(directory)
    const cwd = join(root, 'worktree')
    const branch = 'feat/tache'
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
    git('init', '-qb', 'main')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test',
      'commit', '--no-gpg-sign', '--allow-empty', '-qm', 'Initial')
    git('worktree', 'add', '-qb', branch, cwd)

    using db = new DatabaseSync(':memory:')
    migrate(db, migrations)
    const project = await addProject(db, root)
    const tasks = createTasks(db)
    const task = tasks.create(project.id, { title: 'Vérifier le réessai', body: '' })
    const addSession = db.prepare(`
      INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at)
      VALUES (?, 'codex', ?, ?, 0, 0)
    `)
    const previousId = 'precedente'
    addSession.run(previousId, cwd, 'error')
    db.prepare('UPDATE tasks SET agent_session_id = ?, agent_branch = ?, pr_number = 4, pr_ci = ? WHERE id = ?')
      .run(previousId, branch, 'fail', task.id)
    const linkedTask = db.prepare('SELECT agent_session_id AS sessionId, status FROM tasks WHERE id = ?')

    const send = vi.fn()
    const owner = { send, isDestroyed: () => false, isLoadingMainFrame: () => false } as unknown as WebContents
    const session: AgentSession = {
      id: 'nouvelle', agent: 'codex', cwd, state: 'starting', terminalId: null, updatedAt: 0,
    }
    const start = vi.fn()
      .mockRejectedValueOnce(new Error('PTY indisponible'))
      .mockImplementationOnce(async ({ terminalId }: { terminalId: string }) => {
        addSession.run(session.id, cwd, session.state)
        return { ...session, terminalId }
      })
    const dispatch = createTaskDispatch(db, { isOpen: () => false, start })
    const choice = { model: 'gpt-6.2-sol', effort: 'high', size: 'large' } as const
    const request = { id: task.id, projectId: project.id, agent: 'codex' as const, ...choice }
    const hasSlot = () => true

    await expect(dispatch(request, owner, hasSlot)).rejects.toThrow('PTY indisponible')
    expect(linkedTask.get(task.id)).toEqual({ sessionId: previousId, status: 'todo' })
    expect(send).not.toHaveBeenCalled()

    await expect(dispatch(request, owner, hasSlot)).resolves.toBe(true)
    expect(start.mock.calls.map(([request]) => request.cwd)).toEqual([cwd, cwd])
    expect(linkedTask.get(task.id)).toEqual({ sessionId: session.id, status: 'doing' })
    expect(start.mock.calls[1]![0]).toMatchObject(choice)
    // Un nouvel envoi oublie la PR de l'envoi précédent.
    expect(db.prepare('SELECT pr_number, pr_ci FROM tasks WHERE id = ?').get(task.id)).toEqual({ pr_number: null, pr_ci: null })
    // Le dossier de la tâche existe dans le worktree et le prompt le désigne, sans être recréé au réessai.
    const folder = 'specs/001-tache'
    expect(readFileSync(join(cwd, folder, 'spec.md'), 'utf8')).toContain('# Vérifier le réessai')
    expect(start.mock.calls[1]![0].prompt).toMatch(
      new RegExp(`${folder}/spec\\.md[\\s\\S]*${folder}/plan\\.md[\\s\\S]*${folder}/progress\\.md`),
    )
    // Le réessai d'une tâche dont la session précédente a échoué est compté.
    expect(db.prepare('SELECT retries FROM agent_sessions WHERE id = ?').get(session.id)).toEqual({ retries: 1 })
    expect(send).toHaveBeenCalledExactlyOnceWith('tasks:agentStarted', expect.objectContaining({
      branch, session: expect.objectContaining({ id: session.id, cwd }),
    }))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
