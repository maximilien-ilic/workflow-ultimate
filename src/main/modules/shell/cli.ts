import { createConnection } from 'node:net'
import { parseArgs } from 'node:util'
import { maxAgentPromptLength, maxGateOptionLength, maxGateOptions, maxRunMessageLength, minGateOptions } from '../../../shared/ipc'
import type { CliRequest, CliResponse } from './cli-server'
import { parseAction } from './single-instance'

export type CliInvocation = { help: true } | { error: string } | { request: CliRequest }
export type CliOutput = { stdout: (text: string) => void; stderr: (text: string) => void }

// Lister les worktrees lance git dans chaque projet : une machine chargée peut prendre plusieurs secondes.
const CLI_TIMEOUT_MS = 30_000
export const MAX_READ_LINES = 1_000
export const MAX_WAIT_SECONDS = 600
export const MAX_BROWSER_INPUT = 10_000
export const MAX_PAGE_TEXT = 100_000
export const EVAL_TIMEOUT_SECONDS = 10
const DEFAULT_READ_LINES = 100
// Le socket coupe les lignes plus longues.
const MAX_REQUEST_BYTES = 64 * 1024
const EXIT_OK = 0
const EXIT_FAILED = 1
const EXIT_USAGE = 2
// Même convention que timeout(1).
const EXIT_TIMEOUT = 124
const HELP_WORDS = new Set(['help', '--help', '-h'])
const PROJECT_OPTION = '--project'
const listCommands = {
  projects: 'projects.list',
  terminals: 'terminals.list',
  sessions: 'sessions.list',
  worktrees: 'worktrees.list',
  tasks: 'tasks.list',
} as const
const projectScoped = new Set(['worktrees', 'tasks'])
const notRunning = new Set(['ENOENT', 'ECONNREFUSED'])
const POSITIVE_ID = /^[1-9]\d{0,9}$/
// Arguments positionnels après browser <verbe>, hors open : le texte saisi ou le script restent tels quels.
const browserArity = { tabs: 0, snapshot: 1, text: 1, screenshot: 1, click: 2, type: 3, eval: 2 } as const

