import type { DatabaseSync } from 'node:sqlite'
import type { DecisionGate, IpcRequest } from '../../../shared/ipc'
import { CliInvalidRequestError } from '../shell/cli-errors'
import type { createAgentQueue } from './agent-queue'

export type GateDeps = {
  // File de prompts : le choix part à la fin du tour en cours de l'agent, ou tout de suite s'il a fini.
  queue: Pick<ReturnType<typeof createAgentQueue>, 'sendMany'>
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
  db.prepare("UPDATE decision_gates SET status = 'open', choice = NULL WHERE status = 'sending'").run()

  function list(): DecisionGate[] {
    const rows = db.prepare(`${selectGates} WHERE decision_gates.status = 'open' ORDER BY decision_gates.id`).all() as GateRow[]
    return rows.map(toGate)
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
    const prompt = `Décision n°${id} de l’humain à ta question « ${gate.question} » : ${choice}`
    const sent = await deps.queue.sendMany([sessionId], prompt).then(
      ([result]) => result!,
      (error: unknown) => ({ status: 'refused' as const, message: error instanceof Error ? error.message : String(error) }),
    )
    if (sent.status === 'refused') {
      move(id, 'sending', 'open', null)
      throw new Error(`Choix non remis à l’agent, la porte reste ouverte : ${sent.message ?? 'session fermée'}`)
    }
    move(id, 'sending', 'decided', choice)
    deps.changed()
    return list()
  }

  return { list, open, decide }
}
