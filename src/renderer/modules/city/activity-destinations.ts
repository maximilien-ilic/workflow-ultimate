import type { CityAgent } from './city-data'

type ActivityPlace = 'observatory' | 'lighthouse'
type Destination = ActivityPlace | undefined
type Stay = { place: Destination; candidate: Destination; since: number }

export const minimumActivityDuration = 3000

export function createActivityDestinations() {
  let stays = new Map<string, Stay>()
  return (agents: readonly CityAgent[], now: number) => {
    const next = new Map<string, Stay>()
    const places = new Map<string, ActivityPlace>()
    let delay: number | undefined
    for (const { session, activity } of agents) {
      if (session.state !== 'working' || !activity) continue
      const candidate = activity === 'tests' ? 'observatory' : activity === 'review' ? 'lighthouse' : undefined
      const stay = stays.get(session.id) ?? { place: undefined, candidate, since: now }
      if (stay.candidate !== candidate) {
        stay.candidate = candidate
        stay.since = now
      }
      if (stay.place !== candidate) {
        const remaining = minimumActivityDuration - (now - stay.since)
        if (remaining <= 0) stay.place = candidate
        else delay = Math.min(delay ?? remaining, remaining)
      }
      next.set(session.id, stay)
      if (stay.place) places.set(session.id, stay.place)
    }
    stays = next
    return { places, delay }
  }
}
