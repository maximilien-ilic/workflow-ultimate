import { PerspectiveCamera, Vector2, type WebGLRenderer } from 'three'

const home = { yaw: 0.78, pitch: 0.56, distance: 40 }

export function createCityCamera() {
  const camera = new PerspectiveCamera(42, 1, 0.1, 200)
  const size = new Vector2()
  const view = { ...home }

  return {
    camera,
    frame(host: HTMLElement, renderer: WebGLRenderer, scale: number) {
      const { clientWidth: width, clientHeight: height } = host
      if (!width || !height) return false
      renderer.getSize(size)
      if (size.x !== width || size.y !== height) renderer.setSize(width, height, false)
      const aspect = width / height
      const zoom = view.distance * Math.max(1, 1.15 / aspect) * scale
      camera.aspect = aspect
      camera.far = Math.max(200 * scale, zoom + 100)
      camera.updateProjectionMatrix()
      const horizontal = Math.cos(view.pitch) * zoom
      camera.position.set(
        Math.sin(view.yaw) * horizontal,
        Math.sin(view.pitch) * zoom,
        Math.cos(view.yaw) * horizontal,
      )
      camera.lookAt(0, 0.6, 0)
      camera.updateMatrixWorld()
      return true
    },
    orbit(dx: number, dy: number) {
      view.yaw -= dx * 0.006
      view.pitch = Math.max(0.2, Math.min(1.3, view.pitch + dy * 0.004))
    },
    zoom(delta: number) {
      view.distance = Math.max(16, Math.min(70, view.distance * (1 + delta * 0.001)))
    },
    reset() {
      Object.assign(view, home)
    },
  }
}
