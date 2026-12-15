import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mounts, type Island, type Wonder } from '../lib/island-plan'
import garden from './models/mobius.glb?url'
import gardenFar from './models/mobius-far.glb?url'
import planet from './models/planet.glb?url'
import planetFar from './models/planet-far.glb?url'

import jelly from './models/jelly.glb?url'
import jellyFar from './models/jelly-far.glb?url'
import chrono from './models/chrono.glb?url'
import chronoFar from './models/chrono-far.glb?url'

import antlers from './models/antlers.glb?url'
import antlersFar from './models/antlers-far.glb?url'
import scroll from './models/scroll.glb?url'
import scrollFar from './models/scroll-far.glb?url'
import starflower from './models/starflower.glb?url'
import starflowerFar from './models/starflower-far.glb?url'
import droplet from './models/droplet.glb?url'
import dropletFar from './models/droplet-far.glb?url'

const motions: Record<string, string> = {
  GroveHorns: `
    float canopy = smoothstep(3.15,4.8,position.y);
    transformed.x += .066*canopy*sin(wonderTime*1.37+position.x);
    transformed.y += canopy*.17*growth;`,
  Inkfall: `
    float spill = 1.-smoothstep(.78,2.43,position.y);
    transformed.x += .045*spill*sin(3.7*position.y+wonderTime*2.9);
    transformed.z += .034*spill*sin(5.*position.y+position.x+wonderTime*3.4);`,
  Nova: `
    float phase = sin(wonderTime*1.35);
    transformed.y += .29*phase+.18*growth;
    transformed.x += .13*cos(wonderTime*1.35);`,
  Inversion: `
    transformed.y += .14*sin(wonderTime*1.21)+.12*growth;`,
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

const assets = { mobius: [garden, gardenFar], planet: [planet, planetFar], jelly:[jelly,jellyFar], chrono:[chrono,chronoFar],
  antlers:[antlers,antlersFar], scroll:[scroll,scrollFar],
  starflower:[starflower,starflowerFar], droplet:[droplet,dropletFar] }

export async function loadWonder(id: Wonder, time: {value:number}, far=false, growth=0) {
  const {scene} = await new GLTFLoader().loadAsync(assets[id][far ? 1 : 0])
  scene.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return
    obj.userData.unique = true
    obj.castShadow = obj.receiveShadow = true
    // The band has one continuous side. Both faces must be visible along the twist.
    const motion = motions[obj.name]
    if (motion && id!=='mobius' && id!=='antlers') obj.material = obj.material.clone()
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

export async function mountedWonder(island: Island, time: {value:number}, far: boolean, mastery?: number) {
  const model = await loadWonder(island.wonder!, time, far, mastery ?? 0)
  const [x,y,z,scale] = mounts[island.relief ?? island.climate]
  model.position.set(x,y,z)
  model.scale.setScalar(island.wonderScale ?? scale)
  model.rotation.y = .17
  return model
}
