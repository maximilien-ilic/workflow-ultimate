import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { WCAG_AA_NORMAL_TEXT_CONTRAST } from '../../../shared/theme-settings'
import type { Appearance } from '../../../shared/appearance-settings'
import { AppearanceControls } from './AppearanceControls'
import { registerCommand } from '../palette/commands'
import { getThemeSettings, setThemeSettings, subscribeTheme } from './app-theme'
import { KdeTheme } from './KdeTheme'
import { Button, Input } from './design-primitives'
import {
  activeTheme, builtInThemes, colorLabels, colorTokens, defaultThemeId, hasLowContrast,
  maxCustomThemes, parseTheme, type ThemeDocument, type ThemeSettings,
} from './theme'
import './theme-editor.css'

const previewColors = ['sky-top', 'sky-low', 'salt', 'lake', 'tree', 'panel', 'accent'] as const
const maxThemeFileSize = 16 * 1024
const contrastThreshold = WCAG_AA_NORMAL_TEXT_CONTRAST.toLocaleString('fr-FR')

function addTheme(theme: ThemeDocument) {
  const settings = getThemeSettings()
  if (settings.custom.length >= maxCustomThemes) throw new Error('La limite de thèmes personnels est atteinte.')
  const id = crypto.randomUUID()
  setThemeSettings({ active: id, custom: [...settings.custom, { ...theme, id }] })
}

function selectTheme(id: string) {
  setThemeSettings({ ...getThemeSettings(), active: id })
}

function themeDocument({ name, scheme, background, effect, radius, skin, colors }: ThemeDocument): ThemeDocument {
  return { name, scheme, background, effect, radius, skin, colors }
}

function exportTheme(theme: ThemeDocument) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(themeDocument(theme), null, 2)], {
    type: 'application/json',
  }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'theme.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function ThemeEditor({ appearanceControls }: { appearanceControls: ReactNode }) {
  const settings = useSyncExternalStore(subscribeTheme, getThemeSettings)
  const theme = activeTheme(settings)
  const custom = settings.custom.some(({ id }) => id === theme.id)
  const full = settings.custom.length >= maxCustomThemes
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const defaultPreset = useRef<HTMLButtonElement>(null)

  function clearFeedback() {
    setError('')
    setStatus('')
  }

  function updateTheme(change: Partial<ThemeDocument>) {
    const current = getThemeSettings()
    setThemeSettings({
      ...current,
      custom: current.custom.map((item) => item.id === theme.id ? { ...item, ...change } : item),
    })
  }

  function removeTheme() {
    const next: ThemeSettings = {
      active: defaultThemeId,
      custom: getThemeSettings().custom.filter(({ id }) => id !== theme.id),
    }
    setThemeSettings(next)
    setError('')
    setStatus(`Thème « ${theme.name} » supprimé.`)
    defaultPreset.current?.focus()
  }

  async function importFile(file: File) {
    clearFeedback()
    try {
      if (file.size > maxThemeFileSize) throw new Error('Le fichier de thème est trop volumineux.')
      addTheme(parseTheme(await file.text()))
      setStatus('Thème importé.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de lire le fichier de thème.')
    }
  }

  return (
    <div className="theme-editor">
      <section className="shell-tile theme-catalog" aria-label="Choisir un thème">
        <div className="theme-presets">
          {[...builtInThemes, ...settings.custom].map((preset) => (
            <Button key={preset.id} ref={preset.id === defaultThemeId ? defaultPreset : undefined}
              aria-pressed={preset.id === theme.id} onClick={() => {
                clearFeedback()
                selectTheme(preset.id)
              }}>
              <strong>{preset.name}</strong>
              <span className="theme-swatches" aria-hidden="true">
                {previewColors.map((token) => <span key={token} style={{ backgroundColor: preset.colors[token] }} />)}
              </span>
            </Button>
          ))}
        </div>
        <div className="theme-actions">
          <Button className="primary-action" disabled={full} onClick={() => {
            clearFeedback()
            const { scheme, colors } = builtInThemes[0]
            addTheme({ name: 'Nouveau thème', scheme, colors })
          }}>Créer un thème</Button>
          <Button disabled={full} onClick={() => fileInput.current?.click()}>Importer un thème</Button>
          <input ref={fileInput} type="file" accept=".json,application/json" hidden
            aria-label="Fichier de thème" onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void importFile(file)
            }} />
        </div>
      </section>
      {appearanceControls}
      <section className="shell-tile" aria-label="Modifier le thème">
        <h3>{theme.name}</h3>
        {custom && (
          <form className="theme-actions" key={theme.id} onSubmit={(event) => {
            event.preventDefault()
            const name = String(new FormData(event.currentTarget).get('name')).trim()
            if (name) {
              updateTheme({ name })
              setStatus('Thème renommé.')
            }
          }}>
            <label>Nom <Input name="name" required maxLength={80} defaultValue={theme.name} /></label>
            <Button type="submit">Renommer</Button>
          </form>
        )}
        {custom && (
          <label>
            Mode{' '}
            <select value={theme.scheme} onChange={(event) => {
              updateTheme({ scheme: event.target.value === 'dark' ? 'dark' : 'light' })
            }}>
              <option value="light">Clair</option>
              <option value="dark">Sombre</option>
            </select>
          </label>
        )}
        <div className="theme-colors">
          {colorTokens.map((token) => (
            <label key={token}>
              <input type="color" value={theme.colors[token]} disabled={!custom}
                onChange={(event) => updateTheme({
                  colors: { ...activeTheme(getThemeSettings()).colors, [token]: event.target.value },
                })} />
              {colorLabels[token]}
            </label>
          ))}
        </div>
        {custom && hasLowContrast(theme.colors) && (
          <p className="theme-contrast" role="status">⚠ Contraste du texte inférieur à {contrastThreshold}:1.</p>
        )}
        <div className="theme-actions">
          <Button disabled={full} onClick={() => {
            clearFeedback()
            addTheme({ ...themeDocument(theme), name: (theme.name + ' (copie)').slice(0, 80) })
          }}>Dupliquer</Button>
          <Button onClick={() => exportTheme(theme)}>Exporter en JSON</Button>
          {custom && <Button onClick={removeTheme}>Supprimer</Button>}
        </div>
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
      </section>
    </div>
  )
}

export function ThemeWorkspace({ active, onOpen, appearance, onAppearanceChange }: {
  active: boolean
  onOpen: () => void
  appearance: Required<Appearance>
  onAppearanceChange: (appearance: Appearance) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const settings = useSyncExternalStore(subscribeTheme, getThemeSettings)
  const light = activeTheme(settings).scheme === 'light'

  useEffect(() => registerCommand({
    id: 'shell.themes',
    title: 'Thèmes',
    run: onOpen,
  }), [onOpen])

  useEffect(() => registerCommand({
    id: 'shell.toggle-theme',
    title: light ? 'Passer au thème sombre' : 'Passer au thème clair',
    run: () => selectTheme(builtInThemes[light ? 1 : 0].id),
  }), [light])

  useLayoutEffect(() => {
    if (active) heading.current?.focus()
  }, [active])

  return (
    <section className="theme-workspace" aria-label="Thèmes" hidden={!active}>
      <header className="shell-tile theme-toolbar">
        <h2 ref={heading} tabIndex={-1}>Thèmes</h2>
        <KdeTheme controls />
      </header>
      <ThemeEditor appearanceControls={active && (
        <AppearanceControls appearance={appearance} onChange={onAppearanceChange} />
      )} />
    </section>
  )
}
