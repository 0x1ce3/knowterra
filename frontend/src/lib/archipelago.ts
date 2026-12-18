import * as T from 'three'
import { clearingFor, type Island, type District } from './island-plan'
import { palettes } from './habitat'
import { Parts } from '../asset-lab/parts'

import climates from '../asset-lab/models/climates.json' with { type: 'json' }
import valley from '../asset-lab/models/valley.json' with { type: 'json' }
import crescent from '../asset-lab/models/crescent.glb?url'
import caldera from '../asset-lab/models/caldera.glb?url'
import lagoon from '../asset-lab/models/lagoon.glb?url'
import spine from '../asset-lab/models/spine.glb?url'
import bloom from '../asset-lab/models/bloom.glb?url'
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
  // The saved slots fix the horizontal anchor, independent of study progress.
  // Keep all islands on the same water plane when orbiting the map.
  const banks = [[-6.15, 4.95], [-6.55, -6.4], [5.76, -5.55], [6.3, 5.34]]
  const bend = [[-6.35, -5.8], [-5.75, 5.05], [6.25, 6.3], [5.9, -6]]
  const pattern = (seed >>> 12) % 4
  let [x, z] = (pattern < 2 ? bend : banks)[i % 4]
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
    z = (n <= 2 ? i : row) * (n > 4 ? 14.6 : 17.8) + (lane ? 1 : -1) * 1.36
  } else if (n < 4) {
    x = (i - (n - 1) / 2) * 12.2
    z = i === 1 ? -4 : 2 + i
  } else if (n > 4) {
    const columns = Math.ceil(n / 2)
    const row = Math.floor(i / columns)
    x = ((i % columns) - ((row ? n - columns : columns) - 1) / 2) * 12.4 + (row ? 2 : -2)
    z = row * 17 + 2.7 * Math.sin((i % columns) * 1.7 + 0.4) + 1.1 * Math.cos(i)
  }
  // Mirror the channel and vary the coast spacing.
  if (!narrow) {
    const wave = Math.sin((seed % 127) * 0.45 + i * 2.1)
    x = (x + wave * (n === 4 ? 0.32 : 0.73)) * (seed & 1 ? -1 : 1)
    z += wave * (n === 4 ? 0.47 : 1.45)
    if (n === 4 && pattern === 2) {
      x += z * 0.1
      z -= x * 0.12
    }
    // Break the two straight banks into staggered silhouettes. Keep the
    // navigation anchors, currents and picking on the same world positions.
    if (n === 4 && i < 4) {
      const offset = x < 0 ? -1 : 1
      z += offset * (z < 0 ? 1.38 : .82)
      // Keep the learning order and coast slots independent of the camera.
      x += z * .105
      z += z < 0 ? -.65 : .18
    } else if (n === 3) {
      z += (i - 1) * 1.1
    }
  }
  return new T.Vector3(x, 0, z).applyAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(15, 85))
}

export function relief(i: number, n: number, narrow: boolean) {
  if (narrow) return n > 4 ? 1 : [1.06, 0.91, 1, 0.99][i]
  if (n === 4) return [1.13, 1.06, 1.08, 1.14][i]
  return n === 1 ? 1.29 : n === 2 ? [1.24, 0.96][i] : [1.16, 0.85, 1.04, 0.95, 1.12, 1.03, 0.88, 1.08][i]
}
export const overviewScale = 0.321
// Detailed terrain and progress growth are only drawn inside the island.
export function regrowth(island: Island) {
  const p = new Parts()
  grow(p, island)
  const crown = p.finish()
  crown.userData.unique = true
  crown.material.emissive.setHex(0x381b0a)
  return crown
}

function grow(p: Parts, island: Island) {
  island.slots.forEach((slot, j) => {
    const stage = island.progress?.[j] ?? 0
    if (!stage) return
    const [x, y, z] = anchorsOf(island)[slot]
    const tint = island.climate === 'mesa' ? '#fd7950' : island.climate === 'fjord' ? '#84f9ff' : '#ffe693'
    const sprouts = stage === 2 ? 11 : 5
    for (let k = 0; k < sprouts; k++) {
      const angle = k * ((2 * Math.PI) / sprouts),
        radius = 1.06 + 0.32 * Math.sin(3 * k)
      const a = x + radius * Math.cos(angle),
        b = z + radius * Math.sin(angle)
      p.rock([a, y + 0.03, b], [0.25, 0.17, 0.19], '#20af87', angle)
      p.add(
        new T.OctahedronGeometry(),
        tint,
        [a, y + 0.21, b],
        undefined,
        [0.15, 0.28, 0.15],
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
      p.ring([x, y + 0.66, z], 1.09, 0.045, '#ffcd52')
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

// The local reefs are part of the terrain, without additional sites.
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
