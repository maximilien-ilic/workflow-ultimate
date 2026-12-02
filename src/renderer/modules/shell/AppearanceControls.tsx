import { useSyncExternalStore } from 'react'
import {
  backgroundLabels, effectLabels, maxEffectIntensity, maxOpacity, minEffectIntensity,
  minPanelOpacity, minTerminalOpacity, snowModes, themeChoice, themeChoiceLabel, type Appearance,
} from '../../../shared/appearance-settings'
import { getThemeBackground, subscribeTheme } from './app-theme'
import { Button } from './design-primitives'
import { BackgroundCanvas } from './LacRougeLandscape'

const backgroundChoices = Object.entries({ [themeChoice]: themeChoiceLabel, ...backgroundLabels }) as
  [Required<Appearance>['background'], string][]

export function AppearanceControls({ appearance, onChange }: {
  appearance: Required<Appearance>
  onChange: (patch: Appearance) => void
}) {
  const themeBackground = useSyncExternalStore(subscribeTheme, getThemeBackground)
  return (
    <section className="shell-tile appearance-controls" aria-labelledby="appearance-title">
      <h3 id="appearance-title">Fond et tuiles</h3>
      <div className="background-presets">
        {backgroundChoices.map(([kind, label]) => (
          <Button key={kind} aria-pressed={kind === appearance.background} onClick={() => onChange({ background: kind })}>
            <BackgroundCanvas kind={kind === themeChoice ? themeBackground : kind} preview />
            <span>{label}</span>
          </Button>
        ))}
      </div>
      <div className="appearance-options">
        <label>
          <input type="checkbox" checked={appearance.liveBackground}
            onChange={(event) => onChange({ liveBackground: event.currentTarget.checked })} />
          Fond vivant
        </label>
        <label>
          Effet
          <select value={appearance.effect} onChange={(event) => {
            const effect = event.currentTarget.value as Required<Appearance>['effect']
            onChange({ effect })
          }}>
            <option value={themeChoice}>{themeChoiceLabel}</option>
            {Object.entries(effectLabels).map(([effect, label]) => <option key={effect} value={effect}>{label}</option>)}
          </select>
        </label>
        <label>
          Neige
          <select disabled={appearance.effect !== themeChoice} value={appearance.snow} onChange={(event) => {
            const mode = event.currentTarget.value as Required<Appearance>['snow']
            onChange({ snow: mode })
          }}>
            {Object.entries(snowModes).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
          </select>
        </label>
      </div>
      {([
        ['effectIntensity', 'Intensité de l’effet', minEffectIntensity, maxEffectIntensity],
        ['terminalOpacity', 'Opacité des terminaux', minTerminalOpacity, maxOpacity],
        ['panelOpacity', 'Opacité des panneaux', minPanelOpacity, maxOpacity],
      ] as const).map(([key, label, min, max]) => (
        <div className="appearance-range" key={key}>
          <label htmlFor={key}>{label}</label>
          <input type="range" id={key} min={min} max={max} value={appearance[key]}
            aria-valuetext={`${appearance[key]} %`}
            onChange={(event) => onChange({ [key]: event.currentTarget.valueAsNumber })} />
          <span aria-hidden="true">{appearance[key]} %</span>
        </div>
      ))}
    </section>
  )
}
