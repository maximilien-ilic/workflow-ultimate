import { MAX_LINK_URL_LENGTH } from './workspace-link'
import type { MemoryConfig, MemoryView } from './memory'
import { z } from 'zod'
import type { EveningReview, MorningBriefing } from './briefing'
import type { AgentCredits } from './credits'
import type { AwaySummary, ScheduledPrompt } from './schedule'
import { efforts, type CodexModel } from './model-routing'
import { agentHookId, type AgentHookId } from './agent-hooks'
import { remindersSchema, type RemindersSettings } from './reminders'
import { modelName, modelRoutingPatchSchema, modelRoutingSchema, type ModelRouting } from './routing-settings'
import { accountName, agentConcurrency, ntfySettingsSchema, settingsSchema, type AgentAccounts, type Settings } from './settings'
import { taskSizes } from './task-size'
import { HISTORY_CHARACTERS, type PaneTree } from './terminal-history'
import { normalizeKeybinding } from './keybindings'

// Contrat unique main ↔ renderer. Pas d'import Node ni DOM ici.
// Ajouter un canal = un schéma de requête + un type de réponse.
const absolutePath = z.string().startsWith('/', 'chemin absolu attendu').max(4096)
export const maxAgentPromptLength = 20_000
// Question ou réponse d'un run : assez court pour tenir, avec son en-tête, dans un prompt.
export const maxRunMessageLength = 4_000
export const maxRunTitleLength = 200
// Porte de décision : de 2 à 6 options courtes, la question a la taille d'une question de run.
export const minGateOptions = 2
export const maxGateOptions = 6
export const maxGateOptionLength = 200
export const maxWorktreeBranchLength = 200
// Points du bilan de structure d'un projet (#470).
export const structureCheckIds = ['agents', 'claude', 'nested-agents', 'hard-rules', 'spec', 'task-specs', 'adr'] as const
export const MAX_CLEANUP_DAYS = 3650
export const MAX_CLEANUP_PATHS = 200
// Règles de nettoyage des worktrees (#705) : fusionné dans la branche de base, inactif depuis N jours.
const cleanupRules = {
  projectId: z.uuid(),
  merged: z.boolean(),
  inactiveDays: z.number().int().min(1).max(MAX_CLEANUP_DAYS).nullable(),
}
const dimension = z.number().int().min(1).max(1000)
export const otherAgentCliIds = ['gemini', 'opencode', 'aider'] as const
const webUrl = z.url({ protocol: /^https?$/ }).max(4096)
const pixels = z.number().int().min(0).max(100_000)
const browserBounds = z.strictObject({ x: pixels, y: pixels, width: pixels, height: pixels })
export const browserCommands = ['back', 'forward', 'reload'] as const
const browserTab = { tabId: z.uuid(), projectId: z.uuid() }

const paneTreeSchema: z.ZodType<PaneTree> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pane'), id: z.uuid() }).strict(),
  z.object({
    type: z.literal('split'),
    dir: z.enum(['row', 'column']),
    get a() { return paneTreeSchema },
    get b() { return paneTreeSchema },
  }).strict(),
])
export const terminalLayoutSchema = z.object({
  tabs: z.array(z.object({
    id: z.uuid(),
    title: z.string(),
    cwd: absolutePath,
    tree: paneTreeSchema,
    activePane: z.uuid(),
  }).strict()),
  activeTab: z.uuid().nullable(),
}).strict()

const terminalScreenSchema = z.object({
  data: z.string().max(HISTORY_CHARACTERS),
  cols: dimension,
  rows: dimension,
}).strict()
export const terminalHistorySchema = terminalScreenSchema.extend({ cwd: absolutePath })

export type SessionHit = {
  source: 'claude-code' | 'codex' | 'terminal'
  id: string
  sessionId?: string // session de l'appli correspondante, absente pour un journal d'une autre origine
  project: string
  date: string
  excerpt: string
}
export type SessionSearchResult = { hits: SessionHit[]; unavailable: boolean }

export type TerminalLayout = z.infer<typeof terminalLayoutSchema>
export type TerminalHistory = z.infer<typeof terminalHistorySchema>

// Colonnes du tableau de tâches, dans l'ordre d'affichage.
export const taskStatuses = ['todo', 'doing', 'review', 'done'] as const
// Partagée avec l'import des issues GitHub : une tâche importée doit rester éditable.
const agentKind = z.enum(['claude-code', 'codex'])
const launchChoice = {
  model: modelName.optional(),
  effort: z.enum(efforts).optional(),
  size: z.enum(taskSizes).optional(),
}
export const TASK_BODY_MAX_LENGTH = 20_000
const taskDraft = { title: z.string().trim().min(1, 'titre vide').max(256), body: z.string().max(TASK_BODY_MAX_LENGTH) }
const taskId = z.number().int().positive()
// Plan rendu par l'agent planificateur : validé avant affichage, puis avant ajout au tableau.
export const MAX_PLANNED_TASKS = 12
export const MAX_PLAN_GOAL_LENGTH = 2_000
export const plannedTaskSizes = ['small', 'medium', 'large'] as const
export const plannedTaskSchema = z.object({ ...taskDraft, size: z.enum(plannedTaskSizes) })
export type PlannedTask = z.infer<typeof plannedTaskSchema>

