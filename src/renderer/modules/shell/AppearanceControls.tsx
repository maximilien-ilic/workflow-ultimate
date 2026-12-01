import {
  backgroundLabels, maxOpacity, minPanelOpacity, minTerminalOpacity, snowModes,
  type Appearance, type Background,
} from '../../../shared/appearance-settings'
import { Button } from './design-primitives'
import { BackgroundCanvas } from './LacRougeLandscape'

const backgrounds = Object.entries(backgroundLabels) as [Background, string][]

export function AppearanceControls({ appearance, onChange }: {
  appearance: Required<Appearance>
  onChange: (patch: Appearance) => void
}) {
  return (
    <section className="shell-tile appearance-controls" aria-labelledby="appearance-title">
      <h3 id="appearance-title">Fond et tuiles</h3>
      <div className="background-presets">
        {backgrounds.map(([kind, label]) => (
          <Button key={kind} aria-pressed={kind === appearance.background} onClick={() => onChange({ background: kind })}>
            <BackgroundCanvas kind={kind} preview />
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
          Neige
          <select value={appearance.snow} onChange={(event) => {
            const mode = event.currentTarget.value as Required<Appearance>['snow']
            onChange({ snow: mode })
          }}>
            {Object.entries(snowModes).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
          </select>
        </label>
      </div>
      {([
        ['terminalOpacity', 'Opacité des terminaux', minTerminalOpacity],
        ['panelOpacity', 'Opacité des panneaux', minPanelOpacity],
      ] as const).map(([key, label, min]) => (
        <div className="appearance-range" key={key}>
          <label htmlFor={key}>{label}</label>
          <input type="range" id={key} min={min} max={maxOpacity} value={appearance[key]}
            aria-valuetext={`${appearance[key]} %`}
            onChange={(event) => onChange({ [key]: event.currentTarget.valueAsNumber })} />
          <span aria-hidden="true">{appearance[key]} %</span>
        </div>
      ))}
    </section>
  )
}
