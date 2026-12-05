import { NoteGraph } from './NoteGraph'
import { useCallback, useEffect, useState } from 'react'
import type { MemoryConfig, MemoryView } from '../../../shared/memory'
import './memory.css'

export function Memory({ projectId }: { projectId?: string }) {
  const [config, setConfig] = useState<MemoryConfig>()
  const [draft, setDraft] = useState<MemoryConfig>()
  const [view, setView] = useState<MemoryView>()
  const [selected, select] = useState('')
  const [query, search] = useState('')
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const reload = useCallback(() => refresh((n) => n + 1), [])
  useEffect(() => {
    let active = true
    window.wu
      .invoke('memory:config', {})
      .then((saved) => {
        if (active) {
          setConfig(saved)
          setDraft(saved)
        }
      })
      .catch((e) => {
        if (active) setError(String(e))
      })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    if (!projectId || !config?.enabled) return
    let active = true
    window.wu
      .invoke('memory:view', { projectId })
      .then((data) => {
        if (active) setView(data)
      })
      .catch((e) => {
        if (active) setError(String(e))
      })
    return () => {
      active = false
    }
  }, [projectId, config, revision])
  useEffect(
    () =>
      window.wu.onAgentEvent((e) => {
        if (e.state === 'done') reload()
      }),
    [reload],
  )
  const note = view?.notes.find((n) => n.id === selected) ?? view?.notes[0]
  return (
    <section className="memory-page" aria-label="Mémoire">
      <aside>
        <h2>Coffre Obsidian</h2>
        {draft && (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              try {
                const saved = await window.wu.invoke('memory:configure', draft)
                setView(undefined)
                setConfig(saved)
                setError('')
              } catch (cause) {
                setError(String(cause))
              }
            }}
          >
            <label>
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              />{' '}
              Activer la mémoire
            </label>
            <label>
              Dossier du coffre
              <input
                required
                value={draft.vault}
                onChange={(e) => setDraft({ ...draft, vault: e.target.value })}
              />
            </label>
            <label>
              Budget de jetons
              <input
                required
                type="number"
                min={128}
                max={16384}
                value={draft.budget}
                onChange={(e) => setDraft({ ...draft, budget: Number(e.target.value) })}
              />
            </label>
            <button>Enregistrer les réglages</button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {config?.enabled && !projectId && <p>Sélectionnez un projet.</p>}
        {view && (
          <>
            <p>{view.directory}</p>
            <h3>Dernier lancement</h3>
            <meter aria-label="Mémoire jointe" value={view.attached} max={config?.budget} />
            <p>
              Sans mémoire · {view.baseline} jetons
              <br />
              Avec mémoire · {view.baseline + view.attached} jetons
            </p>
            <small>Majorant en octets UTF-8 du prompt et du contexte joints.</small>
            <h3>Notes</h3>
            <input aria-label="Rechercher une note" value={query} onChange={(e) => search(e.target.value)} />
            {view.notes
              .filter((n) => (n.title + n.body).toLowerCase().includes(query.toLowerCase()))
              .map((n) => (
                <button key={n.id} aria-pressed={n === note} onClick={() => select(n.id)}>
                  {n.title} · {n.type}
                </button>
              ))}
          </>
        )}
      </aside>
      {view && (
        <>
          <section className="memory-graph">
            <h2>Graphe des notes</h2>
            {!view.notes.length && <p>Les notes validées apparaîtront ici.</p>}
            {view.notes.length > 0 && <NoteGraph notes={view.notes} select={select} />}
            <details>
              <summary>Liste des liens</summary>
              <ul>
                {view.notes.map((n) => (
                  <li key={n.id}>
                    <button onClick={() => select(n.id)}>{n.title}</button>
                    {n.links.map((link, i) => {
                      const target = view.notes.find((t) => t.title === link || t.id === link + '.md')
                      return (
                        <span key={i}>
                          {' '}
                          → {target ? <button onClick={() => select(target.id)}>{link}</button> : link}
                        </span>
                      )
                    })}
                  </li>
                ))}
              </ul>
            </details>
          </section>
          <section>
            {note && (
              <>
                <h2>{note.title}</h2>
                <p>{note.warnings.join(' · ')}</p>
                <pre>{note.body}</pre>
                <button
                  onClick={() =>
                    window.wu
                      .invoke('memory:open', { projectId: projectId!, id: note.id })
                      .catch(() => setError('Ouverture impossible. Vérifiez qu’Obsidian est installé.'))
                  }
                >
                  Ouvrir dans Obsidian
                </button>
              </>
            )}
            <h2>Propositions</h2>
            {!view.inbox.length && <p>Aucune proposition en attente.</p>}
            {view.inbox.map((n) => (
              <article key={n.id}>
                <h3>{n.title}</h3>
                <pre>{n.body}</pre>
                {[true, false].map((accept) => (
                  <button
                    key={String(accept)}
                    onClick={() =>
                      window.wu
                        .invoke('memory:decide', { projectId: projectId!, id: n.id, accept })
                        .then(reload)
                        .catch((e) => setError(String(e)))
                    }
                  >
                    {accept ? 'Garder' : 'Ignorer'}
                  </button>
                ))}
              </article>
            ))}
          </section>
        </>
      )}
    </section>
  )
}
