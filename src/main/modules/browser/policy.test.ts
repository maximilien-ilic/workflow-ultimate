import { describe, expect, it } from 'vitest'
import { isNavigationAllowed, relaysToApp } from './policy'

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

describe('raccourcis relayés à l’appli', () => {
  const bindings = new Set(['Ctrl+Shift+P', 'Ctrl+Shift+1', 'Ctrl+K'])

  it.each([
    [{ key: 'Escape', control: false, shift: false }, true],
    [{ key: 'P', control: true, shift: true }, true],
    [{ key: '1', control: true, shift: true }, true],
    [{ key: 'Shift', control: true, shift: true }, false],
    [{ key: 'c', control: true, shift: false }, false],
    [{ key: 'P', control: false, shift: true }, false],
  ])('%o → %s', (input, relayed) => {
    expect(relaysToApp({ code: '', alt: false, meta: false, ...input }, bindings)).toBe(relayed)
  })

  it('relaie seulement les combinaisons attribuées, avec leurs modificateurs exacts', () => {
    const input = { key: 'k', code: 'KeyK', control: true, shift: false, alt: false, meta: false }
    expect(relaysToApp(input, bindings)).toBe(true)
    expect(relaysToApp({ ...input, shift: true }, bindings)).toBe(false)
    expect(relaysToApp({ ...input, alt: true }, bindings)).toBe(false)
    expect(relaysToApp({ ...input, key: '!', code: 'Digit1', shift: true }, bindings)).toBe(true)
  })
})
