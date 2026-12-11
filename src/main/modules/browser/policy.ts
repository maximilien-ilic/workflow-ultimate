// Origines du navigateur intégré : les serveurs locaux, plus les origines ouvertes explicitement dans l'onglet.
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:'])
const SHORTCUT_KEY = /^[a-z0-9]$/i

export function isNavigationAllowed(raw: string, openedOrigins: ReadonlySet<string>): boolean {
  if (!URL.canParse(raw)) return false
  const url = new URL(raw)
  if (!WEB_PROTOCOLS.has(url.protocol) || url.username || url.password) return false
  return LOOPBACK_HOSTNAMES.has(url.hostname) || openedOrigins.has(url.origin)
}

// Raccourcis de l'appli pris à la page web : Échap et les combinaisons Ctrl+Maj (palette, vues, terminaux).
// shortcut: la page perd ses propres Ctrl+Maj (Ctrl+Maj+Z : utiliser Ctrl+Y), relayer seulement les raccourcis enregistrés si ça gêne.
export function relaysToApp(input: Pick<Electron.Input, 'key' | 'control' | 'shift'>): boolean {
  return input.key === 'Escape' || (input.control && input.shift && SHORTCUT_KEY.test(input.key))
}
