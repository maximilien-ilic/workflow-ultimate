import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentAccounts } from '../../../shared/settings'
import { accountChoice, currentAccounts, launchAccount, saveAccounts, setAccounts } from './account-store'

const id = '3b241101-e2bb-4255-8caf-4136c566a962'
const declared = { 'claude-code': [], codex: [{ id, name: 'Pro' }] }

it('ne lance avec un compte que l’agent auquel il appartient', () => {
  expect(launchAccount(accountChoice('codex', id), 'codex', declared)).toBe(id)
  expect(launchAccount(accountChoice('codex', id), 'claude-code', declared)).toBeUndefined()
  expect(launchAccount('', 'codex', declared)).toBeUndefined()
})

it('oublie un compte supprimé après son choix', () => {
  expect(launchAccount(accountChoice('codex', id), 'codex', { 'claude-code': [], codex: [] })).toBeUndefined()
})

describe('saveAccounts', () => {
  const stubInvoke = (accountsReply: AgentAccounts) => {
    const invoke = vi.fn(async () => accountsReply)
    vi.stubGlobal('window', { wu: { invoke } })
    return invoke
  }
  afterEach(() => vi.unstubAllGlobals())

  it('retire le compte du store et garde le message quand le nettoyage du dossier échoue', async () => {
    setAccounts(declared)
    const remaining = { 'claude-code': [], codex: [] }
    stubInvoke(remaining)
    const message = await saveAccounts(Promise.reject(new Error('Compte retiré, mais son dossier /x n’a pas pu être effacé')))
    expect(message).toBe('Compte retiré, mais son dossier /x n’a pas pu être effacé')
    expect(currentAccounts()).toEqual(remaining)
  })

  it('garde le compte et le message quand l’écriture des réglages échoue', async () => {
    setAccounts(declared)
    stubInvoke(declared)
    const message = await saveAccounts(Promise.reject(new Error('Disque plein')))
    expect(message).toBe('Disque plein')
    expect(currentAccounts()).toEqual(declared)
  })

  it('enregistre la liste renvoyée et ne renvoie aucun message en cas de succès', async () => {
    const next = { 'claude-code': [], codex: [] }
    expect(await saveAccounts(Promise.resolve(next))).toBe('')
    expect(currentAccounts()).toEqual(next)
  })
})
