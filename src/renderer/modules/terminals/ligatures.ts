// Séquences que les polices de code (JetBrains Mono, Fira Code…) dessinent en ligature. Les plus longues d'abord.
// shortcut: liste fixe, sans lire les tables de la police (l'addon @xterm/addon-ligatures exige Node dans le
// renderer, ce que le sandbox interdit) ; à revoir si une police a besoin d'autres séquences.
const SEQUENCES = [
  '<!--', '<=>', '<->', '===', '!==', '=/=', '<--', '-->', '<==', '==>', '...', '::=', ':::', '<<=', '>>=',
  '<|>', '|||', '=>', '->', '<-', '>=', '<=', '==', '!=', '<>', '::', '&&', '||', '++', '--', '//', '/*', '*/',
  '<<', '>>', '..', '|>', '<|', '??', '?.', '~>', '<~', '</', '/>',
]

// Plages [début, fin) à dessiner d'un seul tenant, au format de registerCharacterJoiner.
export function ligatureRanges(text: string): [number, number][] {
  const ranges: [number, number][] = []
  for (let start = 0; start < text.length;) {
    const sequence = SEQUENCES.find((candidate) => text.startsWith(candidate, start))
    if (!sequence) {
      start++
      continue
    }
    ranges.push([start, start + sequence.length])
    start += sequence.length
  }
  return ranges
}
