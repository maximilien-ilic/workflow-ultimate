import { app, BrowserWindow } from 'electron'
import windowIconPath from '../../../../build/icons/32x32.png?asset'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const RENDERER_RECOVERY_INTERVAL_MS = 30_000
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

// L'URL du serveur Vite n'est acceptée que hors build packagé et seulement en http local :
// une variable héritée ne doit jamais pouvoir charger une page distante avec notre preload.
export function devRendererUrl(env: NodeJS.ProcessEnv, isPackaged: boolean): string | undefined {
  const raw = env['ELECTRON_RENDERER_URL']
  if (isPackaged || !raw || !URL.canParse(raw)) return undefined
  const url = new URL(raw)
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname) ? url.href : undefined
}

export function rendererUrl(): string {
  return (
    devRendererUrl(process.env, app.isPackaged) ?? pathToFileURL(join(__dirname, '../renderer/index.html')).href
  )
}

function restrictRendererPermissions(session: Electron.Session, renderer: string): void {
  const rendererDocument = renderer.split('#', 1)[0]
  // Seuls le terminal et le diagnostic utilisent une permission Chromium : le presse-papiers.
  const allowsClipboard = (
    permission: string,
    { isMainFrame, requestingUrl }: { isMainFrame: boolean; requestingUrl?: string },
  ) =>
    (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write') &&
    isMainFrame &&
    requestingUrl?.split('#', 1)[0] === rendererDocument

  session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    contents !== null && allowsClipboard(permission, details),
  )
  session.setPermissionRequestHandler((_contents, permission, reply, details) =>
    reply(allowsClipboard(permission, details)),
  )
}

export function createRendererWindow(options: Electron.BrowserWindowConstructorOptions, fragment = ''): BrowserWindow {
  const url = new URL(rendererUrl())
  url.hash = fragment
  const win = new BrowserWindow({
    icon: windowIconPath,
    ...options,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  restrictRendererPermissions(win.webContents.session, url.href)

  // Toute nouvelle fenêtre est refusée ; les liens des terminaux passent par shell:openUrl (http/https)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const withoutHash = (u: string) => u.split('#')[0]
  const stayOnRenderer = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
    // La fenêtre charge une seule page, sans sous-frame.
    if (!event.isMainFrame || withoutHash(event.url) !== withoutHash(url.href)) event.preventDefault()
  }
  win.webContents.on('will-frame-navigate', stayOnRenderer)
  win.webContents.on('will-navigate', stayOnRenderer)
  win.webContents.on('will-redirect', stayOnRenderer)

  void win.loadURL(url.href)
  return win
}

export function createMainWindow(): BrowserWindow {
  const window = createRendererWindow({ width: 1280, height: 800, title: 'Workflow Ultimate' })
  const contents = window.webContents
  let lastRecovery = -Infinity
  contents.on('render-process-gone', (_event, { reason }) => {
    if ((reason !== 'crashed' && reason !== 'killed') || contents.isDestroyed()) return
    const now = performance.now()
    if (now - lastRecovery < RENDERER_RECOVERY_INTERVAL_MS) {
      console.error(`Le renderer principal s'est de nouveau arrêté après sa recharge (${reason}).`)
      return
    }
    lastRecovery = now
    contents.reload()
  })
  return window
}
