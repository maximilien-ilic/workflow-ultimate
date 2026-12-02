import type { Appearance } from '../../../shared/appearance-settings'
import type { WorktreeSelection } from '../projects/workspace'
import { terminalStore } from '../terminals/terminal-store'
import CityView from './CityView'
import { useCityData } from './use-city-data'

function showTerminal(id: string) {
  terminalStore.showPane(id)
}

export default function CityWorkspace({ targets, appearance }: {
  targets: WorktreeSelection[]
  appearance: Required<Appearance>
}) {
  const data = useCityData(targets)
  return <CityView data={data} appearance={appearance} onOpenTerminal={showTerminal} />
}
