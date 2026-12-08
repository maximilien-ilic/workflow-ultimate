import { useCallback, useEffect, useRef, useState } from 'react'
import type { PickResult } from '../../../shared/ipc'
import { registerCommand } from '../palette/commands'

// Un dossier qui n'est pas un dépôt : l'appli propose d'y initialiser Git au lieu d'une erreur.
export type InitOffer = { path: string; repoRoot: string | null }

// Un chemin déjà proposé n'est pas ajouté une seconde fois : le dialogue, indexé par chemin, ne se rouvrirait pas.
export function mergeOffers(current: InitOffer[], found: InitOffer[]): InitOffer[] {
  const queue = [...current]
  for (const offer of found) if (!queue.some(({ path }) => path === offer.path)) queue.push(offer)
  return queue
}

export const projectPickActions = [
  { mode: 'repo', id: 'projects.add', title: 'Ajouter un dépôt…', keybinding: 'Ctrl+Alt+Shift+I' },
  { mode: 'scan', id: 'projects.scan', title: 'Scanner un dossier…', keybinding: 'Ctrl+Alt+Shift+F' },
] as const

export function useProjectPicker(refresh: () => Promise<void>) {
  const [pending, setPending] = useState(false)
  const [messages, setMessages] = useState<string[]>([])
  const [source, setSource] = useState<'sidebar' | 'atelier'>('sidebar')
  const [offers, setOffers] = useState<InitOffer[]>([])
  const [newOpen, setNewOpen] = useState(false)

  // Garde en messages les refus qui n'ont pas de remède ; les dossiers sans dépôt deviennent des propositions.
  const offerInit = useCallback(async (rejected: PickResult['rejected']): Promise<string[]> => {
    const kept: string[] = []
    const found: InitOffer[] = []
    for (const { path, reason } of rejected) {
      const inspection = await window.wu.invoke('projects:inspectFolder', { path }).catch(() => null)
      if (inspection?.kind === 'plain' || inspection?.kind === 'inside') found.push({ path, repoRoot: inspection.repoRoot })
      else kept.push(`${path} : ${reason}`)
    }
    setOffers((current) => mergeOffers(current, found))
    return kept
  }, [])

  const picking = useRef(false)
  const pick = useCallback(async (mode: 'repo' | 'scan', origin: 'sidebar' | 'atelier') => {
    if (picking.current) return
    picking.current = true
    setSource(origin)
    setMessages([])
    setPending(true)
    try {
      const result = await window.wu.invoke('projects:pick', { mode })
      setMessages(await offerInit(result.rejected))
      await refresh()
    } catch (cause) {
      setMessages([String(cause)])
    } finally {
      picking.current = false
      setPending(false)
    }
  }, [refresh, offerInit])

  useEffect(() => {
    const unregister = projectPickActions.map((action) => registerCommand({
      ...action,
      run: () => void pick(action.mode, 'atelier'),
    }))
    return () => unregister.forEach((remove) => remove())
  }, [pick])

  useEffect(
    () => registerCommand({ id: 'projects.new', title: 'Nouveau projet…', run: () => setNewOpen(true) }),
    [],
  )

  return {
    pending, source, messages, pick, offerInit,
    offer: offers[0],
    dismissOffer: () => setOffers((current) => current.slice(1)),
    newOpen,
    setNewOpen,
  }
}
