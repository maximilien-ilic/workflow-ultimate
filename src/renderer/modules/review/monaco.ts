// Chargé à la demande (import dynamique) : Monaco ne pèse rien au démarrage de l'appli.
// Éditeur de base + coloration syntaxique ; pas de services de langage, inutiles pour lire un diff.
import * as monaco from 'monaco-editor/editor/editor.api'
import 'monaco-editor/basic-languages/monaco.contribution'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import { getThemeColors, getThemeScheme, subscribeTheme } from '../shell/app-theme'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

const themeName = 'workflow-ultimate'

function syncTheme() {
  const { panel, fg, raised, line, muted, accent, blue, ok, warn, error, add, del } = getThemeColors()
  const base = getThemeScheme() === 'light' ? 'vs' : 'vs-dark'
  monaco.editor.defineTheme(themeName, {
    base,
    inherit: false,
    rules: [
      { token: '', foreground: fg.slice(1), background: panel.slice(1) },
      { token: 'comment', foreground: muted.slice(1) },
      { token: 'keyword', foreground: blue.slice(1) },
      { token: 'string', foreground: ok.slice(1) },
      { token: 'number', foreground: warn.slice(1) },
      { token: 'type', foreground: error.slice(1) },
    ],
    colors: {
      'editor.background': panel,
      'editor.foreground': fg,
      'editorCursor.foreground': accent,
      'editorGutter.background': panel,
      'editorLineNumber.foreground': muted,
      'editorLineNumber.activeForeground': fg,
      'editor.lineHighlightBackground': raised,
      'editor.lineHighlightBorder': line,
      'editor.selectionBackground': accent + '22',
      'editor.inactiveSelectionBackground': accent + '15',
      'editor.selectionHighlightBackground': accent + '18',
      'editor.findMatchBackground': warn + '33',
      'editor.findMatchHighlightBackground': warn + '22',
      'editorBracketMatch.background': raised,
      'editorBracketMatch.border': accent,
      'editorWhitespace.foreground': muted,
      'editorRuler.foreground': line,
      'editorOverviewRuler.border': line,
      'editorOverviewRuler.background': panel,
      'editorWidget.background': raised,
      'editorWidget.foreground': fg,
      'editorWidget.border': line,
      'editorHoverWidget.background': raised,
      'editorHoverWidget.foreground': fg,
      'editorHoverWidget.border': line,
      'focusBorder': blue,
      'foreground': fg,
      'icon.foreground': fg,
      'input.background': panel,
      'input.foreground': fg,
      'input.border': line,
      'menu.background': raised,
      'menu.foreground': fg,
      'menu.selectionBackground': panel,
      'menu.selectionForeground': fg,
      'menu.separatorBackground': line,
      'scrollbar.shadow': line + '66',
      'scrollbarSlider.background': muted + '44',
      'scrollbarSlider.hoverBackground': muted + '66',
      'scrollbarSlider.activeBackground': muted + '88',
      'diffEditor.border': line,
      'diffEditor.diagonalFill': line,
      'diffEditor.insertedLineBackground': add,
      'diffEditor.removedLineBackground': del,
      'diffEditor.insertedTextBackground': ok + '20',
      'diffEditor.removedTextBackground': accent + '20',
      'diffEditorGutter.insertedLineBackground': add,
      'diffEditorGutter.removedLineBackground': del,
      'diffEditorOverview.insertedForeground': ok,
      'diffEditorOverview.removedForeground': accent,
    },
  })
  monaco.editor.setTheme(themeName)
}

// Le thème Monaco et les tokens sont globaux au renderer.
syncTheme()
subscribeTheme(syncTheme)

export function languageOf(path: string): string | undefined {
  return monaco.languages
    .getLanguages()
    .find((language: { extensions?: string[] }) => language.extensions?.some((ext) => path.endsWith(ext)))?.id
}

export { monaco }