export const CLI_HELP = `Usage : workflow-ultimate <commande>

Interroge l'instance de Workflow Ultimate déjà lancée et imprime du JSON sur la sortie standard.

Commandes :
  projects list                       Projets enregistrés (id, path, name, addedAt).
  worktrees list [--project <id>]     Worktrees git de chaque projet (projectId, path, branch, main).
  worktrees find <url>                Worktrees liés à cette URL de PR ou d'issue GitHub (…, url).
  terminals list                      Terminaux ouverts (id, cwd, pid ; pid null si le processus est terminé).
  terminals read <id> [--lines <n>]   Dernières lignes d'un terminal, sans couleurs (id, lines).
                                      100 lignes par défaut, ${MAX_READ_LINES} au plus.
  terminals wait <id> --for <exit|idle> --timeout <secondes>
                                      Attend la fin du processus (exit) ou 3 s sans sortie (idle ; la fin
                                      du processus compte aussi). Délai obligatoire, ${MAX_WAIT_SECONDS} s au plus.
                                      Imprime (id, reason : exit avec exitCode et signal (numéro POSIX) si interrompu,
                                      idle ou timeout).
  sessions list                       Sessions d'agent ouvertes (id, agent, cwd, state).
  sessions send <id> <message> [--wait --timeout <secondes>]
                                      Envoie un message à un agent par sa file de prompts : tout de suite s'il a
                                      fini son tour, sinon à la fin du tour en cours. --wait attend la fin du tour
                                      de ce message (state done), ou une demande à l'utilisateur (waiting), une
                                      erreur (error) ou la fermeture (closed). Délai obligatoire avec --wait,
                                      ${MAX_WAIT_SECONDS} s au plus. Imprime (id, status : sent, queued ou refused ; state et
                                      reason : timeout). Un message en file y reste après le délai.
                                      Un message qui commence par - se met après --.
                                      Un agent ne peut pas s'envoyer un message (invalid_request).
  tasks list [--project <id>]         Tâches du tableau (projectId, id, title, body, status, issueNumber…).
  context                             Session de l'agent courant, son projet et sa tâche.
                                      À lancer depuis un agent de l'appli (lit WU_SESSION_ID).
  browser …                           Navigateur intégré, onglets du projet de l'agent courant seulement
                                      (lit WU_SESSION_ID) :
    tabs                              Onglets du projet (tabId, url, title).
    open <url> [--tab <id>]           Ouvre l'URL dans un nouvel onglet, ou dans l'onglet donné, et attend son
                                      chargement (tabId, url, title, loaded). Serveurs locaux seulement, plus les
                                      origines que l'utilisateur a ouvertes dans cet onglet ; sinon forbidden.
    snapshot <tab>                    Arbre d'accessibilité (ref, role, name, value, depth).
    text <tab>                        Texte visible de la page (${MAX_PAGE_TEXT} caractères au plus).
    click <tab> <ref>                 Clique au centre du nœud ref (lu par snapshot).
    type <tab> <ref> <texte>          Donne le focus au nœud ref et y saisit le texte.
    screenshot <tab>                  Capture PNG dans le profil de l'appli, droits 0600 (path).
    eval <tab> <script>               Évalue une expression JavaScript dans la page, ${EVAL_TIMEOUT_SECONDS} s au plus
                                      (value en JSON, ${MAX_PAGE_TEXT} caractères au plus).
                                      Texte et script : ${MAX_BROWSER_INPUT} caractères au plus.
  runs …                              Run de l'agent courant (lit WU_SESSION_ID) :
    show                              Le run (id, title), le worker de l'agent (workerId), les workers
                                      (id, taskId, title, agent, branch) et l'historique des questions (messages).
    ask <worker|human> <question> --timeout <secondes>
                                      Pose une question à un worker du run (son id) ou à l'humain et attend la
                                      réponse (id, status answered, answer). Sans réponse au délai (${MAX_WAIT_SECONDS} s au
                                      plus), la question passe à l'humain : status escalated, reason timeout (sortie
                                      124), ou reason unreachable tout de suite si l'agent destinataire est fermé.
                                      La réponse arrivera ensuite comme un prompt.
                                      Projet retiré pendant l'attente : invalid_request, question abandonnée.
    reply <question> <réponse>        Répond à une question reçue, par son numéro (id, status answered).
                                      Question et réponse : ${maxRunMessageLength} caractères au plus ; après -- si elles
                                      commencent par -.
  gate <question> <option> <option> […]
                                      Ouvre une porte de décision pour la tâche du worker de l'agent courant (lit
                                      WU_SESSION_ID) : ${minGateOptions} à ${maxGateOptions} options de ${maxGateOptionLength} caractères au plus. Imprime (id,
                                      status open) sans attendre : la tâche reste bloquée et l'humain est prévenu.
                                      Termine ton tour ; son choix arrivera comme un prompt. Seul l'humain
                                      tranche, depuis l'appli. Après -- si la question ou une option commence par -.
  help, --help, -h                    Cette aide.

Actions sans sortie (raccourcis KDE) : workflow-ultimate --action <id>
  window.show, window.toggle, agents.quick-launch, agents.next-waiting, agents.overview

Depuis un agent de l'appli, la variable WU_CLI_SOCKET désigne déjà le socket de son instance ;
un --user-data-dir explicite reste prioritaire.

Sans session graphique (SSH) : utilisez le même profil et XDG_RUNTIME_DIR que l'instance ouverte.
Le socket est sous $XDG_RUNTIME_DIR/workflow-ultimate-<profil>-cli.sock si le dossier est privé,
valide et que le chemin ne dépasse pas 107 octets ; sinon sous
$XDG_STATE_HOME/workflow-ultimate/agent-<profil>-cli.sock (ou ~/.local/state/workflow-ultimate/agent-<profil>-cli.sock).
Si SSH ne transmet pas XDG_RUNTIME_DIR, passez celui de l'instance graphique :
  XDG_RUNTIME_DIR=/run/user/1000 workflow-ultimate --ozone-platform=headless --disable-gpu --user-data-dir=/chemin/profil projects list

Codes de sortie : 0 succès ; 1 échec ou appli non lancée ({"error": "…"} sur la sortie d'erreur) ; 2 usage invalide ; 124 délai d'attente expiré (JSON avec reason timeout).
Erreurs de l'instance : not_found (projet, session, onglet ou nœud inconnus), forbidden (URL hors des origines
autorisées, DevTools ouverts sur l'onglet), invalid_request, internal (détail dans le journal de l'appli).`

// Arguments donnés par l'utilisateur : sans l'exécutable, ni le script de l'appli en développement.
function userArgs(argv: readonly string[], defaultApp: boolean): string[] {
  const args = argv.slice(1)
  const script = defaultApp ? args.findIndex((arg) => !arg.startsWith('-')) : -1
  return script === -1 ? args : args.filter((_arg, index) => index !== script)
}

