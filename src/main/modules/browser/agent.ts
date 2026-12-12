import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NativeImage, WebContents } from 'electron'
import { EVAL_TIMEOUT_SECONDS, MAX_PAGE_TEXT } from '../shell/cli'
import { CliForbiddenError, CliNotFoundError } from '../shell/cli-errors'
import type { BrowserRequest } from '../shell/cli-server'
import { isNavigationAllowed } from './policy'
import type { BrowserTabs } from './views'

// Commandes « browser … » de la CLI : un agent ne pilote que les onglets du projet de sa session.
type AgentScope = { projectId: string; cwd: string }
type AgentBrowser = { tabs: BrowserTabs; captureDir: string }
type AxValue = { value?: unknown }
type AxNode = { nodeId: string; ignored: boolean; role?: AxValue; name?: AxValue; value?: AxValue; childIds?: string[]; backendDOMNodeId?: number }
type SnapshotNode = { ref: number | null; role: string; name: string; value?: string; depth: number }

const CDP_VERSION = '1.3'
const MAX_SNAPSHOT_NODES = 2_000
const EVAL_TIMEOUT_MS = EVAL_TIMEOUT_SECONDS * 1000
// Délai côté main au-delà de celui de Chromium : une promesse de la page peut ne jamais se résoudre.
const EVAL_GRACE_MS = 1_000
// Rôles sans information pour un agent : leurs enfants remontent d'un niveau.
const SKIPPED_ROLES: ReadonlySet<string> = new Set(['generic', 'none', 'InlineTextBox', 'LineBreak'])
const EVAL_TIMED_OUT = `Délai de ${EVAL_TIMEOUT_SECONDS} s dépassé : script interrompu`
const PAGE_TEXT = 'document.body ? document.body.innerText : ""'
const CAPTURE_DIR_MODE = 0o700
const CAPTURE_FILE_MODE = 0o600
const LEFT_CLICK = { button: 'left', clickCount: 1 } as const

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Débogueur de la WebContents seulement (aucun port de débogage) ; views.ts le détache à la fermeture de l'onglet.
export async function cdp<T>(contents: WebContents, method: string, params: object = {}): Promise<T> {
  if (contents.isDevToolsOpened()) throw new CliForbiddenError('DevTools est ouvert sur cet onglet')
  if (!contents.debugger.isAttached()) contents.debugger.attach(CDP_VERSION)
  return contents.debugger.sendCommand(method, params) as Promise<T>
}

