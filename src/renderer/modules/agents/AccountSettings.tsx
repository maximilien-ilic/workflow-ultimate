import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import type { AgentSession } from '../../../shared/ipc'
import { ACCOUNT_NAME_MAX_LENGTH } from '../../../shared/settings'
import { registerCommand } from '../palette/commands'
import { Button, Input } from '../shell/design-primitives'
import { accountChoice, setAccounts, useAccounts } from './account-store'

const agents: AgentSession['agent'][] = ['claude-code', 'codex']
type Removal = { agent: AgentSession['agent']; id: string; name: string }

export function AccountSettings() {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const accounts = useAccounts()
  const [error, setError] = useState('')
  // Supprimer efface la connexion du compte : une seconde action la confirme.
  const [removal, setRemoval] = useState<Removal | null>(null)

  useEffect(() => registerCommand({
    id: 'agents.accounts',
    title: 'Comptes des agents',
    run() {
      setError('')
      setRemoval(null)
      if (!dialog.current?.open) dialog.current?.showModal()
    },
  }), [])

  async function save(request: Promise<typeof accounts>) {
    setError('')
    try {
      setAccounts(await request)
    } catch (cause) {
      setError((cause as Error).message || 'Enregistrement impossible.')
    }
  }

  function remove({ agent, id }: Removal) {
    setRemoval(null)
    void save(window.wu.invoke('agents:removeAccount', { agent, id }))
  }

  function add(agent: AgentSession['agent'], event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const name = String(new FormData(form).get('name')).trim()
    if (!name) return
    void save(window.wu.invoke('agents:addAccount', { agent, name })).then(() => form.reset())
  }

  return (
    <dialog ref={dialog} aria-labelledby={title}>
      <h2 id={title}>Comptes des agents</h2>
      <div className="grid gap-2">
        <p>Chaque compte a son propre dossier de configuration dans le profil de l’appli ; votre configuration de Claude Code ou de Codex n’est jamais lue ni modifiée. Au premier lancement avec un compte, le CLI vous demande de vous connecter dans son terminal.</p>
        {agents.map((agent) => (
          <section key={agent} aria-label={agentLabel[agent]} className="grid gap-1">
            <h3>{agentLabel[agent]}</h3>
            {accounts[agent].length === 0 && <p>Compte par défaut du CLI seulement.</p>}
            <ul className="grid gap-1">
              {accounts[agent].map(({ id, name }) => (
                <li key={accountChoice(agent, id)}>
                  {name}{' '}
                  <Button aria-label={`Supprimer le compte ${name} de ${agentLabel[agent]}`}
                    onClick={() => setRemoval({ agent, id, name })}>Supprimer</Button>
                </li>
              ))}
            </ul>
            <form className="flex gap-1" onSubmit={(event) => add(agent, event)}>
              <label>
                Nouveau compte {agentLabel[agent]}{' '}
                <Input name="name" required maxLength={ACCOUNT_NAME_MAX_LENGTH} />
              </label>
              <Button type="submit">Ajouter</Button>
            </form>
          </section>
        ))}
        {removal && <div role="group" aria-label="Confirmer la suppression" className="grid gap-1">
          <p>Supprimer le compte {removal.name} de {agentLabel[removal.agent]} ? Son dossier de configuration et sa connexion seront effacés.</p>
          <div className="flex gap-1">
            <Button onClick={() => remove(removal)}>Confirmer la suppression</Button>
            <Button onClick={() => setRemoval(null)}>Annuler</Button>
          </div>
        </div>}
        {error && <p role="alert">{error}</p>}
        <div><Button onClick={() => dialog.current?.close()}>Fermer</Button></div>
      </div>
    </dialog>
  )
}

export function AccountSelect({ value, onChange, disabled }: {
  value: string
  onChange: (choice: string) => void
  disabled?: boolean
}) {
  const accounts = useAccounts()
  if (agents.every((agent) => accounts[agent].length === 0)) return null
  return (
    <label>
      Compte
      <select value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
        <option value="">Compte par défaut du CLI</option>
        {agents.filter((agent) => accounts[agent].length > 0).map((agent) => (
          <optgroup key={agent} label={agentLabel[agent]}>
            {accounts[agent].map(({ id, name }) => (
              <option key={id} value={accountChoice(agent, id)}>{agentLabel[agent]} · {name}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  )
}
