import { useCallback, useEffect, useRef, useState } from 'react'
import { defaultSettings } from '../../../shared/layout-defaults'
import { defaultThemeSettings, forgetLegacyTheme, initializeTheme, readLegacyTheme } from './app-theme'
import { defaultAppearance, type Appearance } from '../../../shared/appearance-settings'
import type { Settings } from '../../../shared/settings'

export function useSettings() {
  const current = useRef<Settings | null>(null)
  const [settings, setSettings] = useState<Settings>(defaultSettings)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  const update = useCallback(async (change: (previous: Settings) => Settings, appearance?: Appearance) => {
    if (!current.current) return false
    const next = change(current.current)
    current.current = next
    setSettings(next)
    setError('')
    try {
      await window.wu.invoke('settings:set', { ...next, appearance })
      return true
    } catch (cause) {
      if (current.current === next) setError(`Impossible d’enregistrer les réglages (${String(cause)})`)
      return false
    }
  }, [])

  useEffect(() => {
    let active = true
    window.wu.invoke('settings:get', {}).then(
      (saved) => {
        if (!active) return
        current.current = saved
        setSettings(saved)
        const legacy = readLegacyTheme()
        initializeTheme({
          read: () => saved.theme ?? legacy ?? defaultThemeSettings,
          write: (theme) => void update((previous) => ({ ...previous, theme })),
        })
        if (saved.theme) forgetLegacyTheme()
        else if (legacy) {
          void update((previous) => ({ ...previous, theme: legacy })).then((written) => {
            if (written) forgetLegacyTheme()
          })
        }
        setReady(true)
      },
      (cause: unknown) => {
        if (active) setError(`Impossible de lire les réglages (${String(cause)})`)
      },
    )
    return () => {
      active = false
    }
  }, [update])

  const updateAppearance = useCallback((appearance: Appearance) => {
    void update((previous) => ({ ...previous, appearance: { ...previous.appearance, ...appearance } }), appearance)
  }, [update])
  const appearance = { ...defaultAppearance, ...settings.appearance }

  return { settings, ready, error, update, appearance, updateAppearance }
}
