import * as T from 'three'
import { Parts, seeded, tau, type Point } from '../asset-lab/parts'
import type { Climate } from './atmosphere'
import type { Atlas3DSiteInput } from './atlas-3d-scene'

const bark = '#743c2d',
  gold = '#efac42'
function batch(p: Parts) {
  const mesh = p.finish()
  mesh.userData.unique = true
  return mesh
}

// Tapered, twisting roots and branches rather than an architectural plinth.
function branch(p: Parts, pts: Point[], r: number, tip: number) {
  const curve = new T.CatmullRomCurve3(pts.map((v) => new T.Vector3(...v)))
  const at = (i: number) => curve.getPoint(i / 9).toArray() as Point
  const size = (i: number) => tip + (r - tip) * (1 - i / 9)
  for (let i = 0; i < 9; i++) p.beam(at(i), at(i + 1), size(i), bark, size(i + 1), 7)
}

// A folded pair of leaves shares its spine, like two pages caught in the wind.
function pages(p: Parts, [x, y, z]: Point, w: number, yaw: number, tint: string) {
  const at = (a: number, h: number, b: number): Point => [
    x + w * (a * Math.cos(yaw) + b * Math.sin(yaw)),
    y + h * w,
    z + w * (b * Math.cos(yaw) - a * Math.sin(yaw)),
  ]
  for (const sign of [-1, 1]) {
    const A = at(0, 0, 0.34),
      B = at(0, 0.08, -0.36),
      C = at(0.58 * sign, 0.37, -0.55),
      D = at(0.88 * sign, 0.6, -0.13),
      E = at(0.55 * sign, 0.27, 0.38)
    p.tri(A, B, C, tint)
    p.tri(A, C, E, tint)
    p.tri(C, D, E, sign === 1 ? '#ffedab' : '#ffca68')
    p.beam(A, E, 0.019 * w, gold)
    p.beam(E, D, 0.018 * w, gold)
  }
}

export function folioTree() {
  const p = new Parts(),
    rng = seeded(311)
  for (let i = 0; i < 8; i++) {
    const a = (tau * i) / 8,
      r = 1.12 + rng() * 0.55
    branch(
      p,
      [
        [0, 0.51, 0],
        [0.66 * Math.sin(a), 0.13, 0.66 * Math.cos(a)],
        [r * Math.sin(a + 0.4), -0.21, r * Math.cos(a + 0.4)],
      ],
      0.255,
      0.032,
    )
  }
  branch(
    p,
    [
      [0, -0.24, 0],
      [-0.16, 0.84, 0.04],
      [0.36, 1.97, 0.04],
      [0.16, 2.74, -0.12],
      [0.55, 3.47, -0.1],
    ],
    0.47,
    0.145,
  )
  const clusters: Point[] = [
    [-1.72, 2.12, 0.15],
    [1.58, 2.38, 0.13],
    [-0.8, 3.15, -0.43],
    [0.59, 3.6, -0.07],
    [0.08, 2.43, 0.88],
  ]
  clusters.forEach(([x, y, z], i) => {
    const h = i < 2 ? 0.85 : i === 4 ? 1.36 : 1.97
    branch(
      p,
      [
        [h < 1 ? -0.16 : 0.28, h, 0],
        [x * 0.56, h + 0.47, z * 0.68],
        [x * 0.94, y - 0.56, z],
        [x, y, z],
      ],
      0.236,
      0.08,
    )
    for (let k = 0; k < 5; k++) {
      const a = (k * tau) / 5,
        r = 0.4 + rng() * 0.32
      const v: Point = [x + r * Math.cos(a), y + rng() * 0.29, z + r * Math.sin(a) * 0.88]
      p.rock(v, [0.59, 0.38, 0.51], ['#b53e34', '#d85731', '#fb8438', '#e66935'][k % 4], a)
      pages(p, [v[0], v[1] + 0.32, v[2]], 0.34 + rng() * 0.18, a, '#ffab49')
    }
    pages(p, [x, y + 0.53, z], i === 3 ? 1.27 : 0.74, 0.24, '#fff2c8')
    if (i !== 4) {
      const a: Point = [x - 0.34, y - 0.86, z + 0.35]
      p.beam([a[0], y, a[2]], a, 0.019, gold)
      p.add(new T.OctahedronGeometry(0.16), '#ffe397', a, undefined, [0.78, 1.45, 0.78])
    }
  })
  const tree = batch(p)
  tree.position.set(0.42, 1.09, -1.36)
  return tree
}

const hues = [
  ['#853d15', '#dc6022', '#ffad33', '#fff39e'],
  ['#0b5059', '#009d85', '#35efbf', '#ddfff3'],
  ['#352683', '#6646cd', '#c9a0ff', '#faebff'],
  ['#094286', '#008fda', '#69e2ff', '#edffff'],
]

