import { useCallback, useEffect, useEffectEvent, useId, useImperativeHandle, useState, useSyncExternalStore, type FormEvent, type Ref } from 'react'
import { agentLabel } from '../../../shared/agent-label'
import type { ReviewComment, ReviewCommentSide, ReviewOmittedFile } from '../../../shared/ipc'
import { agentStore } from '../agents/agent-store'
import { registerCommand } from '../palette/commands'
import { paneIds } from '../terminals/pane-tree'
import { terminalStore } from '../terminals/terminal-store'

export type CommentAnchor = { line: number; maxLine: number; side: ReviewCommentSide }
export type ReviewCommentEditor = { selectLine(path: string, anchor: CommentAnchor): void }
type Props = {
  projectId: string; worktreePath: string; filePath?: string; anchor?: CommentAnchor
  canReview: boolean; ref?: Ref<ReviewCommentEditor>
}
type Draft = Omit<CommentAnchor, 'line'> & { line: string; body: string }
const AUTHOR_UNAVAILABLE = 'L’auteur choisi est indisponible : attendez son retour ou choisissez une autre session.'
const sideLabel = { before: 'Avant', after: 'Après' }
const anchorToDraft = (anchor: CommentAnchor): Draft => ({ ...anchor, line: String(anchor.line), body: '' })

