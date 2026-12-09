import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { listeningPorts } from './ports'

const roots: string[] = []
const proc = () => {
  const root = mkdtempSync(join(tmpdir(), 'wu-ports-'))
  roots.push(root)
  return root
}
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

it('retourne les ports en écoute des descendants du terminal, sans doublons', () => {
  const root = proc()
  const process = (pid: number, ppid: number, fd: string) => {
    const dir = join(root, String(pid))
    mkdirSync(join(dir, 'fd'), { recursive: true })
    writeFileSync(join(dir, 'stat'), `${pid} (node) S ${ppid} 0 0`)
    symlinkSync(`socket:[${fd}]`, join(dir, 'fd', '3'))
  }
  process(10, 1, '100')
  process(11, 10, '200')
  process(12, 1, '300')
  mkdirSync(join(root, 'net'))
  writeFileSync(join(root, 'net', 'tcp'), [
    'header',
    '0: 0100007F:1F90 00000000:0000 0A 0 0 0 0 0 100',
    '1: 00000000:1770 00000000:0000 0A 0 0 0 0 0 200',
    '2: 0100007F:1388 00000000:0000 01 0 0 0 0 0 100',
    '3: 0100007F:15B3 00000000:0000 0A 0 0 0 0 0 300',
  ].join('\n'))
  writeFileSync(join(root, 'net', 'tcp6'), 'header')

  expect(listeningPorts(10, root)).toEqual([6000, 8080])
})
