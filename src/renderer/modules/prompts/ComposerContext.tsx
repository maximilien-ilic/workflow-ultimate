import { useRef, useState } from 'react'
import type { Task } from '../../../shared/ipc'
import type { WorktreeSelection } from '../projects/workspace'
import { lastLines, mountedTerminals } from '../terminals/terminal-instances'

export function ComposerContext({ selection, pane, insert, report }: {
  selection?: WorktreeSelection
  pane: string | null
  insert: (text: string) => void
  report: (cause: unknown) => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  async function diff() {
    if (!selection) return
    const changes = await window.wu.invoke('review:changes', {
      projectId: selection.project.id, worktreePath: selection.worktree.path,
    })
    if (!changes.files.length) throw new Error('Aucun fichier modifié.')
    insert(`@diff (base ${changes.base})\n${changes.files.map(f => `${f.status} ${f.path}`).join('\n')}`)
  }
  async function tickets() {
    if (!selection) return
    const list = await window.wu.invoke('tasks:list', { projectId: selection.project.id })
    if (!list.length) throw new Error('Aucun ticket dans ce projet.')
    setTasks(list)
  }
  function terminal(errorOnly: boolean) {
    if (!pane) return
    const lines = lastLines(pane, 30)
    const error = mountedTerminals.get(pane)?.getSelection() || lines.findLast(line => /erreur|error|fail|exception/i.test(line))
    const body = errorOnly ? error : lines.join('\n')
    if (!body) return report(errorOnly ? 'Sélectionnez le message d’erreur dans le terminal.' : 'Le terminal est vide.')
    insert(`@${errorOnly ? 'erreur' : 'terminal'}\n${body}`)
  }
  function pick(capture: boolean) {
    if (!file.current) return
    file.current.accept = capture ? 'image/*' : ''
    file.current.click()
  }
  return <div className="composer-row" aria-label="Contextes">
    <button disabled={!selection} onClick={() => void diff().catch(report)}>@diff</button>
    <button disabled={!pane} onClick={() => terminal(true)}>@erreur</button>
    <button disabled={!selection} onClick={() => void tickets().catch(report)}>@ticket</button>
    <button onClick={() => pick(false)}>@fichier</button>
    <button onClick={() => pick(true)}>@capture</button>
    <button disabled={!pane} onClick={() => terminal(false)}>@terminal</button>
    <input hidden type="file" ref={file} onChange={event => {
      const input = event.currentTarget
      const picked = input.files?.[0]
      if (picked) insert(`@${input.accept ? 'capture' : 'fichier'} ${window.wu.pathForFile(picked)}`)
      input.value = ''
    }} />
    {tasks.length > 0 && <select aria-label="Choisir un ticket" value="" onChange={event => {
      const task = tasks.find(t => t.id === Number(event.target.value))
      if (task) insert(`@ticket #${task.issueNumber ?? task.id} ${task.title}\n${task.body}`)
      setTasks([])
    }}>
      <option value="">Choisir un ticket</option>
      {tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
    </select>}
  </div>
}
