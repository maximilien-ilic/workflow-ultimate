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

function processTree(rootPid: number, procRoot: string): Set<number> {
  const processes = readdirSync(procRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
    .map((entry) => processInfo(join(procRoot, entry.name)))
    .filter((process): process is { pid: number; ppid: number } => process !== undefined)
  const pids = new Set([rootPid])
  for (let changed = true; changed;) {
    changed = false
    for (const process of processes) {
      if (!pids.has(process.pid) && pids.has(process.ppid)) {
        pids.add(process.pid)
        changed = true
      }
    }
  }
  return pids
}

export function listeningPorts(rootPid: number, procRoot = '/proc'): number[] {
  const pids = processTree(rootPid, procRoot)
  const inodes = new Set<string>()
  for (const pid of pids) {
    try {
      for (const fd of readdirSync(join(procRoot, String(pid), 'fd'))) {
        const target = readlinkSync(join(procRoot, String(pid), 'fd', fd)).match(/^socket:\[(\d+)\]$/)?.[1]
        if (target) inodes.add(target)
      }
    } catch { /* Le processus peut se terminer pendant le scan de /proc. */ }
  }

  const ports = new Set<number>()
  for (const table of tcpTables) {
    try {
      for (const line of readFileSync(join(procRoot, table), 'utf8').trim().split('\n').slice(1)) {
        const fields = line.trim().split(/\s+/)
        if (fields[3] !== '0A' || !inodes.has(fields[9] ?? '')) continue
        const port = Number.parseInt(fields[1]?.split(':').at(-1) ?? '', 16)
        if (port > 0) ports.add(port)
      }
    } catch { /* tcp6 ou /proc indisponible : les autres tables restent consultables. */ }
  }
  return [...ports].sort((a, b) => a - b)
}
