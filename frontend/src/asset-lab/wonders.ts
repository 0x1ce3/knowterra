import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Wonder } from '../lib/island-plan'
import garden from './models/mobius.glb?url'
import gardenFar from './models/mobius-far.glb?url'
import planet from './models/planet.glb?url'
import planetFar from './models/planet-far.glb?url'

const assets = { mobius: [garden, gardenFar], planet: [planet, planetFar] }

export async function loadWonder(id: Wonder, time: {value:number}, far=false, complete=false) {
  const {scene} = await new GLTFLoader().loadAsync(assets[id][far ? 1 : 0])
  scene.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    obj.userData.unique = true
    obj.castShadow = obj.receiveShadow = true
    // The band has one continuous side. Both faces must be visible along the twist.
    const orb = obj.name === 'Orb'
    if (orb) obj.material = obj.material.clone()
    const mat: T.MeshStandardMaterial = obj.material
    mat.side = T.DoubleSide
    mat.roughness = .53
    if (complete) mat.emissive.setHex(0x442110)
    if (orb) {
      obj.frustumCulled = false
      mat.customProgramCacheKey = () => 'planet-rise'
      mat.onBeforeCompile = shader => {
        shader.uniforms.wonderTime = time
        shader.vertexShader = 'uniform float wonderTime;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\ntransformed.y += .38 + .36 * sin(1.24 * wonderTime);',
        )
      }
    }
  })
  return scene
}

export async function valleyWonder(id: Wonder, time: {value:number}, far: boolean, mastery?: number) {
  const model = await loadWonder(id, time, far, mastery === 1)
  model.position.set(.42, 1.09, -1.36)
  model.rotation.y = .17
  return model
}
