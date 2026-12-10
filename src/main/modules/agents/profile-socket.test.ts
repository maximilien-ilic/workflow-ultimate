import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { profileSocketPath } from './profile-socket'
import { startAgentSocket } from './socket'

const { getPath } = vi.hoisted(() => ({ getPath: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath } }))

let directory: string
let state: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'wu-profile-socket-'))
  state = join(directory, 'state')
  vi.stubEnv('XDG_STATE_HOME', state)
  getPath.mockReset().mockReturnValue('/home/test/.config/workflow-ultimate')
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(directory, { recursive: true, force: true })
})

it.each([
  { reason: 'trop long avec le suffixe du profil', mode: 0o700, long: true },
  { reason: 'accessible aux autres utilisateurs', mode: 0o755, long: false },
])('utilise le dossier d’état si le dossier runtime est $reason', async ({ mode, long }) => {
  const maxUnixPathBytes = 107
  const runtimePrefixBytes = Buffer.byteLength(join(directory, 'r', 'workflow-ultimate.sock')) - 1
  const name = long ? 'r'.repeat(maxUnixPathBytes - runtimePrefixBytes) : 'run'
  const runtime = join(directory, name)
  mkdirSync(runtime)
  chmodSync(runtime, mode)
  vi.stubEnv('XDG_RUNTIME_DIR', runtime)
  const path = await profileSocketPath()
  expect(path).toMatch(/\/agent-[0-9a-f]{8}\.sock$/)
  expect(dirname(path)).toBe(join(state, 'workflow-ultimate'))

  const socket = await startAgentSocket({ path, sessionAgent: () => undefined, onEvent: () => {} })
  try {
    expect(statSync(path).mode & 0o777).toBe(0o600)
  } finally {
    await socket.close()
  }
  expect(() => statSync(path)).toThrow(/ENOENT/)
})

it('réserve un socket distinct pour chaque profil dans le dossier runtime privé', async () => {
  vi.stubEnv('XDG_RUNTIME_DIR', directory)
  const first = await profileSocketPath()
  getPath.mockReturnValue('/home/test/.config/workflow-ultimate-dev')
  const second = await profileSocketPath()

  expect(dirname(first)).toBe(directory)
  expect(dirname(second)).toBe(directory)
  expect(first).not.toBe(second)
})

it('réserve au même profil un socket CLI distinct du socket des agents', async () => {
  vi.stubEnv('XDG_RUNTIME_DIR', directory)
  const agents = await profileSocketPath()
  const cli = await profileSocketPath('cli')

  expect(dirname(cli)).toBe(directory)
  expect(cli).toBe(agents.replace(/\.sock$/, '-cli.sock'))
})
