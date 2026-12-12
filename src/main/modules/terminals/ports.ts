import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

const tcpTables = ['net/tcp', 'net/tcp6']

function processInfo(path: string): { pid: number; ppid: number } | undefined {
  try {
    const stat = readFileSync(join(path, 'stat'), 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)
    const pid = Number(path.split('/').at(-1))
    const ppid = Number(fields[1])
    return Number.isInteger(pid) && Number.isInteger(ppid) ? { pid, ppid } : undefined
  } catch {
    return undefined
  }
}

type ProcessInfo = { pid: number; ppid: number }

function processesIn(procRoot: string): ProcessInfo[] {
  return readdirSync(procRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => processInfo(join(procRoot, entry.name)))
    .filter((process): process is ProcessInfo => process !== undefined)
}

function terminalProcesses(rootPid: number, children: Map<number, number[]>): Set<number> {
  const pids = new Set([rootPid])
  const pending = [rootPid]
  while (pending.length) {
    for (const child of children.get(pending.pop()!) ?? []) {
      if (pids.has(child)) continue
      pids.add(child)
      pending.push(child)
    }
  }
  return pids
}

export function listeningPortsByPid(roots: ReadonlyMap<string, number>, procRoot = '/proc'): Map<string, number[]> {
  const results = new Map([...roots.keys()].map((id) => [id, [] as number[]]))
  if (!roots.size) return results

  const children = new Map<number, number[]>()
  for (const { pid, ppid } of processesIn(procRoot)) {
    const siblings = children.get(ppid) ?? []
    siblings.push(pid)
    children.set(ppid, siblings)
  }

  const ownersByPid = new Map<number, string[]>()
  for (const [id, rootPid] of roots) {
    for (const pid of terminalProcesses(rootPid, children)) {
      const owners = ownersByPid.get(pid) ?? []
      owners.push(id)
      ownersByPid.set(pid, owners)
    }
  }

  const idsByInode = new Map<string, Set<string>>()
  for (const [pid, ids] of ownersByPid) {
    let fds: string[]
    try {
      fds = readdirSync(join(procRoot, String(pid), 'fd'))
    } catch { /* Le processus peut se terminer pendant le scan de /proc. */
      continue
    }
    for (const fd of fds) {
      try {
        const target = readlinkSync(join(procRoot, String(pid), 'fd', fd)).match(/^socket:\[(\d+)\]$/)?.[1]
        if (target) {
          const owners = idsByInode.get(target) ?? new Set<string>()
          ids.forEach((id) => owners.add(id))
          idsByInode.set(target, owners)
        }
      } catch { /* Le descripteur peut disparaître pendant le scan de /proc. */ }
    }
  }

  const portsById = new Map([...roots.keys()].map((id) => [id, new Set<number>()]))
  for (const table of tcpTables) {
    try {
      for (const line of readFileSync(join(procRoot, table), 'utf8').trim().split('\n').slice(1)) {
        const fields = line.trim().split(/\s+/)
        if (fields[3] !== '0A') continue
        const owners = idsByInode.get(fields[9] ?? '')
        if (!owners) continue
        const port = Number.parseInt(fields[1]?.split(':').at(-1) ?? '', 16)
        if (port > 0) owners.forEach((id) => portsById.get(id)?.add(port))
      }
    } catch { /* tcp6 ou /proc indisponible : les autres tables restent consultables. */ }
  }

  for (const [id, ports] of portsById) results.set(id, [...ports].sort((a, b) => a - b))
  return results
}

export function listeningPorts(rootPid: number, procRoot = '/proc'): number[] {
  return listeningPortsByPid(new Map([['terminal', rootPid]]), procRoot).get('terminal') ?? []
}
