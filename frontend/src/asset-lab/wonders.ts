import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Wonder } from '../lib/island-plan'
import garden from './models/mobius.glb?url'
import gardenFar from './models/mobius-far.glb?url'
import planet from './models/planet.glb?url'
import planetFar from './models/planet-far.glb?url'

import jelly from './models/jelly.glb?url'
import jellyFar from './models/jelly-far.glb?url'
import chrono from './models/chrono.glb?url'
import chronoFar from './models/chrono-far.glb?url'

const motions: Record<string, string> = {
  Orb: 'transformed.y += .38 + .36 * sin(1.24 * wonderTime) + .24*growth;',
  Tendrils: `
    float flex = smoothstep(1.6,4.6,position.y);
    float wave = wonderTime*1.32 + position.y*1.7 + position.z;
    transformed.xz += flex * vec2(.28*sin(wave),.21*cos(wave));
    transformed.y += flex*(.13*sin(wave*.75)+.34*growth);`,
  Hands: `
    bool hour = color.r>.9 && color.g<.26 && color.b>.18;
    float a = -wonderTime*(hour ? .035 : .42);
    transformed.xy = mat2(cos(a),sin(a),-sin(a),cos(a))*(position.xy-vec2(0.,2.28))+vec2(0.,2.28);`,
  Ribbon: `
    float arc = atan(position.y-2.62,position.x);
    float bloom = smoothstep(.58,.9,color.r)*(1.-smoothstep(.32,.64,color.g));
    transformed.xy += bloom*(.035+.08*growth)*vec2(cos(arc),sin(arc))*sin(arc*3.-wonderTime*1.35);`,
}

const assets = { mobius: [garden, gardenFar], planet: [planet, planetFar], jelly:[jelly,jellyFar], chrono:[chrono,chronoFar] }

export async function loadWonder(id: Wonder, time: {value:number}, far=false, growth=0) {
  const {scene} = await new GLTFLoader().loadAsync(assets[id][far ? 1 : 0])
  scene.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    obj.userData.unique = true
    obj.castShadow = obj.receiveShadow = true
    // The band has one continuous side. Both faces must be visible along the twist.
    const motion = motions[obj.name]
    if (motion && id!=='mobius') obj.material = obj.material.clone()
    const mat: T.MeshStandardMaterial = obj.material
    mat.side = T.DoubleSide
    mat.roughness = .53
    mat.emissive.setHex(growth === 1 ? 0x68401b : 0x15546b)
    mat.emissiveIntensity = growth
    if (id==='mobius') mat.color.setRGB(.83+.17*growth,.94+.06*growth,.97)

    if (motion) {
      obj.frustumCulled = false
      mat.customProgramCacheKey = () => 'wonder-' + obj.name
      mat.onBeforeCompile = shader => {
        shader.uniforms.wonderTime = time
        shader.uniforms.growth = {value:growth}
        shader.vertexShader = 'uniform float wonderTime, growth;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n' + motion,
        )
      }
    }
  })
  return scene
}

export async function valleyWonder(id: Wonder, time: {value:number}, far: boolean, mastery?: number) {
  const model = await loadWonder(id, time, far, mastery ?? 0)
  model.position.set(.42, 1.09, -1.36)
  model.rotation.y = .17
  return model
}