// Restructuration d'un projet (#472) : chemins relatifs au dépôt, sans « .. », sans chemin absolu ni dossier Git.
export const migrationRoles = ['catalog', 'contract', 'factory', 'product', 'dead'] as const
export const MAX_MIGRATION_ROWS = 200
// Fichiers qu'une correction du bilan de structure peut annoncer.
export const MAX_AUDIT_FILES = 500
export const ARCHIVE_FOLDER = '_archive'
const MAX_REPO_PATH_LENGTH = 512
const MAX_REFERRERS = 100
const UNSAFE_PATH = /^\/|\\|\0|(^|\/)(\.|\.\.|)(\/|$)|(^|\/)\.git(\/|$)/
export const repoPath = z.string().min(1).max(MAX_REPO_PATH_LENGTH).refine((path) => !UNSAFE_PATH.test(path), 'chemin hors du dépôt ou invalide')
export const migrationRowSchema = z.strictObject({
  oldPath: repoPath,
  newPath: repoPath,
  role: z.enum(migrationRoles),
  referrers: z.array(repoPath).max(MAX_REFERRERS),
}).refine((row) => row.oldPath !== row.newPath, 'ancien et nouveau chemin identiques')
export type MigrationRow = z.infer<typeof migrationRowSchema>
// Le main garde la carte analysée (et son SHA) sous `planId` ; l'application ne reçoit que cet identifiant et des index de lignes.
export type RestructurePlan = { planId: string; rows: MigrationRow[] }

export const MAX_MULTI_SEND_AGENTS = 20
export const recipeSteps = ['worktree', 'agent', 'tests', 'pr'] as const
const queuedPromptId = z.number().int().positive()
const queuedPromptBody = z.string().trim().min(1, 'prompt vide').max(maxAgentPromptLength)

const reviewCommentSide = z.enum(['before', 'after'])
export const bubbleKinds = ['note', 'rappel', 'bravo', 'pensée'] as const
export const maxBubbleLength = 60

export type PromptEntry = { id: number; body: string }
export type PromptCatalog = {
  templates: (PromptEntry & { title: string })[]
  replies: PromptEntry[]
  enabled: boolean
  days: number
}

export const memoryConfigSchema = z.strictObject({
  enabled: z.boolean(), vault: absolutePath, budget: z.int().min(128).max(16_384),
})
const memoryProject = z.strictObject({projectId:z.uuid()})
const promptId = z.number().int().positive()
const checkpointId = z.string().regex(/^\d{6}$/, 'identifiant de point de reprise attendu')
const reviewGuardTarget = z.object({
  projectId: z.uuid(),
  worktreePath: absolutePath,
  paths: z.array(z.string().min(1).max(4096)).min(1).max(1000).optional(),
}).strict()
const linkTarget = { projectId: z.uuid(), path: absolutePath, url: z.string().min(1).max(MAX_LINK_URL_LENGTH) }
const reviewFileShape = { projectId: z.uuid(), worktreePath: absolutePath, path: z.string().min(1).max(4096) }
const checkpointTarget = z.strictObject({ projectId: z.uuid(), worktreePath: absolutePath, sessionId: z.uuid() })

