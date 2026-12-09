import { useCallback, useEffect, useRef, useState } from 'react'
import type { Project, ProjectBranch, TemplatePreview } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'
import { ipcMessage } from './ipc-message'
import type { Workspace } from './workspace'

// Un projet ajouté depuis moins de ce délai reçoit la proposition tout seul, une seule fois.
const PROPOSAL_WINDOW_MS = 24 * 60 * 60 * 1000
const PROPOSED_KEY = 'wu.template-proposed'
const NOTHING_TO_PROPOSE = 'Rien à proposer : les fichiers du gabarit existent déjà.'
const NO_PROJECT = 'Sélectionnez d’abord un projet.'
// La proposition garde son projet : la sélection peut changer (ou se rafraîchir) pendant qu'elle est affichée.
type View = { projectId: string | undefined; name: string; preview: TemplatePreview | null; error: string }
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
export function ProjectTemplate({ project, select, refresh, focusMode, leaveFocusMode }: {
  project: Project | undefined
  focusMode: boolean
  leaveFocusMode: () => void
} & Pick<Workspace, 'select' | 'refresh'>) {
  const [view, setView] = useState<View | null>(null)
  const [created, setCreated] = useState<ProjectBranch | null>(null)
  const [busy, setBusy] = useState(false)
  // Numéro de la dernière demande d'aperçu ou création : une réponse portant un autre numéro est obsolète.
  const latest = useRef(0)
  // Projet dont la proposition automatique est arrivée sans avoir été vue (section masquée en mode Focus).
  const unseen = useRef<string | null>(null)
  const projectId = project?.id
  const addedAt = project?.addedAt
  const name = project?.name ?? ''

  // Lit l'aperçu sans toucher à l'état ; null = rien à montrer (proposition automatique sans objet).
  const load = useCallback(async (id: string | undefined, name: string, automatic: boolean): Promise<View | null> => {
    if (!id) return automatic ? null : { projectId: id, name, preview: null, error: NO_PROJECT }
    try {
      const preview = await window.wu.invoke('projects:templatePreview', { projectId: id })
      if (automatic && !(preview.entryMissing && preview.files.length > 0)) return null
      return { projectId: id, name, preview, error: preview.files.length ? '' : NOTHING_TO_PROPOSE }
    } catch (cause) {
      return automatic ? null : { projectId: id, name, preview: null, error: ipcMessage(cause) }
    }
  }, [])

  // Montre la réponse seulement si aucune demande ni création n'a démarré depuis ; sinon elle est écartée sans effet.
  const request = useCallback((id: string | undefined, name: string, automatic: boolean) => {
    const ticket = ++latest.current
    void load(id, name, automatic).then((next) => {
      if (!next || ticket !== latest.current) return
      if (automatic && id) unseen.current = id
      setCreated(null)
      setView(next)
    })
  }, [load])

  // Une proposition automatique n'est marquée comme proposée qu'une fois affichée, donc hors du mode Focus.
  useEffect(() => {
    if (focusMode || !view || unseen.current !== view.projectId) return
    markProposed(unseen.current)
    unseen.current = null
  }, [focusMode, view])

  // Changer de projet écarte les réponses en attente du précédent, même si le nouveau n'a rien à proposer.
  useEffect(() => {
    latest.current++
  }, [projectId])

  useEffect(() => {
    if (projectId && addedAt !== undefined && Date.now() - addedAt < PROPOSAL_WINDOW_MS && !readProposed().includes(projectId))
      request(projectId, name, true)
  }, [name, projectId, addedAt, request])

  useEffect(
    () => registerCommand({
      id: 'projects.template',
      title: 'Proposer le gabarit du projet',
      run() {
        // La section est masquée en mode Focus : la commande en sort pour montrer la proposition ou l'erreur.
        if (focusMode) leaveFocusMode()
        request(projectId, name, false)
      },
    }),
    [focusMode, leaveFocusMode, name, projectId, request],
  )

  async function create() {
    if (!view?.projectId) return
    latest.current++
    setBusy(true)
    try {
      const result = await window.wu.invoke('projects:templateApply', { projectId: view.projectId })
      setCreated(result)
      setView({ ...view, error: '' })
      await refresh()
      select(result.worktreePath)
    } catch (cause) {
      setView({ ...view, error: ipcMessage(cause) })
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
