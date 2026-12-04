import { BrowserWindow, dialog, shell } from 'electron'
import { isLoopbackOrigin } from '../../../shared/local-url'
import { handle } from './ipc'

// Liens cliqués (Ctrl+clic) dans un terminal. Le texte d'un terminal est arbitraire : refus par défaut.
// L'ouverture directe exige une URL sans identifiants, vers une origine autorisée ou un serveur local.
// Le schéma IPC n'accepte que http(s), et `handle` vérifie le frame appelant.
export function registerExternalLinks(trustedOrigins: readonly string[]): void {
  handle('shell:openUrl', async ({ url }, event) => {
    const { origin, username, password } = new URL(url)
    const opensDirectly = !username && !password && (trustedOrigins.includes(origin) || isLoopbackOrigin(url))
    if (!opensDirectly) {
      const parent = BrowserWindow.fromWebContents(event.sender)
      const options = {
        type: 'question' as const,
        message: 'Ouvrir ce lien dans le navigateur ?',
        detail: url,
        buttons: ['Ouvrir', 'Annuler'],
        defaultId: 1,
        cancelId: 1,
      }
      const { response } = parent
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options)
      if (response !== 0) return null
    }
    await shell.openExternal(url)
    return null
  })
}
