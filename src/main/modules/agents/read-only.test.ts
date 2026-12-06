import { mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runReadOnlyAgent } from './read-only'

const SHORT_TIMEOUT_MS = 300
const HANG_LIMIT_MS = 5_000

function script(directory: string, name: string, body: string): string {
  const path = join(directory, name)
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o700 })
  return path
}

// Un CLI qui ignore SIGTERM, avec un enfant qui garde la sortie ouverte : seul le délai du lanceur peut rendre la main.
it('rend la main au délai même si le CLI ignore SIGTERM, puis permet un nouvel essai', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-read-only-'))
  const stubborn = script(directory.path, 'stubborn', `trap '' TERM\nsleep 30 &\nsleep 30`)
  const quick = script(directory.path, 'quick', 'cat')
  const started = performance.now()
  await expect(runReadOnlyAgent('claude-code', stubborn, [], directory.path, 'prompt', SHORT_TIMEOUT_MS))
    .rejects.toThrow('L’agent en lecture seule a dépassé le délai imparti.')
  expect(performance.now() - started).toBeLessThan(HANG_LIMIT_MS)
  await expect(runReadOnlyAgent('claude-code', quick, [], directory.path, 'de nouveau', SHORT_TIMEOUT_MS))
    .resolves.toBe('de nouveau')
})

it('rejette avec le message habituel quand le CLI échoue avant le délai', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-read-only-'))
  const failing = script(directory.path, 'failing', 'exit 3')
  await expect(runReadOnlyAgent('codex', failing, [], directory.path, 'prompt'))
    .rejects.toThrow('Le lancement de l’agent en lecture seule a échoué.')
})

it('arrête un CLI dont la sortie dépasse la limite', async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'wu-read-only-'))
  const verbose = script(directory.path, 'verbose', 'head -c 2000000 /dev/zero')
  await expect(runReadOnlyAgent('claude-code', verbose, [], directory.path, 'prompt'))
    .rejects.toThrow('Le lancement de l’agent en lecture seule a échoué.')
})
