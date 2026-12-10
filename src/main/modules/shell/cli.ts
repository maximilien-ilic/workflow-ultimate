import { createConnection } from 'node:net'
import type { CliRequest, CliResponse } from './cli-server'
import { parseAction } from './single-instance'

export type CliInvocation = { help: true } | { error: string } | { request: CliRequest }
export type CliOutput = { stdout: (text: string) => void; stderr: (text: string) => void }

// Lister les worktrees lance git dans chaque projet : une machine chargée peut prendre plusieurs secondes.
const CLI_TIMEOUT_MS = 30_000
const EXIT_OK = 0
const EXIT_FAILED = 1
const EXIT_USAGE = 2
const HELP_WORDS = new Set(['help', '--help', '-h'])
const PROJECT_OPTION = '--project'
const listCommands = {
  projects: 'projects.list',
  terminals: 'terminals.list',
  worktrees: 'worktrees.list',
  tasks: 'tasks.list',
} as const
const projectScoped = new Set(['worktrees', 'tasks'])
const notRunning = new Set(['ENOENT', 'ECONNREFUSED'])

export const CLI_HELP = `Usage : workflow-ultimate <commande>

Interroge l'instance de Workflow Ultimate déjà lancée et imprime du JSON sur la sortie standard.

Commandes :
  projects list                       Projets enregistrés (id, path, name, addedAt).
  worktrees list [--project <id>]     Worktrees git de chaque projet (projectId, path, branch, main).
  terminals list                      Terminaux ouverts (id, cwd, pid ; pid null si le processus est terminé).
  tasks list [--project <id>]         Tâches du tableau (projectId, id, title, body, status, issueNumber…).
  context                             Session de l'agent courant, son projet et sa tâche.
                                      À lancer depuis un agent de l'appli (lit WU_SESSION_ID).
  help, --help, -h                    Cette aide.

Actions sans sortie (raccourcis KDE) : workflow-ultimate --action <id>
  window.show, window.toggle, agents.quick-launch, agents.next-waiting, agents.overview

Sans session graphique (SSH) : workflow-ultimate --ozone-platform=headless --disable-gpu <commande>

Codes de sortie : 0 succès ; 1 échec ou appli non lancée ({"error": "…"} sur la sortie d'erreur) ; 2 usage invalide.
Erreurs de l'instance : not_found (projet ou session inconnus), invalid_request, internal (détail dans le journal de l'appli).`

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

function contextRequest(options: readonly string[], env: NodeJS.ProcessEnv): CliInvocation {
  if (options.length) return { error: "context n'accepte aucune option" }
  const sessionId = env['WU_SESSION_ID']
  if (!sessionId) return { error: "WU_SESSION_ID absent : lancez context depuis un agent de l'appli" }
  return { request: { command: 'context', sessionId } }
}

// null : pas une commande de la CLI, l'appli démarre ou reçoit son action comme avant.
export function parseCli(argv: readonly string[], env: NodeJS.ProcessEnv, defaultApp: boolean): CliInvocation | null {
  if (parseAction(argv) !== null) return null
  const args = userArgs(argv, defaultApp)
  const start = args.findIndex((arg) => !arg.startsWith('-'))
  if (start === -1) return args.some((arg) => HELP_WORDS.has(arg)) ? { help: true } : null
  const [name = '', verb, ...options] = args.slice(start)
  if (name === 'help') return { help: true }
  if (name !== 'context' && !(name in listCommands)) return null
  const rest = verb === undefined ? options : [verb, ...options]
  if (rest.some((arg) => HELP_WORDS.has(arg))) return { help: true }
  if (name === 'context') return contextRequest(rest, env)
  if (verb !== 'list') return { error: `Sous-commande attendue : ${name} list (voir --help)` }
  return listRequest(name as keyof typeof listCommands, options)
}

function send(path: string, request: CliRequest): Promise<CliResponse> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path)
    let body = ''
    socket.setEncoding('utf8')
    socket.setTimeout(CLI_TIMEOUT_MS, () => socket.destroy(new Error('Workflow Ultimate ne répond pas')))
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
    out.stderr(errorJson(response.error))
    return EXIT_FAILED
  }
  out.stdout(JSON.stringify(response.data, null, 2))
  return EXIT_OK
}
