import process from 'node:process'

const XVFB_AUTH_MARKER = 'xvfb-run'
export const XVFB_COMMAND =
  'env -u WAYLAND_DISPLAY -u XDG_SESSION_TYPE ELECTRON_OZONE_PLATFORM_HINT=x11 xvfb-run -a -s "-screen 0 1920x1080x24" npm run test:e2e'

export function xvfbProblem(env: NodeJS.ProcessEnv): string | null {
  if (env.WAYLAND_DISPLAY) return 'WAYLAND_DISPLAY est défini'
  if (!env.DISPLAY) return 'DISPLAY est absent'
  if (!env.XAUTHORITY?.includes(XVFB_AUTH_MARKER)) return "l'écran ne vient pas de xvfb-run"
  return null
}

export default function assertXvfb(): void {
  const problem = xvfbProblem(process.env)
  if (!problem) return
  throw new Error(`E2E refusés hors écran virtuel : ${problem}. Lancez : ${XVFB_COMMAND}`)
}
