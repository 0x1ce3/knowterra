import { mountedWonder } from '../asset-lab/wonders'
import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clearingFor, type Island, type District } from './island-plan'
import { atmosphere } from './atmosphere'
import { folioTree, loadCrystals, riverCrystal } from './grove'
import { stageLandmark } from './landmarks'
import { freeInstance } from '../asset-lab/studio'
import { applyHabitat, palettes } from './habitat'
import { animateMeadow } from './meadow'
import fullGrove from '../asset-lab/models/grove.glb?url'
import fullCape from '../asset-lab/models/paper-cape.glb?url'
import fullIce from '../asset-lab/models/fjord.glb?url'
import fullMesa from '../asset-lab/models/mesa.glb?url'
import midIce from '../asset-lab/models/atlas-mid-fjord.glb?url'
import midMesa from '../asset-lab/models/atlas-mid-mesa.glb?url'
import midGrove from '../asset-lab/models/atlas-mid-grove.glb?url'
import midWhale from '../asset-lab/models/atlas-mid-L01.glb?url'
import midCape from '../asset-lab/models/atlas-mid-L02.glb?url'
import { Parts } from '../asset-lab/parts'

import climates from '../asset-lab/models/climates.json' with { type: 'json' }
import valley from '../asset-lab/models/valley.json' with { type: 'json' }
import fjord from '../asset-lab/models/atlas-fjord.glb?url'
import mesa from '../asset-lab/models/atlas-mesa.glb?url'
import grove from '../asset-lab/models/atlas-grove.glb?url'
import whale from '../asset-lab/models/atlas-L01.glb?url'
import book from '../asset-lab/models/atlas-L02.glb?url'

import crescent from '../asset-lab/models/crescent.glb?url'
import caldera from '../asset-lab/models/caldera.glb?url'
import lagoon from '../asset-lab/models/lagoon.glb?url'
import spine from '../asset-lab/models/spine.glb?url'
import bloom from '../asset-lab/models/bloom.glb?url'
import farcrescent from '../asset-lab/models/atlas-crescent.glb?url'
import farcaldera from '../asset-lab/models/atlas-caldera.glb?url'
import farlagoon from '../asset-lab/models/atlas-lagoon.glb?url'
import farspine from '../asset-lab/models/atlas-spine.glb?url'
import farbloom from '../asset-lab/models/atlas-bloom.glb?url'
import surfaces from '../asset-lab/models/landforms.json' with { type: 'json' }

export const surfaceModels = {crescent, caldera, lagoon, spine, bloom}
const capePads = valley.anchors.map(([x, y, z]) => [-x, y, z])
export function anchorsOf({ climate, landmark, relief }: Island) {
  if (relief) return surfaces[relief].anchors
  if (landmark === 'L02') return capePads
  return climate === 'grove' ? valley.anchors : climates[climate]
}

export function landing(d: District, total: number) {
  const { island, region, index } = d
  const cluster = region === undefined ? clearingFor(island, index) : { slot: region, count: total, offset: index }
  const slot = cluster.slot
  const [x, y, z] = anchorsOf(island)[slot]
  const p = new T.Vector3(x, y, z)
  if (cluster.count > 1) {
    const a = (Math.PI * 2 * cluster.offset) / cluster.count + (cluster.count === 2 ? 0 : 0.55)
    const radius = island.clusterSizes ? 1.14 : .81
    p.x += Math.cos(a) * radius
    p.z += Math.sin(a) * radius
  }
  return { slot, p }
}

