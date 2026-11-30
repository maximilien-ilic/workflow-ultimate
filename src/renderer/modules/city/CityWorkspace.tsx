import type { WorktreeSelection } from '../projects/workspace'
import { terminalStore } from '../terminals/terminal-store'
import CityView from './CityView'
import { useCityData } from './use-city-data'

function showTerminal(id: string) {
  terminalStore.showPane(id)
}

export default function CityWorkspace({ targets }: { targets: WorktreeSelection[] }) {
  const data = useCityData(targets)
  return <CityView data={data} onOpenTerminal={showTerminal} />
}
