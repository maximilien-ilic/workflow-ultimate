import { app, dialog, powerMonitor } from 'electron'
import { basename, join } from 'node:path'
import { createNtfyPublisher } from './modules/shell/ntfy'
import { repoInfo, repoRoot } from './modules/projects/registry'
import { installAppImageDesktop } from './modules/shell/appimage-desktop'
import { presentDecisionGate, presentReminder, presentRunQuestion, registerAgentDesktop, type ProjectIdentity } from './modules/shell/agent-desktop'
import { createReminders, startReminders } from './modules/shell/reminders'
import { dataDir, openDatabase } from './modules/shell/db'
import { buildDiagnosticsReport } from './modules/shell/diagnostics'
import { registerGlobalShortcuts } from './modules/shell/global-shortcuts'
import { registerExternalLinks } from './modules/shell/external-links'
import { handle } from './modules/shell/ipc'
import { installMainLogging } from './modules/shell/log'
import { migrations } from './modules/shell/migrations'
import { registerBriefing } from './modules/agents/briefing'
import { registerElementPick } from './modules/browser/pick'
import { registerBrowser } from './modules/browser/views'
import { createAutomation } from './modules/agents/automation'
import { registerAgentHandlers } from './modules/agents/sessions'
import { registerAgentCliHandlers } from './modules/agents/cli'
import { cliTargetSocketPath, profileSocketPath } from './modules/agents/profile-socket'
import { startAgentSocket } from './modules/agents/socket'
import { projectHooks } from './modules/agents/project-hooks'
import { accountEnv, registerAccountHandlers } from './modules/agents/accounts'
import { registerMemory } from './modules/memory/ipc'
import { registerLibrary } from './modules/prompts/library-ipc'
import { projectWorkspaces, registerProjectHandlers, registerWorktreeCleanup, registerWorktreeRemoval, setProjectBrowserCleanup } from './modules/projects/ipc'
import { registerRestructureHandlers } from './modules/projects/restructure-ipc'
import { registerBubbleHandlers } from './modules/agents/bubbles'
import { checkpointAfterTurn, registerCheckpointHandlers } from './modules/review/checkpoints-ipc'
import { registerReviewHandlers } from './modules/review/ipc'
import { registerKnowledgeHandlers } from './modules/knowledge/ipc'
import { registerAgentQueue } from './modules/orchestration/agent-queue-ipc'
import { registerPlannerHandlers } from './modules/orchestration/planner-ipc'
import { registerTaskHandlers } from './modules/orchestration/ipc'
import { registerRecipes } from './modules/orchestration/recipes-ipc'
import { registerGates } from './modules/orchestration/gates-ipc'
import { registerRuns } from './modules/orchestration/runs-ipc'
import { registerWorkers } from './modules/orchestration/workers-ipc'
import { registerPromptHandlers } from './modules/prompts/ipc'
import { registerTerminalHandlers } from './modules/terminals/ipc'
import { registerTerminalHistory } from './modules/terminals/history'
import { registerSessionSearch } from './modules/palette/ipc'
import { startPtyHost } from './modules/terminals/pty-host'
import { readAgentAccounts, readNtfySettings, readReminders, registerSettings } from './modules/shell/settings'
import { registerKdePalette } from './modules/shell/kde-palette'
import { registerSingleInstance, runStartupAction } from './modules/shell/single-instance'
import { parseCli, runCli, type CliInvocation } from './modules/shell/cli'
import { cliHandlers, startCliSocket } from './modules/shell/cli-server'
import { startupSandboxError } from './modules/shell/startup-sandbox'
import { createMainWindow } from './modules/shell/window'

// Attente maximale de l'arrêt du serveur Codex à la fermeture (SIGTERM, puis SIGKILL après 2 s).
const QUIT_WAIT_MS = 4_000

