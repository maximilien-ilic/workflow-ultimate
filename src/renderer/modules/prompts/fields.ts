export type Field = { start: number; end: number; label: string }

export function templateFields(text: string, names?: string[]): Field[] {
  return Array.from(text.matchAll(/\[[^\]\n]+\]/g))
    .filter(match => !names || names.includes(match[0]))
    .map(match => ({ start: match.index, end: match.index + match[0].length, label: match[0] }))
}

export function missingField(text: string, fields: Field[], from: number): [number, number] | null {
  const field = fields.find(({ start, end, label }) => start >= from &&
    (!text.slice(start, end).trim() || text.slice(start, end) === label))
  return field ? [field.start, field.end] : null
}

// Le curseur après la frappe délimite le suffixe intact, même avec deux champs identiques.
export function editFields(fields: Field[], prev: string, next: string, cursor: number): Field[] {
  const delta = next.length - prev.length
  const oldEnd = cursor - delta
  let start = 0
  while (start < Math.min(cursor, oldEnd) && prev[start] === next[start]) start++
  return fields.map(field => {
    if (field.end < start) return field
    if (field.start > oldEnd || (field.start === oldEnd && start < oldEnd)) {
      return { ...field, start: field.start + delta, end: field.end + delta }
    }
    return { ...field, start: Math.min(field.start, start), end: Math.max(cursor, field.end + delta) }
  })
}

export function structure(text: string) {
  return `Objectif : ${text.trim() || '[résultat voulu]'}\n\nContexte : [contexte]\nContraintes : plus petit changement, aucune dépendance\nVérification : [commande ou comportement à constater]`
}
