import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { app, type WebContents } from 'electron'
import type { AgentHookId } from '../../../shared/agent-hooks'
import type { QuotaWindow } from '../../../shared/credits'
import type { AgentAccounts } from '../../../shared/settings'
import type { AgentActivity, AgentEvent, AgentSession, AgentState, IpcRequest } from '../../../shared/ipc'
import { readVisionContext } from '../projects/mission-file'
import { assertNotRestoring, canonicalPath, isRestoring } from '../projects/worktree-busy'
import { handle } from '../shell/ipc'
import { finishQuickLaunch, quickLaunchWindowFor } from '../shell/quick-launch'
import { showMainWindow } from '../shell/single-instance'
import type { Terminals } from '../terminals/ipc'
import { pastedPrompt, trackPaste, withoutControl, type PasteState } from '../terminals/paste'
import { agentEnv } from './agent-env'
import { claudeArgs, type NotifyTarget } from './claude-code'
import { userHasStatusLine } from './claude-statusline'
import { codexArgs } from './codex'
import { userDisablesHooks } from './claude-hooks'
import { createInitialPrompts, PROMPT_HOOKS_DISABLED, PROMPT_SESSION_START_OFF } from './initial-prompt'
import type { AgentKind, AgentSocketEvent } from './socket'
import { transitionAgent, type AgentEvent as StateEvent } from './state'

type Identity = { id: string; agent: AgentKind; cwd: string; external_id: string | null; account: string | null }
type Row = Identity & { state: AgentState; updated_at: number; model: string | null; effort: string | null }
type Live = {
  terminalId: string
  hookId: string
  owner: WebContents
  propose?: (value: string) => void
  activitySince?: number
  lastEventAt?: number // dernier événement reçu de l'agent : preuve qu'il a bougé depuis une programmation
  paste: PasteState // collage encadré livré au PTY
  typedText?: boolean // du texte a été saisi depuis le lancement
  activityTimer?: ReturnType<typeof setTimeout>
  // Réservation de l’envoi jusqu’à la prochaine fin de tour ou à un refus du PTY.
  promptReservation?: symbol
  checkpointsPending: number
  releaseInput?: () => void // rejoue la saisie retenue pendant la capture des points de reprise
}

const NOT_AVAILABLE = 'Le message doit être envoyé à un agent disponible dans ce worktree.'
const CODEX_NOTIFY_GRACE_MS = 2500
const ACCOUNT_REMOVED = 'Le compte de cette session a été supprimé : reprise impossible.'

const activityTimeout: Record<AgentActivity, number> = {
  code: 60_000,
  tests: 10 * 60_000,
  review: 60_000,
  other: 60_000,
}

function clearActivity(session: Live) {
  clearTimeout(session.activityTimer)
  session.activityTimer = undefined
}

function publishActivity(sessionId: string, session: Live, activity: AgentActivity | null) {
  if (!session.owner.isDestroyed())
    session.owner.send('agent:event', {
      sessionId, terminalId: session.terminalId, state: 'working', type: 'activity', activity,
    } satisfies AgentEvent)
}

