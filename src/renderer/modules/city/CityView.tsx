import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { stateLabel } from '../agents/agent-store'
import type { Appearance } from '../../../shared/appearance-settings'
import { EffectLayer } from '../shell/EffectLayer'
import { Button } from '../shell/design-primitives'
import { getThemeColors, subscribeTheme } from '../shell/app-theme'
import { selectCityMascots } from './agent-selection'
import { BadgeText, Bubble, JobIcon } from './AgentBadge'
import { shownBubble } from './bubbles'
import { CityAgents, listAgents } from './CityAgents'
import { landmarkLabels, type CityData } from './city-data'
import { createCityScene } from './scene'
import { useBubbles } from './use-bubbles'
import './city.css'

export default function CityView({
  data,
  appearance,
  onOpenTerminal,
}: {
  data: CityData
  appearance: Required<Appearance>
  onOpenTerminal: (id: string) => void
}) {
  const colors = useSyncExternalStore(subscribeTheme, getThemeColors)
  const [selectedId, setSelectedId] = useState<string>()
  const [paused, setPaused] = useState(false)
  const [failed, setFailed] = useState(false)
  const [ready, setReady] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const portrait = useRef<HTMLDivElement>(null)
  const scene = useRef<ReturnType<typeof createCityScene>>(null)
  const pins = useRef({ agents: new Map<string, HTMLElement>(), places: new Map<string, HTMLElement>() })
  const bubbles = useBubbles()
  const agents = useMemo(() => listAgents(data.agents, data.worktrees), [data.agents, data.worktrees])
  const mascots = useMemo(
    () => selectCityMascots(agents, new Set(data.worktrees.map(({ path }) => path))),
    [agents, data.worktrees],
  )
  const listOnly = agents.length - mascots.length
  const selected = agents.find(({ session }) => session.id === selectedId) ?? agents[0]
  const portraitSession = selected?.session

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        scene.current = createCityScene(viewport.current!, pins.current, setSelectedId, () => setFailed(true))
        setReady(true)
      } catch (error) {
        console.warn('Impossible d’initialiser la ville 3D', error)
        setFailed(true)
      }
    })
    return () => {
      cancelAnimationFrame(frame)
      scene.current?.dispose()
      scene.current = null
    }
  }, [])

  useEffect(() => {
    if (!failed) return
    scene.current?.dispose()
    scene.current = null
  }, [failed])

  useEffect(() => {
    if (!ready || failed) return
    scene.current?.recolor(colors)
  }, [colors, ready, failed])

  useEffect(() => {
    if (!ready || failed) return
    scene.current?.pause(paused)
  }, [paused, ready, failed])

  useEffect(() => {
    if (!ready || failed) return
    scene.current?.update(data, mascots)
  }, [data, mascots, ready, failed])

  const drawPortrait = useEffectEvent(() => {
    if (!portrait.current || !portraitSession) return
    try {
      scene.current?.portrait(portrait.current, portraitSession)
    } catch (error) {
      console.warn('Portrait 3D indisponible', error)
      delete portrait.current.dataset.portrait
    }
  })

  const portraitId = portraitSession?.id
  const portraitState = portraitSession?.state
  useEffect(() => {
    if (ready && !failed) drawPortrait()
  }, [portraitId, portraitState, ready, failed])

  const labels = [
    ...Object.entries(landmarkLabels),
    ...data.worktrees.map(({ path, label }) => [path, label] as const),
  ]

  return (
    <section className="city-view" aria-label="Ville">
      <div className="city-landscape">
        <div className="city-viewport" ref={viewport} hidden={failed}>
          {ready && !failed && <EffectLayer appearance={appearance} />}
          {labels.map(([id, label]) => (
            <span
              key={id}
              className="city-pin city-place-pin"
              aria-hidden="true"
              ref={(element) => {
                if (element) pins.current.places.set(id, element)
                else pins.current.places.delete(id)
              }}
            >
              {label}
            </span>
          ))}
          {mascots.map(({ session, label, tree, species, task, activity }) => {
            const bubble = shownBubble(session.state, activity, bubbles.bySession.get(session.id) ?? [])
            return (
              <div
                key={session.id}
                className="city-pin city-agent-pin"
                ref={(element) => {
                  if (element) pins.current.agents.set(session.id, element)
                  else pins.current.agents.delete(session.id)
                }}
              >
                <Bubble bubble={bubble} />
                <Button
                  className="city-badge"
                  aria-label={`${label}, ${stateLabel[session.state].text}, ${tree}. Bulle : ${bubble.text}`}
                  aria-pressed={selected?.session.id === session.id}
                  aria-controls="city-agent-sheet"
                  title={label}
                  onClick={() => setSelectedId(session.id)}
                >
                  <JobIcon species={species} agent={session.agent} />
                  <BadgeText session={session} name={task ?? species} species={species} />
                </Button>
              </div>
            )
          })}
        </div>
        {failed ? (
          <p className="city-message" role="status">
            WebGL est indisponible. Retrouvez les sessions dans la liste des agents.
          </p>
        ) : (
          <div className="city-controls">
            <Button aria-pressed={paused} onClick={() => setPaused((value) => !value)}>
              Pause
            </Button>
            <Button onClick={() => scene.current?.recenter()}>Recentrer</Button>
            {listOnly > 0 && <span className="city-overflow">+ {listOnly} dans la liste</span>}
          </div>
        )}
      </div>
      <CityAgents
        agents={agents}
        selected={selected}
        portrait={portrait}
        bubbles={bubbles}
        onSelect={setSelectedId}
        onOpenTerminal={onOpenTerminal}
      />
    </section>
  )
}