export const ipcRequestSchemas = {
  'prompts:diff': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'prompts:catalog': z.object({}).strict(),
  'prompts:reply': z.object({ id: promptId, body: z.string().trim().min(1).max(500).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u) }).strict(),
  'prompts:history': z.object({ query: z.string().max(500) }).strict(),
  'prompts:remember': z.object({ body: z.string().min(1).max(maxAgentPromptLength) }).strict(),
  'prompts:remove': z.object({ id: promptId }).strict(),
  'prompts:configure': z.object({ enabled: z.boolean(), days: z.number().int().min(1).max(365) }).strict(),
  'memory:config': z.strictObject({}),
  'memory:configure': memoryConfigSchema,
  'memory:view': memoryProject,
  'memory:decide': memoryProject.extend({ id:z.string().regex(/^[a-f0-9]{64}\.md$/), accept:z.boolean() }),
  'memory:open': memoryProject.extend({ id:z.string().max(128) }),
  'app:info': z.object({}).strict(),
  'projects:list': z.object({}).strict(),
  'projects:add': z.object({ path: absolutePath }).strict(),
  'projects:remove': z.object({ id: z.uuid() }).strict(),
  'projects:removeChecked': z.object({ id: z.uuid(), confirmedTaskCount: z.number().int().nonnegative().optional() }).strict(),
  // Ouvre le sélecteur de dossier du système : `repo` ajoute un dépôt, `scan` ajoute tous ceux trouvés dedans.
  'projects:pick': z.object({ mode: z.enum(['repo', 'scan']) }).strict(),
  // Création de projet (#578) : canaux additifs. `allowNested` confirme un dépôt imbriqué dans un dépôt parent.
  'projects:inspectFolder': z.strictObject({ path: absolutePath }),
  'projects:init': z.strictObject({ path: absolutePath, allowNested: z.boolean() }),
  'projects:newDefaults': z.strictObject({}),
  'projects:pickFolder': z.strictObject({}),
  'projects:create': z.strictObject({
    parent: absolutePath,
    name: z.string().max(200),
    template: z.boolean(),
    allowNested: z.boolean(),
  }),
  'projects:orcaPreview': z.object({ manual: z.boolean() }).strict(),
  'projects:orcaImport': z
    .object({
      repos: z.array(absolutePath).max(2000),
      worktrees: z.array(absolutePath).max(2000),
      useWorkspace: z.boolean(),
      // Revient au dossier de workspaces par défaut (prioritaire sur useWorkspace).
      resetWorkspace: z.boolean().optional(),
    })
    .strict(),
  'projects:orcaDismiss': z.object({}).strict(),
  'projects:templatePreview': z.strictObject({ projectId: z.uuid() }),
  'projects:templateApply': z.strictObject({ projectId: z.uuid() }),
  'projects:structureAudit': z.strictObject({ projectId: z.uuid() }),
  // `files` : la liste affichée par le bilan ; la correction est refusée si elle a changé depuis.
  'projects:structureFix': z.strictObject({ projectId: z.uuid(), id: z.enum(structureCheckIds), files: z.array(z.string()).max(MAX_AUDIT_FILES).optional() }),
  'projects:restructurePlan': z.strictObject({ projectId: z.uuid(), agent: agentKind }),
  'projects:restructureApply': z.strictObject({
    projectId: z.uuid(), planId: z.uuid(), indexes: z.array(z.number().int().min(0)).min(1).max(MAX_MIGRATION_ROWS),
  }),
  'diagnostics:report': z.object({}).strict(),
  'settings:get': z.object({}).strict(),
  'settings:set': settingsSchema,
  'settings:getNtfy': z.strictObject({}),
  'settings:setNtfy': ntfySettingsSchema.extend({ clearToken: z.boolean().optional() }).nullable(),
  'settings:getHooks': z.strictObject({ projectId: z.uuid() }),
  'settings:setHook': z.strictObject({ projectId: z.uuid(), hook: agentHookId, enabled: z.boolean() }),
  'settings:getReminders': z.strictObject({}),
  'settings:setReminders': remindersSchema,
  'knowledge:build': z.strictObject({ projectId: z.uuid() }),
  'knowledge:open': z.strictObject({ projectId: z.uuid() }),
  'worktrees:list': z.object({ projectId: z.uuid() }).strict(),
  'worktrees:status': z.object({ projectId: z.uuid() }).strict(),
  'worktrees:snapshot': z.object({ projectId: z.uuid() }).strict(),
  'worktrees:create': z
    .object({ projectId: z.uuid(), branch: z.string().min(1).max(maxWorktreeBranchLength), create: z.boolean() })
    .strict(),
  // Ticket GitHub #n → worktree sur la branche feat/<n>-<titre> (créée si besoin).
  'worktrees:createFromIssue': z.object({ projectId: z.uuid(), issue: z.number().int().positive() }).strict(),
  // Sans `force`, un worktree avec des changements non commités n'est pas supprimé : on renvoie leur nombre.
  'worktrees:remove': z.object({ projectId: z.uuid(), path: absolutePath, force: z.boolean() }).strict(),
  'worktrees:cleanupPreview': z.strictObject(cleanupRules),
  // `paths` : la sélection confirmée ; le main recalcule les candidats et ignore tout autre chemin.
  'worktrees:cleanupRun': z.strictObject({ ...cleanupRules, paths: z.array(absolutePath).min(1).max(MAX_CLEANUP_PATHS) }),
  // PR et issues liées à un workspace ; le main valide l'URL et le worktree.
  'worktrees:links': z.strictObject({}),
  'worktrees:link': z.strictObject(linkTarget),
  'worktrees:unlink': z.strictObject(linkTarget),
  'terminal:create': z.object({ id: z.uuid(), cwd: absolutePath, cols: dimension, rows: dimension }).strict(),
  'terminal:write': z.object({ id: z.uuid(), data: z.string().max(65_536) }).strict(),
  'terminal:resize': z.object({ id: z.uuid(), cols: dimension, rows: dimension }).strict(),
  'terminal:kill': z.object({ id: z.uuid() }).strict(),
  // Renvoie la sortie déjà produite, puis le flux reprend en direct (après un rechargement du renderer).
  'terminal:attach': z.object({ id: z.uuid() }).strict(),
  'terminal:ports': z.object({ id: z.uuid() }).strict(),
  'terminal:portsBatch': z.object({ ids: z.array(z.uuid()).max(1000) }).strict(),
  // Accusé de réception : nombre de caractères affichés par le renderer (contrôle de flux).
  'terminal:ack': z.object({ id: z.uuid(), chars: z.number().int().min(0).max(10_000_000) }).strict(),
  'terminal:workspace': z.object({}).strict(),
  'terminal:saveLayout': terminalLayoutSchema,
  'terminal:loadHistory': z.object({ id: z.uuid() }).strict(),
  'terminal:saveHistory': terminalScreenSchema.extend({ id: z.uuid() }),
  'terminal:historyFlushed': z.object({}).strict(),
  'palette:searchSessions': z.object({ query: z.string().trim().min(2).max(200) }).strict(),
  // Lien cliqué dans un terminal : ouvert dans le navigateur du système, http(s) seulement.
  'shell:kdePalette': z.object({}).strict(),
  'shell:openUrl': z.object({ url: z.url({ protocol: /^https?$/ }).max(4096) }).strict(),
  // Mode Focus : terminal de la quête en cours, ou null à la sortie du mode.
  'shell:focusQuest': z.object({ terminalId: z.uuid().nullable() }).strict(),
  // Navigateur intégré : un onglet = une vue web sandboxée, dans la session de son projet.
  // Le main refuse un onglet inconnu ou ouvert pour un autre projet.
  'browser:open': z.strictObject({ ...browserTab, url: webUrl }),
  'browser:command': z.strictObject({ ...browserTab, command: z.enum(browserCommands) }),
  'browser:layout': z.strictObject({ tab: z.strictObject(browserTab).nullable(), bounds: browserBounds }),
  'browser:close': z.strictObject(browserTab),
  'browser:shortcuts': z.strictObject({
    bindings: z.array(z.string().refine((binding) => normalizeKeybinding(binding) === binding)),
  }),
  // L'utilisateur clique un élément de la page : le main rend de quoi le désigner à un agent, ou null si annulé.
  'browser:pick': z.strictObject(browserTab),
  'browser:pickStep': z.strictObject({ ...browserTab, step: z.union([z.literal(1), z.literal(-1)]) }),
  'browser:pickConfirm': z.strictObject(browserTab),
  'browser:cancelPick': z.strictObject(browserTab),
  'browser:discardPick': z.strictObject(browserTab),
  // Lance l'agent dans un nouveau terminal `terminalId` (le renderer s'y rattache ensuite).
  'agents:start': z
    .object({
      terminalId: z.uuid(),
      cwd: absolutePath,
      agent: agentKind,
      prompt: z.string().max(maxAgentPromptLength).optional(),
      ...launchChoice,
      // Compte déclaré pour cet agent ; absent : compte par défaut du CLI.
      account: z.uuid().optional(),
      cols: dimension,
      rows: dimension,
    })
    .strict(),
  'agents:accounts': z.strictObject({}),
  'agents:addAccount': z.strictObject({ agent: agentKind, name: accountName }),
  'agents:removeAccount': z.strictObject({ agent: agentKind, id: z.uuid() }),
  'agents:availableCli': z.object({}).strict(),
  'agents:launchCli': z.object({ terminalId: z.uuid(), cwd: absolutePath, agent: z.enum(otherAgentCliIds), cols: dimension, rows: dimension }).strict(),
  'agents:resume': z
    .object({ sessionId: z.uuid(), terminalId: z.uuid(), cols: dimension, rows: dimension })
    .strict(),
  'agents:list': z.object({}).strict(),
  'prompts:models': z.object({}).strict(),
  'prompts:routing': z.object({}).strict(),
  'prompts:saveRouting': modelRoutingSchema,
  'prompts:patchRouting': modelRoutingPatchSchema,
  // `sessionId` : cherche cette session même hors des 200 plus récentes.
  'agents:resumable': z.object({ sessionId: z.string().optional() }).strict(),
  // Quota de chaque agent ; `refresh` relit Codex. L'appelant reçoit ensuite `automation:changed`.
  'credits:get': z.strictObject({ refresh: z.boolean() }),
  // Envois programmés (appli ouverte seulement) et reprise à l'heure de renouvellement annoncée.
  'schedule:list': z.strictObject({}),
  'schedule:add': z.strictObject({
    sessionId: z.uuid(),
    prompt: z.string().trim().min(1).max(maxAgentPromptLength),
    runAt: z.number().int().positive(),
  }),
  'schedule:armResume': z.strictObject({ sessionId: z.uuid() }),
  'schedule:cancel': z.strictObject({ id: z.number().int().positive() }),
  'schedule:interrupt': z.strictObject({ id: z.number().int().positive() }),
  // Événements locaux depuis `since` (ms) : questions, fins, erreurs, PR et CI.
  'away:summary': z.strictObject({ since: z.number().int().nonnegative() }),
  // Briefing du matin (travail depuis le dernier acquittement, boss, quêtes) et bilan du soir d'un projet.
  'briefing:morning': z.strictObject({ projectId: z.uuid() }),
  'briefing:acknowledge': z.strictObject({ through: z.number().int().nonnegative().optional() }),
  'briefing:evening': z.strictObject({ projectId: z.uuid() }),
  'briefing:writeEvening': z.strictObject({ projectId: z.uuid() }),
  // Diff d'un worktree par rapport au point de départ de sa branche.
  'review:changes': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'review:comparison': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'review:readFile': z.strictObject(reviewFileShape),
  'review:writeFile': z.strictObject({
    ...reviewFileShape, content: z.string(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/, 'empreinte sha256 attendue'),
  }),
  'review:guards': reviewGuardTarget,
  'review:guardAnalysis': reviewGuardTarget,
  // Indexe les fichiers choisis (tous si `paths` est absent), commite, puis pousse à part.
  'review:commit': z
    .object({
      projectId: z.uuid(),
      worktreePath: absolutePath,
      message: z.string().trim().min(1, 'message de commit vide').max(10_000),
      paths: z.array(z.string().min(1).max(4096)).min(1).max(1000).optional(),
    })
    .strict(),
  'review:push': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'review:worktreePrState': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'review:pr': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'review:comments': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'review:addComment': z.object({
    projectId: z.uuid(), worktreePath: absolutePath,
    path: z.string().min(1).max(4096), line: z.number().int().positive(), side: reviewCommentSide,
    body: z.string().trim().min(1).max(4000),
  }).strict(),
  'review:sendComments': z.object({
    projectId: z.uuid(), worktreePath: absolutePath, sessionId: z.uuid(),
  }).strict(),
  'review:requestReview': z.object({
    projectId: z.uuid(), worktreePath: absolutePath, sessionId: z.uuid(),
  }).strict(),
  'review:mergeState': z.object({ projectId: z.uuid(), worktreePath: absolutePath }).strict(),
  'review:mergePr': z.object({
    projectId: z.uuid(), worktreePath: absolutePath, sha: z.string().regex(/^[0-9a-f]{40}$/),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict(),
  'review:createPr': z.object({
    projectId: z.uuid(),
    worktreePath: absolutePath,
    branch: z.string().min(1).max(4096),
    title: z.string().trim().min(1).max(256),
    body: z.string().max(20_000),
  }).strict(),
  'review:file': z
    .object({
      projectId: z.uuid(),
      worktreePath: absolutePath,
      mergeBase: z.string().regex(/^[0-9a-f]{40,64}$/, 'hash git attendu'),
      file: z
        .object({
          status: z.enum(['added', 'modified', 'deleted', 'renamed']),
          path: z.string().min(1).max(4096),
          oldPath: z.string().min(1).max(4096).optional(),
        })
        .strict(),
    })
    .strict(),
  // Points de reprise d'un agent (refs/wu/checkpoints/<session>) : liste, diff avec le worktree, restauration confirmée.
  'checkpoints:list': checkpointTarget,
  'checkpoints:diff': checkpointTarget.extend({ id: checkpointId }),
  'checkpoints:prepareRestore': checkpointTarget.extend({ id: checkpointId }),
  'checkpoints:restore': checkpointTarget.extend({
    id: checkpointId, confirmed: z.literal(true), discardUnsaved: z.boolean(),
    expectedTree: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/).optional(),
  }),
  // File « quand il a fini » : un prompt n'est écrit que quand l'agent a fini son tour.
  'agentQueue:list': z.strictObject({}),
  'agentQueue:add': z.strictObject({ sessionId: z.uuid(), body: queuedPromptBody }),
  'agentQueue:update': z.strictObject({ id: queuedPromptId, body: queuedPromptBody }),
  'agentQueue:remove': z.strictObject({ id: queuedPromptId }),
  'agentQueue:move': z.strictObject({ id: queuedPromptId, direction: z.union([z.literal(-1), z.literal(1)]) }),
  // `expectedCount` est le nombre d'agents confirmé par l'utilisateur : il doit égaler le nombre d'identifiants.
  'agentQueue:sendMany': z.strictObject({
    sessionIds: z.array(z.uuid()).min(1).max(MAX_MULTI_SEND_AGENTS),
    expectedCount: z.number().int().positive(),
    body: queuedPromptBody,
  }),
  // Prépare, sans l'envoyer, un prompt « corriger cette erreur » depuis la CI en échec du worktree.
  'fixError:ci': z.strictObject({ projectId: z.uuid(), worktreePath: absolutePath }),
  'recipes:list': z.strictObject({ projectId: z.uuid() }),
  'recipes:start': z.strictObject({ projectId: z.uuid(), taskId: taskId, agent: agentKind }),
  'recipes:stop': z.strictObject({ id: z.number().int().positive() }),
  'recipes:resume': z.strictObject({ id: z.number().int().positive() }),
  // Workers supervisés : un agent par tâche, arrêté puis relancé dans le même worktree, essais conservés.
  'workers:list': z.strictObject({ projectId: z.uuid() }),
  'workers:start': z.strictObject({ projectId: z.uuid(), taskId: taskId, agent: agentKind }),
  'workers:stop': z.strictObject({ id: z.number().int().positive() }),
  'workers:retry': z.strictObject({ id: z.number().int().positive() }),
  // Fin lisible de la sortie d'un essai (séquences de terminal retirées).
  'workers:output': z.strictObject({ attemptId: z.number().int().positive() }),
  // Runs : workers regroupés ; les agents s'y posent des questions par la CLI, l'humain répond ici.
  'runs:list': z.strictObject({ projectId: z.uuid() }),
  'runs:create': z.strictObject({
    projectId: z.uuid(),
    title: z.string().trim().min(1, 'titre vide').max(maxRunTitleLength),
    workerIds: z.array(z.number().int().positive()).min(1),
  }),
  'runs:reply': z.strictObject({
    messageId: z.number().int().positive(),
    answer: z.string().trim().min(1, 'réponse vide').max(maxRunMessageLength),
  }),
  // Portes de décision ouvertes par les workers : seul l'humain les tranche, ici.
  'gates:list': z.strictObject({}),
  'gates:decide': z.strictObject({
    id: z.number().int().positive(),
    option: z.number().int().min(0).max(maxGateOptions - 1),
  }),
  'tasks:queue': z.strictObject({}),
  'tasks:dispatchFailures': z.object({ projectId: z.uuid() }).strict(),
  'tasks:reorderQueue': z.strictObject({ id: taskId, direction: z.union([z.literal(-1), z.literal(1)]) }),
  'settings:setAgentConcurrency': z.strictObject({ max: agentConcurrency }),
  'tasks:dispatch': z.strictObject({ projectId: z.uuid(), id: taskId, agent: agentKind, ...launchChoice }),
  'tasks:plan': z.strictObject({
    projectId: z.uuid(), goal: z.string().trim().min(1, 'objectif vide').max(MAX_PLAN_GOAL_LENGTH), agent: agentKind, ...launchChoice,
  }),
  'tasks:addPlanned': z.strictObject({ projectId: z.uuid(), tasks: z.array(plannedTaskSchema).min(1).max(MAX_PLANNED_TASKS) }),
  'bubbles:list': z.object({}).strict(),
  'bubbles:add': z.object({
    sessionId: z.uuid(), kind: z.enum(bubbleKinds), text: z.string().trim().min(1).max(maxBubbleLength),
  }).strict(),
  'bubbles:remove': z.object({ id: z.number().int().positive() }).strict(),
  'tasks:sessionTitles': z.object({ sessionIds: z.array(z.uuid()).max(200) }).strict(),
  'tasks:list': z.object({ projectId: z.uuid() }).strict(),
  'mission:read': z.strictObject({ projectId: z.uuid() }),
  // Recherche du jalon « Boss » de docs/MISSION.md, à part car GitHub peut être lent.
  'mission:boss': z.strictObject({ projectId: z.uuid() }),
  'tasks:cardDetails': z.object({ projectId: z.uuid() }).strict(),
  'tasks:create': z.object({ projectId: z.uuid(), ...taskDraft }).strict(),
  'tasks:update': z.object({ projectId: z.uuid(), id: taskId, ...taskDraft }).strict(),
  'tasks:move': z.object({ projectId: z.uuid(), id: taskId, status: z.enum(taskStatuses) }).strict(),
  // Importe ou met à jour les issues GitHub du projet (via `gh`).
  'tasks:importIssues': z.object({ projectId: z.uuid() }).strict(),
} satisfies Record<string, z.ZodType>