export type AgentSessions = {
  isOpen(id: string): boolean
  hasActiveTurn(cwd: string): boolean
  activeCount(): number
  onSlotAvailable(listener: () => void): void
  start(request: IpcRequest<'agents:start'>, owner: WebContents): Promise<AgentSession>
  // Reprend la conversation d'une session fermée (`--resume`), avec un prompt facultatif.
  resume(sessionId: string, request: Omit<IpcRequest<'agents:resume'>, 'sessionId'> & { prompt?: string }, owner: WebContents): Promise<AgentSession>
  // Pour le socket : seule une session lancée dans cette exécution accepte des événements.
  sessionAgent(sessionId: string): AgentKind | undefined
  // Pour la CLI : la session vivante dont le hook porte cet identifiant (WU_SESSION_ID).
  sessionByHook(hookId: string): AgentSession | undefined
  onSocketEvent(event: AgentSocketEvent): void
  reviewAuthor(sessionId: string, cwd: string, owner: WebContents): AgentKind
  writeReview(sessionId: string, cwd: string, owner: WebContents, message: string): Promise<void>
  // Envoie un prompt à une session ouverte dont l'état est l'un de `allowed` ; sinon refuse sans rien écrire.
  // Avec `unchangedSince`, refuse aussi si la session a bougé depuis (elle a déjà repris par ailleurs).
  sendPrompt(sessionId: string, text: string, allowed: AgentState[], unchangedSince?: number): Promise<void>
  // Interrompt le tour en cours (Échap, comme au clavier) ; l'état reste celui que les hooks annonceront.
  interrupt(sessionId: string): Promise<void>
  // Écrit dans le PTY seulement si l'agent a fini son tour (jamais pendant une demande d'autorisation).
  writePrompt(sessionId: string, message: string): Promise<void>
  // Vrai quand un processus d'agent de cette exécution tourne avec ce compte.
  usesAccount(account: string): boolean
  // État d'une session dont le processus vit dans cette exécution, sinon undefined.
  liveState(sessionId: string): AgentState | undefined
  // Vrai quand writePrompt est accepté maintenant : tour fini et rien n'a encore été écrit dans ce tour.
  promptable(sessionId: string): boolean
}

// Échap interrompt le tour de Claude Code comme de Codex.
const INTERRUPT_KEY = '\x1b'
// eslint-disable-next-line no-control-regex -- on cherche un caractère affichable
const PRINTABLE = /[^\x00-\x1f\x7f]/
// Suivi du focus, réponses du terminal (CSI, SS3, OSC) : envoyés par xterm, jamais du texte saisi.
// eslint-disable-next-line no-control-regex -- séquences d'échappement
const TERMINAL_SEQUENCES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|\][^\x07\x1b]*(?:\x07|\x1b\\))/g
const typedText = (data: string) => PRINTABLE.test(data.replace(TERMINAL_SEQUENCES, ''))

function submitsPrompt(session: Live, data: string): boolean {
  trackPaste(session.paste, data)

  // Alt+Entrée arrive dans une seule écriture. Le préfixe retenu sert uniquement à reconnaître le collage.
  // shortcut: une Entrée à vide ou qui valide un dialogue de Codex peut être prise pour un envoi, à remplacer si Codex émet un hook de début de tour.
  return !session.paste.open && data.endsWith('\r') && !data.endsWith('\x1b\r')
}

