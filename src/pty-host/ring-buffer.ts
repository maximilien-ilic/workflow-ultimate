const MAX_BMP_CODE_POINT = 0xffff

// Garde les `capacity` derniers caractères de sortie d'un terminal, pour les rejouer à une reconnexion.
export class RingBuffer {
  private chunks: string[] = []
  private size = 0

  constructor(private readonly capacity: number) {}

  push(chunk: string): void {
    this.chunks.push(chunk)
    this.size += chunk.length
    while (this.size > this.capacity) {
      const first = this.chunks[0] ?? ''
      const excess = this.size - this.capacity
      if (first.length <= excess) {
        this.chunks.shift()
        this.size -= first.length
      } else {
        // La coupure peut tomber entre les deux unités UTF-16 d’un même caractère.
        const cutSurrogatePair = (first.codePointAt(excess - 1) ?? 0) > MAX_BMP_CODE_POINT
        const trim = cutSurrogatePair ? excess + 1 : excess
        this.chunks[0] = first.slice(trim)
        this.size -= trim
      }
    }
  }

  read(): string {
    return this.chunks.join('')
  }
}
