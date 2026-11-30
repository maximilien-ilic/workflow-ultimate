import type { ThemeColors } from '../../../shared/theme-settings'
import * as THREE from 'three'
import type { CityData } from './city-data'
import { createActivityDestinations } from './activity-destinations'
import { createWalkers } from './agent-movement'
import { buildTown } from './buildings/town'
import { createTownKit } from './buildings/town-kit'
import { createMascots } from './mascots/mascot'
import { createMaterials, lacquerColor } from './materials'
import { citySceneScale, layoutCity } from './placement'
import { placeAgentPins } from './pin-layout'
import { createPortraits } from './portrait'
import { createCityCamera } from './scene-camera'
import { bindCityInput } from './scene-input'
import { recolorCity } from './scene-theme'

type CityPins = { agents: Map<string, HTMLElement>; places: Map<string, HTMLElement> }
const initialLayout = layoutCity([])
const maxFrameStep = 0.05

export function createCityScene(
  host: HTMLElement,
  pins: CityPins,
  onPick: (id: string) => void,
  onContextLost: () => void,
) {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  const canvas = renderer.domElement
  canvas.setAttribute('aria-hidden', 'true')
  canvas.className = 'city-canvas'
  host.prepend(canvas)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap

  const scene = new THREE.Scene()
  const fog = new THREE.Fog(0xffffff, 38, 90)
  scene.fog = fog
  // Les intensités historiques de r128 étaient multipliées par π avant l’éclairage toon.
  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 0.57 * Math.PI)
  const sun = new THREE.DirectionalLight(lacquerColor('#fff1e6'), 0.48 * Math.PI)
  sun.position.set(14, 22, 10)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  scene.add(hemi, sun)

  const materials = createMaterials()
  const kit = createTownKit(materials)
  const mascots = createMascots(materials)
  const walkers = createWalkers(mascots, scene)
  const portraits = createPortraits(mascots)
  const view = createCityCamera()
  const { camera } = view
  const projection = new THREE.Vector3()
  const ray = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  const media = matchMedia('(prefers-reduced-motion: reduce)')
  let town: ReturnType<typeof buildTown> | undefined
  let layout = initialLayout
  let scale = 1
  let paused = false
  let raf = 0
  let last: number | undefined
  let time = 0
  let contextLost = false
  let activityTimer: ReturnType<typeof setTimeout> | undefined
  const resolveDestinations = createActivityDestinations()

  function projectPin(x: number, y: number, z: number, width: number, height: number) {
    projection.set(x, y, z).project(camera)
    if (Math.abs(projection.z) >= 1 || Math.abs(projection.x) >= 1 || Math.abs(projection.y) >= 1) return
    return { x: ((projection.x + 1) / 2) * width, y: ((1 - projection.y) / 2) * height }
  }

  function pinPlace(element: HTMLElement | undefined, x: number, z: number, width: number, height: number) {
    if (!element) return
    const point = projectPin(x, 0.2, z, width, height)
    element.style.visibility = point ? 'visible' : 'hidden'
    if (!point) return
    const labelWidth = element.offsetWidth
    const labelHeight = element.offsetHeight
    const bounds = { left: point.x - labelWidth / 2, top: point.y - labelHeight, width: labelWidth, height: labelHeight }
    element.style.transform = `translate(${bounds.left}px, ${bounds.top}px)`
    return bounds
  }

  function pinAgents(width: number, height: number, buildings: NonNullable<ReturnType<typeof pinPlace>>[]) {
    const candidates: { element: HTMLElement; x: number; y: number; width: number; height: number }[] = []
    const hidden: HTMLElement[] = []
    walkers.forEach((id, { root }) => {
      const element = pins.agents.get(id)
      if (!element) return
      const point = projectPin(root.position.x, 2.5 * root.scale.y, root.position.z, width, height)
      if (point) candidates.push({ element, ...point, width: element.offsetWidth, height: element.offsetHeight })
      else hidden.push(element)
    })
    const layout = placeAgentPins(candidates, width, height, buildings)
    for (const [index, { element }] of candidates.entries()) {
      const box = layout[index]
      element.style.visibility = box ? 'visible' : 'hidden'
      if (box) element.style.transform = `translate(${box.left}px, ${box.top}px)`
    }
    for (const element of hidden) element.style.visibility = 'hidden'
  }

  function frame(timestamp: number) {
    raf = 0
    if (document.hidden || contextLost || !view.frame(host, renderer, scale)) return
    const animate = !paused && !media.matches && (walkers.size > 0 || town?.moves())
    if (animate) {
      const dt = Math.min(maxFrameStep, (timestamp - (last ?? timestamp)) / 1000)
      last = timestamp
      time += dt
      walkers.pose(dt, false)
    } else last = undefined
    town?.pose(media.matches ? 0 : time)
    renderer.render(scene, camera)
    const { clientWidth: width, clientHeight: height } = host
    const buildings = []
    for (const [id, place] of [...Object.entries(layout.landmarks), ...layout.sites]) {
      const bounds = pinPlace(pins.places.get(id), place.x, place.z, width, height)
      if (bounds) buildings.push(bounds)
    }
    pinAgents(width, height, buildings)
    if (animate) invalidate()
  }

  function invalidate() {
    if (!raf && !document.hidden && !contextLost) raf = requestAnimationFrame(frame)
  }

  function updateActivity(data: CityData, mascots: CityData['agents']) {
    clearTimeout(activityTimer)
    const { places, delay } = resolveDestinations(mascots, performance.now())
    town?.update(data, places)
    walkers.update(mascots, layout, places, paused || media.matches)
    if (delay !== undefined) activityTimer = setTimeout(() => updateActivity(data, mascots), Math.ceil(delay))
    invalidate()
  }

  function stop() {
    cancelAnimationFrame(raf)
    raf = 0
    last = undefined
  }

  function onVisibility() {
    if (document.hidden) stop()
    else invalidate()
  }

  function onMotion() {
    if (media.matches) walkers.settle()
    invalidate()
  }

  function onLoss(event: Event) {
    event.preventDefault()
    contextLost = true
    stop()
    onContextLost()
  }

  function pick(x: number, y: number) {
    const bounds = canvas.getBoundingClientRect()
    pointer.set(((x - bounds.left) / bounds.width) * 2 - 1, 1 - ((y - bounds.top) / bounds.height) * 2)
    ray.setFromCamera(pointer, camera)
    let closest = Infinity
    let id: string | undefined
    walkers.forEach((candidate, { root }) => {
      const hit = ray.intersectObject(root)[0]
      if (!hit || hit.distance >= closest) return
      closest = hit.distance
      id = candidate
    })
    if (id) onPick(id)
  }

  const unbind = bindCityInput(
    canvas,
    (dx, dy) => {
      view.orbit(dx, dy)
      invalidate()
    },
    (delta) => {
      view.zoom(delta)
      invalidate()
    },
    pick,
  )
  const resize = new ResizeObserver(invalidate)
  resize.observe(host)
  document.addEventListener('visibilitychange', onVisibility)
  media.addEventListener('change', onMotion)
  canvas.addEventListener('webglcontextlost', onLoss)

  return {
    update(data: CityData, mascots: CityData['agents']) {
      if (
        !town ||
        layout.sites.size !== data.worktrees.length ||
        data.worktrees.some(({ path }) => !layout.sites.has(path))
      ) {
        town?.dispose()
        layout = layoutCity(data.worktrees.map(({ path }) => path))
        town = buildTown(scene, layout, kit)
        scale = citySceneScale(layout.radius)
        fog.near = 38 * scale
        fog.far = 90 * scale
        const extent = 24 * scale
        Object.assign(sun.shadow.camera, {
          left: -extent,
          right: extent,
          top: extent,
          bottom: -extent,
          far: 75 * scale,
        })
        sun.shadow.camera.updateProjectionMatrix()
      }
      updateActivity(data, mascots)
    },
    recolor(colors: ThemeColors) {
      recolorCity(colors, materials, scene, fog, hemi)
      invalidate()
    },
    pause(value: boolean) {
      paused = value
      invalidate()
    },
    recenter() {
      view.reset()
      invalidate()
    },
    portrait: portraits.draw,
    dispose() {
      clearTimeout(activityTimer)
      stop()
      unbind()
      resize.disconnect()
      canvas.removeEventListener('webglcontextlost', onLoss)
      media.removeEventListener('change', onMotion)
      document.removeEventListener('visibilitychange', onVisibility)
      portraits.dispose()
      town?.dispose()
      mascots.dispose()
      materials.dispose()
      sun.shadow.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
