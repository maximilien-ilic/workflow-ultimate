import type { DatabaseSync } from 'node:sqlite'
import type { DecisionGate, IpcRequest } from '../../../shared/ipc'
import { CliInvalidRequestError } from '../shell/cli-errors'
import { WITHDRAWN, type createAgentQueue } from './agent-queue'

export type GateDeps = {
  // File de prompts : le choix part à la fin du tour en cours de l'agent, ou tout de suite s'il a fini.
  queue: Pick<ReturnType<typeof createAgentQueue>, 'sendMany' | 'list' | 'remove' | 'refusal' | 'failure' | 'watch' | 'wasDelivered' | 'isPasting' | 'onChange'>
  changed(): void
  // Une porte vient de s'ouvrir : l'humain est prévenu.
  opened(gate: DecisionGate): void
}
export type GateRequest = { question: string; options: string[] }
type GateRow = Omit<DecisionGate, 'options'> & { options: string }
type GateStatus = 'open' | 'sending' | 'decided'

const selectGates = `SELECT decision_gates.id, workers.project_id AS projectId, projects.name AS projectName,
  tasks.title AS taskTitle, question, options, decision_gates.created_at AS createdAt
  FROM decision_gates JOIN workers ON workers.id = worker_id JOIN tasks ON tasks.id = workers.task_id
  JOIN projects ON projects.id = workers.project_id`

const toGate = ({ options, ...gate }: GateRow): DecisionGate => ({ ...gate, options: JSON.parse(options) as string[] })
const REMOVED = 'Le choix a été retiré de la file de prompts avant sa remise.'
const MODIFIED = 'Le choix a été modifié dans la file de prompts avant sa remise.'
const RELAUNCHED = 'L’essai a été relancé avant la remise du choix.'
const promptFor = (id: number, question: string, choice: string) => `Décision n°${id} de l’humain à ta question « ${question} » : ${choice}`