// Erreur du protocole sur un nœud : ref inconnue, détachée ou sans surface.
const missingNode = (ref: number) => (error: unknown): never => {
  throw error instanceof CliForbiddenError ? error : new CliNotFoundError(`Nœud ${ref} introuvable : ${message(error)}`)
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Délai de ${ms} ms dépassé`)), ms)
  })
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer))
}

const text = (field?: AxValue) => (field?.value === undefined ? '' : String(field.value))

function flatten(nodes: AxNode[]): { nodes: SnapshotNode[]; truncated: boolean } {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const shown: SnapshotNode[] = []
  const visit = (id: string, depth: number): void => {
    const node = byId.get(id)
    if (!node || shown.length >= MAX_SNAPSHOT_NODES) return
    const role = text(node.role)
    const kept = !node.ignored && !SKIPPED_ROLES.has(role)
    const value = text(node.value)
    if (kept) shown.push({ ref: node.backendDOMNodeId ?? null, role, name: text(node.name), ...(value && { value }), depth })
    for (const child of node.childIds ?? []) visit(child, kept ? depth + 1 : depth)
  }
  if (nodes[0]) visit(nodes[0].nodeId, 0)
  return { nodes: shown, truncated: shown.length >= MAX_SNAPSHOT_NODES }
}

async function snapshot(contents: WebContents) {
  const { nodes } = await cdp<{ nodes: AxNode[] }>(contents, 'Accessibility.getFullAXTree')
  return flatten(nodes)
}

async function click(contents: WebContents, ref: number): Promise<null> {
  const node = { backendNodeId: ref }
  await cdp(contents, 'DOM.scrollIntoViewIfNeeded', node).catch(missingNode(ref))
  const { quads } = await cdp<{ quads: number[][] }>(contents, 'DOM.getContentQuads', node).catch(missingNode(ref))
  const [quad] = quads
  if (!quad) throw new CliNotFoundError(`Nœud ${ref} sans surface visible`)
  const x = (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4
  const y = (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4
  await cdp(contents, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await cdp(contents, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, ...LEFT_CLICK })
  await cdp(contents, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, ...LEFT_CLICK })
  return null
}

async function type(contents: WebContents, ref: number, input: string): Promise<null> {
  await cdp(contents, 'DOM.focus', { backendNodeId: ref }).catch(missingNode(ref))
  await cdp(contents, 'Input.insertText', { text: input })
  return null
}

async function pageText(contents: WebContents) {
  const body = String(await contents.executeJavaScript(PAGE_TEXT))
  return { text: body.slice(0, MAX_PAGE_TEXT), truncated: body.length > MAX_PAGE_TEXT }
}

type Evaluation = { result: { value?: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } }

// shortcut: eval s'exécute avec les droits de la page ; ses requêtes réseau (fetch) ne sont pas filtrées, comme pour le
// JavaScript de la page elle-même. Seules les navigations passent par policy.ts. À filtrer si un agent doit lire une page non fiable.
// Chromium interrompt un script qui dépasse le délai (le protocole répond alors par une erreur interne) ;
// la valeur revient en JSON, bornée.
async function evaluate(contents: WebContents, script: string) {
  const params = { expression: script, returnByValue: true, awaitPromise: true, timeout: EVAL_TIMEOUT_MS }
  const started = Date.now()
  const evaluation = await withTimeout(cdp<Evaluation>(contents, 'Runtime.evaluate', params), EVAL_TIMEOUT_MS + EVAL_GRACE_MS)
    .catch((error: unknown) => {
      if (error instanceof CliForbiddenError || Date.now() - started < EVAL_TIMEOUT_MS) throw error
      return null
    })
  if (!evaluation) return { exception: EVAL_TIMED_OUT }
  const { result, exceptionDetails } = evaluation
  if (exceptionDetails) return { exception: (exceptionDetails.exception?.description ?? exceptionDetails.text).slice(0, MAX_PAGE_TEXT) }
  const value = result.value ?? null
  if (JSON.stringify(value).length > MAX_PAGE_TEXT) throw new Error(`Résultat de plus de ${MAX_PAGE_TEXT} caractères`)
  return { value }
}

// Une capture par onglet, remplacée à chaque appel ; tabId est un UUID créé par l'appli (onglet connu du projet).
// shortcut: les captures des commandes d'agent restent dans le profil après la fermeture de l'onglet ; celles des sélections sont nettoyées par pick.ts.
export async function writeCapture(captureDir: string, name: string, image: NativeImage) {
  if (image.isEmpty()) throw new Error('Capture vide')
  await mkdir(captureDir, { recursive: true, mode: CAPTURE_DIR_MODE })
  const path = join(captureDir, `${name}.png`)
  await writeFile(path, image.toPNG(), { mode: CAPTURE_FILE_MODE })
  return path
}

// Mêmes règles que pour l'utilisateur : serveurs locaux, plus les origines qu'il a ouvertes dans cet onglet.
async function open(tabs: BrowserTabs, { projectId, cwd }: AgentScope, url: string, tabId?: string) {
  const existing = tabId === undefined ? undefined : tabs.tab({ tabId, projectId })
  if (tabId !== undefined && !existing) throw new CliNotFoundError(`Onglet ${tabId} inconnu`)
  if (!isNavigationAllowed(url, existing?.openedOrigins ?? new Set())) throw new CliForbiddenError(`URL refusée : ${url}`)
  const tab = existing ?? tabs.create(projectId, cwd, url)
  const contents = tab.view.webContents
  const loaded = await contents.loadURL(url).then(() => true, () => false)
  return { tabId: tab.tabId, url: contents.getURL(), title: contents.getTitle(), loaded }
}

export async function runBrowserCommand({ tabs, captureDir }: AgentBrowser, scope: AgentScope, request: BrowserRequest): Promise<unknown> {
  if (request.command === 'browser.tabs') return tabs.list(scope.projectId)
  if (request.command === 'browser.open') return open(tabs, scope, request.url, request.tabId)
  const contents = tabs.tab({ tabId: request.tabId, projectId: scope.projectId })?.view.webContents
  if (!contents) throw new CliNotFoundError(`Onglet ${request.tabId} inconnu`)
  switch (request.command) {
    case 'browser.snapshot':
      return snapshot(contents)
    case 'browser.text':
      return pageText(contents)
    case 'browser.click':
      return click(contents, request.ref)
    case 'browser.type':
      return type(contents, request.ref, request.text)
    case 'browser.screenshot':
      return { path: await writeCapture(captureDir, request.tabId, await contents.capturePage()) }
    case 'browser.eval':
      return evaluate(contents, request.script)
  }
}