export function registerAgentHandlers(
  db: DatabaseSync,
  terminals: Terminals,
  opts: {
    notify: NotifyTarget
    socketPath: string
    cliSocketPath?: string
    bins: Record<AgentKind, string>
    memory?: ReturnType<typeof import('../memory/ipc').registerMemory>
    captureCheckpoint?: (sessionId: string) => Promise<void>
    // Hooks que l'utilisateur a désactivés pour le projet de ce dossier.
    disabledHooks?: (cwd: string) => Promise<readonly AgentHookId[]>
    // Dossier de config d'un compte déclaré (CLAUDE_CONFIG_DIR ou CODEX_HOME) ; lève une erreur pour un compte inconnu.
    accountEnv?: (agent: AgentKind, account: string) => Record<string, string>
    // Comptes déclarés : les sessions d'un compte supprimé ne sont plus reprenables. Absent : aucun filtre.
    accounts?: () => AgentAccounts
    onStateChange?: (session: AgentSession) => void
    // Fin du tour d’une reprise envoyée depuis l’état « erreur » : l’état de la session ne change pas.
    onResumedTurnEnd?: (sessionId: string, result: 'done' | 'error') => void
    // Quota Claude lu sur la barre d'état de l'appli (jamais celle de l'utilisateur).
    // Réglages de l'administrateur de Claude Code (par défaut /etc/claude-code), injectables pour les tests.
    managedSettings?: string
    credits?: { reportClaude: (windows: QuotaWindow[], account?: string) => void; claudeStatusLineIsUsers: () => void }
  },
): AgentSessions {
  // Aucun PTY ne survit à l'appli : une session encore active en base est morte, la reprise reste possible.
  db.prepare("UPDATE agent_sessions SET state = 'error', updated_at = ? WHERE state IN ('starting', 'working', 'waiting')").run(
    Date.now(),
  )
  const live = new Map<string, Live>()
  const byTerminal = new Map<string, string>() // terminal → session
  const byHook = new Map<string, Identity>()
  const pendingCodexIds = new Set<string>()
  // Une proposition du dernier tour peut arriver après la sortie, même si le thread est déjà connu.
  const lateCodexProposals = new Map<string, { sessionId: string; propose: NonNullable<Live['propose']> }>()
  const slotListeners = new Set<() => void>()
  const notifyAvailable = () => slotListeners.forEach((listener) => listener())

  const row = (id: string) =>
    db.prepare('SELECT * FROM agent_sessions WHERE id = ?').get(id) as Row | undefined
  const toSession = (r: Row): AgentSession => ({
    id: r.id,
    agent: r.agent,
    cwd: r.cwd,
    state: r.state,
    ...(r.model && { model: r.model }),
    ...(r.effort && { effort: r.effort }),
    ...(r.account && { account: r.account }),
    terminalId: live.get(r.id)?.terminalId ?? null,
    updatedAt: r.updated_at,
  })

  function reportActivity(sessionId: string, activity: AgentActivity, ts: number) {
    const session = live.get(sessionId)
    const current = row(sessionId)
    const now = Date.now()
    if (!session || current?.agent !== 'claude-code' || current.state !== 'working') return
    // Un hook asynchrone peut terminer après un changement d’état ou après un appel plus récent.
    const since = session.activitySince ?? current.updated_at
    const remaining = activityTimeout[activity] - (now - ts)
    if (ts < since || ts > now || remaining <= 0) return
    clearActivity(session)
    session.activitySince = ts
    session.activityTimer = setTimeout(() => {
      session.activityTimer = undefined
      publishActivity(sessionId, session, null)
    }, remaining).unref()
    publishActivity(sessionId, session, activity)
  }

  function apply(
    sessionId: string,
    event: StateEvent,
    { announce = true }: { announce?: boolean } = {},
  ): void {
    const current = row(sessionId)
    const session = live.get(sessionId)
    if (!current || !session) return
    // Une reprise peut finir alors que l’état reste « erreur ».
    const endsTurn = event.type === 'turn-finished' || event.type === 'error' || event.type === 'pty-exit'
    if (endsTurn && current.state === 'error' && session.promptReservation !== undefined)
      opts.onResumedTurnEnd?.(sessionId, event.type === 'turn-finished' ? 'done' : 'error')
    if (endsTurn) session.promptReservation = undefined
    // Après une interruption, Claude peut soumettre un nouveau prompt sans avoir émis Stop.
    if (current.agent === 'claude-code' && current.state === 'working' && event.type === 'prompt-submitted') {
      session.activitySince = Date.now()
      if (session.activityTimer) {
        clearActivity(session)
        publishActivity(sessionId, session, null)
      }
      return
    }
    if (current.agent === 'codex' && current.state === 'done' && event.type === 'turn-finished') return
    const { state, ignoredReason } = transitionAgent(current.state, event)
    if (ignoredReason) return console.warn(`agents : ${ignoredReason}`)
    if (state === current.state) return
    clearActivity(session)
    const updatedAt = Date.now()
    session.activitySince = undefined
    db.prepare('UPDATE agent_sessions SET state = ?, updated_at = ? WHERE id = ?').run(
      state,
      updatedAt,
      sessionId,
    )
    if (!session.owner.isDestroyed())
      session.owner.send('agent:event', {
        sessionId,
        terminalId: session.terminalId,
        state,
      } satisfies AgentEvent)
    if ((state === 'done' || state === 'error') && !session.checkpointsPending) notifyAvailable()
    if (!announce) return
    try {
      opts.onStateChange?.(toSession({ ...current, state, updated_at: updatedAt }))
    } catch (error) {
      console.warn('Impossible de publier le nouvel état de l’agent :', error)
    }
  }

  async function saveCheckpoint(capture: (id: string) => Promise<void>, sessionId: string, session?: Live) {
    if (session && !session.checkpointsPending++) session.releaseInput = terminals.holdInput(session.terminalId)
    try {
      await capture(sessionId)
    } catch (error) {
      console.warn('Impossible d’enregistrer le point de reprise de l’agent :', error)
    } finally {
      if (session) {
        session.checkpointsPending--
        if (!session.checkpointsPending) {
          session.releaseInput?.()
          if (!session.owner.isDestroyed()) notifyAvailable()
        }
      }
    }
  }

  // Le texte reste copiable : il est affiché dans le terminal de l'agent avec la raison de l'échec.
  function showUnsentPrompt(sessionId: string, text: string, reason: string) {
    const session = live.get(sessionId)
    if (!session) return
    // Le texte peut venir d'une issue : mêmes caractères de contrôle retirés que pour le collage.
    const copyable = withoutControl(text).replace(/\n/g, '\r\n')
    terminals.appendNotice(
      session.terminalId,
      `\r\n[✕ Prompt initial non envoyé : ${withoutControl(reason)}\r\nÀ copier :\r\n${copyable}]\r\n`,
    )
  }

  function reportUnsentPrompt(sessionId: string, text: string, reason: string) {
    if (!live.has(sessionId)) return
    // Sans SessionStart, les autres hooks suivent le collage manuel : la session reste « starting ».
    if (reason !== PROMPT_SESSION_START_OFF) apply(sessionId, { type: 'error' })
    showUnsentPrompt(sessionId, text, reason)
  }

  const initialPrompts = createInitialPrompts({
    stateOf: (sessionId) => (live.has(sessionId) ? row(sessionId)?.state : undefined),
    // Sans signal, ou sur l'écran de confiance de Codex : l'utilisateur voit que l'agent attend sa réponse.
    askAttention(sessionId) {
      if (row(sessionId)?.state === 'starting') apply(sessionId, { type: 'needs-input' })
    },
    send(sessionId, text) {
      const session = live.get(sessionId)
      const saved = row(sessionId)
      if (!session || !saved) return Promise.resolve()
      return deliver(sessionId, session, saved, pastedPrompt(text))
    },
    fail: reportUnsentPrompt,
    unsent: showUnsentPrompt,
  })

  terminals.onOutput((terminalId, data) => {
    const sessionId = byTerminal.get(terminalId)
    if (sessionId) initialPrompts.output(sessionId, data)
  })

  // Une saisie de l'utilisateur change la session sans hook (Codex n'en a pas au début d'un tour).
  terminals.onUserInput((terminalId, data) => {
    const id = byTerminal.get(terminalId)
    if (!id) return
    const session = live.get(id)
    if (!session) return
    session.lastEventAt = Date.now()
    session.typedText ||= typedText(data)
    if (!submitsPrompt(session, data)) return
    const saved = row(id)
    // Au démarrage, une Entrée sans texte saisi ne soumet rien.
    if (saved?.agent === 'codex' && ((saved.state === 'starting' && session.typedText) || saved.state === 'done'))
      apply(id, { type: 'prompt-submitted' })
  })

  terminals.onExit((terminalId, exitCode) => {
    const sessionId = byTerminal.get(terminalId)
    if (!sessionId) return
    const session = live.get(sessionId)
    if (!session) return
    const { hookId, propose } = session
    const unsentPrompt = initialPrompts.forget(sessionId)
    if (propose && row(sessionId)?.agent === 'codex') lateCodexProposals.set(hookId, { sessionId, propose })
    if (unsentPrompt !== undefined)
      reportUnsentPrompt(sessionId, unsentPrompt, 'le CLI a quitté avant le signal de disponibilité')
    apply(sessionId, { type: 'pty-exit', code: exitCode })
    // Processus fini : la session n'est plus « ouverte » et peut être reprise (--resume).
    live.delete(sessionId)
    byTerminal.delete(terminalId)
    byHook.delete(hookId)
    // Codex lance notify en arrière-plan : les données tardives expirent avec la même fenêtre.
    if (pendingCodexIds.has(hookId) || lateCodexProposals.has(hookId)) {
      setTimeout(() => {
        pendingCodexIds.delete(hookId)
        lateCodexProposals.delete(hookId)
      }, CODEX_NOTIFY_GRACE_MS).unref()
    }
  })

  // Notre barre d'état (qui lit le quota) seulement si l'utilisateur n'en a pas ; sinon la sienne reste intacte.
  function ownStatusLine(cwd: string, env: NodeJS.ProcessEnv): boolean {
    if (!opts.credits) return false
    if (!userHasStatusLine({ cwd, env, managed: opts.managedSettings })) return true
    opts.credits.claudeStatusLineIsUsers()
    return false
  }

  // Seul Claude Code a besoin d'un hook pour recevoir le prompt initial.
  function neverReady(agent: AgentKind, cwd: string, disabledHooks: readonly AgentHookId[], env: NodeJS.ProcessEnv) {
    if (agent !== 'claude-code') return undefined
    if (userDisablesHooks({ cwd, env, managed: opts.managedSettings })) return PROMPT_HOOKS_DISABLED
    return disabledHooks.includes('SessionStart') ? PROMPT_SESSION_START_OFF : undefined
  }

  async function launch(
    session: Identity,
    resume: boolean,
    req: Pick<IpcRequest<'agents:start'>, 'terminalId' | 'prompt' | 'cols' | 'rows' | 'model' | 'effort' | 'size'>,
    owner: WebContents,
  ): Promise<AgentSession> {
    const { id, agent, cwd, external_id: externalId, account } = session
    assertNotRestoring(cwd)
    if (resume && agent === 'codex' && !externalId) throw new Error('Identifiant de thread Codex inconnu')
    const memory = !resume && req.prompt && opts.memory
      ? await opts.memory(cwd, req.prompt).catch(() => {
        console.warn('Contexte mémoire indisponible pour ce lancement.')
        return undefined
      })
      : undefined
    const vision = !resume && req.prompt ? await readVisionContext(cwd) : ''
    const disabledHooks = (await opts.disabledHooks?.(cwd)) ?? []
    assertNotRestoring(cwd) // Une restauration a pu démarrer pendant la lecture du contexte.
    // Résolu après les lectures asynchrones, sans await jusqu'à l'inscription dans `live` :
    // un compte supprimé pendant la préparation fait échouer le lancement.
    const accountEnv = account ? opts.accountEnv?.(agent, account) ?? {} : {}
    // Les réglages que lira le CLI : ceux du dossier du compte quand il y en a un.
    const cliEnv = { ...process.env, ...accountEnv }
    if (live.has(id)) throw new Error(`Session ${id} déjà ouverte`)
    if (byTerminal.has(req.terminalId))
      throw new Error(`Terminal ${req.terminalId} déjà utilisé par un agent`)
    const prompt = [vision, memory?.text, req.prompt].filter(Boolean).join('\n\n') || req.prompt
    const args =
      agent === 'codex'
        ? codexArgs({
            resumeId: resume ? (externalId ?? undefined) : undefined,
            notify: opts.notify,
            model: req.model,
            effort: req.effort,
            disabledHooks,
          })
        : claudeArgs({
            sessionId: id, resume, notify: opts.notify, model: req.model, effort: req.effort, disabledHooks,
            statusLine: ownStatusLine(cwd, cliEnv),
          })
    const now = Date.now()
    const before = resume ? row(id) : undefined // dernier état durable, restauré si le PTY refuse la reprise
    if (resume)
      db.prepare("UPDATE agent_sessions SET state = 'starting', updated_at = ? WHERE id = ?").run(now, id)
    else
      db.prepare(
        `INSERT INTO agent_sessions (id, agent, cwd, state, created_at, updated_at, model, effort, size, account)
         VALUES (?, ?, ?, 'starting', ?, ?, ?, ?, ?, ?)`,
      ).run(id, agent, cwd, now, now, req.model ?? null, req.effort ?? null, req.size ?? null, account)
    // Codex peut encore signaler la fin d'un tour du PTY précédent après une reprise.
    const hookId = agent === 'codex' && resume ? randomUUID() : id
    if (agent === 'codex' && !externalId) pendingCodexIds.add(hookId)
    live.set(id, { terminalId: req.terminalId, hookId, owner, propose: memory?.propose, paste: { open: false, tail: '' }, checkpointsPending: 0 })
    if (prompt) {
      initialPrompts.register(id, prompt, neverReady(agent, cwd, disabledHooks, cliEnv))
    }
    byHook.set(hookId, session)
    byTerminal.set(req.terminalId, id)
    try {
      await terminals.spawn({
        id: req.terminalId,
        owner,
        cwd,
        file: opts.bins[agent],
        args,
        env: {
          ...agentEnv(agent, process.env, !app.isPackaged && process.env['WU_E2E'] === '1'),
          ...accountEnv,
          ...(memory && { WU_MEMORY_PROPOSALS: '1' }),
          WU_SESSION_ID: hookId,
          WU_AGENT_SOCKET: opts.socketPath,
          ...(opts.cliSocketPath && { WU_CLI_SOCKET: opts.cliSocketPath }),
        },
        cols: req.cols,
        rows: req.rows,
      })
    } catch (error) {
      const active = live.get(id)
      if (active) clearActivity(active)
      initialPrompts.forget(id)
      live.delete(id)
      byTerminal.delete(req.terminalId)
      pendingCodexIds.delete(hookId)
      byHook.delete(hookId)
      // Aucun processus n'a démarré : une nouvelle session disparaît, une reprise retrouve son dernier état.
      if (before)
        db.prepare('UPDATE agent_sessions SET state = ?, updated_at = ? WHERE id = ?').run(
          before.state,
          before.updated_at,
          id,
        )
      else db.prepare('DELETE FROM agent_sessions WHERE id = ?').run(id)
      notifyAvailable()
      throw error
    }
    memory?.started()
    initialPrompts.started(id)
    return toSession(row(id)!)
  }

  function start({ cwd, agent, account, ...req }: IpcRequest<'agents:start'>, owner: WebContents) {
    return launch({ id: randomUUID(), cwd, agent, external_id: null, account: account ?? null }, false, req, owner)
  }

  handle('agents:start', async (request, event) => {
    const launcher = quickLaunchWindowFor(event.sender)
    const parent = launcher?.getParentWindow()
    // Le PTY et son onglet appartiennent à la fenêtre principale et survivent au lanceur.
    const owner = parent?.webContents ?? event.sender
    const session = await start(request, owner)
    if (launcher && parent) {
      finishQuickLaunch(launcher, parent, { ...session, terminalId: request.terminalId })
      if (!parent.isDestroyed()) showMainWindow(parent)
    }
    return session
  })

  const resume: AgentSessions['resume'] = (sessionId, request, owner) => {
    const saved = row(sessionId)
    if (!saved) throw new Error(`Session ${sessionId} inconnue`)
    if (!accountDeclared(saved)) throw new Error(ACCOUNT_REMOVED)
    return launch(saved, true, request, owner)
  }

  handle('agents:resume', ({ sessionId, ...request }, event) => resume(sessionId, request, event.sender))

  handle('agents:list', () =>
    (db.prepare('SELECT * FROM agent_sessions ORDER BY updated_at DESC LIMIT 200').all() as Row[]).map(
      toSession,
    ),
  )

  function accountDeclared({ agent, account }: Identity): boolean {
    const accounts = opts.accounts?.()
    return !account || !accounts || accounts[agent].some(({ id }) => id === account)
  }

  // Paires [agent, compte] déclarées, filtrées en SQL avant la limite ; null quand aucun filtre n'est fourni.
  function declaredPairs(): string | null {
    const accounts = opts.accounts?.()
    if (!accounts) return null
    return JSON.stringify(Object.entries(accounts).flatMap(([agent, list]) => list.map(({ id }) => [agent, id])))
  }

  handle('agents:resumable', ({ sessionId }) =>
    (db.prepare(`
      SELECT * FROM agent_sessions
      WHERE (agent = 'claude-code' OR external_id IS NOT NULL) AND (?1 IS NULL OR id = ?1)
        AND (account IS NULL OR ?2 IS NULL OR EXISTS (
          SELECT 1 FROM json_each(?2) WHERE value ->> 0 = agent AND value ->> 1 = account
        ))
      ORDER BY updated_at DESC LIMIT 200
    `).all(sessionId ?? null, declaredPairs()) as Row[]).filter(({ id }) => !live.has(id)).map(toSession),
  )

  function reviewRecipient(sessionId: string, cwd: string, owner: WebContents) {
    const session = live.get(sessionId)
    const saved = row(sessionId)
    if (!session || session.owner !== owner || saved?.cwd !== cwd || saved.state !== 'done')
      throw new Error(NOT_AVAILABLE)
    return { session, saved }
  }

  function promptable(sessionId: string): boolean {
    const session = live.get(sessionId)
    const saved = row(sessionId)
    return Boolean(session && saved?.state === 'done' &&
      !session.promptReservation && !session.checkpointsPending && !isRestoring(saved.cwd))
  }

  async function writePrompt(sessionId: string, message: string): Promise<void> {
    const session = live.get(sessionId)
    const saved = row(sessionId)
    if (!session || saved?.state !== 'done') throw new Error(NOT_AVAILABLE)
    await deliver(sessionId, session, saved, message)
  }

  // Réserve le tour avant le premier await, y compris lors d’une reprise depuis l’état « erreur ».
  async function deliver(sessionId: string, session: Live, saved: Row, message: string): Promise<void> {
    assertNotRestoring(saved.cwd)
    if (session.promptReservation || session.checkpointsPending) throw new Error(NOT_AVAILABLE)
    const reservation = Symbol()
    session.promptReservation = reservation
    session.lastEventAt = Date.now()
    const reserved = saved.state !== 'working' && saved.state !== 'error'
    if (reserved) apply(sessionId, { type: 'prompt-submitted' })
    const taken = reserved && row(sessionId)?.state === 'working'
    try {
      await terminals.writeConfirmed(session.terminalId, session.owner, message)
    } catch (error) {
      if (session.promptReservation === reservation) {
        session.promptReservation = undefined
        if (taken && live.get(sessionId) === session && row(sessionId)?.state === 'working') {
          // Le refus libère la place sans annoncer la fin d’un tour qui n’a pas démarré.
          apply(sessionId, { type: 'turn-finished' }, { announce: false })
        }
      }
      throw error
    }
  }

  return {
    start,
    resume,
    isOpen: (id) => live.has(id),
    hasActiveTurn: (cwd) => {
      const worktree = canonicalPath(cwd)
      return [...live].some(([id, session]) => {
        const saved = row(id)
        return saved !== undefined && canonicalPath(saved.cwd) === worktree && (
          saved.state === 'starting' || saved.state === 'working' || saved.state === 'waiting' ||
          Boolean(session.promptReservation || session.checkpointsPending)
        )
      })
    },
    onSlotAvailable: (listener) => void slotListeners.add(listener),
    activeCount: () => [...live].filter(([id, session]) => {
      const state = row(id)?.state
      return state === 'starting' || state === 'working' || state === 'waiting' || Boolean(session.checkpointsPending)
    }).length,
    reviewAuthor: (sessionId, cwd, owner) => reviewRecipient(sessionId, cwd, owner).saved.agent,
    async writeReview(sessionId, cwd, owner, message) {
      const { session, saved } = reviewRecipient(sessionId, cwd, owner)
      return deliver(sessionId, session, saved, message)
    },
    async sendPrompt(sessionId, text, allowed, unchangedSince) {
      const session = live.get(sessionId)
      const saved = row(sessionId)
      if (!session || !saved) throw new Error('Session fermée : le prompt n’est pas envoyé.')
      if (!allowed.includes(saved.state))
        throw new Error(`L’agent est dans l’état « ${saved.state} » : le prompt n’est pas envoyé.`)
      if (unchangedSince !== undefined && Math.max(saved.updated_at, session.lastEventAt ?? 0) > unchangedSince)
        throw new Error('La session a évolué depuis la programmation : le prompt n’est pas envoyé.')
      await deliver(sessionId, session, saved, pastedPrompt(text))
    },
    // shortcut: Claude Code n'émet pas Stop après Échap, la session et son exécution programmée restent en cours jusqu'à la fin du tour suivant ; à revoir si un hook signale l'interruption.
    interrupt(sessionId) {
      const session = live.get(sessionId)
      if (!session) return Promise.reject(new Error('Session fermée : rien à interrompre.'))
      return terminals.writeConfirmed(session.terminalId, session.owner, INTERRUPT_KEY)
    },
    writePrompt,
    promptable,
    liveState: (id) => (live.has(id) ? row(id)?.state : undefined),
    usesAccount: (account) => [...live.keys()].some((id) => row(id)?.account === account),
    sessionByHook: (hookId) => {
      const id = byHook.get(hookId)?.id
      const saved = id ? row(id) : undefined
      return saved && toSession(saved)
    },
    sessionAgent: (id) => {
      if (pendingCodexIds.has(id) || lateCodexProposals.has(id)) return 'codex'
      return byHook.get(id)?.agent
    },
    onSocketEvent({ agent, sessionId: hookId, event, externalId, ts, proposal }) {
      const activeId = byHook.get(hookId)?.id
      const pendingId = pendingCodexIds.has(hookId) ? hookId : undefined
      const late = lateCodexProposals.get(hookId)
      const sessionId = activeId ?? late?.sessionId ?? pendingId
      if (!sessionId) return
      const session = activeId ? live.get(activeId) : undefined
      if (event.type === 'session-ready') {
        if (activeId) void initialPrompts.ready(activeId)
        return
      }
      if (session && event.type !== 'rate-limits') session.lastEventAt = Date.now()
      if (event.type === 'rate-limits') {
        if (agent !== 'claude-code') return
        const account = row(sessionId)?.account
        if (account) opts.credits?.reportClaude(event.windows, account)
        else opts.credits?.reportClaude(event.windows)
        return
      }
      if (event.type === 'turn-finished' && proposal) {
        if (late) lateCodexProposals.delete(hookId)
        const propose = session?.propose ?? late?.propose
        try { propose?.(proposal) } catch { console.warn('Proposition mémoire refusée') }
      }
      if (event.type === 'activity') {
        if (session && agent === 'claude-code') reportActivity(sessionId, event.activity, ts)
        return
      }
      if (
        agent === 'codex' &&
        event.type === 'turn-finished' &&
        externalId &&
        pendingId
      ) {
        db.prepare('UPDATE agent_sessions SET external_id = ? WHERE id = ? AND external_id IS NULL').run(
          externalId,
          sessionId,
        )
        pendingCodexIds.delete(hookId)
      }
      if (event.type === 'turn-finished' && opts.captureCheckpoint && (session || !live.has(sessionId)))
        void saveCheckpoint(opts.captureCheckpoint, sessionId, session)
      if (session) apply(sessionId, event)
    },
  }
}
