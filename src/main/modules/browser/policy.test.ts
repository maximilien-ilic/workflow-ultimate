import { describe, expect, it } from 'vitest'
import { isNavigationAllowed } from './policy'

const none = new Set<string>()

describe('navigation du navigateur intégré', () => {
  it.each(['http://localhost:5173/', 'https://127.0.0.1/app', 'http://[::1]:8080/x', 'http://localhost/'])(
    'accepte le serveur local %s', (url) => {
      expect(isNavigationAllowed(url, none)).toBe(true)
    })

  it('accepte une origine ouverte explicitement, pas une autre', () => {
    const opened = new Set(['https://example.com'])
    expect(isNavigationAllowed('https://example.com/docs', opened)).toBe(true)
    expect(isNavigationAllowed('http://example.com/docs', opened)).toBe(false)
    expect(isNavigationAllowed('https://evil.example.com/', opened)).toBe(false)
  })

  it.each([
    'https://example.com/',
    'http://localhost.evil.test/',
    'http://user:secret@localhost:3000/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<p>x</p>',
    'pas une url',
  ])('refuse %s', (url) => {
    expect(isNavigationAllowed(url, none)).toBe(false)
  })
})
