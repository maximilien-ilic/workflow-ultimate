import { describe, expect, it } from 'vitest'
import { isLoopbackOrigin, lastLocalUrl } from './local-url'

describe('origines loopback', () => {
  it.each(['http://localhost:5173', 'https://127.0.0.1:8443/x', 'http://[::1]:3000/a?b=1'])('accepte %s', (url) => {
    expect(isLoopbackOrigin(url)).toBe(true)
  })
  it.each(['http://localhost', 'http://localhost.evil.example:3000', 'http://evil.example:3000/localhost:3000',
    'http://127.0.0.2:3000', 'ftp://localhost:21', 'pas une url'])('refuse %s', (url) => {
    expect(isLoopbackOrigin(url)).toBe(false)
  })

  it.each([
    'http://dev@localhost:5173/',
    'http://:secret@localhost:5173/',
    'http://@localhost:5173/',
    'http://LOCALHOST:5173/',
    'http://%6cocalhost:5173/',
    'http://127.1:5173/',
    'http://2130706433:5173/',
    'http://[0:0:0:0:0:0:0:1]:5173/',
  ])('refuse une autorité non littérale ou avec identifiants (%s)', (url) => {
    expect(isLoopbackOrigin(url)).toBe(false)
  })
})

describe('lastLocalUrl', () => {
  it('garde la dernière URL locale, sans couleur ni ponctuation finale', () => {
    const out = '\x1b[32m➜\x1b[0m  Local:   \x1b[36mhttp://localhost:5173/\x1b[0m\r\nAPI http://127.0.0.1:8080/api.'
    expect(lastLocalUrl(out)).toBe('http://127.0.0.1:8080/api')
  })
  it('ignore les autres adresses', () => {
    expect(lastLocalUrl('https://github.com/x http://localhost/ http://example.com:3000')).toBeUndefined()
  })
})
