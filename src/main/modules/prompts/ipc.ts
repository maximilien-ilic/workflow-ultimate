import type { CodexModel } from '../../../shared/model-routing'
import { handle } from '../shell/ipc'
import { patchModelRouting, readModelRouting, saveModelRouting } from '../shell/settings'
import { listCodexModels } from './codex-models'

// La liste ne change pas pendant une session : une seule interrogation de Codex, relancée seulement si elle était vide.
export function registerPromptHandlers(codexBin: string): void {
  let models: Promise<CodexModel[]> | undefined
  handle('prompts:models', async () => {
    models ??= listCodexModels(codexBin)
    const listed = await models
    if (listed.length === 0) models = undefined
    return listed
  })
  handle('prompts:routing', readModelRouting)
  handle('prompts:saveRouting', (routing) => {
    saveModelRouting(routing)
    return routing
  })
  handle('prompts:patchRouting', patchModelRouting)
}