function projectOption(options: readonly string[]): { projectId?: string } | null {
  const [flag, value] = options
  if (options.length === 0) return {}
  if (options.length === 2 && flag === PROJECT_OPTION && value && !value.startsWith('-')) return { projectId: value }
  const inline = options.length === 1 ? flag?.match(/^--project=(.+)$/)?.[1] : undefined
  return inline ? { projectId: inline } : null
}

function listRequest(name: keyof typeof listCommands, options: readonly string[]): CliInvocation {
  const command = listCommands[name]
  if (!projectScoped.has(name)) return options.length ? { error: `${name} list n'accepte aucune option` } : { request: { command } }
  const scope = projectOption(options)
  return scope ? { request: { command, ...scope } } : { error: `Option attendue : ${name} list [--project <id>]` }
}

const NO_SESSION = "WU_SESSION_ID absent : lancez la commande depuis un agent de l'appli"

function findRequest(options: readonly string[]): CliInvocation {
  const [url, ...extra] = options
  if (!url || extra.length) return { error: 'Une seule URL attendue : worktrees find <url>' }
  return { request: { command: 'worktrees.find', url } }
}

function contextRequest(options: readonly string[], env: NodeJS.ProcessEnv): CliInvocation {
  if (options.length) return { error: "context n'accepte aucune option" }
  const sessionId = env['WU_SESSION_ID']
  if (!sessionId) return { error: NO_SESSION }
  return { request: { command: 'context', sessionId } }
}

function browserOpen(sessionId: string, args: string[]): CliInvocation {
  try {
    const { values, positionals } = parseArgs({ args, options: { tab: { type: 'string' } }, allowPositionals: true })
    const [url, ...extra] = positionals
    if (!url || extra.length) return { error: 'Une seule URL attendue : browser open <url> [--tab <id>]' }
    return { request: { command: 'browser.open', sessionId, url, ...(values.tab !== undefined && { tabId: values.tab }) } }
  } catch {
    return { error: 'Option inconnue ou sans valeur pour browser open (voir --help)' }
  }
}

const inputWithin = (text: string) => text.length >= 1 && text.length <= MAX_BROWSER_INPUT
const INPUT_ERROR = { error: `Texte ou script attendu, ${MAX_BROWSER_INPUT} caractères au plus` }

function browserTarget(sessionId: string, verb: keyof typeof browserArity, args: string[]): CliInvocation {
  if (args.length !== browserArity[verb]) return { error: `Arguments attendus pour browser ${verb} (voir --help)` }
  if (verb === 'tabs') return { request: { command: 'browser.tabs', sessionId } }
  const [tabId = '', ref = '', text = ''] = args
  const scope = { sessionId, tabId }
  if (verb === 'snapshot' || verb === 'text' || verb === 'screenshot') return { request: { command: `browser.${verb}`, ...scope } }
  if (verb === 'eval') return inputWithin(ref) ? { request: { command: 'browser.eval', ...scope, script: ref } } : INPUT_ERROR
  if (!POSITIVE_ID.test(ref)) return { error: 'ref attend un entier lu par browser snapshot' }
  if (verb === 'click') return { request: { command: 'browser.click', ...scope, ref: Number(ref) } }
  return inputWithin(text) ? { request: { command: 'browser.type', ...scope, ref: Number(ref), text } } : INPUT_ERROR
}

function browserRequest(verb: string | undefined, args: string[], env: NodeJS.ProcessEnv): CliInvocation {
  if (verb !== undefined && HELP_WORDS.has(verb)) return { help: true }
  const sessionId = env['WU_SESSION_ID']
  if (!sessionId) return { error: NO_SESSION }
  if (verb === 'open') return browserOpen(sessionId, args)
  if (verb === undefined || !(verb in browserArity)) return { error: 'Sous-commande attendue : browser tabs|open|snapshot|text|click|type|screenshot|eval' }
  return browserTarget(sessionId, verb as keyof typeof browserArity, args)
}

const RUNS_USAGE = 'Attendu : runs show, runs ask <worker|human> <question> --timeout <secondes> ou runs reply <question> <réponse>'
const runText = (text: string) => text.trim().length >= 1 && text.length <= maxRunMessageLength

function runsAsk(sessionId: string, [to = '', question = '', ...extra]: string[], timeout = ''): CliInvocation {
  if (extra.length || !runText(question) || (to !== 'human' && !POSITIVE_ID.test(to))) return { error: RUNS_USAGE }
  const timeoutSeconds = integerWithin(timeout, MAX_WAIT_SECONDS)
  if (timeoutSeconds === null) return { error: `--timeout obligatoire : un entier de 1 à ${MAX_WAIT_SECONDS} secondes` }
  return { request: { command: 'runs.ask', sessionId, to: to === 'human' ? to : Number(to), question, timeoutSeconds } }
}

