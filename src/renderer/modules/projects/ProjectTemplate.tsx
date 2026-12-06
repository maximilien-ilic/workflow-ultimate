import { useCallback, useEffect, useState } from 'react'
import type { Project, ProjectBranch, TemplatePreview } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import type { Workspace } from './workspace'

// Un projet ajouté depuis moins de ce délai reçoit la proposition tout seul, une seule fois.
const PROPOSAL_WINDOW_MS = 24 * 60 * 60 * 1000
const PROPOSED_KEY = 'wu.template-proposed'
const NOTHING_TO_PROPOSE = 'Rien à proposer : les fichiers du gabarit existent déjà.'
const NO_PROJECT = 'Sélectionnez d’abord un projet.'
// La proposition garde son projet : la sélection peut changer (ou se rafraîchir) pendant qu'elle est affichée.
type View = { projectId: string | undefined; name: string; preview: TemplatePreview | null; error: string }
const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function readProposed(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PROPOSED_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function markProposed(id: string) {
  try {
    localStorage.setItem(PROPOSED_KEY, JSON.stringify([...readProposed(), id]))
  } catch {
    // Sans stockage, la proposition peut revenir : elle reste facile à refuser.
  }
}

// Propose, jamais n'impose : rien n'est écrit tant que l'utilisateur ne clique pas sur « Créer la branche ».
export function ProjectTemplate({ project, select, refresh }: { project: Project | undefined } & Pick<Workspace, 'select' | 'refresh'>) {
  const [view, setView] = useState<View | null>(null)
  const [created, setCreated] = useState<ProjectBranch | null>(null)
  const [busy, setBusy] = useState(false)
  const projectId = project?.id
  const addedAt = project?.addedAt
  const name = project?.name ?? ''

  // Lit l'aperçu sans toucher à l'état ; null = rien à montrer (proposition automatique sans objet).
  const load = useCallback(async (id: string | undefined, name: string, automatic: boolean): Promise<View | null> => {
    if (!id) return automatic ? null : { projectId: id, name, preview: null, error: NO_PROJECT }
    try {
      const preview = await window.wu.invoke('projects:templatePreview', { projectId: id })
      if (automatic && !(preview.entryMissing && preview.files.length > 0)) return null
      if (automatic) markProposed(id)
      return { projectId: id, name, preview, error: preview.files.length ? '' : NOTHING_TO_PROPOSE }
    } catch (cause) {
      return automatic ? null : { projectId: id, name, preview: null, error: message(cause) }
    }
  }, [])

  const show = useCallback((next: View | null) => {
    if (!next) return
    setCreated(null)
    setView(next)
  }, [])

  useEffect(() => {
    if (projectId && addedAt !== undefined && Date.now() - addedAt < PROPOSAL_WINDOW_MS && !readProposed().includes(projectId))
      void load(projectId, name, true).then(show)
  }, [name, projectId, addedAt, load, show])

  useEffect(
    () => registerCommand({
      id: 'projects.template',
      title: 'Proposer le gabarit du projet',
      run: () => void load(projectId, name, false).then(show),
    }),
    [name, projectId, load, show],
  )

  async function create() {
    if (!view?.projectId) return
    setBusy(true)
    try {
      const result = await window.wu.invoke('projects:templateApply', { projectId: view.projectId })
      setCreated(result)
      setView({ ...view, error: '' })
      await refresh()
      select(result.worktreePath)
    } catch (cause) {
      setView({ ...view, error: message(cause) })
    } finally {
      setBusy(false)
    }
  }

  if (!view) return null
  const { preview, error } = view
  const proposing = Boolean(preview?.files.length) && !created
  return (
    <section className="shell-tile project-template" aria-label="Gabarit du projet">
      <h2>Gabarit du projet {view.name}</h2>
      {error && <p role="alert">{error}</p>}
      {created && (
        <p role="status">
          Branche {created.branch} créée avec {created.files.join(', ')}. Relisez-la, puis ouvrez la PR depuis le panneau de droite.
        </p>
      )}
      {proposing && preview && (
        <>
          <p>
            {preview.entryMissing ? 'Ce projet n’a pas de fichier d’entrée pour les agents. ' : ''}
            L’application peut ajouter, sur une branche à relire, les fichiers qui manquent. Aucun fichier existant n’est écrasé.
          </p>
          <ul aria-label="Fichiers proposés">
            {preview.files.map((file) => <li key={file}>{file}</li>)}
          </ul>
          <p>
            {preview.testCommand
              ? `Un hook lancera « ${preview.testCommand} » avant chaque commit d’un agent.`
              : 'Aucune commande de test détectée : pas de hook de tests.'}
          </p>
        </>
      )}
      <div>
        {proposing && <button type="button" onClick={() => void create()} disabled={busy}>Créer la branche</button>}
        <button type="button" onClick={() => setView(null)} disabled={busy}>{proposing ? 'Plus tard' : 'Fermer'}</button>
      </div>
    </section>
  )
}