export function islandPosition(i: number, n: number, narrow: boolean, seed: number) {
  // Coordinates in the camera's horizontal plane. A tidal channel separates
  // the near and far banks; in portrait keep labels in two staggered lanes.
  // Frame a passage between two banks. Keep a navigable gap even when
  // the front coast overlaps the far shore in projection.
  const banks = [
    [-6.15, 4.95, 0.12],
    [-6.55, -6.4, 1.19],
    [5.76, -5.55, 1.14],
    [6.3, 5.34, 0.53],
  ]
  const bend = [
    [-6.35, -5.8, 0.9],
    [-5.75, 5.05, 0.05],
    [6.25, 6.3, 1.28],
    [5.9, -6, 0.68],
  ]
  const pattern = (seed >>> 12) % 4
  let [x, z, y] = (pattern < 2 ? bend : banks)[i % 4]
  // The first four saved berths use the original camera composition.
  // Grow outwards on both banks without moving existing islands.
  if (n === 4 && i >= 4 && !narrow) x += Math.sign(x) * 13.8
  if (narrow) {
    const row = Math.floor(i / 2)
    const lane = n === 4 && row === 1 ? 1 - (i % 2) : i % 2
    x =
      n <= 2 || (n % 2 && i === n - 1)
        ? i % 2
          ? 1
          : -1
        : (lane ? 5.35 : -5.35) + 0.62 * Math.sin(row * 3 + 1)
    z = (n <= 2 ? i : row) * 17.8 + (lane ? 1 : -1) * 1.36
    y *= 0.42
  } else if (n < 4) {
    x = (i - (n - 1) / 2) * 12.2
    z = i === 1 ? -4 : 2 + i
  } else if (n > 4) {
    const columns = Math.ceil(n / 2)
    const row = Math.floor(i / columns)
    x = ((i % columns) - ((row ? n - columns : columns) - 1) / 2) * 12.4 + (row ? 2 : -2)
    z = row * 17 + 2.7 * Math.sin((i % columns) * 1.7 + 0.4) + 1.1 * Math.cos(i)
  }
  // Mirror the watershed and vary the ridge line, independent of learning state.
  if (!narrow) {
    const wave = Math.sin((seed % 127) * 0.45 + i * 2.1)
    x = (x + wave * (n === 4 ? 0.32 : 0.73)) * (seed & 1 ? -1 : 1)
    z += wave * (n === 4 ? 0.47 : 1.45)
    y += Math.sin((seed % 97) + i * 1.7) * 0.74
    if (n === 4 && pattern === 2) {
      x += z * 0.1
      z -= x * 0.12
    }
    // Break the two straight banks into staggered silhouettes. Keep the
    // navigation anchors, currents and picking on the same world positions.
    if (n === 4 && i < 4) {
      const offset = x < 0 ? -1 : 1
      z += offset * (z < 0 ? 1.38 : .82)
      y -= offset * (z < 0 ? .42 : .28)
      // Widen the channel, lift the skyline and stagger the two foreground rims.
      // Keep the learning order and coast slots independent of the camera.
      x += z * .105
      y += z < 0 ? .68 - offset*.24 : -.32 + offset*.16
      z += z < 0 ? -.65 : .18
    } else if (n === 3) {
      z += (i - 1) * 1.1
      y += i === 1 ? 1.4 : (1 - i) * .63
    }
  }
  return new T.Vector3(x, y, z).applyAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(15, 85))
}