// Electron convertit aussi ELECTRON_DISABLE_SANDBOX en switch Chromium avant de charger le main.
const projectName = async (cwd: string) => basename(await repoRoot(cwd).catch(() => cwd))
const projectIdentity = async (cwd: string): Promise<ProjectIdentity> => {
  const { gitDir, root } = await repoInfo(cwd)
  return { id: gitDir, name: basename(root), path: root }
}
const publishNtfy = createNtfyPublisher(readNtfySettings, projectName)
const cliInvocation = parseCli(process.argv, process.env, Boolean(process.defaultApp))
const sandboxError = startupSandboxError(app.isPackaged, app.commandLine.hasSwitch('no-sandbox'))
if (sandboxError) {
  console.error(sandboxError)
  // Sous Linux, le dialogue natif s’affiche seulement quand Electron est prêt.
  void app.whenReady().then(() => {
    dialog.showErrorBox('Workflow Ultimate : démarrage refusé', sandboxError)
    app.exit(1)
  })
} else if (app.isPackaged && process.argv[1] === '--install-desktop') {
  try {
    console.log(`Lanceur installé : ${installAppImageDesktop(process.env)}`)
    app.exit(0)
  } catch (error) {
    console.error(`Impossible d’installer le lanceur : ${String(error)}`)
    app.exit(1)
  }
} else if (cliInvocation) {
  void runCliCommand(cliInvocation)
} else if (registerSingleInstance()) {
  start()
} else {
  app.exit(0)
}

// La CLI ne prend pas le verrou d'instance unique : elle interroge l'instance lancée sur son socket et sort.
async function runCliCommand(invocation: CliInvocation): Promise<void> {
  const socketPath = await cliTargetSocketPath().catch(() => '')
  const code = await runCli(invocation, socketPath, {
    stdout: (text) => process.stdout.write(text + '\n'),
    stderr: (text) => process.stderr.write(text + '\n'),
  })
  // Une écriture vide rappelle quand tout ce qui la précède est écrit : rien n'est coupé à la sortie.
  process.stdout.write('', () => process.stderr.write('', () => app.exit(code)))
}

function start(): void {
  installMainLogging()
  handle('diagnostics:report', buildDiagnosticsReport)

  handle('app:info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
  }))

  // Liens des terminaux : github.com (tickets et PR du projet) s'ouvre directement, le reste après confirmation.
  registerExternalLinks(['https://github.com'])

  registerSettings(() => publishNtfy.discardPending())
  registerKdePalette()
  void app.whenReady().then(startWhenReady)
  void app.whenReady().then(registerGlobalShortcuts)
  app.on('window-all-closed', () => app.quit())
}

