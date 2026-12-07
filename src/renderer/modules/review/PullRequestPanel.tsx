import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { MergeState, PullRequestCheck, PullRequestContext } from '../../../shared/ipc'
import { prepareInAgentOverview } from '../agents/prompt-draft'
import './pull-request.css'

const REFRESH_INTERVAL_MS = 30_000
const checkLabels: Record<PullRequestCheck['bucket'], string> = {
  pass: 'Réussi', fail: 'Échec', pending: 'En cours', skipping: 'Ignoré', cancel: 'Annulé',
}
const SHORT_SHA_LENGTH = 7
const MERGE_STATE_UNAVAILABLE = 'État de fusion indisponible'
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
  return <BranchPullRequestPanel key={JSON.stringify([projectId, worktreePath, branch])} projectId={projectId} worktreePath={worktreePath} />
}

function BranchPullRequestPanel({ projectId, worktreePath }: Target) {
  const [context, setContext] = useState<PullRequestContext>()
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [{ current: mergeState, confirmation }, setMerge] = useState<{
    current?: MergeState
    confirmation?: MergeState
  }>({})
  const [mergeError, setMergeError] = useState('')
  const [merging, setMerging] = useState(false)
  const [created, setCreated] = useState<{ branch: string; url: string }>()
  const refreshInProgress = useRef(false)
  const refresh = useCallback(async () => {
    if (refreshInProgress.current) return
    refreshInProgress.current = true
    setRefreshing(true)
    try {
      const next = await window.wu.invoke('review:pr', { projectId, worktreePath })
      let stateError = ''
      const state = next.kind === 'existing' && next.state === 'OPEN'
        ? await window.wu.invoke('review:mergeState', { projectId, worktreePath }).catch((cause: unknown) => {
          stateError = `${MERGE_STATE_UNAVAILABLE} : ${String(cause)}`
          return undefined
        })
        : undefined
      const current = next.kind === 'existing' && state?.url === next.url ? state : undefined
      setContext(next)
      setMerge((previous) => ({
        current,
        confirmation: current?.ready && current.fingerprint === previous.confirmation?.fingerprint
          ? previous.confirmation : undefined,
      }))
      // Une fois la PR affichée, sa fermeture doit rendre le formulaire accessible à nouveau.
      if (next.kind === 'existing') setCreated((previous) => previous?.url === next.url ? undefined : previous)
      setError(stateError)
    } catch (cause) {
      setMerge({})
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
  const checks = mergeState?.checks ?? pr?.checks ?? []
  async function merge() {
    if (!confirmation || refreshing || merging) return
    const { sha, fingerprint } = confirmation
    setMerging(true)
    setMergeError('')
    try {
      await window.wu.invoke('review:mergePr', { projectId, worktreePath, sha, fingerprint })
    } catch (cause) {
      setMergeError(String(cause))
    } finally {
      setMerge((previous) => ({ current: previous.current }))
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
        checks.length ? (
          <ul aria-label="Vérifications CI">
            {checks.map((check, index) => (
              <li key={`${check.name}-${index}`}>{check.name} · {checkLabels[check.bucket]}</li>
            ))}
          </ul>
        ) : <p>Aucune vérification CI.</p>
      )}
      {checks.some(({ bucket }) => bucket === 'fail') && (
        <button type="button" onClick={() => void fixError()}>Corriger cette erreur</button>
      )}
      {pr && mergeState && (
        confirmation ? (
          <p>
            Fusionner la PR #{confirmation.number} vers {confirmation.base} (tête {confirmation.sha.slice(0, SHORT_SHA_LENGTH)}) ?{' '}
            <button type="button" disabled={merging || refreshing || !mergeState.ready} onClick={() => void merge()}>
              {merging ? 'Fusion…' : 'Confirmer la fusion'}
            </button>{' '}
            <button type="button" disabled={merging} onClick={() => setMerge({ current: mergeState })}>Annuler</button>
          </p>
        ) : (
          <button type="button" disabled={!mergeState.ready || refreshing || merging} onClick={() => {
            setMergeError('')
            setMerge({ current: mergeState, confirmation: mergeState })
          }}>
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
      {(error || mergeError) && <p role="alert">{error || mergeError}</p>}
      <button type="button" disabled={refreshing || publishing} onClick={() => void refresh()}>
        Rafraîchir la PR
      </button>
    </section>
  )
}
