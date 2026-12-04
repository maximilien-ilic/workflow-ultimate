import { mkdirSync, mkdtempDisposableSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { test as base } from '@playwright/test'

export const test = base.extend<{ profileDir: string }>({
  // Un chemin court laisse la place au nom du socket Unix.
  // eslint-disable-next-line no-empty-pattern -- Playwright exige un objet de fixtures déstructuré.
  profileDir: async ({}, use) => {
    using dir = mkdtempDisposableSync(join(tmpdir(), 'wu-e2e-'))
    await use(realpathSync(dir.path))
  },
})

export function electronOptions(dir: string, overrides: NodeJS.ProcessEnv = {}, extraArgs: string[] = []) {
  const env = { ...process.env, ...overrides }
  const display = process.env.WAYLAND_DISPLAY
  if (display && !isAbsolute(display) && process.env.XDG_RUNTIME_DIR)
    env.WAYLAND_DISPLAY = join(process.env.XDG_RUNTIME_DIR, display)

  const home = join(dir, 'home')
  const runtime = join(dir, 'run')
  const temporary = join(dir, 'tmp')
  for (const path of [home, runtime, temporary]) mkdirSync(path, { recursive: true, mode: 0o700 })

  return {
    args: ['out/main/index.js', `--user-data-dir=${join(dir, 'profile')}`, ...extraArgs],
    // shortcut: conserver le défaut Playwright sur le runner isolé, activer le sandbox en CI quand le runner le permettra.
    ...(!process.env.CI && { chromiumSandbox: true }),
    env: {
      ...env,
      WU_E2E: '1',
      HOME: home,
      TMPDIR: temporary,
      XDG_CONFIG_HOME: join(dir, 'config'),
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_STATE_HOME: join(dir, 'state'),
      XDG_CACHE_HOME: join(dir, 'cache'),
      XDG_RUNTIME_DIR: runtime,
    },
  }
}
