import type { DatabaseSync } from 'node:sqlite'
import { handle } from '../shell/ipc'
import { promptLibrary } from './library'

export function registerLibrary(db: DatabaseSync) {
  const library = promptLibrary(db)
  handle('prompts:catalog', () => library.catalog())
  handle('prompts:history', ({ query }) => library.search(query))
  handle('prompts:reply', ({ id, body }) => { library.reply(id, body); return null })
  handle('prompts:remove', ({ id }) => { library.remove(id); return null })
  handle('prompts:remember', ({ body }) => { library.remember(body); return null })
  handle('prompts:configure', ({ enabled, days }) => { library.configure(enabled, days); return null })
}