function shard(p: Parts, [x, y, z]: Point, h: number, r: number, lean: number, palette: string[]) {
  const at = (k: number, t: number, scale: number): Point => [
    x + lean * t + r * scale * Math.sin((k * tau) / 6 + 0.23),
    y + t * h,
    z + r * scale * Math.cos((k * tau) / 6 + 0.23),
  ]
  for (let i = 0; i < 6; i++) {
    const a = at(i, 0, 0.63),
      b = at(i + 1, 0, 0.63),
      c = at(i, 0.67, 1),
      d = at(i + 1, 0.67, 1),
      top = at(i, 1, 0)
    p.tri(a, b, d, palette[i % 2])
    p.tri(a, c, d, palette[1 + (i % 2)])
    p.tri(c, d, top, palette[2 + (i % 2)])
    if (i % 2 === 0) p.beam(c, top, 0.013, palette[3], 0.006, 4)
  }
}

export function riverCrystal(site: Pick<Atlas3DSiteInput, "status" | "next">, index: number, climate: Climate) {
  const group = new T.Group(),
    p = new Parts(),
    gem = new Parts(),
    rng = seeded(520 + index)
  const warm = index === 0,
    root = climate === 'grove' && (index === 1 || index === 3)
  for (let i = 0; i < 13; i++) {
    const a = (i * tau) / 13,
      r = 0.65 + rng() * 0.36
    const height = (warm ? 0.89 : root ? 0.29 : 0.55) * (0.34 + 0.72 * rng()) * (1 - 0.54 * Math.cos(a))
    p.rock(
      [r * Math.sin(a), height * 0.21, r * Math.cos(a)],
      [0.33 + rng() * 0.16, height, 0.37],
      climate === 'fjord'
        ? ['#4185c4', '#ade8fa', '#4db6cd'][i % 3]
        : climate === 'mesa'
          ? ['#bd5828', '#a1371e', '#ec9440'][i % 3]
          : warm
            ? ['#ae5734', '#df8549', '#f3ae6c'][i % 3]
            : root
              ? ['#357351', '#7daa32'][i % 2]
              : ['#405572', '#708699', '#a0b5ba'][i % 3],
      a,
    )
  }
  if (root) {
    for (const sign of [-1, 1]) {
      branch(
        p,
        [
          [-1.29 * sign, -0.22, 0.52],
          [-0.62 * sign, 0.19, 0.71],
          [-0.49 * sign, 0.32, 0.43],
          [-0.93 * sign, 0.74, -0.06],
          [-0.71 * sign, index === 1 ? 1.54 : 1.02, -0.41],
        ],
        0.195,
        0.046,
      )
      pages(p, [-0.71 * sign, index === 1 ? 1.47 : 0.96, -0.41], 0.37, 0.2, '#f4c457')
    }
  }
  const palette = climate === 'mesa' && warm ? ['#771230', '#d31e50', '#ff6376', '#ffebbc'] : hues[index]
  if (index === 1) {
    // A split geode frames the smaller stone between two rising blades.
    for (const sign of [-1, 1]) shard(gem, [sign * 0.38, 0.02, -0.08], 1.97, 0.295, 0.24 * sign, palette)
    shard(gem, [0, 0.04, 0.31], 1.38, 0.37, 0, palette)
  } else if (index === 3) {
    shard(gem, [0, 0.02, 0], 1.72, 0.54, 0.05, palette)
    for (let i = 0; i < 5; i++) {
      const a = (i * tau) / 5
      pages(p, [0.52 * Math.sin(a), 0.29, 0.52 * Math.cos(a)], 0.56, a, '#fbd568')
    }
  } else {
    shard(gem, [0, 0.035, 0], warm ? 2.31 : 1.88, warm ? 0.49 : 0.38, warm ? 0.24 : 0, palette)
    for (const sign of [-1, 1]) {
      shard(gem, [sign * 0.39, 0.016, 0.24], warm ? 0.83 : 1.52, 0.237, 0.41 * sign, palette)
      if (!warm) shard(gem, [sign * 0.61, 0.018, 0.32], 0.92, 0.17, 0.39 * sign, palette)
    }
  }
  const core = batch(gem)
  const completed = site.status === 'complete'
  if (completed || site.next)
    pages(p, [0, warm ? 2.55 : 2.17, 0], 0.53, 0.14, completed ? '#77ffc2' : '#ffe09a')
  if (site.status === 'unseen' && !site.next) core.material.color.set('#abc5d9')
  core.material.roughness = 0.29
  core.material.emissive.set(completed ? '#18efa3' : site.next ? '#ffd35c' : palette[1])
  core.material.emissiveIntensity = completed ? 0.38 : site.next ? 0.22 : site.status === 'unseen' ? 0 : 0.14
  group.add(batch(p), core)
  return group
}
