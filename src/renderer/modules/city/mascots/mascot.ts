import type * as THREE from 'three'
import type { AgentSession, AgentState } from '../../../../shared/ipc'
import { disposeGeometries } from '../geometry'
import type { Materials } from '../materials'
import type { Species } from '../placement'
import { bear } from './bear'
import { fox } from './fox'
import { heron } from './heron'
import { createMascotKit } from './kit'
import { batchMascot } from './mascot-batches'
import { otter } from './otter'
import { owl } from './owl'

const models = { renard: fox, héron: heron, loutre: otter, ours: bear, hibou: owl }
type Model = { root: THREE.Group; hasTail: boolean }

export function createMascots(materials: Materials) {
  const kit = createMascotKit(materials)
  const modelsByUniform = new Map<string, Model>()

  function template(species: Species, agent: AgentSession['agent']): Model {
    const key = `${species}:${agent}`
    const saved = modelsByUniform.get(key)
    if (saved) return saved

    const rig = kit.rig(agent)
    const details = models[species](rig)
    const { tail } = details
    const pivots = [rig.body, rig.head, ...rig.arms, ...rig.legs, ...rig.blink, details.tool]
    if (tail) pivots.push(tail)
    pivots.forEach((pivot, index) => {
      pivot.name = String(index)
    })
    batchMascot(rig.root, pivots, materials)
    const model = { root: rig.root, hasTail: Boolean(tail) }
    modelsByUniform.set(key, model)
    return model
  }

  return {
    build(species: Species, agent: AgentSession['agent']) {
      const model = template(species, agent)
      const root = model.root.clone()
      const pivots = Array.from({ length: model.hasTail ? 10 : 9 }, (_, index) =>
        root.getObjectByName(String(index))!,
      )
      return { root, pivots }
    },
    dispose() {
      for (const model of modelsByUniform.values()) disposeGeometries(model.root)
      kit.dispose()
    },
  }
}

export type Mascot = ReturnType<ReturnType<typeof createMascots>['build']>

export function poseMascot(mascot: Mascot, time: number, state: AgentState, moving: boolean, still: boolean) {
  const [body, head, leftArm, rightArm, leftLeg, rightLeg, leftEye, rightEye, tool, tail] = mascot.pivots
  const stride = still ? 0 : Math.sin(time * (moving ? 11 : 2.6))
  leftLeg!.rotation.x = moving ? stride * 0.75 : 0
  rightLeg!.rotation.x = -leftLeg!.rotation.x
  leftArm!.rotation.x = moving ? -stride * 0.6 : 0
  rightArm!.rotation.x = -leftArm!.rotation.x
  body!.position.y = moving ? Math.abs(stride) * 0.07 : stride * 0.015
  body!.rotation.z = moving ? stride * 0.04 : 0
  head!.rotation.y = still || moving ? 0 : Math.sin(time * 0.9) * 0.18
  head!.rotation.z = !moving && state === 'waiting' ? 0.14 : 0
  if (tail) tail.rotation.y = stride * 0.2
  const shut = (state === 'done' && !moving) || (!still && time % 3.7 < 0.13)
  leftEye!.scale.y = rightEye!.scale.y = shut ? 0.12 : 1
  tool!.visible = state === 'working'
}
