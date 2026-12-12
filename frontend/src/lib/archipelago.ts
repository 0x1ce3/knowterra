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
    [-10, -1, 0.12],
    [2, -7, -0.76],
    [10, 6, 0.84],
    [-3, 11, -0.35],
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

// One directed current per distinct pair. The existing render clock drives
// both the dash and its long bright crest, including reduced-motion mode.
export function seaCurrent(line: T.LineDashedMaterial, clock: { value: number }) {
  line.depthWrite = false
  line.dashSize = 0.24
  line.gapSize = 0.17
  line.onBeforeCompile = (shader) => {
    shader.uniforms.tideTime = clock
    shader.fragmentShader =
      'uniform float tideTime;\n' +
      shader.fragmentShader
        .replace('mod( vLineDistance, totalSize )', 'mod( vLineDistance - tideTime*.49, totalSize )')
        .replace(
          'outgoingLight = diffuseColor.rgb;',
          `float crest=pow(.5+.5*cos(vLineDistance*.97-tideTime*1.63),9.);
    outgoingLight = diffuseColor.rgb + vec3(.58,.73,.8)*crest;
    diffuseColor.a *= .62+.38*crest;`,
        )
  }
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
