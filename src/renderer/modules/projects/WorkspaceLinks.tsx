import { Link2, X } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import type { WorkspaceLink } from '../../../shared/ipc'
import { linkLabel } from '../../../shared/workspace-link'
import { iconSize } from '../shell/icon-size'
import { ipcMessage } from './ipc-message'

async function linksOf(path: string) {
  const links = await window.wu.invoke('worktrees:links', {})
  return links.filter((link) => link.worktreePath === path)
}

// À monter avec une clé par worktree : l'état ne suit pas un changement de sélection.
export function WorkspaceLinks({ projectId, path }: { projectId: string; path: string }) {
  const [links, setLinks] = useState<WorkspaceLink[]>([])
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')

  const apply = async (change: () => Promise<unknown>) => {
    setError('')
    try {
      await change()
      setLinks(await linksOf(path))
    } catch (cause) {
      setError(ipcMessage(cause))
    }
  }

  useEffect(() => {
    linksOf(path).then(setLinks, (cause: unknown) => setError(ipcMessage(cause)))
  }, [path])

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const url = String(new FormData(event.currentTarget).get('url') ?? '')
    void apply(async () => {
      await window.wu.invoke('worktrees:link', { projectId, path, url })
      setAdding(false)
    })
  }

  return (
    <>
      <button type="button" className="project-icon" aria-expanded={adding}
        aria-label="Lier une PR ou une issue…" title="Lier une PR ou une issue…" onClick={() => setAdding(!adding)}>
        <Link2 size={iconSize.medium} aria-hidden="true" />
      </button>
      {adding && (
        <form onSubmit={add}>
          <label>
            URL de PR ou d’issue
            <input name="url" type="url" autoFocus required placeholder="https://github.com/…/pull/12" />
          </label>
          <button type="submit">Lier</button>
        </form>
      )}
      {links.length > 0 && (
        <ul className="workspace-links" aria-label="PR et issues liées">
          {links.map(({ url }) => (
            <li key={url}>
              <span title={url}>{linkLabel(url)}</span>
              <button type="button" className="project-icon" aria-label={`Délier ${linkLabel(url)}`} title="Délier"
                onClick={() => void apply(() => window.wu.invoke('worktrees:unlink', { projectId, path, url }))}>
                <X size={iconSize.medium} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