export type TaskStatus = (typeof taskStatuses)[number]
export type Task = {
  id: number
  title: string
  body: string
  status: TaskStatus
  issueNumber: number | null // issue GitHub importée, sinon null
  issueUrl: string | null
  labels?: string[] // labels GitHub de l'issue importée, absent quand il n'y en a pas
}

export type TaskPullRequest = {
  number: number
  state: 'OPEN' | 'MERGED'
  ci: 'pass' | 'fail' | 'pending' | 'cancel' | null
}
export type TaskCardDetails = {
  branch: string | null
  agent: { id: string; kind: AgentSession['agent']; state: AgentState; model?: string } | null
  pullRequest: TaskPullRequest | null
  progress?: string
}

export type AgentBubble = { id: number; sessionId: string; kind: (typeof bubbleKinds)[number]; text: string }
export type ReviewCommentSide = z.infer<typeof reviewCommentSide>
export type ReviewComment = {
  reviewer?: z.infer<typeof agentKind>; blocking?: boolean
  id: number; path: string; line: number; side: ReviewCommentSide | null; body: string; sentAt: number | null
}
export type ReviewOmittedFile = { path: string; reason: string }
export type WorktreePrState = 'none' | 'open' | 'merged' | 'closed' | 'unknown'
export type PullRequestCheck = { name: string; bucket: 'pass' | 'fail' | 'pending' | 'skipping' | 'cancel' }
export type PullRequestContext =
  | { kind: 'unavailable'; message: string }
  | { kind: 'draft'; branch: string; title: string; body: string }
  | {
      kind: 'existing'
      number: number
      title: string
      url: string
      state: 'OPEN' | 'CLOSED' | 'MERGED'
      checks: PullRequestCheck[]
    }

