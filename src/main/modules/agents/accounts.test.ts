import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ipcRequestSchemas } from '../../../shared/ipc'

const handlers = vi.hoisted(() => new Map<string, (request: unknown) => unknown>())
vi.mock('electron', () => ({ app: { once: vi.fn() } }))
vi.mock('../shell/ipc', () => ({ handle: (channel: string, fn: (request: unknown) => unknown) => handlers.set(channel, fn) }))
const { accountEnv, registerAccountHandlers } = await import('./accounts')

type Accounts = Record<'claude-code' | 'codex', { id: string; name: string }[]>
let dir: string
const inUse = vi.fn<(id: string) => boolean>()
beforeEach(() => {
  inUse.mockReset().mockReturnValue(false)
  dir = mkdtempSync(join(tmpdir(), 'wu-accounts-'))
  vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'config'))
  vi.stubEnv('XDG_DATA_HOME', join(dir, 'data'))
  registerAccountHandlers(inUse)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})
const call = (channel: string, request: unknown) => handlers.get(channel)!(request) as Accounts
const accountsRoot = () => join(dir, 'data', 'workflow-ultimate', 'accounts')

it('déclare plusieurs comptes par agent, chacun avec son dossier de config dans le profil de l’appli', () => {
  expect(call('agents:accounts', {})).toEqual({ 'claude-code': [], codex: [] })
  call('agents:addAccount', { agent: 'claude-code', name: 'Perso' })
  call('agents:addAccount', { agent: 'claude-code', name: 'Pro' })
  const accounts = call('agents:addAccount', { agent: 'codex', name: 'Pro' })
  expect(accounts['claude-code'].map(({ name }) => name)).toEqual(['Perso', 'Pro'])
  const [perso] = accounts['claude-code']
  const [codex] = accounts.codex
  expect(accountEnv('claude-code', perso!.id)).toEqual({ CLAUDE_CONFIG_DIR: join(accountsRoot(), 'claude-code', perso!.id) })
  expect(accountEnv('codex', codex!.id)).toEqual({ CODEX_HOME: join(accountsRoot(), 'codex', codex!.id) })
  // Codex refuse un CODEX_HOME absent : le dossier existe dès le lancement.
  expect(existsSync(join(accountsRoot(), 'codex', codex!.id))).toBe(true)
})

it('refuse un compte inconnu, d’un autre agent ou supprimé, et efface son dossier', () => {
  const [account] = call('agents:addAccount', { agent: 'claude-code', name: 'Perso' })['claude-code']
  const directory = accountEnv('claude-code', account!.id).CLAUDE_CONFIG_DIR!
  expect(() => accountEnv('codex', account!.id)).toThrow(/compte/i)
  expect(call('agents:removeAccount', { agent: 'claude-code', id: account!.id })).toEqual({ 'claude-code': [], codex: [] })
  expect(existsSync(directory)).toBe(false)
  expect(() => accountEnv('claude-code', account!.id)).toThrow(/compte/i)
})

it('refuse de supprimer un compte qu’une session ouverte utilise', () => {
  const [account] = call('agents:addAccount', { agent: 'codex', name: 'Pro' }).codex
  const directory = accountEnv('codex', account!.id).CODEX_HOME!
  inUse.mockReturnValue(true)
  expect(() => call('agents:removeAccount', { agent: 'codex', id: account!.id })).toThrow(/session/)
  expect(inUse).toHaveBeenCalledWith(account!.id)
  expect(existsSync(directory)).toBe(true)
  expect(call('agents:accounts', {}).codex).toEqual([account])
})

it('valide le nom et l’identifiant d’un compte', () => {
  expect(ipcRequestSchemas['agents:addAccount'].safeParse({ agent: 'codex', name: ' ' }).success).toBe(false)
  expect(ipcRequestSchemas['agents:addAccount'].safeParse({ agent: 'gemini', name: 'Pro' }).success).toBe(false)
  expect(ipcRequestSchemas['agents:removeAccount'].safeParse({ agent: 'codex', id: '../..' }).success).toBe(false)
})
