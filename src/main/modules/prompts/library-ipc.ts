import { execFile } from 'node:child_process'
import type { DatabaseSync } from 'node:sqlite'
import { checkedWorktree } from '../review/ipc'
import { changedFiles } from '../review/changes'
import { gitEnv, NO_FSMONITOR } from '../projects/git-env'
import { handle } from '../shell/ipc'
import { promptLibrary } from './library'

const MAX_DIFF_CHARACTERS = 8_000
// Le tampon est en octets UTF-8. Il doit couvrir l’extrait et au moins un caractère de plus.
const MAX_PATCH_BYTES = 4 * (MAX_DIFF_CHARACTERS + 1)
const DIFF_TIMEOUT_MS = 10_000

function readDiffPrefix(cwd: string, mergeBase: string): Promise<{ patch: string; truncated: boolean }> {
  const args = ['-C', cwd, ...NO_FSMONITOR, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', mergeBase, '--']
  return new Promise((resolve, reject) => {
    execFile('git', args, {
      env: gitEnv(), encoding: 'buffer', timeout: DIFF_TIMEOUT_MS, maxBuffer: MAX_PATCH_BYTES,
    }, (error, stdout) => {
      // execFile arrête Git au plafond et fournit le préfixe déjà capturé.
      const truncated = error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && error.message.startsWith('stdout ')
      if (error && !truncated) return reject(error)
      resolve({ patch: stdout.toString('utf8'), truncated })
    })
  })
}

export function registerLibrary(db: DatabaseSync) {
  const library = promptLibrary(db)
  handle('prompts:diff', async ({ projectId, worktreePath }) => {
    const cwd = await checkedWorktree(db, projectId, worktreePath)
    const { base, mergeBase, files } = await changedFiles(cwd)
    if (!files.length) throw new Error('Aucun fichier modifié.')
    const { patch, truncated } = await readDiffPrefix(cwd, mergeBase)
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
