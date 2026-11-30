import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QUICK_LAUNCH_HASH } from '../shared/quick-launch-route'
import { App } from './App'
import { QuickLaunch } from './modules/agents/QuickLaunch'
import { applyThemeSettings, defaultThemeSettings, initializeTheme, readLegacyTheme } from './modules/shell/app-theme'
import './modules/shell/design.css'
import { KdeTheme } from './modules/shell/KdeTheme'
import { attachQuickAgent } from './modules/agents/agent-store'
import { startTerminalHistory } from './modules/terminals/terminal-history'
import { restoreTerminalWorkspace } from './modules/terminals/terminal-store'

initializeTheme()

const root = document.getElementById('root')
if (!root) throw new Error('#root introuvable dans index.html')
const renderer = createRoot(root)
if (window.location.hash === QUICK_LAUNCH_HASH) {
  const syncTheme = () => {
    void window.wu.invoke('settings:get', {}).then(
      ({ theme }) => applyThemeSettings(theme ?? readLegacyTheme() ?? defaultThemeSettings),
      (cause: unknown) => console.warn('Lecture du thème impossible', cause),
    )
  }
  syncTheme()
  window.addEventListener('focus', syncTheme)
  renderer.render(
    <StrictMode>
      <KdeTheme />
      <QuickLaunch />
    </StrictMode>,
  )
} else {
  startTerminalHistory()
  const terminalWorkspace = restoreTerminalWorkspace()
  // Attendre la disposition restaurée avant d'y ajouter l'onglet d'un lancement rapide.
  window.wu.onQuickAgentStarted((session) => void terminalWorkspace.then(() => attachQuickAgent(session)))
  void terminalWorkspace.then(() => {
    renderer.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
}
