import type { DatabaseSync } from 'node:sqlite'
import { checkedWorktree } from '../review/ipc'
import { changedFiles } from '../review/changes'
import { NO_FSMONITOR, runGit } from '../projects/git-env'
import { handle } from '../shell/ipc'
import { promptLibrary } from './library'

export function registerLibrary(db: DatabaseSync) {
  const library = promptLibrary(db)
  handle('prompts:diff', async ({ projectId, worktreePath }) => {
    const cwd = await checkedWorktree(db, projectId, worktreePath)
    const { base, mergeBase, files } = await changedFiles(cwd)
    if (!files.length) throw new Error('Aucun fichier modifié.')
    const patch = await runGit(cwd, [
      ...NO_FSMONITOR, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', mergeBase, '--',
    ])
    const paths = files.map(file => file.path).join('\n')
    const context = `@diff (base ${base})\n${paths}\n${patch}`.trimEnd()
    const maxDiffCharacters = 8_000
    return context.length > maxDiffCharacters ? context.slice(0, maxDiffCharacters) + '\n[… diff tronqué]' : context
  })
  handle('prompts:catalog', () => library.catalog())
  handle('prompts:history', ({ query }) => library.search(query))
  handle('prompts:reply', ({ id, body }) => { library.reply(id, body); return null })
  handle('prompts:remove', ({ id }) => { library.remove(id); return null })
  handle('prompts:remember', ({ body }) => { library.remember(body); return null })
  handle('prompts:configure', ({ enabled, days }) => { library.configure(enabled, days); return null })
}
