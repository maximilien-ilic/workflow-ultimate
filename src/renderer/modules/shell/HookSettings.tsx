import { useEffect, useId, useRef, useState } from 'react'
import { agentHooks, type AgentHookId } from '../../../shared/agent-hooks'
import type { Project } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import { Button } from './design-primitives'

export function HookSettings({ projectId }: { projectId?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [selected, setSelected] = useState('')
  // Rangé avec son projet : la liste d'un autre projet n'est jamais affichée ni cochée par erreur.
  const [saved, setSaved] = useState<{ projectId: string; disabled: AgentHookId[] } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => registerCommand({
    id: 'shell.hooks',
    title: 'Hooks des agents',
    async run() {
      const element = dialog.current
      if (!element || element.open) return
      setError('')
      setProjects(null)
      setSelected('')
      setSaved(null)
      element.showModal()
      try {
        const list = await window.wu.invoke('projects:list', {})
        setProjects(list)
        setSelected(list.find((project) => project.id === projectId)?.id ?? list[0]?.id ?? '')
      } catch {
        setError('Impossible de lire les projets.')
      }
    },
  }), [projectId])

  useEffect(() => {
    if (!selected) return
    window.wu.invoke('settings:getHooks', { projectId: selected }).then(
      (disabled) => setSaved({ projectId: selected, disabled }),
      () => setError('Impossible de lire les hooks de ce projet.'),
    )
  }, [selected])
  const disabled = saved?.projectId === selected ? saved.disabled : null

  async function toggle(hook: AgentHookId, enabled: boolean) {
    const projectId = selected
    setError('')
    try {
      setSaved({ projectId, disabled: await window.wu.invoke('settings:setHook', { projectId, hook, enabled }) })
    } catch {
      setError('Enregistrement impossible.')
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={title}>
      <h2 id={title}>Hooks des agents</h2>
      <div className="grid gap-2">
        <p>Ajoutés par l’appli à chaque lancement, sans modifier votre configuration de Claude Code ou de Codex. Un changement vaut pour les prochains lancements et reprises.</p>
        {projects?.length === 0 && <p>Aucun projet enregistré.</p>}
        {!!projects?.length && <label className="grid gap-1">
          Projet
          <select value={selected} onChange={(event) => { setError(''); setSelected(event.target.value) }}>
            {projects.map(({ id, name, path }) => (
              <option key={id} value={id}>
                {name}{projects.filter((project) => project.name === name).length > 1 ? ` — ${path}` : ''}
              </option>
            ))}
          </select>
        </label>}
        {disabled && <ul className="grid gap-2">
          {agentHooks.map(({ id, agent, role, without }) => (
            <li key={id}>
              <label>
                <input type="checkbox" checked={!disabled.includes(id)} aria-describedby={`${title}-${id}`}
                  onChange={(event) => void toggle(id, event.target.checked)} /> {agent} · {id}
              </label>
              <p id={`${title}-${id}`}>{role} Désactivé : {without}</p>
            </li>
          ))}
        </ul>}
        {error && <p role="alert">{error}</p>}
        <div><Button onClick={() => dialog.current?.close()}>Fermer</Button></div>
      </div>
    </dialog>
  )
}
