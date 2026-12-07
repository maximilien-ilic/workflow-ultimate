// Le canal terminal:write borne chaque écriture (64 Kio) : une saisie plus longue (collage) est découpée
// en morceaux envoyés dans l'ordre, sans jamais séparer les deux moitiés d'un caractère hors BMP.
export function chunksForWrite(data: string, max = 60_000): string[] {
  const chunks: string[] = []
  for (let start = 0; start < data.length; ) {
    let end = Math.min(start + max, data.length)
    const last = data.charCodeAt(end - 1)
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end-- // demi-caractère : au morceau suivant
    chunks.push(data.slice(start, end))
    start = end
  }
  return chunks
}

// Envoie les morceaux d'une saisie dans l'ordre. Au premier refus, les morceaux restants sont abandonnés :
// la retenue du main a pu se terminer entre-temps et laisserait passer la suite d'un collage déjà refusé.
export async function writeChunks(
  data: string, write: (chunk: string) => Promise<unknown>, onRefused: (error: unknown) => void, max?: number,
): Promise<void> {
  for (const chunk of chunksForWrite(data, max)) {
    try {
      await write(chunk)
    } catch (error) {
      return onRefused(error)
    }
  }
}
