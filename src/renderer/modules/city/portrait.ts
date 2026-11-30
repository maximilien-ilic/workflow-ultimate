import * as THREE from 'three'
import type { AgentSession } from '../../../shared/ipc'
import { type createMascots, poseMascot } from './mascots/mascot'
import { speciesFor } from './placement'
import { lacquerColor } from './materials'

export function createPortraits(mascots: ReturnType<typeof createMascots>) {
  let renderer: THREE.WebGLRenderer | undefined
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(30, 1.13, 0.1, 30)
  const sun = new THREE.DirectionalLight(lacquerColor('#fff3e8'), 0.55 * Math.PI)
  sun.position.set(3, 5, 4)
  scene.add(sun, new THREE.HemisphereLight(0xffffff, lacquerColor('#f2b7c2'), 0.62 * Math.PI))
  camera.position.set(0, 1.75, 5.5)
  camera.lookAt(0, 1.16, 0)

  return {
    draw(host: HTMLElement, { id, agent, state }: AgentSession) {
      if (!renderer) {
        renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace
        renderer.setSize(266, 236, false)
      }
      if (renderer.domElement.parentElement !== host) host.append(renderer.domElement)
      const mascot = mascots.build(speciesFor(id), agent)
      mascot.root.rotation.y = 0.25
      poseMascot(mascot, 0, state, false, true)
      scene.add(mascot.root)
      try {
        renderer.render(scene, camera)
        host.dataset.portrait = 'ready'
      } finally {
        mascot.root.removeFromParent()
      }
    },
    dispose() {
      delete renderer?.domElement.parentElement?.dataset.portrait
      renderer?.domElement.remove()
      renderer?.dispose()
      renderer?.forceContextLoss()
    },
  }
}