// An actual strip in world space: the current follows the curve even on
// devices where WebGL limits lines to one physical pixel.
export function seaCurrent(
  curve: T.QuadraticBezierCurve3,
  lift: T.Vector2,
  clock: { value: number },
  coasts: Array<{ center: T.Vector3; radius: number }>,
  narrow: boolean,
  flowRate = 1,
) {
  const pos: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const steps = 80
  for (let i = 0; i <= steps; i++) {
    const t = i / steps,
      p = curve.getPoint(t),
      dir = curve.getTangent(t)
    const clearance = Math.min(
      ...coasts.map((c) => Math.hypot(p.x - c.center.x, p.z - c.center.z) - c.radius),
    )
    const width = (narrow ? 1.1 : 0.68) * T.MathUtils.smoothstep(clearance, -0.18, 0.68)
    for (const side of [-1, 1]) {
      pos.push(p.x + side * dir.z * width, p.y, p.z - side * dir.x * width)
      uv.push(t, side)
    }
    const j = i * 2
    if (i) indices.push(j - 2, j - 1, j, j, j - 1, j + 1)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  const material = new T.MeshBasicMaterial({
    transparent: true,
    side: T.DoubleSide,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
  material.forceSinglePass = true
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tideTime = clock
    shader.uniforms.flowRate = { value: flowRate }
    shader.uniforms.lift = { value: lift }
    shader.vertexShader =
      'uniform vec2 lift; varying vec2 lane;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nlane=uv; transformed.y+=mix(lift.x,lift.y,uv.x);',
      )
    shader.fragmentShader =
      'uniform float tideTime,flowRate; varying vec2 lane;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
   float x=lane.x, y=lane.y;
   float flow=6.28318*(x*3.-tideTime*flowRate*.44);
   float band=y-.084*sin(flow);
   float crest=pow(.5+.5*cos(flow),10.);
   float thread=1.-smoothstep(.014,.095,abs(band));
   float wake=1.-smoothstep(.005,.048,abs(y+.26*sin(12.*x+tideTime*.81)));
   float arrow=1.-smoothstep(.04,.16,abs(fract(x*4.-tideTime*flowRate*.23)-.63+abs(y)*.72));
   float intensity=.37*exp(-5.*y*y)+.79*thread+.52*wake+crest*exp(-22.*band*band)+arrow*(1.-smoothstep(.08,.21,abs(y)));
   diffuseColor.a*=min(1.,intensity);
   diffuseColor.rgb+=vec3(.4,.35,.27)*crest;
  `,
      )
  }
  return new T.Mesh(geometry, material)
}

export function relief(i: number, n: number, narrow: boolean) {
  if (narrow) return n > 4 ? 1 : [1.06, 0.91, 1, 0.99][i]
  if (n === 4) return [1.13, 1.06, 1.08, 1.14][i]
  return n === 1 ? 1.29 : n === 2 ? [1.24, 0.96][i] : [1.16, 0.85, 1.04, 0.95, 1.12, 1.03, 0.88, 1.08][i]
}
export const overviewScale = 0.321
export const overviewModels = { crescent:farcrescent, caldera:farcaldera, lagoon:farlagoon, spine:farspine, bloom:farbloom, fjord, mesa, grove, L01: whale, L02: book }
const middle = { fjord: midIce, mesa: midMesa, grove: midGrove, L01: midWhale, L02: midCape }
const full = { fjord: fullIce, mesa: fullMesa, grove: fullGrove, L01: fullGrove, L02: fullCape }
export type Detail = 'near' | 'mid' | 'far' | 'horizon'
// Hysteresis avoids repeated decoding when the orbit sits on a threshold.
export function detailAt(px: number, previous?: Detail): Detail {
  if (px >= (previous === 'near' ? 470 : 530)) return 'near'
  if (px >= (previous === 'mid' ? 237 : 278)) return 'mid'
  return px < (previous === 'horizon' ? 112 : 92) ? 'horizon' : 'far'
}
// Blender stores per-vertex motion on the merged mesh. Static rock and
// building foundations have zero weight and cannot drift off their anchors.
function animateRelief(mesh: T.Mesh, clock: { value: number }) {
  if (!mesh.geometry.hasAttribute('_sway')) return
  const material = mesh.material as T.MeshStandardMaterial
  material.customProgramCacheKey = () => 'coast-sway-v1'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.coastTime = clock
    shader.vertexShader =
      'attribute float _sway; uniform float coastTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      float t=coastTime;
      if(_sway>0.){
        float dive=sin(1.22*t);
        transformed.y+=.18*dive+(_sway-.18)*sin(t*1.22-.65);
        transformed.z+=.35*max(_sway-.20,0.)*sin(t*1.22+.74);
      }else if(_sway< -3.5){
        transformed.x+=.057*sin(t*1.7+position.z*.43)*smoothstep(.4,3.,position.y);
      }else if(_sway< -1.5){
        float edge=-_sway-2.;
        transformed.y+=edge*.32*sin(t*1.34+sign(position.x)*1.4+.18*position.z);
      }else if(_sway<0.){
        transformed.y+=.27*sin(1.38*t);
        transformed.x+=.18*sin(1.38*t+.8);
      }
    `,
      )
  }
}

