// Liens d'un workspace vers des PR ou des issues (#703). GitHub seulement pour l'instant.
export const MAX_LINK_URL_LENGTH = 2048
export const LINK_URL_ERROR = 'URL attendue : https://github.com/<dépôt>/pull/<n> ou /issues/<n>'
const LINK_PATH = /^\/([\w-]+)\/([\w.-]+)\/(pull|issues)\/([1-9]\d*)(?:\/.*)?$/

// Forme canonique (sans onglet, requête ni ancre), ou null si ce n'est pas une PR ou une issue GitHub.
export function parseGithubLink(input: string): string | null {
  if (input.length > MAX_LINK_URL_LENGTH) return null
  const url = URL.parse(input.trim())
  if (!url || url.protocol !== 'https:' || url.host !== 'github.com' || url.username || url.password) return null
  const match = LINK_PATH.exec(url.pathname)
  if (!match) return null
  const [, owner, repo, kind, number] = match
  return `https://github.com/${owner}/${repo}/${kind}/${number}`
}

export const linkLabel = (url: string) => url.replace(/^https:\/\/github\.com\/(.+)\/(?:pull|issues)\/(\d+)$/, '$1#$2')
