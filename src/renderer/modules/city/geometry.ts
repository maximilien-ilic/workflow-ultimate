import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d)
export const cyl = (a: number, b: number, h: number, n = 18) => new THREE.CylinderGeometry(a, b, h, n)
export const cone = (r: number, h: number, n = 18) => new THREE.ConeGeometry(r, h, n)
export const ball = (r: number, n = 14) => new THREE.SphereGeometry(r, n, Math.ceil(n * 0.7))
export const tor = (r: number, t: number, arc = Math.PI * 2) => new THREE.TorusGeometry(r, t, 8, 30, arc)

export function lathe(points: [number, number][], segments = 28) {
  const curve = new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y)))
  const profile = curve.getPoints(20)
  for (const point of profile) point.x = Math.max(0.001, point.x)
  return new THREE.LatheGeometry(profile, segments)
}

export function tube(points: [number, number, number][], radius: number) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)))
  return new THREE.TubeGeometry(curve, 16, radius, 8)
}

export function turn<T extends THREE.Object3D>(object: T, x = 0, y = 0, z = 0): T {
  object.rotation.set(x, y, z)
  return object
}

export function group(parent: THREE.Object3D, x = 0, y = 0, z = 0) {
  const object = new THREE.Group()
  object.position.set(x, y, z)
  parent.add(object)
  return object
}

export function mesh<T extends THREE.Material>(
  geometry: THREE.BufferGeometry,
  material: T,
  parent: THREE.Object3D,
  x = 0,
  y = 0,
  z = 0,
  flat = false,
) {
  const object = new THREE.Mesh(geometry, material)
  object.position.set(x, y, z)
  object.userData.flat = flat
  parent.add(object)
  return object
}

export function extrude(shape: THREE.Shape, height: number, bevel: number) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  })
  return geometry.rotateX(-Math.PI / 2).translate(0, bevel, 0)
}

export function rbox(w: number, h: number, d: number, radius = 0.12) {
  const shape = new THREE.Shape()
  const bevel = Math.min(0.05, h * 0.2)
  const x = w / 2 - bevel
  const y = d / 2 - bevel
  const r = Math.min(radius, x, y)
  shape.moveTo(-x + r, -y)
  shape.lineTo(x - r, -y)
  shape.quadraticCurveTo(x, -y, x, -y + r)
  shape.lineTo(x, y - r)
  shape.quadraticCurveTo(x, y, x - r, y)
  shape.lineTo(-x + r, y)
  shape.quadraticCurveTo(-x, y, -x, y - r)
  shape.lineTo(-x, -y + r)
  shape.quadraticCurveTo(-x, -y, -x + r, -y)
  return extrude(shape, h, bevel)
}

export function randomFrom(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
}

export function transformedGeometry(source: THREE.BufferGeometry, matrix: THREE.Matrix4) {
  const geometry = source.clone()
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name)
  }
  if (!geometry.index) {
    geometry.setIndex(Array.from({ length: geometry.getAttribute('position').count }, (_, index) => index))
  }
  return geometry.applyMatrix4(matrix)
}

export function merge(parts: THREE.BufferGeometry[]) {
  const geometry = mergeGeometries(parts)!
  for (const part of parts) part.dispose()
  return geometry
}

export function disposeGeometries(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) geometries.add(object.geometry)
  })
  for (const geometry of geometries) geometry.dispose()
}
