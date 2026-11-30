import * as THREE from 'three'

// La maquette r128 utilisait les valeurs CSS directement et une sortie LinearEncoding.
export function lacquerColor(style: string) {
  return new THREE.Color().setStyle(style, THREE.LinearSRGBColorSpace)
}

export function createMaterials() {
  const steps = new THREE.DataTexture(new Uint8Array([150, 205, 240, 255]), 4, 1, THREE.RedFormat)
  steps.minFilter = steps.magFilter = THREE.NearestFilter
  steps.needsUpdate = true

  const materials: THREE.Material[] = []
  function toon(style?: string) {
    const material = new THREE.MeshToonMaterial({ gradientMap: steps })
    if (style) material.color.copy(lacquerColor(style))
    materials.push(material)
    return material
  }

  const outline = new THREE.MeshBasicMaterial({ color: lacquerColor('#3a1620'), side: THREE.BackSide })
  outline.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      'vec3 transformed = position + normalize(normal) * .018;',
    )
  }
  const sphereOutline = new THREE.MeshBasicMaterial({ color: outline.color, side: THREE.BackSide })
  const colored = toon()
  colored.vertexColors = true
  colored.side = THREE.DoubleSide
  materials.push(outline, sphereOutline)

  const carved = {
    wood: toon('#c98f5f'),
    woodDark: toon('#7a4a36'),
    metal: toon('#9fb0bb'),
    stone: toon('#d9c9c8'),
    gold: toon('#e8b84a'),
    blush: toon('#f39aa5'),
  }
  const town = {
    salt: toon(),
    lake: toon(),
    tree: toon(),
    wall: toon(),
    roof: toon(),
    trim: toon(),
    deep: toon(),
    raised: toon(),
    lit: toon(),
    green: toon(),
    ridge: toon(),
    path: toon(),
    sky: toon(),
    ...carved,
  }

  return {
    toon,
    town,
    outline,
    sphereOutline,
    colored,
    dispose() {
      for (const material of materials) material.dispose()
      steps.dispose()
    },
  }
}

export type Materials = ReturnType<typeof createMaterials>
