import { keybindingFromKey } from '../../../shared/keybindings'

// Origines du navigateur intégré : les serveurs locaux, plus les origines ouvertes explicitement dans l'onglet.
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:'])

export function isNavigationAllowed(raw: string, openedOrigins: ReadonlySet<string>): boolean {
  if (!URL.canParse(raw)) return false
  const url = new URL(raw)
  if (!WEB_PROTOCOLS.has(url.protocol) || url.username || url.password) return false
  return LOOPBACK_HOSTNAMES.has(url.hostname) || openedOrigins.has(url.origin)
}

export function relaysToApp(
  { key, code, control, alt, shift, meta }: Pick<Electron.Input, 'key' | 'code' | 'control' | 'alt' | 'shift' | 'meta'>,
  bindings: ReadonlySet<string>,
): boolean {
  if (key === 'Escape') return true
  const binding = keybindingFromKey({ key, code, ctrlKey: control, altKey: alt, shiftKey: shift, metaKey: meta })
  return binding !== null && bindings.has(binding)
}
