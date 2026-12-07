import { execFile } from 'node:child_process'
import { copyFile, open, rename, rm, stat, utimes } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gitEnv, remoteGitEnv, runGit } from '../projects/git-env'

const exec = promisify(execFile)
const LOCAL_TIMEOUT_MS = 10_000
const COMMIT_TIMEOUT_MS = 5 * 60_000
const MAX_HOOK_OUTPUT = 8_192
const PUSH_TIMEOUT_MS = 60_000

// Lance git et, en cas d'échec, remonte son propre message (stderr, ou stdout pour « rien à commiter »).
async function git(
  repo: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeout: number,
  input?: string,
  onOutput?: (output: string) => void,
): Promise<string> {
  try {
    const command = exec('git', ['-C', repo, ...args], { env, timeout, maxBuffer: 16 * 1024 * 1024 })
    if (onOutput) {
      let output = ''
      const report = (chunk: string) => {
        output = (output + chunk).slice(-MAX_HOOK_OUTPUT)
        onOutput(output)
      }
      command.child.stdout?.on('data', report)
      command.child.stderr?.on('data', report)
      onOutput('')
    }
    if (input !== undefined) {
      // Git peut quitter avant d'avoir lu stdin. Son code de sortie donne l'erreur utile.
      command.child.stdin?.on('error', () => {})
      command.child.stdin?.end(input)
    }
    const { stdout } = await command
    return stdout
  } catch (error) {
    const { stderr, stdout } = error as { stderr?: string; stdout?: string }
    throw new Error(stderr?.trim() || stdout?.trim() || (error as Error).message, { cause: error })
  }
}

async function commitSelection(
  repo: string, message: string, paths: string[], env: NodeJS.ProcessEnv, onOutput?: (output: string) => void,
) {
  // Le diff inclut aussi les commits de la branche. L'état Git distingue les chemins
  // encore modifiés, y compris l'ancien nom d'un fichier déjà renommé dans l'index.
  const pending = await git(
    repo, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'], env, LOCAL_TIMEOUT_MS,
  )
  const selected = new Set(paths)
  const scope = new Set(pending.split('\0').map((entry) => entry.slice(3)).filter((path) => selected.has(path)))
  if (!scope.size) throw new Error('Aucun changement à commiter parmi les fichiers cochés.')
  const input = [...scope].join('\0') + '\0'
  await git(repo, ['update-index', '--add', '--remove', '-z', '--stdin'], env, LOCAL_TIMEOUT_MS, input)
  await git(
    repo,
    ['--literal-pathspecs', 'commit', '--only', '--message', message, '--pathspec-from-file=-', '--pathspec-file-nul'],
    env, COMMIT_TIMEOUT_MS, input, onOutput,
  )
}

// Git compare les dates à la seconde et relit un fichier seulement s'il est aussi récent que l'index.
// La copie garde donc la date de l'original ; sinon un fichier réécrit dans la même seconde, à taille égale, passe pour inchangé.
async function copyIndex(index: string, copy: string) {
  await copyFile(index, copy)
  const { atime, mtime } = await stat(index)
  await utimes(copy, atime, mtime)
}

async function commitWithLockedIndex(
  repo: string, message: string, paths?: string[], onOutput?: (output: string) => void,
) {
  const index = await runGit(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])
  const lockPath = index + '.lock'
  const lock = await open(lockPath, 'wx')
  const env = { ...gitEnv(), GIT_INDEX_FILE: lockPath }
  try {
    await lock.close()
    await copyIndex(index, lockPath).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      await git(repo, ['read-tree', '--empty'], env, LOCAL_TIMEOUT_MS)
    })
    // Git travaille sur sa copie dans index.lock. Les autres commandes voient le verrou
    // ordinaire de Git et l'index réel n'est remplacé qu'après le commit.
    if (paths) {
      await commitSelection(repo, message, paths, env, onOutput)
    } else {
      await git(repo, ['add', '--all'], env, LOCAL_TIMEOUT_MS)
      await git(repo, ['commit', '--message', message], env, COMMIT_TIMEOUT_MS, undefined, onOutput)
    }
    await rename(lockPath, index)
  } catch (error) {
    await rm(lockPath, { force: true })
    throw error
  }
}