// Tête et branche de destination affichées de la PR, et aptitude à fusionner (CI verte et PR fusionnable).
export type MergeState = {
  sha: string
  base: string
  fingerprint: string
  ready: boolean
  number: number
  url: string
  checks: PullRequestCheck[]
}

export type AppInfo = { name: string; version: string; electron: string; node: string }
export type Project = { id: string; path: string; name: string; addedAt: number }
// Résultat d'un ajout par sélecteur : projets ajoutés et chemins refusés (avec la raison).
export type KdePalette = {
  background?: string
  foreground?: string
  accent?: string
  scheme?: 'light' | 'dark'
}

export type WorkspaceLink = { projectId: string; worktreePath: string; url: string }
export type Worktree = { path: string; branch: string | null; main: boolean }
export type GitStatus = {
  branch: string | null
  shortSha: string | null
  modified: number
  staged: number
  untracked: number
  ahead: number | null
  behind: number | null
}
export type AgentState = 'starting' | 'working' | 'waiting' | 'done' | 'error'
export type AgentSession = {
  id: string
  agent: IpcRequest<'agents:start'>['agent']
  cwd: string
  state: AgentState
  model?: string // modèle choisi au lancement, absent quand il n'est pas connu
  effort?: string
  account?: string // compte choisi au lancement, absent pour le compte par défaut du CLI
  terminalId: string | null // null : pas de terminal ouvert dans cette exécution de l'appli
  updatedAt: number
}
// Le volet garde sa sortie même si le processus est déjà terminé.
export type QuickAgentStarted = Omit<AgentSession, 'terminalId'> & { terminalId: string }
// Poussé sur le canal `agent:event` à la fenêtre qui a lancé l'agent.
// `fallbackIds` : autres terminaux d'une notification groupée, ouverts si `terminalId` est déjà fermé.
export type AgentDesktopEvent = { type: 'show-terminal'; terminalId: string; fallbackIds?: string[] } | { type: 'play-sound' }
export type ShellAgentAction = 'agents.next-waiting' | 'agents.overview'
export type QueuedPrompt = { id: number; sessionId: string; body: string }
export type PromptSendResult = { sessionId: string; status: 'sent' | 'queued' | 'refused'; message?: string }
export type RecipeStep = (typeof recipeSteps)[number]
export type RecipeStatus = 'running' | 'stopped' | 'failed' | 'done'
export type RecipeRun = {
  id: number
  taskId: number
  agent: AgentSession['agent']
  step: RecipeStep
  status: RecipeStatus
  detail: string
  branch: string | null
  prUrl: string | null
}
export type WorkerStatus = 'running' | 'stopped' | 'done' | 'failed'
export type WorkerAttempt = { id: number; sessionId: string; status: WorkerStatus; startedAt: number }
// `status` : celui du dernier essai.
export type Worker = {
  id: number
  taskId: number
  agent: AgentSession['agent']
  branch: string
  worktreePath: string
  status: WorkerStatus
  attempts: WorkerAttempt[]
}
export type RunMessageStatus = 'pending' | 'answered' | 'escalated'
// Question d'un worker à un autre (toWorkerId) ou à l'humain (null) ; escalated : sans réponse au délai.
export type RunMessage = {
  id: number
  fromWorkerId: number
  toWorkerId: number | null
  question: string
  status: RunMessageStatus
  answer: string | null
  answeredBy: 'agent' | 'human' | null
  // Réponse tardive enregistrée mais refusée par la file de prompts (worker demandeur arrêté).
  undelivered?: true
  createdAt: number
}
export type Run = { id: number; title: string; workerIds: number[]; messages: RunMessage[] }
// Porte ouverte : la tâche du worker attend le choix de l'humain parmi `options`.
export type DecisionGate = {
  id: number
  projectId: string
  projectName: string
  taskTitle: string
  question: string
  options: string[]
  createdAt: number
  // Présent quand un choix déjà donné n'a pas été remis à l'agent : l'humain peut le redonner.
  reason?: string
}
// Poussé sur `orchestration:changed` : le renderer relit le sujet concerné.
export type OrchestrationChanged = { topic: 'agentQueue' | 'recipes'; error?: string }
export type TaskQueueItem = { id: number; projectId: string; title: string; agent: AgentSession['agent'] }
// Boss du mois : jalon GitHub dont les tickets ouverts font sa vie restante.
export type MissionBoss = { title: string; open: number; closed: number }
// Contenu local de docs/MISSION.md ; le boss se lit à part avec `mission:boss`.
export type Mission = { vision: string; antiVision: string; mission: string; bossTitle: string }
export type TaskQueue = { limit: number; pending: TaskQueueItem[] }
export type TasksChanged = { projectId?: string; error?: string; queue: TaskQueue }
export type TaskAgentStarted = { session: AgentSession; terminalId: string; branch: string }
export type AgentActivity = 'code' | 'tests' | 'review' | 'other'
export type AgentEvent = { sessionId: string; terminalId: string } & (
  | { state: AgentState; type?: never }
  | { state: 'working'; type: 'activity'; activity: AgentActivity | null }
)
export type Checkpoint = { id: string; createdAt: number }
export type ChangedFile = {
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  path: string
  oldPath?: string
}
// `git` : racine d'un checkout ; `inside` : sous-dossier d'un checkout ; `repoRoot` : le dépôt qui contient
// le dossier (le dépôt principal pour `git` et `inside`), null s'il n'est dans aucun.
export type FolderInspection = { kind: 'git' | 'inside' | 'bare' | 'plain'; repoRoot: string | null }
export type PickResult = { added: Project[]; rejected: { path: string; reason: string }[] }
// Gabarit de structure : fichiers proposés, et branche (dans son worktree) qui les reçoit.
export type TemplatePreview = { entryMissing: boolean; files: string[]; testCommand: string | null }
export type ProjectBranch = { worktreePath: string; branch: string; files: string[] }
// Restructuration : la branche, puis la PR si le push et `gh` ont réussi (sinon la raison, la branche reste à relire).
export type RestructureResult = ProjectBranch & { pullRequestUrl: string | null; pullRequestError: string | null }
// Bilan de structure : un point par bonne pratique ; `files` = fichiers du gabarit qui le corrigeraient (vide : pas de correction automatique).
export type StructureCheckId = (typeof structureCheckIds)[number]
export type CleanupReason = 'merged' | 'inactive'
// `dirtyFiles` > 0 : jamais supprimé.
export type CleanupCandidate = { path: string; branch: string; reasons: CleanupReason[]; dirtyFiles: number }
export type CleanupReport = { removed: string[]; skipped: { path: string; reason: string }[] }
export type ProjectAuditItem = { id: StructureCheckId; label: string; ok: boolean; detail: string; files: string[] }
export type OrcaImport = {
  repos: { path: string; name: string; color: string | null }[]
  worktrees: { repoPath: string; path: string; name: string }[]
  workspaceDir: string | null
  warnings: string[]
}

