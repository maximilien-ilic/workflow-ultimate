// Origines loopback d'un serveur de dev : http(s) sur localhost, 127.0.0.1 ou [::1], avec un port explicite.
const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])
const HTTP_HOST_WITH_PORT = /^https?:\/\/([^/?#]+):[0-9]+(?=[/?#]|$)/i
// eslint-disable-next-line no-control-regex
const LOCAL_URL_PATTERN = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}[^\s"'<>\x1b]*/g
// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

export function isLoopbackOrigin(url: string): boolean {
  // URL normalise les hôtes. L'exception locale exige l'écriture exacte dans l'autorité d'origine.
  const rawHost = HTTP_HOST_WITH_PORT.exec(url)?.[1]
  if (!rawHost || !LOOPBACK_HOSTNAMES.has(rawHost)) return false
  try {
    const { hostname, port } = new URL(url)
    return hostname === rawHost && port !== ''
  } catch {
    return false
  }
}

// Dernière URL locale d'un morceau de sortie de terminal.
// shortcut: une URL coupée entre deux morceaux de sortie n'est pas reconnue, à corriger si le cas se présente.
export function lastLocalUrl(output: string): string | undefined {
  const found = output.replace(ANSI_PATTERN, '').match(LOCAL_URL_PATTERN)
  return found?.map((url) => url.replace(/[.,;:)\]]+$/, '')).findLast(isLoopbackOrigin)
}
