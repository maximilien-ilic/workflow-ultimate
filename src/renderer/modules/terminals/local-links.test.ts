import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localLinks } from './local-links'

beforeEach(() => localLinks.clear())

describe('dernier lien local par worktree', () => {
  it('garde le dernier lien de chaque worktree séparément', () => {
    localLinks.note('/a', 'Local: http://localhost:5173/')
    localLinks.note('/b', 'http://127.0.0.1:3000')
    localLinks.note('/a', 'http://localhost:5174/')
    expect(localLinks.get('/a')).toBe('http://localhost:5174/')
    expect(localLinks.get('/b')).toBe('http://127.0.0.1:3000')
    expect(localLinks.get('/c')).toBeUndefined()
  })

  it('ignore une sortie sans lien local et ne notifie que sur changement', () => {
    const listener = vi.fn()
    localLinks.subscribe(listener)
    localLinks.note('/a', 'https://github.com/x')
    localLinks.note('/a', 'http://localhost:5173/')
    localLinks.note('/a', 'http://localhost:5173/')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
