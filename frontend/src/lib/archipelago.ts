import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Island, District } from './island-plan'
import { atmosphere } from './atmosphere'
import { folioTree } from './grove'
import { Parts } from '../asset-lab/parts'

import climates from '../asset-lab/models/climates.json'
import valley from '../asset-lab/models/valley.json'
import fjord from '../asset-lab/models/atlas-fjord.glb?url'
import mesa from '../asset-lab/models/atlas-mesa.glb?url'
import grove from '../asset-lab/models/atlas-grove.glb?url'
import whale from '../asset-lab/models/atlas-L01.glb?url'
import book from '../asset-lab/models/atlas-L02.glb?url'

const capePads = valley.anchors.map(([x, y, z]) => [-x, y, z])
export function anchorsOf({ climate, landmark }: Island) {
  if (landmark === 'L02') return capePads
  return climate === 'grove' ? valley.anchors : climates[climate]
}

export function landing(d: District, total: number) {
  const { island, region, index } = d
  const slot = region ?? island.slots[index]
  const [x, y, z] = anchorsOf(island)[slot]
  const p = new T.Vector3(x, y, z)
  if (region !== undefined && total > 1) {
    const a = (Math.PI * 2 * index) / total + (total === 2 ? 0 : 0.55)
    p.x += Math.cos(a) * 0.81
    p.z += Math.sin(a) * 0.81
  }
  return { slot, p }
}

export function islandPosition(i: number, n: number, narrow: boolean) {
  // Coordinates in the camera's horizontal plane. A tidal channel separates
  // the near and far banks; in portrait keep labels in two staggered lanes.
  const coast = [
    [-10, 0.6, 1.56],
    [2.5, -9, -0.52],
    [11.2, 1.45, -1.18],
    [-0.3, 12.7, 0.42],
  ]
  let [x, z, y] = coast[i % 4]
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
  return new T.Vector3(x, y, z).applyAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(15, 85))
}

// An actual strip in world space: the current follows the curve even on
// devices where WebGL limits lines to one physical pixel.
export function seaCurrent(
  curve: T.QuadraticBezierCurve3,
  clock: { value: number },
  coasts: Array<{ center: T.Vector3; radius: number }>,
  narrow: boolean,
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
    const width = (narrow ? 1.1 : 0.91) * T.MathUtils.smoothstep(clearance, -0.8, 0.55)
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
    shader.vertexShader =
      'varying vec2 lane;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nlane=uv;')
    shader.fragmentShader =
      'uniform float tideTime; varying vec2 lane;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
   float x=lane.x, y=lane.y;
   float flow=6.28318*(x*3.-tideTime*.44);
   float band=y-.084*sin(flow);
   float crest=pow(.5+.5*cos(flow),10.);
   float thread=1.-smoothstep(.014,.095,abs(band));
   float wake=1.-smoothstep(.005,.048,abs(y+.26*sin(12.*x+tideTime*.81)));
   float arrow=1.-smoothstep(.04,.16,abs(fract(x*4.-tideTime*.23)-.63+abs(y)*.72));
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
  if (n === 4) return [1.36, 0.84, 1.05, 1.22][i]
  return n === 1 ? 1.29 : n === 2 ? [1.24, 0.96][i] : [1.16, 0.85, 1.04, 0.95, 1.12, 1.03, 0.88, 1.08][i]
}
export const overviewScale = 0.321
const models = { fjord, mesa, grove, L01: whale, L02: book }
export async function overviewIsland(island: Island, clock: { value: number }, weather: boolean) {
  const { scene } = await new GLTFLoader().loadAsync(models[island.landmark ?? island.climate])
  scene.traverse((o) => {
    if (o instanceof T.Mesh) o.userData.unique = true
  })
  if (island.climate === 'grove' && !island.landmark) scene.add(folioTree())
  const p = new Parts()
  for (const i of island.slots) {
    const [x, y, z] = anchorsOf(island)[i]
    const hue =
      i === 0 && island.climate === 'mesa' ? '#ff4063' : ['#ffc14c', '#29e1af', '#9058ff', '#32b8fd'][i]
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
  const gems = p.finish()
  gems.userData.unique = true
  scene.add(gems)
  if (weather) scene.add(atmosphere(island.climate, clock, true, island.landmark === 'L02'))
  scene.scale.setScalar(overviewScale)
  return scene
}

// Uninhabited spires live below the cloud deck, outside the playable coast.
// All clusters share a mesh; none are pick targets or prerequisite markers.
export function drownedPeaks() {
  const p = new Parts()
  for (const [x, z, r] of [
    [-19, -15, 2.5],
    [-11, -22, 1.05],
    [13, -22, 2],
    [19, -15, 0.8],
    [-15, 6, 1.2],
    [16, 8, 2.5],
    [8, 13, 0.88],
    [-21, 2, 0.7],
  ]) {
    for (let k = 0; k < 5; k++) {
      const t = k === 0 ? 1 : 0.26 + 0.32 * Math.sin(k * 3.45 + x) ** 2
      const radius = t * r
      const px = x + Math.cos(k * 2.4) * k * r * 0.53,
        pz = z + Math.sin(k * 2.4) * k * r * 0.4
      const h = radius * (1.2 + 0.4 * Math.sin(px))
      const y = -6.2 + 0.44 * Math.cos(px)
      p.column([px, y - 0.54 * radius, pz], 0.05 * radius, 0.69 * radius, 1.55 * radius, '#263651', 6)
      p.column([px, y + 0.19 * radius, pz], 0.73 * radius, 0.66 * radius, 0.14 * radius, '#426581', 7)
      for (let j = -1; j <= 1; j++) {
        const height = h * (j ? 0.45 + 0.23 * Math.cos(px + j) : 1)
        const x1 = px + radius * j * 0.33
        p.column([x1, y + height * 0.5, pz + j * 0.13], radius * 0.37, 0.02, height, '#33537b', 5)
        p.column([x1, y + height * 0.89, pz + j * 0.13], radius * 0.107, 0.01, height * 0.25, '#87abb8', 5)
      }
    }
  }
  const mesh = p.finish()
  mesh.userData.unique = true
  mesh.material.transparent = true
  mesh.material.opacity = 0.34
  mesh.material.depthWrite = true
  mesh.renderOrder = -3
  mesh.raycast = () => {}
  return mesh
}
