import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import { CONFIRMED_WRITE_TIMEOUT_MS, type HostEvent } from '../../../shared/pty-protocol'
import type { TerminalEvent } from '../../../shared/ipc'
import { redirectsGitRepository } from '../projects/git-env'
import { assertNotRestoring } from '../projects/worktree-busy'
import { handle } from '../shell/ipc'
import { FlowControl } from './flow-control'
import { Pending, PendingTimeout } from './pending'
import type { PtyHost } from './pty-host'

// Variables qu'un shell ne doit pas hériter d'Electron (sinon `node` ou `electron` lancés dedans se comportent mal),
// ni du lancement de l'appli (redirections git).
export function shellEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const clean: Record<string, string> = {}
  for (const [key, value] of Object.entries(env))
    if (
      value !== undefined &&
      !key.startsWith('ELECTRON_') &&
      key !== 'CHROME_DESKTOP' &&
      !redirectsGitRepository(key)
    )
      clean[key] = value
  return { ...clean, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'workflow-ultimate' }
}

// Pendant un point de reprise, la saisie d'un terminal est retenue puis rejouée dans l'ordre : aucune Entrée
// ni aucun collage ne peut démarrer un tour avant la fin de la capture. Au-delà des bornes, tout ce qui était retenu est abandonné et la saisie refusée.
export const MAX_HELD_INPUT_CHARS = 512 * 1024
export const MAX_HOLD_MS = 30_000
const INPUT_REFUSED = 'Le point de reprise du tour précédent est en cours d’enregistrement : saisie refusée, réessayez dans un instant.'
const INPUT_EXPIRED = 'La saisie retenue pendant le point de reprise a dépassé la durée maximale : elle a été écartée.'

const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'
// Un programme qui active le collage encadré accepte un collage : c'est le signal « prêt » des agents.
const PASTE_MODE_ON = '\x1b[?2004h'
export const PASTE_READY_TIMEOUT_MS = 30_000

export type SpawnSpec = {
  id: string
  owner: WebContents
  cwd: string
  file: string
  args: string[]
  env: Record<string, string>
  cols: number
  rows: number
}

// Lancement d'un processus dans un terminal (shell ou agent) ; `onExit` permet aux agents de suivre la fin.
type ExitListener = (id: string, exitCode: number) => void
type UserInputListener = (id: string, data: string) => void
export type Terminals = {
  spawn(spec: SpawnSpec): Promise<number>
  writeConfirmed(id: string, owner: WebContents, data: string): Promise<void>
  // Se résout quand le programme du terminal active le collage encadré ; échoue à la fermeture ou au délai.
  whenPasteReady(id: string, owner: WebContents): Promise<void>
  onExit(listener: ExitListener): void
  // Saisie de l'utilisateur dans un terminal (jamais les écritures de l'appli elle-même).
  onUserInput(listener: UserInputListener): void
  // Retient la saisie du terminal jusqu'à l'appel de la fonction rendue, qui la rejoue dans l'ordre.
  holdInput(id: string): () => void
}

