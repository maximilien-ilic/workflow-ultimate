import { expect, it } from 'vitest'
import { accountChoice, launchAccount } from './account-store'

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
