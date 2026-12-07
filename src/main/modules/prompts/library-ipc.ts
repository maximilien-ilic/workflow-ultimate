import type { DatabaseSync } from 'node:sqlite'
import { checkedWorktree } from '../review/ipc'
import { changedFiles } from '../review/changes'
import { NO_FSMONITOR, readGitPrefix } from '../projects/git-env'
import { handle } from '../shell/ipc'
import { promptLibrary } from './library'

const MAX_DIFF_CHARACTERS = 8_000
// Le tampon est en octets UTF-8. Il doit couvrir l’extrait et au moins un caractère de plus.
const MAX_PATCH_BYTES = 4 * (MAX_DIFF_CHARACTERS + 1)

export function registerLibrary(db: DatabaseSync) {
  const library = promptLibrary(db)
  handle('prompts:diff', async ({ projectId, worktreePath }) => {
    const cwd = await checkedWorktree(db, projectId, worktreePath)
    const { base, mergeBase, files } = await changedFiles(cwd)
    if (!files.length) throw new Error('Aucun fichier modifié.')
    const { patch, truncated } = await readGitPrefix(cwd, [
      ...NO_FSMONITOR, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', mergeBase, '--',
    ], MAX_PATCH_BYTES)
    const paths = files.map(file => file.path).join('\n')
    const context = `@diff (base ${base})\n${paths}\n${patch}`.trimEnd()
    return truncated || context.length > MAX_DIFF_CHARACTERS
      ? context.slice(0, MAX_DIFF_CHARACTERS) + '\n[… diff tronqué]'
      : context
  })
  handle('prompts:catalog', () => library.catalog())
  handle('prompts:history', ({ query }) => library.search(query))
  handle('prompts:reply', ({ id, body }) => { library.reply(id, body); return null })
  handle('prompts:remove', ({ id }) => { library.remove(id); return null })
  handle('prompts:remember', ({ body }) => { library.remember(body); return null })
  handle('prompts:configure', ({ enabled, days }) => { library.configure(enabled, days); return null })
}
