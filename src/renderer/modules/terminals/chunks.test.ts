import { describe, expect, it, vi } from 'vitest'
import { chunksForWrite, writeChunks } from './chunks'

describe('chunksForWrite', () => {
  it('laisse passer une saisie courte telle quelle', () => {
    expect(chunksForWrite('ls\r', 10)).toEqual(['ls\r'])
  })
  it('découpe un collage long en morceaux bornés, dans l’ordre', () => {
    const data = 'a'.repeat(25)
    const chunks = chunksForWrite(data, 10)
    expect(chunks.map((c) => c.length)).toEqual([10, 10, 5])
    expect(chunks.join('')).toBe(data)
  })
  it('ne coupe jamais un caractère hors BMP (paire de substitution) en deux', () => {
    const data = 'abcdefghi😀xyz' // l'emoji occupe les positions 9 et 10
    const chunks = chunksForWrite(data, 10)
    expect(chunks.join('')).toBe(data)
    expect(chunks.every((c) => !/[\uD800-\uDBFF]$/.test(c) && !/^[\uDC00-\uDFFF]/.test(c))).toBe(true)
  })
})

describe('writeChunks', () => {
  it('abandonne les morceaux restants dès le premier refus, même si la retenue est relâchée entre-temps', async () => {
    let releaseCapture!: () => void
    const captureEnded = new Promise<void>((resolve) => { releaseCapture = resolve })
    const written: string[] = []
    const write = vi.fn(async (chunk: string) => {
      if (written.length === 1) {
        // Le refus n'arrive qu'une fois la capture terminée : un morceau suivant passerait alors sans retenue.
        await captureEnded
        throw new Error('Saisie refusée')
      }
      written.push(chunk)
    })
    const onRefused = vi.fn()
    const done = writeChunks('a'.repeat(25), write, onRefused, 10)
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2))
    releaseCapture()
    await done
    expect(write).toHaveBeenCalledTimes(2)
    expect(written).toEqual(['a'.repeat(10)])
    expect(onRefused).toHaveBeenCalledExactlyOnceWith(new Error('Saisie refusée'))
  })
  it('envoie tous les morceaux dans l’ordre sans refus', async () => {
    const written: string[] = []
    await writeChunks('a'.repeat(25), async (chunk) => { written.push(chunk) }, vi.fn(), 10)
    expect(written.map((c) => c.length)).toEqual([10, 10, 5])
  })
})
