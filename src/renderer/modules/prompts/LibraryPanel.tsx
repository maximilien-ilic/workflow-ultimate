import { useEffect, useState } from 'react'
import type { PromptCatalog, PromptEntry } from '../../../shared/ipc'
import { terminalStore } from '../terminals/terminal-store'

export function LibraryPanel({ catalog, reload, restore, close, report, pane }: {
  catalog: PromptCatalog
  reload: () => Promise<void>
  restore: (body: string) => void
  close: () => void
  report: (cause: unknown) => void
  pane: string | null
}) {
  const [query, setQuery] = useState('')
  const [revision, setRevision] = useState(0)
  const [history, setHistory] = useState<PromptEntry[]>([])
  const [editing, setEditing] = useState<PromptEntry | null>(null)
  useEffect(() => {
    let current = true
    void window.wu.invoke('prompts:history', { query }).then(rows => {
      if (current) setHistory(rows)
    }).catch(report)
    return () => { current = false }
  }, [query, revision, catalog, report])

  async function configure(enabled: boolean, days: number) {
    await window.wu.invoke('prompts:configure', { enabled, days })
    await reload()
  }

  async function insert(body: string) {
    if (!pane) return
    await window.wu.invoke('terminal:write', { id: pane, data: body })
    close()
    terminalStore.showPane(pane)
  }

  async function save(entry: PromptEntry) {
    await window.wu.invoke('prompts:reply', entry)
    await reload()
    setEditing(null)
  }

  return <>
    <details><summary>Réponses rapides</summary>
      {catalog.replies.map(entry => <div key={entry.id} className="composer-row">
        {editing?.id === entry.id ? <>
          <input aria-label="Réponse" value={editing.body} maxLength={500}
            onChange={event => setEditing({ ...entry, body: event.target.value })} />
          <button onClick={() => void save(editing).catch(report)}>Enregistrer</button>
        </> : <>
          <button disabled={!pane} title="Insérer dans le terminal actif" onClick={() => void insert(entry.body).catch(report)}>{entry.body}</button>
          <button aria-label={`Modifier « ${entry.body} »`} onClick={() => setEditing(entry)}>Modifier</button>
        </>}
      </div>)}
      <small>Entrée dans le terminal envoie la réponse insérée.</small>
    </details>
    <details><summary>Historique local</summary>
      <label><input type="checkbox" checked={catalog.enabled}
        onChange={event => void configure(event.target.checked, catalog.days).catch(report)} /> Conserver les prompts envoyés</label>
      <label>Conservation <select value={catalog.days} onChange={event => void configure(catalog.enabled, Number(event.target.value)).catch(report)}>
        {[1, 7, 30, 90, 365].map(days => <option key={days} value={days}>{days} jours</option>)}
      </select></label>
      <input type="search" aria-label="Rechercher dans l’historique" value={query} maxLength={500} onChange={event => setQuery(event.target.value)} />
      {history.map(entry => <div key={entry.id} className="composer-row">
        <button onClick={() => restore(entry.body)}>{entry.body.slice(0, 100)}</button>
        <button onClick={() => void window.wu.invoke('prompts:remove', { id: entry.id })
          .then(() => setRevision(n => n + 1)).catch(report)}>Supprimer</button>
      </div>)}
    </details>
  </>
}
