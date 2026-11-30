import * as THREE from 'three'
import { merge, transformedGeometry } from '../geometry'
import type { Materials } from '../materials'

export function batchMascot(root: THREE.Group, pivots: THREE.Group[], materials: Materials) {
  const meshes: THREE.Mesh<THREE.BufferGeometry, THREE.Material>[] = []
  root.updateMatrixWorld(true)
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) meshes.push(object)
  })

  // Chaque os conserve son pivot, avec un maillage coloré et les contours de la maquette.
  const pivotSet = new Set<THREE.Object3D>([root, ...pivots])
  const batches = new Map<THREE.Object3D, Map<THREE.Material, THREE.BufferGeometry[]>>()
  const originals = new Set<THREE.BufferGeometry>()
  for (const object of meshes) {
    let pivot = object.parent!
    while (!pivotSet.has(pivot)) pivot = pivot.parent!
    const relative = pivot.matrixWorld.clone().invert().multiply(object.matrixWorld)
    const geometry = transformedGeometry(object.geometry, relative)
    const material = object.material instanceof THREE.MeshToonMaterial ? materials.colored : object.material
    if (object.material instanceof THREE.MeshToonMaterial) {
      const { r, g, b } = object.material.color
      const colors = new Float32Array(geometry.getAttribute('position').count * 3)
      for (let i = 0; i < colors.length; i += 3) {
        colors[i] = r
        colors[i + 1] = g
        colors[i + 2] = b
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    }
    if (!batches.has(pivot)) batches.set(pivot, new Map())
    const batch = batches.get(pivot)!
    if (!batch.has(material)) batch.set(material, [])
    batch.get(material)!.push(geometry)
    originals.add(object.geometry)
  }

  for (const object of meshes) object.removeFromParent()
  for (const geometry of originals) geometry.dispose()
  for (const [pivot, batch] of batches) {
    for (const [material, parts] of batch) {
      const object = new THREE.Mesh(merge(parts), material)
      object.castShadow = material === materials.colored
      pivot.add(object)
    }
  }
}
