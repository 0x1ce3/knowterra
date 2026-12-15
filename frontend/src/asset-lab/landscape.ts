import * as T from 'three'
import { coasts } from './coasts'
import type { Recipe } from './recipe'

// Each palette has a sunlit cap, ground shadow, exposed strata, cliff shade
// and a local accent. Vertex colours stay in linear space for AgX.
const palette = {
  C01: ['#a3c451', '#78ae40', '#91675b', '#495271', '#e6ce86'],
  C02: ['#c4e7ff', '#608bcc', '#90badd', '#465987', '#84e9ff'],
  C03: ['#ffa5bd', '#658774', '#956477', '#593d62', '#ff9eb6'],
  C04: ['#ffcf70', '#c26a32', '#c96437', '#854437', '#ffc758'],
  C05: ['#86413d', '#3a293d', '#80373c', '#291f30', '#ff8124'],
  C06: ['#48b99c', '#296276', '#483765', '#252444', '#65fff9'],
  C07: ['#ffe09c', '#14a0ad', '#45a9ab', '#225376', '#fff1aa'],
  C08: ['#e2e0ff', '#837aca', '#8988bc', '#373860', '#ffd998'],
}
const clamp = (x: number) => T.MathUtils.clamp(x, 0, 1)
const { sin, cos, abs, hypot } = Math
function relief(shape: Recipe['shape'], ground: Recipe['ground'], x: number, z: number) {
  const {
    anchor: [a, b],
    islands,
  } = coasts[shape]
  let edge = 1
  for (const { rings } of islands)
    for (const ring of rings) {
      let [u, v] = ring[ring.length - 1]
      for (const [p, q] of ring) {
        const dx = p - u,
          dz = q - v,
          t = clamp(((x - u) * dx + (z - v) * dz) / (dx * dx + dz * dz))
        edge = Math.min(edge, (x - u - t * dx) ** 2 + (z - v - t * dz) ** 2)
        u = p
        v = q
      }
    }
  const weight =
    clamp(Math.sqrt(edge) * 2.5) *
    clamp((hypot(a - x, b - z) - 1.35) * 2) *
    clamp((Math.max(abs(x - a), b - z) - 0.63) * 3)
  const safe = shape === 'A02' && x > -0.95 && x < 2.3 && abs(z) < 0.64 ? 0 : weight
  const wave = 0.5 + 0.5 * sin(3 * x + cos(4 * z) + z * 2)
  const ridge = 0.5 + 0.5 * cos(4.4 * z + 1.4 * sin(x * 1.8 + z) + x + sin(z * 2.1 + x * 0.47))
  switch (ground) {
    case 'C02':
      return [safe * (0.065 + 0.24 * wave), 0.43 + 0.55 * wave]
    case 'C03':
      return [0.09 * safe * wave, 0.1 + 0.9 * ridge * wave]
    case 'C04':
      return [safe * (0.035 + 0.31 * ridge ** 2), 0.18 + 0.82 * ridge]
    case 'C05':
      return [safe * 0.16 * Math.floor(wave * 3), wave < 0.06 ? 2 : wave * 0.64]
    case 'C06':
      return [safe * 0.14 * wave, ridge * 0.58 + wave * 0.36]
    case 'C07':
      return [safe * 0.11 * wave, clamp(edge * 1.15 + 0.17 * wave)]
    case 'C08':
      return [safe * 0.103 * Math.round(ridge * 2), 0.2 + ridge * 0.7]
    default:
      return [0, 1]
  }
}
export function landscape(root: T.Group, { ground, flora, shape }: Recipe, plant?: T.Group) {
  const [cap, soil, rim, rock, accent] = palette[ground].map((c) => new T.Color(c))
  const pigment = new T.Color()
  let meadow: T.Mesh | undefined
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const tag = o.name
    if (tag.startsWith('Canopy') && flora !== 'E01') o.visible = false
    if (tag.startsWith('Meadow')) meadow = o
    if (ground === 'C01' || !/^(Meadow|Garden|Cliffs|Escarpment|Keel.*fractured|Trail.*sandstone)/.test(tag))
      return
    if (tag.includes('trailing') && ['C02', 'C04', 'C05'].includes(ground)) {
      o.visible = false
      return
    }
    const geometry = (o.geometry = o.geometry.clone())
    o.userData.localGeometry = true
    const { position: p, color: c } = geometry.attributes
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i)
      if (tag.startsWith('Garden')) p.setY(i, y + relief(shape, ground, x, z)[0] * 0.92)
      const light = clamp(Math.sqrt(c.getY(i) * 1.55))
      if (tag.startsWith('Meadow')) {
        const [height, t] = relief(shape, ground, x, z)
        p.setY(i, height)
        pigment
          .copy(soil)
          .lerp(cap, clamp(t))
          .multiplyScalar(0.43 + 0.71 * light)
        if (ground === 'C03') {
          // Fallen blossom drifts stay close to the canopy.
          const d = Math.min(...coasts[shape].grove.map(([a, b]) => hypot(x - a, z - b)))
          pigment.lerp(accent, 0.79 * clamp(1.14 - d + 0.24 * sin(11 * x + z)))
        }
        if (t > 1) pigment.copy(accent).multiplyScalar(1.65)
      } else if (tag.startsWith('Garden') || tag.startsWith('Trail')) {
        pigment
          .copy(tag.includes('flowers') ? accent : soil)
          .lerp(cap, light * 0.64)
          .multiplyScalar(tag.startsWith('Trail') ? 0.63 : 0.83)
      } else {
        const grass = c.getY(i) > c.getX(i) * 1.13 && y > -0.31
        if (grass)
          pigment
            .copy(cap)
            .lerp(soil, 0.53)
            .multiplyScalar(0.5 + light * 0.71)
        else
          pigment
            .copy(rock)
            .lerp(rim, clamp(0.65 + y * 0.32 + 0.23 * sin(y * 17 + x * 0.6 + z * 0.4)))
            .multiplyScalar(0.6 + light)
      }
      c.setXYZ(i, pigment.r, pigment.g, pigment.b)
    }
    if (tag.startsWith('Meadow')) {
      geometry.computeVertexNormals()
      geometry.computeBoundingSphere()
    }
  })
  if (!plant || !meadow) return
  const source = plant.children[0] as T.Mesh
  const points = coasts[shape].grove
  const instances = new T.InstancedMesh(source.geometry, source.material, points.length)
  instances.name = 'Grove-' + flora
  instances.castShadow = instances.receiveShadow = true
  const probe = new T.Raycaster()
  const matrix = new T.Object3D()
  let n = 0
  for (const [x, z, r, clearance] of points) {
    const radius = Math.min(r, clearance * 0.97)
    const [a, b] = coasts[shape].anchor
    const room = Math.min(clearance - 0.01, hypot(x - a, z - b) - 1.27)
    const spread = { E01: 0.6, E02: 0.36, E03: 0.56, E04: 0.34, E05: 0.54, E06: 0.54, E07: 0.51, E08: 0.47 }[
      flora
    ]
    const height = Math.min(
      room / spread,
      radius * { E01: 2, E02: 3.17, E03: 2.55, E04: 2.84, E05: 2.47, E06: 2.65, E07: 2.5, E08: 2.34 }[flora],
    )
    probe.set(new T.Vector3(x, 2, z), new T.Vector3(0, -1, 0))
    const hit = probe.intersectObject(meadow, false)[0]
    if (!hit) continue
    matrix.position.set(x, hit.point.y - 0.03, z)
    matrix.rotation.y = x * 9 + z * 13
    matrix.scale.setScalar(height)
    matrix.updateMatrix()
    instances.setMatrixAt(n++, matrix.matrix)
  }
  instances.count = n
  root.add(instances)
}