interface IpcResponses {
  'prompts:diff': string
  'prompts:catalog': PromptCatalog
  'prompts:reply': null
  'prompts:history': PromptEntry[]
  'prompts:remember': null
  'prompts:remove': null
  'prompts:configure': null
  'memory:config': MemoryConfig
  'memory:configure': MemoryConfig
  'memory:view': MemoryView
  'memory:decide': null
  'memory:open': null
  'app:info': AppInfo
  'projects:list': Project[]
  'projects:add': Project
  'projects:remove': null
  'projects:removeChecked': { removed: boolean; taskCount: number }
  'projects:pick': PickResult
  'projects:inspectFolder': FolderInspection
  'projects:init': Project
  'projects:newDefaults': { parent: string }
  'projects:pickFolder': string | null
  'projects:create': Project
  'projects:orcaPreview': OrcaImport | null
  'projects:orcaImport': PickResult & { activeWorktree: string | null }
  'projects:orcaDismiss': null
  'projects:templatePreview': TemplatePreview
  'projects:templateApply': ProjectBranch
  'projects:structureAudit': ProjectAuditItem[]
  'projects:structureFix': ProjectBranch
  'projects:restructurePlan': RestructurePlan
  'projects:restructureApply': RestructureResult
  'worktrees:list': Worktree[]
  'worktrees:status': { path: string; status: GitStatus | null }[]
  'worktrees:snapshot': (Worktree & { status: GitStatus | null })[]
  'worktrees:create': string
  'worktrees:createFromIssue': string
  'worktrees:cleanupPreview': CleanupCandidate[]
  'worktrees:cleanupRun': CleanupReport
  'worktrees:remove': { removed: boolean; dirtyFiles: number }
  'worktrees:links': WorkspaceLink[]
  'worktrees:link': string
  'worktrees:unlink': null
  'terminal:create': { pid: number }
  'terminal:write': null
  'terminal:resize': null
  'terminal:kill': null
  'terminal:attach': { data: string; offset: number }
  'terminal:ports': number[]
  'terminal:portsBatch': { id: string; ports: number[] }[]
  'terminal:ack': null
  'terminal:workspace': { layout: TerminalLayout; livePanes: string[]; historyPanes: string[] }
  'terminal:saveLayout': null
  'terminal:loadHistory': TerminalHistory | null
  'terminal:saveHistory': null
  'terminal:historyFlushed': null
  'palette:searchSessions': SessionSearchResult
  'shell:kdePalette': KdePalette
  'shell:openUrl': null
  'shell:focusQuest': null
  'browser:open': null
  'browser:command': null
  'browser:layout': null
  'browser:close': null
  'browser:shortcuts': null
  'browser:pick': PickedElement | null
  'browser:pickStep': null
  'browser:pickConfirm': null
  'browser:cancelPick': null
  'browser:discardPick': null
  'agents:start': AgentSession
  'agents:accounts': AgentAccounts
  'agents:addAccount': AgentAccounts
  'agents:removeAccount': AgentAccounts
  'agents:availableCli': { id: (typeof otherAgentCliIds)[number]; command: string }[]
  'agents:launchCli': { pid: number; command: string }
  'agents:resume': AgentSession
  'agents:list': AgentSession[]
  'prompts:models': CodexModel[]
  'prompts:routing': ModelRouting
  'prompts:saveRouting': ModelRouting
  'prompts:patchRouting': ModelRouting
  'agents:resumable': AgentSession[]
  'credits:get': AgentCredits[]
  'schedule:list': ScheduledPrompt[]
  'schedule:add': ScheduledPrompt[]
  'schedule:armResume': ScheduledPrompt[]
  'schedule:cancel': ScheduledPrompt[]
  'schedule:interrupt': ScheduledPrompt[]
  'away:summary': AwaySummary
  'briefing:morning': MorningBriefing
  'briefing:acknowledge': null
  'briefing:evening': EveningReview
  'briefing:writeEvening': EveningReview
  'review:changes': { base: string; mergeBase: string; files: ChangedFile[] }
  'review:comparison': { base: string; mergeBase: string; files: ChangedFile[]; head: string; headFiles: string[] }
  'review:file': { binary: boolean; before: string; after: string }
  'review:readFile': { binary: boolean; content: string; fingerprint: string }
  'review:writeFile': { fingerprint: string }
  'review:guards': ReviewGuardAlert[]
  'review:guardAnalysis': { alerts: ReviewGuardAlert[]; fingerprint: string }
  'review:commit': { sha: string }
  'review:push': { output: string }
  'review:worktreePrState': WorktreePrState
  'review:pr': PullRequestContext
  'review:comments': ReviewComment[]
  'review:addComment': ReviewComment[]
  'review:sendComments': ReviewComment[]
  'review:requestReview': { added: number; ignored: number; omittedFiles?: ReviewOmittedFile[] }
  'review:mergeState': MergeState
  'review:mergePr': null
  'review:createPr': { url: string }
  'checkpoints:list': { points: Checkpoint[]; unsaved: boolean }
  'checkpoints:diff': { files: ChangedFile[]; patch: string; truncated?: boolean }
  'checkpoints:prepareRestore': { expectedTree: string; unsaved: boolean }
  'checkpoints:restore': null
  'agentQueue:list': QueuedPrompt[]
  'agentQueue:add': QueuedPrompt[]
  'agentQueue:update': QueuedPrompt[]
  'agentQueue:remove': QueuedPrompt[]
  'agentQueue:move': QueuedPrompt[]
  'agentQueue:sendMany': PromptSendResult[]
  'fixError:ci': { prompt: string }
  'recipes:list': RecipeRun[]
  'recipes:start': RecipeRun[]
  'recipes:stop': RecipeRun[]
  'recipes:resume': RecipeRun[]
  'workers:list': Worker[]
  'workers:start': Worker[]
  'workers:stop': Worker[]
  'workers:retry': Worker[]
  'workers:output': string
  'runs:list': Run[]
  'runs:create': Run[]
  'runs:reply': Run[]
  'gates:list': DecisionGate[]
  'gates:decide': DecisionGate[]
  'tasks:queue': TaskQueue
  'tasks:dispatchFailures': { id: number; message: string }[]
  'tasks:reorderQueue': TaskQueue
  'settings:setAgentConcurrency': TaskQueue
  'tasks:dispatch': Task[]
  'tasks:plan': PlannedTask[]
  'tasks:addPlanned': Task[]
  'bubbles:list': AgentBubble[]
  'bubbles:add': AgentBubble[]
  'bubbles:remove': AgentBubble[]
  'tasks:sessionTitles': Record<string, string>
  'tasks:list': Task[]
  'mission:read': Mission | null
  // null si le jalon est introuvable ou si GitHub est injoignable.
  'mission:boss': MissionBoss | null
  'tasks:cardDetails': Record<number, TaskCardDetails>
  'tasks:create': Task[]
  'tasks:update': Task[]
  'tasks:move': Task[]
  'tasks:importIssues': Task[]
  'diagnostics:report': string
  'settings:get': Settings
  'settings:set': null
  'settings:getNtfy': { url: string; hasToken: boolean } | null
  'settings:setNtfy': null
  'settings:getHooks': AgentHookId[]
  'settings:setHook': AgentHookId[]
  'settings:getReminders': RemindersSettings
  'settings:setReminders': null
  'knowledge:build': null
  'knowledge:open': null
}

