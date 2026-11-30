// Chargé à la demande (import dynamique) : Monaco ne pèse rien au démarrage de l'appli.
// Éditeur de base + coloration syntaxique ; pas de services de langage, inutiles pour lire un diff.
import * as monaco from 'monaco-editor/editor/editor.api'
import 'monaco-editor/basic-languages/monaco.contribution'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

const themeName = 'workflow-ultimate'
const root = document.documentElement
let appliedTheme = ''

// Les tokens de l’application sont en hexadécimal, les couleurs KDE en rgb().
function monacoColor(token: string) {
  if (token.startsWith('#')) return token
  const channels = token.match(/\d+/g) ?? []
  return '#' + channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')
}

function syncTheme() {
  const style = getComputedStyle(root)
  const base = style.colorScheme === 'light' ? 'vs' : 'vs-dark'
  const background = style.getPropertyValue('--bg').trim()
  const foreground = style.getPropertyValue('--fg').trim()
  const theme = `${base} ${background} ${foreground}`
  if (theme === appliedTheme) return
  appliedTheme = theme
  monaco.editor.defineTheme(themeName, {
    base,
    inherit: true,
    rules: [],
    colors: {
      'editor.background': monacoColor(background),
      'editor.foreground': monacoColor(foreground),
    },
  })
  monaco.editor.setTheme(themeName)
}

// Le thème Monaco est global au renderer, comme les tokens de la racine.
syncTheme()
new MutationObserver(syncTheme).observe(root, {
  attributeFilter: ['data-theme', 'data-kde-theme', 'style'],
})

export { monaco }