export async function overviewIsland(
  island: Island,
  clock: { value: number },
  weather: boolean,
  detail: Detail,
  celebration?: { value: number },
  loader = new GLTFLoader(),
  unavailable?: (key:string)=>void,
) {
  const source = detail === 'near' ? full : detail === 'mid' ? middle : overviewModels
  const { scene } = await loader.loadAsync(island.relief
    ? (detail === 'near' ? surfaceModels : overviewModels)[island.relief]
    : source[island.landmark ?? island.climate]).catch(error=>{
      if(island.composed) unavailable?.(island.relief ?? island.climate)
      throw error
    })
  scene.traverse((o) => {
    if (o instanceof T.Mesh) {
      o.userData.unique = true
      terrainLife(o, island)
      if (weather && detail === 'far') animateRelief(o, clock)
    }
  })
  applyHabitat(scene, island, weather ? clock : {value:0}, detail !== 'near')
  if (detail === 'near') {
    animateMeadow(scene)
    if (island.landmark) {
      const states = island.slots.map((_, i) => ({
        status: (['unseen', 'explored', 'complete'] as const)[island.progress?.[i] ?? 0],
      }))
      try {
        await stageLandmark(island.landmark, scene, states, false, () => {}).still()
      } catch (error) {
        freeInstance(scene)
        throw error
      }
    }
  }
  if (island.wonder) {
    try {
      scene.add(await mountedWonder(island, weather ? clock : {value:0}, detail !== 'near', island.ecology?.mastery))
    } catch {
      if (island.composed) unavailable?.(island.wonder)
      else scene.add(folioTree())
    }
  }
  if (detail === 'horizon') {
    scene.scale.setScalar(overviewScale)
    return scene
  }
  if (!island.wonder && !island.relief && island.climate === 'grove' && !island.landmark) scene.add(folioTree())
  const p = new Parts()
  for (const [j, i] of island.slots.entries()) {
    const [x, y, z] = anchorsOf(island)[i]
    const level = island.progress?.[j] ?? 0
    if (detail === 'near') {
      const crystal = riverCrystal(
        { status: level === 2 ? 'complete' : level === 1 ? 'explored' : 'unseen', next: false, terrain: false },
        i,
        island.climate,
        await loadCrystals(),
      )
      crystal.position.set(x, y, z)
      scene.add(crystal)
      continue
    }
    const hue =
      level === 2
        ? '#ffda64'
        : level === 1
          ? '#50fff0'
          : i === 0 && island.climate === 'mesa'
            ? '#ff4063'
            : ['#ffc14c', '#29e1af', '#9058ff', '#32b8fd'][i]
    p.rock(
      [x, y + 0.1, z],
      [0.89, 0.34, 0.73],
      island.climate === 'fjord' ? '#6ba6c2' : island.climate === 'mesa' ? '#bd622f' : '#416950',
    )
    p.add(new T.OctahedronGeometry(), hue, [x, y + 0.97, z], undefined, [0.62, 1.17, 0.68])
    for (const sign of [-1, 1])
      p.add(
        new T.OctahedronGeometry(),
        hue,
        [x + sign * 0.57, y + 0.57, z + 0.17],
        undefined,
        [0.28, 0.69, 0.29],
      )
  }
  coastalReefs(p, island)
  if (island.progress?.some(Boolean)) grow(p, island, true)
  const gems = p.finish()
  gems.userData.unique = true
  scene.add(gems)
  if (weather)
    scene.add(atmosphere(island.climate, clock, true, island.landmark === 'L02', island.ecology, celebration, island.air ?? island.habitat))
  scene.scale.setScalar(overviewScale)
  return scene
}

// Each completed field has its own growth, independent of node visit order.
// Both detail and overview share the same anchors and progress snapshot.
export function regrowth(island: Island) {
  const p = new Parts()
  grow(p, island, false)
  const crown = p.finish()
  crown.userData.unique = true
  crown.material.emissive.setHex(0x381b0a)
  return crown
}