export type IpcChannel = keyof typeof ipcRequestSchemas
export type IpcRequest<C extends IpcChannel> = z.input<(typeof ipcRequestSchemas)[C]>
export type IpcResponse<C extends IpcChannel> = IpcResponses[C]

// Événements poussés par le main vers le renderer, sur le canal `terminal:event`.
export type TerminalEvent =
  // offset : position dans le flux du terminal à la fin de ce morceau (voir terminal:attach).
  | { type: 'data'; id: string; data: string; offset: number }
  | { type: 'exit'; id: string; exitCode: number; signal: number | null }
  | { type: 'error'; id: string; message: string }
  // Le pty-host a planté et redémarré : tous les terminaux ouverts sont perdus.
  | { type: 'host-restarted' }

// `ref` : le nœud, comme dans « browser snapshot » ; `capture` : chemin du PNG de l'élément.
export type PickedElement = { ref: number; url: string; selector: string; text: string; capture: string }

// Événements du navigateur intégré, sur le canal `browser:event`.
export type BrowserEvent =
  | { type: 'page'; tabId: string; url: string; title: string; canGoBack: boolean; canGoForward: boolean }
  | { type: 'blocked'; tabId: string; url: string }
  | { type: 'failed'; tabId: string; url: string; code: string; canGoBack: boolean; canGoForward: boolean }
  // Onglet ouvert par un agent (CLI browser open) dans son worktree.
  | { type: 'opened'; tabId: string; projectId: string; cwd: string; url: string }
  // Raccourci de l'appli tapé dans la page web, rejoué dans le renderer.
  | { type: 'key'; tabId: string; key: string; code: string; control: boolean; alt: boolean; shift: boolean; meta: boolean }

export type ReviewGuardAlert = { path: string; reason: string }
export type CommitProgress = { projectId: string; worktreePath: string; output: string }
