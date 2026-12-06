import { accessSync, constants, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { appDirectory } from './paths'

const desktopName = 'io.github.maximilien-ilic.workflow-ultimate.desktop'
const iconName = 'workflow-ultimate.png'

function desktopValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t')
}

function executableArgument(path: string): string {
  // Exec a son propre échappement, appliqué après celui des valeurs du fichier .desktop.
  return desktopValue(`"${path.replace(/["`$\\]/g, '\\$&').replaceAll('%', '%%')}"`)
}

export function installAppImageDesktop(env: NodeJS.ProcessEnv): string {
  const { APPDIR = '', APPIMAGE = '' } = env
  if (!isAbsolute(APPDIR) || !isAbsolute(APPIMAGE))
    throw new Error('Lancez l’AppImage avec --install-desktop.')
  const appimage = realpathSync(APPIMAGE)
  accessSync(appimage, constants.X_OK)
  const data = appDirectory('data', env)
  const applications = join(dirname(data), 'applications')
  const icon = join(data, iconName)
  const launcher = join(applications, desktopName)
  const executable = executableArgument(appimage)
  const desktop = readFileSync(join(APPDIR, desktopName), 'utf8')
    .replace(/^Exec=AppRun(?= )/gm, () => `Exec=${executable}`)
    .replace(/^Icon=workflow-ultimate$/m, () => `Icon=${desktopValue(icon)}`)

  mkdirSync(data, { recursive: true })
  copyFileSync(join(APPDIR, iconName), icon)
  mkdirSync(applications, { recursive: true })
  const temporary = mkdtempSync(join(applications, '.workflow-ultimate-'))
  try {
    const file = join(temporary, desktopName)
    writeFileSync(file, desktop)
    renameSync(file, launcher)
  } finally {
    rmSync(temporary, { recursive: true })
  }
  return launcher
}
