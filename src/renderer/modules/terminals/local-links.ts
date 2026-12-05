import { lastLocalUrl } from '../../../shared/local-url'

// Dernier serveur local vu dans la sortie des terminaux, par chemin de worktree.
const links = new Map<string, string>()
const listeners = new Set<() => void>()

export const localLinks = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  get: (cwd: string | undefined) => (cwd === undefined ? undefined : links.get(cwd)),
  note(cwd: string, output: string) {
    const url = lastLocalUrl(output)
    if (!url || links.get(cwd) === url) return
    links.set(cwd, url)
    listeners.forEach((listener) => listener())
  },
  clear() {
    links.clear()
  },
}
