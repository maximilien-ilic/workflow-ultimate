import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import type { Terminals } from '../terminals/ipc'
import { shellEnv } from '../terminals/ipc'
import { otherAgentCliIds } from '../../../shared/ipc'
import { handle } from '../shell/ipc'

export type OtherAgentCli = (typeof otherAgentCliIds)[number]

export function findAgentClis(pathValue = process.env['PATH'] ?? ''): { id: OtherAgentCli; command: string }[] {
  return otherAgentCliIds.flatMap((id) => {
    for (const directory of pathValue.split(delimiter)) {
      if (!isAbsolute(directory)) continue
      const command = join(directory, id)
      try {
        accessSync(command, constants.X_OK)
        if (statSync(command).isFile()) return [{ id, command }]
      } catch {
        // Le CLI est absent de ce dossier PATH.
      }
    }
    return []
  })
}

export function registerAgentCliHandlers(terminals: Terminals): void {
  handle('agents:availableCli', () => findAgentClis())
  handle('agents:launchCli', async ({ terminalId, cwd, agent, cols, rows }, event) => {
    const command = findAgentClis().find((cli) => cli.id === agent)?.command
    if (!command) throw new Error(`CLI ${agent} introuvable dans PATH`)
    const pid = await terminals.spawn({
      id: terminalId, owner: event.sender, cwd, file: command, args: [], env: shellEnv(), cols, rows,
    })
    return { pid, command }
  })
}