// Indexe les fichiers choisis (tous si aucune liste) puis commite ; renvoie le sha du commit.
export async function commitChanges(
  repo: string, message: string, paths?: string[], onOutput?: (output: string) => void,
): Promise<string> {
  await commitWithLockedIndex(repo, message, paths, onOutput)
  return (await git(repo, ['rev-parse', 'HEAD'], gitEnv(), LOCAL_TIMEOUT_MS)).trim()
}

export async function readPushUpstream(repo: string, branch: string) {
  const upstream = await runGit(repo, [
    'for-each-ref', '--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)', branch,
  ])
  const [, upstreamRemote, upstreamRef] = upstream.split('\n').find((line) => line.startsWith(branch + '\0'))
    ?.split('\0') ?? []
  return { upstreamRemote, upstreamRef }
}

// Pousse la branche courante ; au premier push, crée l'upstream sur origin.
// Avec `expectedBranch`, un HEAD qui n'est plus sur cette branche refuse le push. La branche lue ici est la
// seule poussée ; pour une recette, le SHA validé fixe la source même si la branche avance ensuite.
export async function pushBranch(repo: string, expectedBranch?: string, testedRevision?: string): Promise<string> {
  if (testedRevision && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(testedRevision))
    throw new Error('SHA de publication invalide.')
  const branch = await runGit(repo, ['symbolic-ref', 'HEAD'])
  if (expectedBranch !== undefined && branch !== `refs/heads/${expectedBranch}`)
    throw new Error(`La branche a changé (« ${expectedBranch} » attendue) : rien n’a été poussé.`)
  const { upstreamRemote, upstreamRef } = await readPushUpstream(repo, branch)
  if (upstreamRemote === '.') {
    throw new Error('La branche suivie est une branche locale. Configurez une branche distante avant de pousser.')
  }
  const args = ['-c', 'credential.interactive=false', 'push', '--no-mirror', '--no-follow-tags', '--recurse-submodules=no']
  const needsUpstream = !upstreamRemote || !upstreamRef
  const remote = upstreamRemote || 'origin'
  const destination = upstreamRef || branch
  if (needsUpstream && !testedRevision) args.push('--set-upstream')
  args.push('--', remote, `${testedRevision ?? branch}:${destination}`)

  const env = remoteGitEnv()
  const [configuredSsh, variant] = await Promise.all([
    env.GIT_SSH_COMMAND ?? runGit(repo, ['config', '--get', 'core.sshCommand']).catch(() => ''),
    env.GIT_SSH_VARIANT ?? runGit(repo, ['config', '--get', 'ssh.variant']).catch(() => 'auto'),
  ])
  // shortcut: une commande SSH personnalisée ou un helper qui ignore le mode non interactif
  // doit implémenter ce mode lui-même, jusqu'à la prise en charge explicite de son transport.
  if (variant === 'ssh' || variant === 'auto') {
    if (configuredSsh) env.GIT_SSH_COMMAND = `${configuredSsh} -o BatchMode=yes`
    else if (!env.GIT_SSH) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes'
  }
  const output = await git(repo, args, env, PUSH_TIMEOUT_MS)
  // Git ne configure pas l’upstream avec un SHA comme source du refspec. Enregistrer le même suivi
  // que push --set-upstream, même si le refspec de fetch ne crée pas de référence distante locale.
  if (needsUpstream && testedRevision) {
    const config = `branch.${branch.slice('refs/heads/'.length)}`
    await runGit(repo, ['config', '--local', '--replace-all', '--', `${config}.merge`, destination])
    await runGit(repo, ['config', '--local', '--replace-all', '--', `${config}.remote`, remote])
  }
  return output.trim()
}