function grow(p: Parts, island: Island, distant: boolean) {
  island.slots.forEach((slot, j) => {
    const stage = island.progress?.[j] ?? 0
    if (!stage) return
    const [x, y, z] = anchorsOf(island)[slot]
    const tint = island.climate === 'mesa' ? '#fd7950' : island.climate === 'fjord' ? '#84f9ff' : '#ffe693'
    const sprouts = distant ? (stage === 2 ? 5 : 3) : stage === 2 ? 11 : 5
    for (let k = 0; k < sprouts; k++) {
      const angle = k * ((2 * Math.PI) / sprouts),
        radius = 1.06 + 0.32 * Math.sin(3 * k)
      const a = x + radius * Math.cos(angle),
        b = z + radius * Math.sin(angle)
      if (!distant) p.rock([a, y + 0.03, b], [0.25, 0.17, 0.19], '#20af87', angle)
      p.add(
        new T.OctahedronGeometry(),
        tint,
        [a, y + 0.21, b],
        undefined,
        distant ? [0.24, 0.46, 0.24] : [0.15, 0.28, 0.15],
      )
    }
    if (stage === 2) {
      // A landmark grows out of the rim opposite the label, leaving the
      // selectable crystal at the centre clear.
      const side = x > 0 ? 1 : -1
      const tx = x + 1.14 * side,
        tz = z - 0.69
      if (island.climate === 'grove') {
        p.column([tx, y + 0.62, tz], 0.13, 0.09, 1.48, '#81452a', 6)
        p.rock([tx, y + 1.57, tz], [0.74, 0.61, 0.65], '#ff7978')
        p.rock([tx + 0.38, y + 1.78, tz], [0.5, 0.49, 0.55], '#ffaea3')
        p.rock([tx - 0.32, y + 1.93, tz], [0.46, 0.51, 0.39], '#ffd78b')
      } else {
        for (let i = -1; i <= 1; i++) {
          const h = i === 0 ? 1.32 : 0.82
          p.add(
            new T.OctahedronGeometry(),
            i === 0 ? '#fff5b0' : tint,
            [tx + i * 0.37, y + h * 0.72, tz + 0.16 * i],
            undefined,
            [0.38, h, 0.37],
          )
        }
      }
      if (!distant) p.ring([x, y + 0.66, z], 1.09, 0.045, '#ffcd52')
      p.add(new T.OctahedronGeometry(), '#fff2ac', [x, y + 2.72, z], undefined, [0.31, 0.49, 0.31])
    }
  })
}

// Keep terrain legible in every state. Let the learner's actions restore
// warmth to the ground without muting labels, routes or crystal colors.
export function terrainLife(mesh: T.Mesh, island: Island) {
  const life = island.ecology
  if (!life) return
  const mat = mesh.material as T.MeshStandardMaterial
  if (!mat.color) return
  // GLTF groups may share a material. Apply the tint only once.
  if (mat.userData.terrainLife) return
  mat.userData.terrainLife = true
  const light = life.coverage * 0.68 + life.mastery * 0.32
  mat.color.multiply(new T.Color().setRGB(0.81 + 0.25 * light, 0.89 + 0.15 * light, 1 - 0.07 * light))
  if (life.stage >= 3)
    mat.emissive.add(
      new T.Color(
        island.climate === 'fjord' ? '#083854' : island.climate === 'mesa' ? '#532005' : '#114426',
      ).multiplyScalar(0.28 * light),
    )
}

// The shoals are part of the coast, not additional sites. Attach the same
// coloured strata to the near and far meshes in island-local coordinates.
export function coastalReefs(p: Parts, island: Island) {
  const ice = island.climate === 'fjord',
    sand = island.climate === 'mesa'
  const palette = island.habitat && palettes[island.habitat]
  const rock = palette ? palette.rock : ice ? '#3985b6' : sand ? '#c35327' : '#66558d'
  const cap = palette ? palette.grass : ice ? '#ccf7ff' : sand ? '#ffbd63' : '#82c54b'
  const angle = (island.seed % 41) * 0.11 + (island.landmark === 'L02' ? 2.5 : ice ? 0.7 : sand ? 3.8 : 1.2)
  for (let i = 0; i < 5; i++) {
    const a = angle + i * 0.14 + (i >= 3 ? 2.2 : 0)
    const r = [0.91, 0.48, 0.28, 0.67, 0.39][i]
    const x = (15.6 + 0.91 * Math.sin(i * 2)) * Math.cos(a),
      z = 13.8 * Math.sin(a),
      y = -1.85 - 0.35 * Math.sin(i)
    p.column([x, y - r * 0.64, z], 0.16 * r, 0.91 * r, r * 1.5, rock, 6)
    p.rock([x, y + 0.08 * r, z], [1.07 * r, 0.37 * r, 0.82 * r], cap, i)
    if (r > 0.56) {
      p.column(
        [x, y + 0.76 * r, z],
        0.36 * r,
        0.02,
        1.26 * r,
        ice ? '#80edff' : sand ? '#e77b23' : '#158a75',
        6,
      )
      p.column([x + 0.31 * r, y + 0.57 * r, z + 0.12 * r], 0.23 * r, 0.04, 0.76 * r, cap, 5)
    }
  }
}
