import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cliTargetSocketPath, profileSocketPath } from './profile-socket'
import { startAgentSocket } from './socket'

const { getPath, hasSwitch } = vi.hoisted(() => ({ getPath: vi.fn(), hasSwitch: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath, commandLine: { hasSwitch } } }))

let directory: string
let state: string
const servers: Server[] = []

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'wu-profile-socket-'))
  state = join(directory, 'state')
  vi.stubEnv('XDG_STATE_HOME', state)
  getPath.mockReset().mockReturnValue('/home/test/.config/workflow-ultimate')
  hasSwitch.mockReset().mockReturnValue(false)
})

afterEach(() => {
  servers.splice(0).forEach((server) => server.close())
  vi.restoreAllMocks()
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

async function socketAt(name: string): Promise<string> {
  const path = join(directory, name)
  const server = createServer()
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(path, resolve))
  return path
}

const cliName = 'workflow-ultimate-0123abcd-cli.sock'

it.each([cliName, 'agent-0123abcd-cli.sock'])('la CLI d’un agent vise le socket de son instance (%s)', async (name) => {
  const inherited = await socketAt(name)

  expect(await cliTargetSocketPath({ WU_CLI_SOCKET: inherited })).toBe(inherited)
})

it('un --user-data-dir explicite l’emporte sur le socket hérité', async () => {
  const inherited = await socketAt(cliName)
  hasSwitch.mockImplementation((name: string) => name === 'user-data-dir')

  expect(await cliTargetSocketPath({ WU_CLI_SOCKET: inherited })).toBe(await profileSocketPath('cli'))
})

it.each<{ reason: string; forge: () => Promise<string | undefined> }>([
  { reason: 'absent', forge: async () => undefined },
  { reason: 'relatif', forge: async () => relative(process.cwd(), await socketAt(cliName)) },
  { reason: 'au nom inconnu', forge: () => socketAt('autre.sock') },
  { reason: 'au nom du socket des hooks', forge: () => socketAt('workflow-ultimate-0123abcd.sock') },
  { reason: 'inexistant', forge: async () => join(directory, cliName) },
  { reason: 'qui n’est pas un socket', forge: async () => {
    const path = join(directory, cliName)
    writeFileSync(path, '')
    return path
  } },
  { reason: 'qui est un lien symbolique', forge: async () => {
    const path = join(directory, cliName)
    symlinkSync(await socketAt('cible.sock'), path)
    return path
  } },
  { reason: 'dans un dossier ouvert aux autres', forge: async () => {
    const path = await socketAt(cliName)
    chmodSync(directory, 0o755)
    return path
  } },
  { reason: 'd’un autre utilisateur', forge: async () => {
    const path = await socketAt(cliName)
    vi.spyOn(process, 'getuid').mockReturnValue(statSync(path).uid + 1)
    return path
  } },
  { reason: 'trop long pour un socket Unix', forge: async () => {
    const parent = join(directory, 'p'.repeat(100))
    mkdirSync(parent, { mode: 0o700 })
    const path = join(parent, cliName)
    renameSync(await socketAt('court.sock'), path)
    return path
  } },
])('la CLI ignore un socket hérité $reason', async ({ forge }) => {
  vi.stubEnv('XDG_RUNTIME_DIR', directory)
  const inherited = await forge()

  expect(await cliTargetSocketPath({ WU_CLI_SOCKET: inherited })).toBe(await profileSocketPath('cli'))
})
