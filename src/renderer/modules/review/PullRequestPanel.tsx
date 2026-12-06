import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { MergeState, PullRequestCheck, PullRequestContext } from '../../../shared/ipc'
import { prepareInAgentOverview } from '../agents/prompt-draft'
import './pull-request.css'

const REFRESH_INTERVAL_MS = 30_000
const checkLabels: Record<PullRequestCheck['bucket'], string> = {
  pass: 'Réussi', fail: 'Échec', pending: 'En cours', skipping: 'Ignoré', cancel: 'Annulé',
}
const SHORT_SHA_LENGTH = 7
const stateLabels = { OPEN: 'Ouverte', CLOSED: 'Fermée', MERGED: 'Fusionnée' }

type Target = { projectId: string; worktreePath: string }
type Draft = { title: string; body: string }

// Conserve la saisie pendant la navigation si le stockage de session est indisponible.
const drafts = new Map<string, Draft>()

function restoreDraft(key: string): Draft | undefined {
  try {
    const stored = sessionStorage.getItem(key)
    if (stored !== null) return JSON.parse(stored) as Draft
  } catch {
    return undefined
  }
}

function saveDraft(key: string, draft?: Draft) {
  if (draft) drafts.set(key, draft)
  else drafts.delete(key)
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft))
    else sessionStorage.removeItem(key)
  } catch {
    // shortcut: si le stockage de session échoue, la copie en mémoire ne survit pas à un crash.
    // Signaler cet échec dans le panneau si la limite du stockage est atteinte en usage courant.
  }
}

function readDraft(form: HTMLFormElement): Draft {
  const data = new FormData(form)
  return { title: String(data.get('title') ?? ''), body: String(data.get('body') ?? '') }
}

export function PullRequestPanel({ projectId, worktreePath, branch }: Target & { branch: string | null }) {
  return <BranchPullRequestPanel key={branch} projectId={projectId} worktreePath={worktreePath} />
}

