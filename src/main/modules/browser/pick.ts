import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import type { WebContents } from 'electron'
import type { PickedElement } from '../../../shared/ipc'
import { handle } from '../shell/ipc'
import { cdp, writeCapture } from './agent'
import type { BrowserTabs } from './views'

// Sélection d'un élément par l'utilisateur : l'inspecteur de Chromium (domaine Overlay) surligne et rend le nœud
// cliqué. Rien n'est injecté dans la page ; sa description tient en un appel, sans script persistant.
const MAX_ELEMENT_TEXT = 2_000
const MAX_SELECTOR = 1_000
const MAX_CAPTURE_SIDE = 2_000
const HIGHLIGHT = { showInfo: true, contentColor: { r: 111, g: 168, b: 220, a: 0.4 } }

// shortcut: dans un shadow DOM, le sélecteur part de la racine d'ombre, et un iframe d'une autre origine ne se
// sélectionne que d'un bloc ; la ref reste exacte. À étendre si ces cas gênent.
const DESCRIBE_ELEMENT = `function (maxText, maxSelector) {
  const element = this.nodeType === 1 ? this : this.parentElement
  const parts = []
  for (let node = element; node; node = node.parentElement) {
    if (node.id) {
      parts.unshift('#' + CSS.escape(node.id))
      break
    }
    let index = 1
    for (let before = node.previousElementSibling; before; before = before.previousElementSibling)
      if (before.localName === node.localName) index += 1
    parts.unshift(CSS.escape(node.localName) + ':nth-of-type(' + index + ')')
  }
  const text = String(element.innerText ?? element.textContent ?? '')
  return { selector: parts.join(' > ').slice(0, maxSelector), text: text.slice(0, maxText) }
}`

// Élément focalisable suivant (ou précédent) celui-ci, en bouclant ; `this` est le corps de page au départ.
const NEXT_ELEMENT = `function (step, selector) {
  const all = [...document.querySelectorAll(selector)].filter((node) => node.getClientRects().length > 0)
  const at = all.indexOf(this)
  const next = all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length] ?? this
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return next
}`
const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'

// Nœud cliqué, ou null si la sélection est annulée, la page change ou le débogueur est détaché (onglet fermé).
// shortcut: un clic d'agent (browser click) pendant la sélection est pris pour celui de l'utilisateur, qui peut
// annuler la note ; à bloquer si le cas se présente.
function pickedNode(contents: WebContents, signal: AbortSignal): Promise<number | null> {
  return new Promise((resolve) => {
    const done = (ref: number | null) => {
      contents.debugger.off('message', onMessage).off('detach', cancel)
      contents.off('did-navigate', cancel)
      signal.removeEventListener('abort', cancel)
      resolve(ref)
    }
    const cancel = () => done(null)
    const onMessage = (_event: unknown, method: string, params: { backendNodeId?: number }) => {
      if (method === 'Overlay.inspectNodeRequested') done(params.backendNodeId ?? null)
      if (method === 'Overlay.inspectModeCanceled') done(null)
    }
    contents.debugger.on('message', onMessage).on('detach', cancel)
    contents.on('did-navigate', cancel)
    signal.addEventListener('abort', cancel)
    if (signal.aborted) cancel()
  })
}

// Partie de la bordure de l'élément visible dans la page, en pixels de la fenêtre (CDP répond en pixels CSS).
// Bornée à la page : un élément géant ne doit pas faire allouer une image à sa taille.
async function elementRect(contents: WebContents, ref: number) {
  const { model } = await cdp<{ model: { border: number[] } }>(contents, 'DOM.getBoxModel', { backendNodeId: ref })
  const { cssVisualViewport: viewport } = await cdp<{ cssVisualViewport: { clientWidth: number; clientHeight: number } }>(
    contents, 'Page.getLayoutMetrics')
  const zoom = contents.getZoomFactor()
  const visible = (values: number[], size: number) => {
    const start = Math.floor(Math.max(0, Math.min(...values)) * zoom)
    return { start, length: Math.ceil(Math.min(size, Math.max(...values)) * zoom) - start }
  }
  const x = visible(model.border.filter((_value, index) => index % 2 === 0), viewport.clientWidth)
  const y = visible(model.border.filter((_value, index) => index % 2 === 1), viewport.clientHeight)
  // Un rectangle vide ferait capturer toute la vue.
  if (x.length <= 0 || y.length <= 0) throw new Error('Élément sans surface visible')
  return { x: x.start, y: y.start, width: x.length, height: y.length }
}

// Une fenêtre peut dépasser le plafond (écran 4K) : la capture est alors réduite.
async function captureElement(contents: WebContents, ref: number) {
  const image = await contents.capturePage(await elementRect(contents, ref))
  const { width, height } = image.getSize()
  const scale = MAX_CAPTURE_SIDE / Math.max(width, height)
  return scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale) }) : image
}

// Surligne l'élément qui suit `current` dans l'ordre du document et rend son nœud.
async function stepElement(contents: WebContents, current: number | undefined, step: number) {
  const { objectId } = current === undefined
    ? (await cdp<{ result: { objectId: string } }>(contents, 'Runtime.evaluate', { expression: 'document.body' })).result
    : (await cdp<{ object: { objectId: string } }>(contents, 'DOM.resolveNode', { backendNodeId: current })).object
  const { result } = await cdp<{ result: { objectId: string } }>(contents, 'Runtime.callFunctionOn', {
    objectId, functionDeclaration: NEXT_ELEMENT, arguments: [{ value: step }, { value: FOCUSABLE }],
  })
  const { node } = await cdp<{ node: { backendNodeId: number } }>(contents, 'DOM.describeNode', { objectId: result.objectId })
  await cdp(contents, 'Runtime.releaseObject', { objectId })
  await cdp(contents, 'Runtime.releaseObject', { objectId: result.objectId })
  await cdp(contents, 'Overlay.highlightNode', { highlightConfig: HIGHLIGHT, backendNodeId: node.backendNodeId })
  return node.backendNodeId
}

