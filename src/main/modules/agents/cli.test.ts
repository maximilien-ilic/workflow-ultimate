import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import { findAgentClis } from './cli'

const roots: string[] = []
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))))

it('détecte uniquement les CLI connus et exécutables présents dans PATH', async () => {
  const first = await mkdtemp(join(tmpdir(), 'wu-agent-cli-'))
  const second = await mkdtemp(join(tmpdir(), 'wu-agent-cli-'))
  roots.push(first, second)
  await mkdir(join(first, 'gemini'))
  await writeFile(join(first, 'opencode'), '')
  await chmod(join(first, 'opencode'), 0o755)
  await writeFile(join(second, 'aider'), '')
  await chmod(join(second, 'aider'), 0o644)

  expect(findAgentClis([first, second].join(delimiter))).toEqual([
    { id: 'opencode', command: join(first, 'opencode') },
  ])
})

it.each(['', '.'])('ignore les entrées PATH relatives (%s)', async (pathEntry) => {
  const root = await mkdtemp(join(tmpdir(), 'wu-agent-cli-relative-'))
  roots.push(root)
  const command = join(root, 'gemini')
  await writeFile(command, '')
  await chmod(command, 0o755)
  const previousCwd = process.cwd()
  try {
    process.chdir(root)
    expect(findAgentClis(pathEntry)).toEqual([])
  } finally {
    process.chdir(previousCwd)
  }
})
