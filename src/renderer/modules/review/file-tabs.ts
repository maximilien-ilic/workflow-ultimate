// Onglets de fichiers de la revue : `current` vaut null quand l'onglet « Diff » est affiché.
export type FileTabs = { paths: string[]; current: string | null }

export function openTabs(state: FileTabs, requested: string[]): FileTabs {
  if (requested.length === 0) return state
  const added = requested.filter((path) => !state.paths.includes(path))
  return { paths: [...state.paths, ...new Set(added)], current: requested[0] ?? null }
}

export function closeTab(state: FileTabs, path: string): FileTabs {
  return { paths: state.paths.filter((other) => other !== path), current: state.current === path ? null : state.current }
}
