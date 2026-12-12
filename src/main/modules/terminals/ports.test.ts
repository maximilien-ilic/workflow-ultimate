import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { listeningPortsByPid } from './ports'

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
  process(13, 10, '400')
  mkdirSync(join(root, 'net'))
  writeFileSync(join(root, 'net', 'tcp'), [
    'header',
    '0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 100',
    '1: 00000000:1770 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 200',
    '2: 0100007F:1388 00000000:0000 01 00000000:00000000 00:00000000 00000000 1000 0 100',
    '3: 0100007F:15B3 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 300',
  ].join('\n'))
  writeFileSync(join(root, 'net', 'tcp6'), [
    'header',
    '0: 00000000000000000000000000000001:2329 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 400',
  ].join('\n'))

  expect(listeningPortsByPid(new Map([['root', 10], ['child', 11], ['ipv6', 13]]), root)).toEqual(new Map([
    ['root', [6000, 8080, 9001]],
    ['child', [6000]],
    ['ipv6', [9001]],
  ]))
})

it('continue après un descripteur illisible', () => {
  const root = proc()
  const dir = join(root, '10')
  mkdirSync(join(dir, 'fd'), { recursive: true })
  writeFileSync(join(dir, 'stat'), '10 (node) S 1 0 0')
  writeFileSync(join(dir, 'fd', '0'), 'not a symbolic link')
  symlinkSync('socket:[8080]', join(dir, 'fd', '3'))
  mkdirSync(join(root, 'net'))
  writeFileSync(join(root, 'net', 'tcp'), [
    'header',
    '0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 8080',
  ].join('\n'))

  expect(listeningPortsByPid(new Map([['root', 10]]), root)).toEqual(new Map([['root', [8080]]]))
})