async function describe(contents: WebContents, captureDir: string, ref: number): Promise<PickedElement> {
  const { object } = await cdp<{ object: { objectId: string } }>(contents, 'DOM.resolveNode', { backendNodeId: ref })
  const { result } = await cdp<{ result: { value: { selector: string; text: string } } }>(contents, 'Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: DESCRIBE_ELEMENT,
    arguments: [{ value: MAX_ELEMENT_TEXT }, { value: MAX_SELECTOR }],
    returnByValue: true,
  })
  await cdp(contents, 'Runtime.releaseObject', { objectId: object.objectId })
  const image = await captureElement(contents, ref)
  // Un fichier par sélection : une note encore en file ne doit pas pointer sur la capture suivante.
  const capture = await writeCapture(captureDir, randomUUID(), image)
  return { ref, url: contents.getURL(), ...result.value, capture }
}

async function pickElement(contents: WebContents, captureDir: string, controller: AbortController, isCurrent: () => boolean) {
  const { signal } = controller
  let ref: number | null | undefined
  try {
    await cdp(contents, 'DOM.enable')
    if (!isCurrent()) return null
    await cdp(contents, 'Overlay.enable')
    if (!isCurrent()) return null
    const picked = pickedNode(contents, signal)
    await cdp(contents, 'Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig: HIGHLIGHT })
    ref = await picked
  } finally {
    controller.abort()
    // La sélection courante retire le surlignage, même si une sélection remplacée avait armé l'inspecteur.
    if (isCurrent() && !contents.isDestroyed() && contents.debugger.isAttached()) {
      await cdp(contents, 'Overlay.disable').catch((error: unknown) => {
        // Si l'armement a échoué, conserver son erreur.
        if (ref !== undefined) throw error
      })
    }
  }
  return ref === null || !isCurrent() ? null : describe(contents, captureDir, ref)
}

// `focusApp` : le clic de sélection a donné le clavier à la page, la note se saisit dans l'appli.
// Rend `keepSent`, à appeler avec le corps d'une note acceptée par la file (sa capture est alors conservée),
// et `discardAll`, à la sortie de l'appli (les brouillons restants sont supprimés).
export function registerElementPick(tabs: BrowserTabs, captureDir: string, focusApp: () => void) {
  const picking = new Map<string, AbortController>()
  // Élément surligné au clavier, par onglet en cours de sélection.
  const highlighted = new Map<string, number>()
  // Une capture par onglet qu'aucune note envoyée ne référence encore.
  const drafts = new Map<string, string>()
  const discard = (tabId: string) => {
    const path = drafts.get(tabId)
    drafts.delete(tabId)
    if (path) void rm(path, { force: true })
  }
  tabs.onClose?.(discard)

  handle('browser:pick', async (ref) => {
    const contents = tabs.tab(ref)?.view.webContents
    if (!contents) return null
    picking.get(ref.tabId)?.abort()
    const controller = new AbortController()
    picking.set(ref.tabId, controller)
    try {
      const element = await pickElement(contents, captureDir, controller, () => picking.get(ref.tabId) === controller)
      if (element) {
        discard(ref.tabId)
        drafts.set(ref.tabId, element.capture)
        focusApp()
      }
      return element
    } finally {
      if (picking.get(ref.tabId) === controller) {
        picking.delete(ref.tabId)
        highlighted.delete(ref.tabId)
      }
    }
  })

  // Clavier : Tab / flèches surlignent l'élément suivant ou précédent, Entrée le valide comme le ferait un clic.
  // Les pas s'enchaînent un à un : des touches rapprochées partiraient sinon du même élément.
  let stepping: Promise<unknown> = Promise.resolve()
  handle('browser:pickStep', ({ step, ...ref }) => {
    const move = async () => {
      const contents = tabs.tab(ref)?.view.webContents
      if (!contents || !picking.has(ref.tabId)) return null
      // Un pas raté ne doit pas laisser Entrée valider un nœud périmé.
      try {
        highlighted.set(ref.tabId, await stepElement(contents, highlighted.get(ref.tabId), step))
      } catch (error) {
        highlighted.delete(ref.tabId)
        throw error
      }
      return null
    }
    const result = stepping.then(move)
    stepping = result.catch(() => undefined)
    return result
  })
  handle('browser:pickConfirm', (ref) => stepping.then(() => {
    const contents = tabs.tab(ref)?.view.webContents
    const backendNodeId = highlighted.get(ref.tabId)
    if (contents && backendNodeId !== undefined && picking.has(ref.tabId))
      contents.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId })
    return null
  }))
  handle('browser:cancelPick', (ref) => {
    if (tabs.tab(ref)) picking.get(ref.tabId)?.abort()
    return null
  })
  handle('browser:discardPick', (ref) => {
    if (tabs.tab(ref)) discard(ref.tabId)
    return null
  })

  return {
    keepSent(body: string) {
      for (const [tabId, path] of drafts) if (body.includes(path)) drafts.delete(tabId)
    },
    discardAll() {
      for (const path of drafts.values()) rmSync(path, { force: true })
      drafts.clear()
    },
  }
}
