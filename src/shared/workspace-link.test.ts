import { describe, expect, it } from 'vitest'
import { linkLabel, parseGithubLink } from './workspace-link'

describe('parseGithubLink', () => {
  it.each([
    ['https://github.com/o/r/pull/12', 'https://github.com/o/r/pull/12'],
    ['  https://github.com/o/r.js/issues/3/  ', 'https://github.com/o/r.js/issues/3'],
    ['https://GitHub.com/o/r/pull/12/files?w=1#diff', 'https://github.com/o/r/pull/12'],
  ])('ramène %j à sa forme canonique', (input, url) => {
    expect(parseGithubLink(input)).toBe(url)
  })

  it.each([
    'http://github.com/o/r/pull/1',
    'https://gitlab.com/o/r/pull/1',
    'https://github.com.evil.example/o/r/pull/1',
    'https://evil.example/https://github.com/o/r/pull/1',
    'https://user@github.com/o/r/pull/1',
    'https://github.com:8443/o/r/pull/1',
    'https://github.com/o/r',
    'https://github.com/o/r/pull/0',
    'https://github.com/o/r/pull/1abc',
    '#12',
    '',
  ])('refuse %j', (input) => {
    expect(parseGithubLink(input)).toBeNull()
  })

  it('résume un lien en dépôt#numéro', () => {
    expect(linkLabel('https://github.com/o/r/issues/7')).toBe('o/r#7')
  })
})