function runsRequest(verb: string | undefined, args: string[], env: NodeJS.ProcessEnv): CliInvocation {
  if (verb !== undefined && HELP_WORDS.has(verb)) return { help: true }
  const sessionId = env['WU_SESSION_ID']
  if (!sessionId) return { error: NO_SESSION }
  try {
    const { values, positionals } = parseArgs({ args, options: { timeout: { type: 'string' } }, allowPositionals: true })
    if (verb === 'ask') return runsAsk(sessionId, positionals, values.timeout)
    if (values.timeout !== undefined) return { error: RUNS_USAGE }
    if (verb === 'show' && !positionals.length) return { request: { command: 'runs.show', sessionId } }
    const [messageId = '', answer = '', ...extra] = positionals
    if (verb !== 'reply' || extra.length || !POSITIVE_ID.test(messageId) || !runText(answer)) return { error: RUNS_USAGE }
    return { request: { command: 'runs.reply', sessionId, messageId: Number(messageId), answer } }
  } catch {
    return { error: 'Option inconnue ou sans valeur pour runs (voir --help)' }
  }
}

const GATE_USAGE = `Attendu : gate <question> <option> <option> (${minGateOptions} à ${maxGateOptions} options de ${maxGateOptionLength} caractères au plus)`
const gateOption = (option: string) => option.trim().length >= 1 && option.length <= maxGateOptionLength

// Ouvrir une porte seulement : la décision appartient à l'humain, dans l'appli.
function gateRequest(args: string[], env: NodeJS.ProcessEnv): CliInvocation {
  if (args[0] !== undefined && HELP_WORDS.has(args[0])) return { help: true }
  const sessionId = env['WU_SESSION_ID']
  if (!sessionId) return { error: NO_SESSION }
  try {
    const [question = '', ...options] = parseArgs({ args, allowPositionals: true }).positionals
    const counted = options.length >= minGateOptions && options.length <= maxGateOptions
    if (!runText(question) || !counted || !options.every(gateOption)) return { error: GATE_USAGE }
    return { request: { command: 'gate.open', sessionId, question, options } }
  } catch {
    return { error: GATE_USAGE }
  }
}

function integerWithin(value: string, max: number): number | null {
  const number = /^\d+$/.test(value) ? Number(value) : 0
  return number >= 1 && number <= max ? number : null
}

function readRequest(terminalId: string, lines = String(DEFAULT_READ_LINES)): CliInvocation {
  const count = integerWithin(lines, MAX_READ_LINES)
  if (count === null) return { error: `--lines attend un entier de 1 à ${MAX_READ_LINES}` }
  return { request: { command: 'terminals.read', terminalId, lines: count } }
}

function waitRequest(terminalId: string, until?: string, timeout = ''): CliInvocation {
  if (until !== 'exit' && until !== 'idle') return { error: '--for attend exit ou idle' }
  const timeoutSeconds = integerWithin(timeout, MAX_WAIT_SECONDS)
  if (timeoutSeconds === null) return { error: `--timeout obligatoire : un entier de 1 à ${MAX_WAIT_SECONDS} secondes` }
  return { request: { command: 'terminals.wait', terminalId, until, timeoutSeconds } }
}

function terminalRequest(verb: 'read' | 'wait', args: string[]): CliInvocation {
  const text = { type: 'string' as const }
  try {
    const options: Record<string, typeof text> = verb === 'read' ? { lines: text } : { for: text, timeout: text }
    const { values, positionals } = parseArgs({ args, options, allowPositionals: true })
    const [terminalId, ...extra] = positionals
    if (!terminalId || extra.length) return { error: `Un seul identifiant attendu : terminals ${verb} <id>` }
    return verb === 'read' ? readRequest(terminalId, values['lines'] as string) : waitRequest(terminalId, values['for'] as string, values['timeout'] as string)
  } catch {
    return { error: `Option inconnue ou sans valeur pour terminals ${verb} (voir --help)` }
  }
}