async function startWhenReady(): Promise<void> {
  let db
  try {
    db = openDatabase(join(dataDir(), 'app.db'), migrations)
  } catch (error) {
    // Ne jamais démarrer sur une base à moitié migrée : on s'arrête et on dit pourquoi.
    dialog.showErrorBox('Workflow Ultimate : base de données', (error as Error).message)
    app.exit(1)
    return
  }
  registerProjectHandlers(db)
  registerLibrary(db)
  const ptyHost = startPtyHost()
  const terminals = registerTerminalHandlers(ptyHost)
  const flushTerminalHistory = registerTerminalHistory(join(dataDir(), 'terminal-history'), terminals)
  registerSessionSearch(db, join(dataDir(), 'terminal-history'))

  // Agents : les hooks appellent wu-notify avec le Node embarqué (ELECTRON_RUN_AS_NODE) ; il écrit sur le socket.
  // Toute erreur de socket (EACCES sur XDG_RUNTIME_DIR, chemin occupé…) est isolée : la fenêtre s'ouvre,
  // les agents tournent, seul leur état ne se met plus à jour.
  const socketPath = await profileSocketPath().catch((error: unknown) => {
    console.error(`Chemin du socket des agents indisponible : ${String(error)}`)
    return null
  })
  const agentBins = {
    'claude-code': process.env['WU_CLAUDE_BIN'] || 'claude',
    codex: process.env['WU_CODEX_BIN'] || 'codex',
  }
  const automation = createAutomation(db, { codexBin: agentBins.codex, accountEnv })
  registerBriefing(db, automation.activity)
  const agents = registerAgentHandlers(db, terminals, {
    memory: registerMemory(db),
    disabledHooks: projectHooks(db),
    accountEnv,
    accounts: readAgentAccounts,
    captureCheckpoint: async (sessionId) => {
      const worktreePath = await checkpointAfterTurn(db, sessionId)
      if (worktreePath && !window.isDestroyed()) window.webContents.send('checkpoints:changed', worktreePath)
    },
    notify: {
      node: process.execPath,
      script: app.isPackaged
        ? join(process.resourcesPath, 'wu-notify')
        : join(__dirname, '../../resources/wu-notify'),
    },
    credits: automation.credits,
    onStateChange: (session) => {
      automation.activity.recordSession(session)
      onAgentStateChange(session)
      reminders.observe(session)
      workers.onSessionState(session)
      scheduling.onSessionState(session)
      if (session.state === 'done') tasks.refresh()
    },
    onResumedTurnEnd: (id, state) => scheduling.onSessionState({ id, state }),
    socketPath: socketPath ?? '',
    cliSocketPath: await profileSocketPath('cli').catch(() => ''),
    bins: agentBins,
  })
  registerAgentCliHandlers(terminals)
  registerAccountHandlers(agents.usesAccount)
  const worktreeActivity = { hasActiveTurn: agents.hasActiveTurn, hasOpenTerminal: terminals.hasOpenTerminal }
  registerWorktreeRemoval(db, worktreeActivity)
  registerWorktreeCleanup(db, worktreeActivity)
  registerPlannerHandlers(db, agentBins)
  registerRestructureHandlers(db, agentBins, projectWorkspaces)
  registerPromptHandlers(process.env['WU_CODEX_BIN'] || 'codex')
  const knowledge = registerKnowledgeHandlers(db, process.env['WU_GRAPHIFY_BIN'] || 'graphify')
  const tasks = registerTaskHandlers(db, agents,
    (projectId) => void knowledge.rebuildIfBuilt(projectId), automation.activity.recordPullRequest,
  )
  let keepSentCaptures: (body: string) => void = () => {}
  const agentQueue = registerAgentQueue(db, agents, (body) => keepSentCaptures(body))
  const recipes = registerRecipes(db, agents, tasks)
  const workers = registerWorkers(db, agents, terminals, tasks)
  const runs = registerRuns(db, agentQueue, (title, text) => presentRunQuestion(window, title, text))
  const gates = registerGates(db, agentQueue, (gate) => presentDecisionGate(window, gate))
  const scheduling = automation.start(agents)
  powerMonitor.on('suspend', scheduling.suspend)
  powerMonitor.on('resume', scheduling.resume)
  registerReviewHandlers(db, agents, tasks.ownsLocalBranch, agentBins, tasks.refresh)
  registerCheckpointHandlers(db, agents.hasActiveTurn, () => { void agentQueue.flush() })
  registerBubbleHandlers(db)
  const socket = socketPath
    ? await startAgentSocket({
        path: socketPath,
        sessionAgent: agents.sessionAgent,
        onEvent: agents.onSocketEvent,
      }).catch((error: unknown) => console.error(`Socket des agents indisponible : ${String(error)}`))
    : undefined

  // La fenêtre porte les onglets du navigateur que la CLI des agents pilote. Plus d'attente jusqu'à la fin :
  // ready-to-show doit trouver son écouteur.
  const window = createMainWindow()
  const browser = { tabs: registerBrowser(window), captureDir: join(app.getPath('userData'), 'browser-captures') }
  setProjectBrowserCleanup((id) => browser.tabs.closeProject?.(id))
  const picks = registerElementPick(browser.tabs, browser.captureDir, () => window.webContents.focus())
  keepSentCaptures = picks.keepSent
  const cliSocket = profileSocketPath('cli')
    .then((path) => startCliSocket(path, cliHandlers(db, { terminals, agents, queue: agentQueue, browser, runs, gates }), console.warn))
    .catch((error: unknown) => console.error(`Socket de la CLI indisponible : ${String(error)}`))

  // Electron ne rend pas la main pendant qu'on attend : on diffère la sortie jusqu'à la fin du serveur Codex de quota.
  let closing = false
  let readyToQuit = false
  app.on('will-quit', (event) => {
    if (readyToQuit) return
    event.preventDefault()
    if (closing) return
    closing = true
    picks.discardAll()
    tasks.close()
    recipes.close()
    void socket?.close()
    void cliSocket.then((cli) => cli?.close())
    const quotaStopped = scheduling.stop()
    const quitAnyway = new Promise((resolve) => setTimeout(resolve, QUIT_WAIT_MS))
    void Promise.race([quotaStopped, quitAnyway]).finally(() => {
      ptyHost.stop()
      db.close()
      readyToQuit = true
      // Laisse Electron terminer la demande annulée, même si le quota était déjà arrêté.
      setImmediate(() => app.quit())
    })
  })
  const onAgentStateChange = registerAgentDesktop(window, publishNtfy, projectName, projectIdentity)
  const reminders = createReminders({
    db,
    settings: readReminders,
    canNotify: () => !window.isDestroyed() && !window.isFocused(),
    deliver: (reminder) => presentReminder(window, reminder),
  })
  app.once('will-quit', startReminders(reminders))
  powerMonitor.on('resume', reminders.resume)
  flushTerminalHistory(window)
  window.once('ready-to-show', runStartupAction)
}
