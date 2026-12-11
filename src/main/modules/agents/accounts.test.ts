import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
const READ_ONLY = 0o500
const PRIVATE_MODE = 0o700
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

it('garde le compte et son dossier intact quand l’écriture des réglages échoue', () => {
  const [account] = call('agents:addAccount', { agent: 'codex', name: 'Pro' }).codex
  const directory = accountEnv('codex', account!.id).CODEX_HOME!
  writeFileSync(join(directory, 'auth.json'), 'connexion')
  const configDirectory = join(dir, 'config', 'workflow-ultimate')
  chmodSync(configDirectory, READ_ONLY)
  try {
    expect(() => call('agents:removeAccount', { agent: 'codex', id: account!.id })).toThrow()
  } finally {
    chmodSync(configDirectory, PRIVATE_MODE)
  }
  expect(readFileSync(join(directory, 'auth.json'), 'utf8')).toBe('connexion')
  expect(call('agents:accounts', {}).codex).toEqual([account])
})

it('retire le compte et nomme son dossier quand son effacement échoue', () => {
  const [account] = call('agents:addAccount', { agent: 'codex', name: 'Pro' }).codex
  const directory = accountEnv('codex', account!.id).CODEX_HOME!
  const locked = join(directory, 'verrouille')
  mkdirSync(locked)
  writeFileSync(join(locked, 'auth.json'), 'connexion')
  chmodSync(locked, READ_ONLY)
  try {
    expect(() => call('agents:removeAccount', { agent: 'codex', id: account!.id }))
      .toThrow(`Compte retiré, mais son dossier ${directory} n’a pas pu être effacé : supprimez-le à la main.`)
  } finally {
    chmodSync(locked, PRIVATE_MODE)
  }
  expect(call('agents:accounts', {}).codex).toEqual([])
  expect(existsSync(join(locked, 'auth.json'))).toBe(true)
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

describe('suppression bornée au dossier du compte', () => {
  const unknown = '019a0000-0000-7000-8000-000000000001'
  const remove = (agent: string, id: string) => () => call('agents:removeAccount', { agent, id })

  it('refuse un id absent de la liste de cet agent, sans rien effacer', () => {
    const [account] = call('agents:addAccount', { agent: 'claude-code', name: 'Pro' })['claude-code']
    const claude = accountEnv('claude-code', account!.id).CLAUDE_CONFIG_DIR!
    const orphan = join(accountsRoot(), 'codex', unknown)
    mkdirSync(orphan, { recursive: true })
    expect(remove('codex', unknown)).toThrow(/compte/i)
    // L'id d'un compte de Claude Code ne vaut pas pour Codex.
    expect(remove('codex', account!.id)).toThrow(/compte/i)
    expect(existsSync(orphan)).toBe(true)
    expect(existsSync(claude)).toBe(true)
    expect(call('agents:accounts', {})['claude-code']).toEqual([account])
  })

  it('refuse un id qui n’est pas un uuid, même s’il vise un dossier voisin', () => {
    const [account] = call('agents:addAccount', { agent: 'claude-code', name: 'Pro' })['claude-code']
    const claude = accountEnv('claude-code', account!.id).CLAUDE_CONFIG_DIR!
    expect(remove('codex', '../claude-code')).toThrow()
    expect(existsSync(claude)).toBe(true)
  })

  it('n’efface jamais un dossier tiers quand le dossier de l’agent est un lien symbolique', () => {
    const [account] = call('agents:addAccount', { agent: 'codex', name: 'Pro' }).codex
    const outside = join(dir, 'tiers')
    mkdirSync(join(outside, account!.id), { recursive: true })
    writeFileSync(join(outside, account!.id, 'precieux'), 'x')
    mkdirSync(accountsRoot(), { recursive: true })
    symlinkSync(outside, join(accountsRoot(), 'codex'))
    expect(remove('codex', account!.id)).toThrow(/lien symbolique/)
    expect(() => accountEnv('codex', account!.id)).toThrow(/lien symbolique/)
    expect(existsSync(join(outside, account!.id, 'precieux'))).toBe(true)
    expect(call('agents:accounts', {}).codex).toEqual([account])
  })

  it('refuse aussi un lien symbolique à la racine des comptes', () => {
    const [account] = call('agents:addAccount', { agent: 'codex', name: 'Pro' }).codex
    const outside = join(dir, 'tiers')
    mkdirSync(join(outside, 'codex', account!.id), { recursive: true })
    mkdirSync(join(accountsRoot(), '..'), { recursive: true })
    symlinkSync(outside, accountsRoot())
    expect(remove('codex', account!.id)).toThrow(/lien symbolique/)
    expect(existsSync(join(outside, 'codex', account!.id))).toBe(true)
  })

  it('remet en 0700 des dossiers de comptes existants trop ouverts', () => {
    const [account] = call('agents:addAccount', { agent: 'codex', name: 'Pro' }).codex
    const directory = join(accountsRoot(), 'codex', account!.id)
    mkdirSync(directory, { recursive: true })
    for (const path of [accountsRoot(), join(accountsRoot(), 'codex'), directory]) chmodSync(path, 0o755)
    accountEnv('codex', account!.id)
    for (const path of [accountsRoot(), join(accountsRoot(), 'codex'), directory])
      expect(statSync(path).mode & 0o777).toBe(0o700)
  })
})
