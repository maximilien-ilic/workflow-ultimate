import { useEffect, useRef, useState, type FormEvent } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import { maxAgentPromptLength, maxWorktreeBranchLength, type AgentSession } from '../../../shared/ipc'
import type { LaunchChoice } from '../../../shared/model-routing'
import { ModelChoicePanel } from '../prompts/ModelChoicePanel'
import { useWorkspace, worktreeLabel, type WorktreeSelection } from '../projects/workspace'
import { requestAgentStart } from './agent-store'
import './quick-launch.css'

export function QuickLaunch() {
  const { selected, targets } = useWorkspace({ followSelection: true })
  const [agent, setAgent] = useState<AgentSession['agent']>('claude-code')
  const [destination, setDestination] = useState('active')
  const [text, setText] = useState('')
  const [choice, setChoice] = useState<LaunchChoice>()
  const explicitTarget = selected ? undefined : targets.find(({ worktree }) => worktree.path === destination)
  const target = selected ?? explicitTarget
  const newWorktree = !!selected && destination === 'new'
  const destinationValue = newWorktree ? 'new' : explicitTarget?.worktree.path ?? 'active'
  const unavailableLabel = targets.length === 0 ? 'Aucun worktree disponible' : 'Choisir un worktree'
  const activeLabel = selected
    ? `Actif · ${selected.project.name} · ${worktreeLabel(selected.worktree)}`
    : unavailableLabel
  const submitting = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const prompt = useRef<HTMLInputElement>(null)
  const created = useRef<{ branch: string; path: string; projectId: string }>(null)

  useEffect(() => {
    prompt.current?.focus()
    function keepWindowOpen(event: BeforeUnloadEvent) {
      if (!submitting.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', keepWindowOpen)
    return () => window.removeEventListener('beforeunload', keepWindowOpen)
  }, [])

  async function targetWorktree(selection: WorktreeSelection, branch: string): Promise<string> {
    if (!newWorktree) return selection.worktree.path
    const projectId = selection.project.id
    const previous = created.current
    if (previous?.branch === branch && previous.projectId === projectId) return previous.path
    const path = await window.wu.invoke('worktrees:create', { projectId, branch, create: true })
    // Conserver le worktree si seul le lancement de l'agent échoue.
    created.current = { branch, path, projectId }
    return path
  }

  async function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!target || submitting.current) return
    const fields = new FormData(event.currentTarget)
    const text = String(fields.get('prompt'))
    const branch = String(fields.get('branch') ?? '').trim()
    if (!text.trim() || (newWorktree && !branch)) return
    submitting.current = true
    setPending(true)
    setError('')
    try {
      const cwd = await targetWorktree(target, branch)
      await requestAgentStart(crypto.randomUUID(), cwd, agent, text, choice)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      submitting.current = false
      setPending(false)
    }
  }

  return (
    <form
      className="quick-launch"
      aria-label="Lancement rapide"
      onSubmit={(event) => void launch(event)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !submitting.current) window.close()
      }}
    >
      <label>
        Prompt
        <input name="prompt" ref={prompt} required maxLength={maxAgentPromptLength} value={text}
          onChange={(event) => setText(event.target.value)} />
      </label>
      <div className="quick-launch-options">
        <label>
          Agent
          <select
            value={agent}
            onChange={(event) => setAgent(event.target.value === 'codex' ? 'codex' : 'claude-code')}
          >
            <option value="claude-code">{agentLabel['claude-code']}</option>
            <option value="codex">{agentLabel.codex}</option>
          </select>
        </label>
        <label>
          Worktree
          <select
            value={destinationValue}
            onChange={(event) => setDestination(event.target.value)}
            disabled={targets.length === 0}
          >
            <option value="active" disabled={!selected}>
              {activeLabel}
            </option>
            {selected ? (
              <option value="new">Nouveau worktree</option>
            ) : (
              targets.map(({ project, worktree }) => (
                <option key={worktree.path} value={worktree.path}>
                  {project.name} · {worktreeLabel(worktree)}
                </option>
              ))
            )}
          </select>
        </label>
      </div>
      <ModelChoicePanel agent={agent} text={text} onAgentChange={setAgent} onChange={setChoice} />
      {newWorktree && (
        <label>
          Nom de la branche
          <input name="branch" required maxLength={maxWorktreeBranchLength} />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={!target || pending}>
        {pending ? 'Lancement…' : 'Lancer'}
      </button>
    </form>
  )
}