export function registerTerminalHandlers(host: PtyHost) {
  const exitListeners: ExitListener[] = []
  const inputListeners: UserInputListener[] = []
  const held = new Map<string, { since: number; chunks: string[]; size: number; refused: boolean }>()
  const pastes = new Map<string, { open: boolean; tail: string }>() // collage encadré livré au PTY, par terminal
  const pasteModes = new Map<string, { on: boolean; tail: string }>() // collage encadré activé par le programme
  const owners = new Map<string, { owner: WebContents; cwd: string }>()
  const processIds = new Map<string, number>()
  const releasing = new Set<string>() // lancements expirés, en attente de fermeture confirmée
  const starting = new Set<string>() // lancements en cours (pas encore confirmés)
  const flow = new FlowControl()
  const replays = new Pending<{ data: string; offset: number }>()
  const spawns = new Pending<number>()
  const writes = new Pending<void>()
  const pasteReady = new Pending<void>()

  const sendTo = (id: string, event: TerminalEvent) => {
    const owner = owners.get(id)?.owner
    if (owner && !owner.isDestroyed()) owner.send('terminal:event', event)
  }

  host.events.on('event', (event: HostEvent) => {
    if (event.type === 'written') return writes.settle(event.receipt, undefined)
    if (event.type === 'error' && event.receipt) return writes.fail(event.receipt, new Error(event.message))
    if (event.type === 'replay') return replays.settle(event.id, { data: event.data, offset: event.offset })
    if (event.type === 'spawned') return spawns.settle(event.id, event.pid)
    // Seule l'attente qui correspond à la requête en erreur échoue (une écriture ratée ne casse pas un rejeu).
    if (event.type === 'error' && event.request === 'spawn') spawns.fail(event.id, new Error(event.message))
    if (event.type === 'error' && event.request === 'replay') replays.fail(event.id, new Error(event.message))
    if (event.type === 'closed') {
      releasing.delete(event.id)
      owners.delete(event.id)
      held.delete(event.id)
      pastes.delete(event.id)
      pasteModes.delete(event.id)
      pasteReady.fail(event.id, new Error(`Terminal ${event.id} fermé avant d’accepter un collage`))
      processIds.delete(event.id)
      flow.forget(event.id)
      return
    }
    if (!owners.has(event.id)) return
    if (event.type === 'data') trackPasteMode(event.id, event.data)
    if (event.type === 'data' && flow.onData(event.id, event.data.length) === 'pause')
      host.send({ type: 'pause', id: event.id })
    if (event.type === 'exit') {
      processIds.delete(event.id)
      flow.forget(event.id)
      for (const listener of exitListeners) listener(event.id, event.exitCode)
    }
    sendTo(event.id, event)
  })
  // Perte du pty-host : tous ses PTY ont disparu. Attentes rejetées, fenêtres prévenues, et chaque terminal
  // signalé comme terminé (code -1) pour que les agents passent en erreur et restent reprenables.
  function hostLost(reason: string) {
    const lost = new Error(reason)
    spawns.failAll(lost)
    replays.failAll(lost)
    writes.failAll(lost)
    pasteReady.failAll(lost)
    for (const owner of new Set([...owners.values()].map(({ owner }) => owner)))
      if (!owner.isDestroyed())
        owner.send('terminal:event', { type: 'host-restarted' } satisfies TerminalEvent)
    // Un lancement en cours échoue déjà par son attente : seuls les terminaux qui tournaient sont « terminés ».
    for (const id of owners.keys())
      if (!starting.has(id)) for (const listener of exitListeners) listener(id, -1)
    owners.clear()
    held.clear()
    pastes.clear()
    pasteModes.clear()
    processIds.clear()
    releasing.clear()
    flow.clear()
  }
  let unavailable = false
  host.events.on('restarted', () => hostLost('pty-host redémarré : terminal perdu'))
  host.events.on('gaveUp', () => {
    unavailable = true
    hostLost('pty-host arrêté après des plantages répétés : redémarrer l’appli')
  })

  const owned = (id: string, sender: WebContents) => {
    const terminal = owners.get(id)
    if (terminal?.owner !== sender) throw new Error(`Terminal ${id} inconnu`)
    return terminal
  }

  function writeConfirmed(id: string, owner: WebContents, data: string): Promise<void> {
    assertNotRestoring(owned(id, owner).cwd)
    const receipt = randomUUID()
    // Laisser au host le temps de renvoyer son erreur d’écriture avant le délai de transport.
    const written = writes.wait(receipt, CONFIRMED_WRITE_TIMEOUT_MS + 1_000)
    try {
      host.send({ type: 'write', id, data, receipt })
    } catch (cause) {
      writes.fail(receipt, new Error(`Écriture PTY impossible : ${String(cause)}`))
    }
    return written
  }

  // Le découpage de la sortie peut couper la séquence : on garde la fin du morceau précédent.
  function trackPasteMode(id: string, data: string) {
    const mode = pasteModes.get(id) ?? { on: false, tail: '' }
    if (mode.on) return
    const output = mode.tail + data
    mode.on = output.includes(PASTE_MODE_ON)
    mode.tail = output.slice(1 - PASTE_MODE_ON.length)
    pasteModes.set(id, mode)
    if (mode.on) pasteReady.settle(id, undefined)
  }

  function whenPasteReady(id: string, owner: WebContents): Promise<void> {
    owned(id, owner)
    if (pasteModes.get(id)?.on) return Promise.resolve()
    return pasteReady.wait(id, PASTE_READY_TIMEOUT_MS)
  }

  // Le découpage IPC peut couper un délimiteur : on garde la fin de l'entrée précédente.
  function trackPaste(id: string, data: string) {
    const paste = pastes.get(id) ?? { open: false, tail: '' }
    const input = paste.tail + data
    const start = input.lastIndexOf(PASTE_START)
    const end = input.lastIndexOf(PASTE_END)
    if (start !== end) paste.open = start > end
    paste.tail = input.slice(1 - PASTE_START.length)
    pastes.set(id, paste)
  }

  function writeUserInput(id: string, data: string) {
    trackPaste(id, data)
    host.send({ type: 'write', id, data })
    for (const listener of inputListeners) listener(id, data)
  }

  // Au dépassement d'une borne, toute la saisie retenue est abandonnée : jamais de livraison partielle
  // (un collage tronqué laisserait l'agent attendre sa fin). Le refus vaut jusqu'à la fin de la capture.
  // Un collage dont le début est déjà parti vers le PTY est refermé, sinon l'éditeur resterait en collage ouvert.
  function retain(id: string, hold: NonNullable<ReturnType<typeof held.get>>, data: string) {
    if (Date.now() - hold.since > MAX_HOLD_MS || hold.size + data.length > MAX_HELD_INPUT_CHARS) {
      hold.refused = true
      hold.chunks = []
      if (pastes.get(id)?.open) writeUserInput(id, PASTE_END)
    }
    if (hold.refused) throw new Error(INPUT_REFUSED)
    hold.chunks.push(data)
    hold.size += data.length
  }

  function holdInput(id: string): () => void {
    const hold = { since: Date.now(), chunks: [] as string[], size: 0, refused: false }
    held.set(id, hold)
    return () => {
      if (held.get(id) !== hold) return
      held.delete(id)
      // Une retenue périmée est écartée même sans nouvelle frappe : une Entrée tardive lancerait un tour imprévu.
      if (Date.now() - hold.since > MAX_HOLD_MS) {
        if (hold.chunks.length) sendTo(id, { type: 'error', id, message: INPUT_EXPIRED })
        if (pastes.get(id)?.open && owners.has(id)) writeUserInput(id, PASTE_END)
        return
      }
      if (owners.has(id)) for (const data of hold.chunks) writeUserInput(id, data)
    }
  }

  async function spawn({ id, owner, ...process }: SpawnSpec): Promise<number> {
    if (owners.has(id)) throw new Error(`Terminal ${id} déjà ouvert`)
    if (releasing.has(id)) throw new Error(`Terminal ${id} en cours de fermeture, réessayer`)
    if (unavailable) throw new Error('pty-host indisponible (plantages répétés) : redémarrer l’appli')
    owners.set(id, { owner, cwd: process.cwd })
    const spawned = spawns.wait(id, 5000)
    host.send({ type: 'spawn', id, ...process })
    starting.add(id)
    try {
      const pid = await spawned
      processIds.set(id, pid)
      return pid
    } catch (error) {
      owners.delete(id) // échec du lancement : pas de faux succès
      if (error instanceof PendingTimeout) {
        // Le pty-host a pu lancer le PTY sans répondre à temps : on le ferme, et l'id reste réservé
        // jusqu'à la confirmation, pour qu'une relance ne récupère pas la réponse tardive du premier.
        releasing.add(id)
        host.send({ type: 'kill', id, expiredSpawn: true })
      }
      throw error
    } finally {
      starting.delete(id)
    }
  }

  handle('terminal:create', async ({ id, cwd, cols, rows }, event) => {
    const file = process.env['SHELL'] || '/bin/bash'
    const pid = await spawn({ id, owner: event.sender, cwd, file, args: [], env: shellEnv(), cols, rows })
    return { pid }
  })
  handle('terminal:write', ({ id, data }, event) => {
    assertNotRestoring(owned(id, event.sender).cwd)
    const hold = held.get(id)
    if (!hold) writeUserInput(id, data)
    else retain(id, hold, data)
    return null
  })
  handle('terminal:resize', ({ id, cols, rows }, event) => {
    owned(id, event.sender)
    if (processIds.has(id) || starting.has(id)) host.send({ type: 'resize', id, cols, rows })
    return null
  })
  handle('terminal:kill', ({ id }, event) => {
    owned(id, event.sender)
    host.send({ type: 'kill', id })
    return null
  })
  handle('terminal:ack', ({ id, chars }, event) => {
    owned(id, event.sender)
    if (flow.onAck(id, chars) === 'resume') host.send({ type: 'resume', id })
    return null
  })
  handle('terminal:attach', ({ id }, event) => {
    owned(id, event.sender)
    // Nouveau renderer : les accusés de l'ancien sont perdus, on repart de zéro et on relance la lecture.
    flow.forget(id)
    host.send({ type: 'resume', id })
    const replay = replays.wait(id, 5000)
    host.send({ type: 'replay', id })
    return replay
  })

  return {
    spawn,
    writeConfirmed,
    whenPasteReady,
    onExit: (listener: ExitListener) => void exitListeners.push(listener),
    onUserInput: (listener: UserInputListener) => void inputListeners.push(listener),
    holdInput,
    isOpen: (id: string, sender: WebContents) => owners.get(id)?.owner === sender,
    processId: (id: string) => processIds.get(id),
  }
}
