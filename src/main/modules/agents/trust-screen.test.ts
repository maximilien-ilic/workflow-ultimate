import { expect, it } from 'vitest'
import { showsTrustScreen } from './trust-screen'

it.each([
  'Do you trust the files in this folder?',
  '\x1b[1mQuick safety check:\x1b[0m Is this a project you created or one you trust?',
  '\x1b[38;5;220mDo you\x1b[0m \x1b]0;titre\x07trust this folder',
  'Do you trust the contents of this directory?',
])('reconnaît un écran de confiance : %j', (output) => expect(showsTrustScreen(output)).toBe(true))

it.each([
  '',
  'Claude Code v2 — bienvenue',
  'Chargement du modèle…\x1b[2K',
  'Un projet de confiance', // le français ne déclenche rien
])('ne prend pas pour un écran de confiance : %j', (output) => expect(showsTrustScreen(output)).toBe(false))