export function ReviewComments({ projectId, worktreePath, filePath, anchor, canReview, ref }: Props) {
  const [comments, setComments] = useState<ReviewComment[] | null>(null)
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>())
  const [selectedAgent, setSelectedAgent] = useState('')
  const [error, setError] = useState('')
  const [reviewStatus, setReviewStatus] = useState('')
  const [omittedFiles, setOmittedFiles] = useState<ReviewOmittedFile[]>([])
  const omissionsLabelId = useId()
  const [busy, setBusy] = useState(false)
  const { tabs } = useSyncExternalStore(terminalStore.subscribe, terminalStore.get)
  useSyncExternalStore(agentStore.subscribe, agentStore.version)
  const agents = tabs.filter((tab) => tab.cwd === worktreePath).flatMap(({ tree }) =>
    paneIds(tree).flatMap((id) => {
      const agent = agentStore.get(id)
      return agent && !agent.exited && agent.state === 'done' ? [agent] : []
    }),
  )
  // Une sélection explicite qui disparaît bloque l'envoi : le destinataire ne passe jamais à un autre PTY sans nouveau choix.
  const selected = agents.find(({ sessionId }) => sessionId === selectedAgent)
  const authorUnavailable = selectedAgent !== '' && !selected
  const recipient = authorUnavailable ? undefined : selected ?? agents[0]
  const hasPending = comments?.some(({ sentAt }) => sentAt === null)
  const draft = filePath && anchor ? drafts.get(filePath) ?? anchorToDraft(anchor) : undefined
  const editDraft = useCallback((path: string, fallback: Draft, changes: Partial<Draft>) => {
    setDrafts((previous) => new Map(previous).set(path, { ...(previous.get(path) ?? fallback), ...changes }))
  }, [])
  useImperativeHandle(ref, () => ({
    selectLine: (path, selection) => {
      const next = anchorToDraft(selection)
      editDraft(path, next, { line: next.line, side: next.side, maxLine: next.maxLine })
    },
  }), [editDraft])

  useEffect(() => {
    let active = true
    void window.wu.invoke('review:comments', { projectId, worktreePath }).then(
      (result) => { if (active) setComments(result) },
      (cause: unknown) => { if (active) setError(String(cause)) },
    )
    return () => { active = false }
  }, [projectId, worktreePath])

  const run = useCallback(async (action: () => Promise<ReviewComment[]>) => {
    if (busy) return
    setBusy(true)
    setError('')
    setReviewStatus('')
    setOmittedFiles([])
    try {
      setComments(await action())
    } catch (cause) {
      setReviewStatus('')
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }, [busy])

  const authorId = recipient?.sessionId
  const readyToReview = canReview && comments !== null && Boolean(authorId) && !busy
  function startReview() {
    if (!readyToReview || !authorId) return
    void run(async () => {
      const target = { projectId, worktreePath }
      setReviewStatus('Relecture en cours…')
      const { added, ignored, omittedFiles } = await window.wu.invoke('review:requestReview', { ...target, sessionId: authorId })
      const result = await window.wu.invoke('review:comments', target)
      setReviewStatus(`${added} constat(s), ${ignored} ignoré(s).`)
      setOmittedFiles(omittedFiles ?? [])
      return result
    })
  }

  const runReviewCommand = useEffectEvent(startReview)
  useEffect(() => {
    if (readyToReview) return registerCommand({ id: 'review.request', title: 'Faire relire', run: () => runReviewCommand() })
  }, [readyToReview])

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!filePath || !draft) return
    void run(async () => {
      const result = await window.wu.invoke('review:addComment', {
        projectId, worktreePath, path: filePath,
        line: Number(draft.line), side: draft.side, body: draft.body,
      })
      setDrafts((previous) => {
        const next = new Map(previous)
        next.delete(filePath)
        return next
      })
      return result
    })
  }

  return (
    <section className="review-comments" aria-label="Commentaires de revue" tabIndex={0}>
      <h3>Commentaires de revue</h3>
      <div className="review-actions">
        {(agents.length > 1 || authorUnavailable) && (canReview || hasPending) && (
          <label>Auteur <select value={authorId ?? ''} disabled={busy} onChange={(event) => setSelectedAgent(event.target.value)}>
            {authorUnavailable && <option value="" disabled>Choisir une session…</option>}
            {agents.map(({ sessionId, title }) => <option key={sessionId} value={sessionId}>{title}</option>)}
          </select></label>
        )}
        <button type="button" disabled={!readyToReview} onClick={startReview}>Faire relire</button>
        {(canReview || hasPending) && !recipient && (
          <span>{authorUnavailable ? AUTHOR_UNAVAILABLE : 'Aucun agent disponible dans ce worktree.'}</span>
        )}
        <span aria-live="polite">{reviewStatus}</span>
      </div>
      <div aria-live="polite">
        {omittedFiles.length > 0 && (
          <>
            <p id={omissionsLabelId}>Fichiers omis de la relecture</p>
            <ul aria-labelledby={omissionsLabelId}>
              {omittedFiles.map(({ path, reason }) => <li key={path}>{path} — {reason}</li>)}
            </ul>
          </>
        )}
      </div>
      {filePath && draft && (
        <form key={filePath} onSubmit={add}>
          <span id="review-comment-side">{sideLabel[draft.side]}</span>
          <label>
            Ligne <input name="line" type="number" min={1} max={draft.maxLine} required disabled={busy}
              aria-describedby="review-comment-side"
              value={draft.line} onChange={(event) => editDraft(filePath, draft, { line: event.target.value })} />
          </label>
          <label className="review-comment-body">
            Commentaire <textarea name="body" maxLength={4000} required disabled={busy}
              value={draft.body} onChange={(event) => editDraft(filePath, draft, { body: event.target.value })} />
          </label>
          <button disabled={busy || !comments}>Ajouter le commentaire</button>
        </form>
      )}
      {comments && comments.length > 0 && (
        <ul>
          {comments.map((comment) => (
            <li key={comment.id}>
              {comment.reviewer && (
                <strong className="review-comment-author" data-blocking={comment.blocking}>
                  Relecteur {agentLabel[comment.reviewer]}{comment.blocking && ' · Bloquant'}
                </strong>
              )}
              {comment.path}:{comment.line} ({comment.side ? sideLabel[comment.side].toLowerCase() : 'côté indéterminé'}) — {comment.body} · <span>{comment.sentAt ? 'Envoyé' : 'À envoyer'}</span>
            </li>
          ))}
        </ul>
      )}
      {hasPending && (
        <button type="button" disabled={busy || !authorId} onClick={() => {
          if (authorId) void run(() => window.wu.invoke('review:sendComments', {
            projectId, worktreePath, sessionId: authorId,
          }))
        }}>Envoyer à l’agent</button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