function sendRequest(args: string[], callerSessionId?: string): CliInvocation {
  try {
    const { values, positionals } = parseArgs({
      args,
      options: { wait: { type: 'boolean' }, timeout: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
      allowPositionals: true,
    })
    if (values.help) return { help: true }
    const [sessionId, message = '', ...extra] = positionals
    if (!sessionId || !message.trim() || extra.length)
      return { error: 'Attendu : sessions send <id> <message> (message entre guillemets)' }
    if (!values.wait && values.timeout !== undefined) return { error: '--timeout ne vaut qu’avec --wait' }
    const timeoutSeconds = values.wait ? integerWithin(values.timeout ?? '', MAX_WAIT_SECONDS) : undefined
    if (timeoutSeconds === null) return { error: `--wait exige --timeout : un entier de 1 à ${MAX_WAIT_SECONDS} secondes` }
    const request = {
      command: 'sessions.send' as const, sessionId, message,
      ...(timeoutSeconds && { timeoutSeconds }), ...(callerSessionId && { callerSessionId }),
    }
    if (message.length > maxAgentPromptLength || Buffer.byteLength(JSON.stringify(request)) >= MAX_REQUEST_BYTES)
      return { error: `Message trop long (${maxAgentPromptLength} caractères au plus)` }
    return { request }
  } catch {
    return { error: 'Option inconnue ou sans valeur pour sessions send (voir --help)' }
  }
}

// null : pas une commande de la CLI, l'appli démarre ou reçoit son action comme avant.
export function parseCli(argv: readonly string[], env: NodeJS.ProcessEnv, defaultApp: boolean): CliInvocation | null {
  if (parseAction(argv) !== null) return null
  const args = userArgs(argv, defaultApp)
  const start = args.findIndex((arg) => !arg.startsWith('-'))
  if (start === -1) return args.some((arg) => HELP_WORDS.has(arg)) ? { help: true } : null
  const [name = '', verb, ...options] = args.slice(start)
  if (name === 'help') return { help: true }
  if (name === 'browser') return browserRequest(verb, options, env)
  // La question ou la réponse peut être « help » : runs lit elle-même son aide.
  if (name === 'runs') return runsRequest(verb, options, env)
  if (name === 'gate') return gateRequest(verb === undefined ? options : [verb, ...options], env)
  if (name !== 'context' && !(name in listCommands)) {
    return /^[a-z][a-z-]*$/.test(name) ? { error: `Commande inconnue : ${name}` } : null
  }
  const rest = verb === undefined ? options : [verb, ...options]
  // Le message de sessions send peut être « help » : cette commande lit elle-même --help.
  if (name === 'sessions' && verb === 'send') return sendRequest(options, env['WU_SESSION_ID'])
  if (rest.some((arg) => HELP_WORDS.has(arg))) return { help: true }
  if (name === 'context') return contextRequest(rest, env)
  if (name === 'terminals' && (verb === 'read' || verb === 'wait')) return terminalRequest(verb, options)
  if (name === 'worktrees' && verb === 'find') return findRequest(options)
  if (verb !== 'list') return { error: `Sous-commande attendue : ${name} list (voir --help)` }
  return listRequest(name as keyof typeof listCommands, options)
}

// L'instance ne répond à une attente qu'à sa fin.
function responseTimeout(request: CliRequest): number {
  const waitMs = 'timeoutSeconds' in request ? (request.timeoutSeconds ?? 0) * 1000 : 0
  return CLI_TIMEOUT_MS + waitMs
}

function send(path: string, request: CliRequest): Promise<CliResponse> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path)
    let body = ''
    socket.setEncoding('utf8')
    socket.setTimeout(responseTimeout(request), () => socket.destroy(new Error('Workflow Ultimate ne répond pas')))
    socket.once('connect', () => socket.write(JSON.stringify(request) + '\n'))
    socket.on('data', (chunk: string) => (body += chunk))
    socket.once('end', () => {
      try {
        resolve(JSON.parse(body) as CliResponse)
      } catch {
        reject(new Error('Réponse illisible de Workflow Ultimate'))
      }
    })
    socket.once('error', reject)
  })
}

function failure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code
  if (code && notRunning.has(code)) return "Workflow Ultimate n'est pas lancé"
  return error instanceof Error ? error.message : String(error)
}

function exitCode(data: unknown): number {
  const { reason, status } = data as { reason?: string; status?: string }
  if (reason === 'timeout') return EXIT_TIMEOUT
  return status === 'refused' ? EXIT_FAILED : EXIT_OK
}

const errorJson = (error: string) => JSON.stringify({ error })

export async function runCli(invocation: CliInvocation, socketPath: string, out: CliOutput): Promise<number> {
  if ('help' in invocation) {
    out.stdout(CLI_HELP)
    return EXIT_OK
  }
  if ('error' in invocation) {
    out.stderr(errorJson(invocation.error))
    return EXIT_USAGE
  }
  const response = await send(socketPath, invocation.request).catch(
    (error: unknown): CliResponse => ({ ok: false, error: failure(error) }),
  )
  if (!response.ok) {
    out.stderr(JSON.stringify({ error: response.error, message: response.message }))
    return EXIT_FAILED
  }
  out.stdout(JSON.stringify(response.data, null, 2))
  return exitCode(response.data)
}