function BranchPullRequestPanel({ projectId, worktreePath }: Target) {
  const [context, setContext] = useState<PullRequestContext>()
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [mergeState, setMergeState] = useState<MergeState>()
  const [confirmingMerge, setConfirmingMerge] = useState(false)
  const [merging, setMerging] = useState(false)
  const [created, setCreated] = useState<{ branch: string; url: string }>()
  const refreshInProgress = useRef(false)
  const refresh = useCallback(async () => {
    if (refreshInProgress.current) return
    refreshInProgress.current = true
    setRefreshing(true)
    try {
      const next = await window.wu.invoke('review:pr', { projectId, worktreePath })
      setContext(next)
      const open = next.kind === 'existing' && next.state === 'OPEN'
      // shortcut: une lecture de fusion en échec masque seulement le bouton, sans message ; à signaler si cela gêne.
      setMergeState(open
        ? await window.wu.invoke('review:mergeState', { projectId, worktreePath }).catch(() => undefined)
        : undefined)
      if (!open) setConfirmingMerge(false)
      // Une fois la PR affichée, sa fermeture doit rendre le formulaire accessible à nouveau.
      if (next.kind === 'existing') setCreated((previous) => previous?.url === next.url ? undefined : previous)
      setError('')
    } catch (cause) {
      setError(String(cause))
    } finally {
      refreshInProgress.current = false
      setRefreshing(false)
    }
  }, [projectId, worktreePath])

  useEffect(() => {
    const initial = setTimeout(() => void refresh(), 0)
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, REFRESH_INTERVAL_MS)
    return () => {
      clearTimeout(initial)
      clearInterval(poll)
    }
  }, [refresh])

  const draftKey = context?.kind === 'draft'
    ? `wu:review:pr-draft:${JSON.stringify([projectId, worktreePath, context.branch])}`
    : undefined
  const draft = draftKey ? drafts.get(draftKey) ?? restoreDraft(draftKey) : undefined

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draftKey || context?.kind !== 'draft' || publishing || created?.branch === context.branch) return
    const fields = readDraft(event.currentTarget)
    const savedDraft = drafts.get(draftKey)
    setPublishing(true)
    setError('')
    try {
      const { url } = await window.wu.invoke('review:createPr', {
        projectId, worktreePath, branch: context.branch, ...fields,
      })
      if (drafts.get(draftKey) === savedDraft) saveDraft(draftKey)
      setCreated({ branch: context.branch, url })
      await refresh()
    } catch (cause) {
      setError(String(cause))
    } finally {
      setPublishing(false)
    }
  }

  const pr = context?.kind === 'existing' ? context : undefined
  async function merge() {
    if (!mergeState?.ready || merging) return
    setMerging(true)
    setError('')
    try {
      await window.wu.invoke('review:mergePr', { projectId, worktreePath, sha: mergeState.sha })
    } catch (cause) {
      setError(String(cause))
    } finally {
      setConfirmingMerge(false)
      setMerging(false)
    }
    await refresh()
  }
  // Prépare le prompt dans la vue des agents ; l'envoi reste à l'utilisateur.
  async function fixError() {
    setError('')
    try {
      prepareInAgentOverview((await window.wu.invoke('fixError:ci', { projectId, worktreePath })).prompt)
    } catch (cause) {
      setError(String(cause))
    }
  }
  const prUrl = pr?.url ?? (context?.kind === 'draft' && created?.branch === context.branch ? created.url : '')
  return (
    <section aria-label="Pull request" className="pull-request-panel">
      <h2>Pull request</h2>
      {prUrl && (
        <p>
          <a href={prUrl} onClick={(event) => {
            event.preventDefault()
            void window.wu.invoke('shell:openUrl', { url: prUrl }).catch((cause: unknown) => setError(String(cause)))
          }}>
            {pr ? `PR #${pr.number} · ${pr.title}` : 'Ouvrir la PR dans le navigateur'}
          </a>
          {pr && <> · {stateLabels[pr.state]}</>}
        </p>
      )}
      {pr && (
        pr.checks.length ? (
          <ul aria-label="Vérifications CI">
            {pr.checks.map((check, index) => (
              <li key={`${check.name}-${index}`}>{check.name} · {checkLabels[check.bucket]}</li>
            ))}
          </ul>
        ) : <p>Aucune vérification CI.</p>
      )}
      {pr?.checks.some(({ bucket }) => bucket === 'fail') && (
        <button type="button" onClick={() => void fixError()}>Corriger cette erreur</button>
      )}
      {pr && mergeState && (
        confirmingMerge ? (
          <p>
            Fusionner la PR #{pr.number} (tête {mergeState.sha.slice(0, SHORT_SHA_LENGTH)}) ?{' '}
            <button type="button" disabled={merging || !mergeState.ready} onClick={() => void merge()}>
              {merging ? 'Fusion…' : 'Confirmer la fusion'}
            </button>{' '}
            <button type="button" disabled={merging} onClick={() => setConfirmingMerge(false)}>Annuler</button>
          </p>
        ) : (
          <button type="button" disabled={!mergeState.ready} onClick={() => setConfirmingMerge(true)}>
            Fusionner
          </button>
        )
      )}
      {context?.kind === 'unavailable' && <p>{context.message}</p>}
      {context?.kind === 'draft' && draftKey && !prUrl && (
        <form key={draftKey} onSubmit={(event) => void publish(event)} onChange={(event) => {
          saveDraft(draftKey, readDraft(event.currentTarget))
        }}>
          <label>Titre de la PR<input name="title" defaultValue={draft?.title ?? context.title} required maxLength={256} /></label>
          <label>Description de la PR<textarea name="body" defaultValue={draft?.body ?? context.body} rows={6} maxLength={20_000} /></label>
          <button type="submit" disabled={publishing}>{publishing ? 'Création…' : 'Créer la PR'}</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={refreshing || publishing} onClick={() => void refresh()}>
        Rafraîchir la PR
      </button>
    </section>
  )
}
