import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import type { PickedElement } from '../../../shared/ipc'
import { agentStore } from '../agents/agent-store'
import { Button } from '../shell/design-primitives'
import type { BrowserTab } from './browser-store'
import { browserStore } from './browser-store'
import { elementNote, MAX_NOTE_LENGTH } from './element-note'

const MESSAGE_NO_AGENT = 'Aucun agent ouvert dans ce worktree : lancez-en un pour lui envoyer la note.'

// Sélection d'un élément dans l'onglet affiché ; annulée dès que la vue web n'est plus à l'écran.
const STEP_KEYS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }

// Tab / flèches parcourent les éléments de la page, Entrée valide celui qui est surligné.
const pickStep = (event: KeyboardEvent) => event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : STEP_KEYS[event.key]

export function useElementPick(tab: BrowserTab | undefined, shownTabId: string | undefined, returnFocus: () => void) {
  const [picking, setPicking] = useState<{ tabId: string; projectId: string } | null>(null)
  const [picked, setPicked] = useState<{ tabId: string; projectId: string; element: PickedElement } | null>(null)
  const [status, setStatus] = useState('')
  useSyncExternalStore(browserStore.subscribe, browserStore.version)
  const activePicked = picked && browserStore.has(picked.tabId) ? picked : null
  const cancel = () => picking && void window.wu.invoke('browser:cancelPick', picking)

  useEffect(() => {
    if (picking && picking.tabId !== shownTabId) void window.wu.invoke('browser:cancelPick', picking)
  }, [picking, shownTabId])
  useEffect(() => {
    if (!picking) return
    // En capture : Échap annule la sélection au lieu de quitter le navigateur ; le focus revient au bouton.
    const onKey = (event: KeyboardEvent) => {
      const step = pickStep(event)
      if (event.key === 'Escape') void window.wu.invoke('browser:cancelPick', picking).then(returnFocus)
      else if (step) void window.wu.invoke('browser:pickStep', { ...picking, step })
      else if (event.key === 'Enter') void window.wu.invoke('browser:pickConfirm', picking)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [picking, returnFocus])

  function toggle() {
    if (picking) return cancel()
    if (activePicked) {
      const owner = tab && browserStore.tabsOf(tab.cwd, tab.projectId).find(({ id }) => id === activePicked.tabId)
      setStatus(`Une note est en cours dans l’onglet ${owner?.title || owner?.url || 'fermé'} : envoyez-la ou annulez-la.`)
      return
    }
    if (!tab) return
    const ref = { tabId: tab.id, projectId: tab.projectId }
    setPicking(ref)
    setStatus('')
    void window.wu.invoke('browser:pick', ref)
      .then((element) => element && setPicked({ ...ref, element }), (error: unknown) => setStatus(String(error)))
      .finally(() => setPicking(null))
  }

  return {
    picking: Boolean(picking),
    picked: activePicked,
    status,
    toggle,
    close(message = '') {
      setPicked(null)
      setStatus(message)
    },
  }
}

// Agents ouverts dont la session tourne dans ce worktree.
function useWorktreeAgents(cwd: string) {
  const version = useSyncExternalStore(agentStore.subscribe, agentStore.version)
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    void window.wu.invoke('agents:list', {}).then((sessions) =>
      setIds(new Set(sessions.filter((session) => session.cwd === cwd).map(({ id }) => id))))
  }, [cwd, version])
  return agentStore.openPanes().map(([, info]) => info).filter((info) => !info.exited && ids.has(info.sessionId))
}

export function ElementNoteForm({ picked, cwd, onClose, hidden = false }: {
  picked: { tabId: string; projectId: string; element: PickedElement }
  cwd: string
  onClose: (status?: string) => void
  hidden?: boolean
}) {
  const agents = useWorktreeAgents(cwd)
  const [note, setNote] = useState('')
  const [chosen, setChosen] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const agent = agents.find((each) => each.sessionId === chosen) ?? agents[0]

  function discard() {
    void window.wu.invoke('browser:discardPick', { tabId: picked.tabId, projectId: picked.projectId })
    onClose()
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    if (!agent) return
    setSending(true)
    const body = elementNote(note, picked.element, picked.tabId)
    try {
      const [result] = await window.wu.invoke('agentQueue:sendMany', { sessionIds: [agent.sessionId], expectedCount: 1, body })
      if (result!.status === 'refused') setError(result!.message ?? 'Envoi refusé.')
      else if (result!.status === 'sent') return onClose(`Note envoyée à ${agent.title}.`)
      else return onClose(`Note en file pour ${agent.title} : elle part à la fin de son tour.`)
    } catch (reason) {
      setError(String(reason))
    }
    setSending(false)
  }

  return (
    <form hidden={hidden} className="browser-note" aria-label="Note sur un élément" onSubmit={(event) => void send(event)}>
      <code title={picked.element.selector}>{picked.element.selector}</code>
      <textarea aria-label="Note" rows={3} maxLength={MAX_NOTE_LENGTH} autoFocus value={note}
        onChange={(event) => setNote(event.target.value)} />
      <div>
        {agents.length > 1 && (
          <select aria-label="Agent destinataire" value={agent?.sessionId} onChange={(event) => setChosen(event.target.value)}>
            {agents.map((each) => <option key={each.sessionId} value={each.sessionId}>{each.title}</option>)}
          </select>
        )}
        <Button type="submit" disabled={!agent || !note.trim() || sending}>
          {agent ? `Envoyer à ${agent.title}` : 'Envoyer'}
        </Button>
        <Button onClick={discard}>Annuler</Button>
      </div>
      {!agent && <p className="browser-message">{MESSAGE_NO_AGENT}</p>}
      {error && <p className="shell-error" role="alert">{error}</p>}
    </form>
  )
}