// Un worker ouvre une porte par la CLI ; seul l'humain la tranche, depuis l'appli.
export function createGates(db: DatabaseSync, deps: GateDeps) {
  const latestSession = (workerId: number) =>
    (db.prepare('SELECT session_id AS id FROM worker_attempts WHERE worker_id = ? ORDER BY id DESC LIMIT 1')
      .get(workerId) as { id: string }).id
  // Chaque transition est un seul UPDATE conditionnel, donc atomique ; l'index unique garde une porte en attente par worker.
  const move = (id: number, from: GateStatus, to: GateStatus, choice: string | null) =>
    db.prepare(`UPDATE decision_gates SET status = ?, choice = ?, decided_at = ? WHERE id = ? AND status = ?`)
      .run(to, choice, to === 'decided' ? Date.now() : null, id, from).changes > 0
  // Un envoi interrompu par l'arrêt de l'appli rend la porte à l'humain.
  // shortcut: livraison au moins une fois ; si l'appli s'arrête entre la remise du prompt et l'état decided, la porte se rouvre et le choix peut être renvoyé une seconde fois. À revoir si les sessions survivent aux redémarrages.
  // Leur entrée persistée quitte la file : sinon la reprise de la session la collerait en plus du nouveau choix.
  // Sans lien persisté vers l'entrée, on en retire une seule de ce texte, dans une session du worker : un prompt
  // indépendant identique survit, et retirer l'un ou l'autre de deux textes identiques revient au même.
  const interrupted = db.prepare("SELECT id, worker_id AS workerId, question, choice FROM decision_gates WHERE status = 'sending'")
    .all() as { id: number; workerId: number; question: string; choice: string }[]
  for (const { id, workerId, question, choice } of interrupted)
    db.prepare(`DELETE FROM agent_prompt_queue WHERE id = (SELECT MIN(id) FROM agent_prompt_queue WHERE body = ?
      AND session_id IN (SELECT session_id FROM worker_attempts WHERE worker_id = ?))`).run(promptFor(id, question, choice), workerId)
  db.prepare("UPDATE decision_gates SET status = 'open', choice = NULL WHERE status = 'sending'").run()
  // Motif de la reprise d'une porte dont le choix mis en file n'a pas été remis ; perdu au redémarrage.
  const reasons = new Map<number, string>()
  const delivering = new Set<number>()
  // Entrée de file de chaque choix en attente de remise : on la suit par son id, jamais par son texte.
  const entries = new Map<number, number>()

  // Un choix mis en file reste « sending » jusqu'à sa remise : collé, il est tranché ; non remis, la porte se rouvre.
  // shortcut: une fermeture d'essai sans événement de file n'est vue qu'à la prochaine lecture des portes, à revoir si l'Accueil reste ouvert longtemps.
  function settle(): boolean {
    const rows = db.prepare("SELECT id, worker_id AS workerId, question, choice FROM decision_gates WHERE status = 'sending'")
      .all() as { id: number; workerId: number; question: string; choice: string }[]
    let moved = false
    const reopen = (id: number, reason: string, entryId?: number) => {
      if (!move(id, 'sending', 'open', null)) return
      reasons.set(id, reason)
      entries.delete(id)
      if (entryId !== undefined) deps.queue.remove(entryId)
      moved = true
    }
    for (const row of rows.filter(({ id }) => !delivering.has(id))) {
      const entryId = entries.get(row.id)
      // Collage en cours : retirée ou modifiée entre-temps, l'entrée attend l'accusé de l'écriture.
      if (entryId !== undefined && deps.queue.isPasting(entryId)) continue
      const entry = deps.queue.list().find((item) => item.id === entryId)
      const failure = entryId === undefined ? undefined : deps.queue.failure(entryId)
      if (entryId === undefined || !entry) {
        if (entryId !== undefined && deps.queue.wasDelivered(entryId)) {
          entries.delete(row.id)
          moved = move(row.id, 'sending', 'decided', row.choice) || moved
        } else reopen(row.id, failure ?? REMOVED, entryId)
      } else if (failure) reopen(row.id, failure, entry.id)
      else if (entry.body !== promptFor(row.id, row.question, row.choice)) reopen(row.id, MODIFIED, entry.id)
      else {
        const reason = deps.queue.refusal(entry.sessionId) ??
          (latestSession(row.workerId) === entry.sessionId ? undefined : RELAUNCHED)
        if (reason) reopen(row.id, reason, entry.id)
      }
    }
    return moved
  }
  deps.queue.onChange(() => { if (settle()) deps.changed() })

  function list(): DecisionGate[] {
    settle()
    const rows = db.prepare(`${selectGates} WHERE decision_gates.status = 'open' ORDER BY decision_gates.id`).all() as GateRow[]
    return rows.map((row) => ({ ...toGate(row), ...(reasons.has(row.id) && { reason: reasons.get(row.id) }) }))
  }

  function open(sessionId: string, { question, options }: GateRequest) {
    const worker = db.prepare('SELECT worker_id AS id FROM worker_attempts WHERE session_id = ? ORDER BY id DESC LIMIT 1')
      .get(sessionId) as { id: number } | undefined
    if (!worker) throw new CliInvalidRequestError('Cette session n’est celle d’aucun worker.')
    if (db.prepare("SELECT 1 FROM decision_gates WHERE worker_id = ? AND status IN ('open', 'sending')").get(worker.id))
      throw new CliInvalidRequestError('Une porte de ce worker attend déjà la décision de l’humain.')
    const id = Number(db.prepare(`INSERT INTO decision_gates (worker_id, question, options, status, created_at)
      VALUES (?, ?, ?, 'open', ?)`).run(worker.id, question, JSON.stringify(options), Date.now()).lastInsertRowid)
    deps.opened(toGate(db.prepare(`${selectGates} WHERE decision_gates.id = ?`).get(id) as GateRow))
    deps.changed()
    return { id, status: 'open' as const }
  }

  function enroll(id: number, sessionId: string, prompt: string): void {
    const entryId = deps.queue.list().findLast((item) => item.sessionId === sessionId && item.body === prompt)!.id
    deps.queue.watch(entryId)
    entries.set(id, entryId)
  }

  // La porte passe en envoi avant d'attendre la file : un second choix ou une nouvelle porte du worker sont refusés.
  // Elle est livrée, ou rouverte si l'agent ne peut pas recevoir le choix.
  async function decide({ id, option }: IpcRequest<'gates:decide'>): Promise<DecisionGate[]> {
    const gate = db.prepare('SELECT worker_id AS workerId, question, options FROM decision_gates WHERE id = ?')
      .get(id) as { workerId: number; question: string; options: string } | undefined
    if (!gate) throw new Error('Porte inconnue.')
    const choice = (JSON.parse(gate.options) as string[])[option]
    if (choice === undefined) throw new Error('Option inconnue.')
    const sessionId = latestSession(gate.workerId)
    if (!move(id, 'open', 'sending', choice)) throw new Error('Porte déjà tranchée.')
    const prompt = promptFor(id, gate.question, choice)
    reasons.delete(id)
    delivering.add(id)
    // Le marqueur « delivering » ne tombe qu'une fois l'entrée inscrite : settle() ne voit jamais la porte sans l'un ni l'autre.
    const sent = await deps.queue.sendMany([sessionId], prompt).then(
      ([result]) => result!,
      (error: unknown) => ({ status: 'refused' as const, message: error instanceof Error ? error.message : String(error) }),
    )
    try {
      if (sent.status === 'queued') enroll(id, sessionId, prompt)
    } finally {
      delivering.delete(id)
    }
    if (sent.status === 'refused') {
      move(id, 'sending', 'open', null)
      // Retiré de la file avant toute écriture : l'humain retrouve la porte avec le motif, sans erreur.
      const withdrawn = sent.message === WITHDRAWN
      if (withdrawn) reasons.set(id, REMOVED)
      // Les vues qui ont relu les portes pendant l'envoi n'ont pas celle-ci : elles la retrouvent.
      deps.changed()
      if (withdrawn) return list()
      throw new Error(`Choix non remis à l’agent, la porte reste ouverte : ${sent.message ?? 'session fermée'}`)
    }
    // Mis en file : la porte reste en envoi jusqu'à la remise (settle).
    if (sent.status === 'sent') move(id, 'sending', 'decided', choice)
    deps.changed()
    return list()
  }

  return { list, open, decide }
}
