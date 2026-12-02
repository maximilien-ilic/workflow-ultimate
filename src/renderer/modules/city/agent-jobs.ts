import type { Species } from './placement'

// Métier et trait d'icône (viewBox 24) de chaque espèce.
export const jobs: Record<Species, { name: string; path: string }> = {
  renard: { name: 'Bâtisseur', path: 'M14 4l6 6-3 3-6-6zM12 9l-8 8 3 3 8-8' },
  héron: { name: 'Relecteur', path: 'M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14' },
  loutre: { name: 'Livreuse', path: 'M12 7v14M5 13c0 5 3 8 7 8s7-3 7-8M8 10h8M12 3.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z' },
  ours: { name: 'Forgeron', path: 'M4 9h11l5-2v3l-4 3v2h2v3H7v-3h2v-2C6 13 4 12 4 9z' },
  hibou: { name: 'Testeur', path: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.500 15h9' },
}
