export const maxProposalBytes = 8192
export const noteTypes = ['index', 'décision', 'piège', 'commande', 'session'] as const
export type MemoryNote = {
  id: string
  title: string
  type: string
  body: string
  links: string[]
  warnings: string[]
}
export type MemoryConfig = { vault: string; enabled: boolean; budget: number }
export type MemoryView = {
  notes: MemoryNote[]
  inbox: MemoryNote[]
  directory: string
  baseline: number
  attached: number
}
