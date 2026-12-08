const RESUMED = ' (reprise)'

// Titre d'une session reprise : le suffixe distingue la reprise de l'ancienne session, sans s'empiler.
export const resumedTitle = (title: string): string => (title.endsWith(RESUMED) ? title : title + RESUMED)
