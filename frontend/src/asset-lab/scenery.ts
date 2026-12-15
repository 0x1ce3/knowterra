import * as T from 'three'
import { Parts, seeded, tau, type Point } from './parts'
import type { Recipe, ShapeId } from './recipe'

// Local X,Z; surveyed on the front shelf, outside foundation, path and trees.
// Positive Z points out over the lip. Validate support on the actual deformed cap.
export const docks: Record<ShapeId, [number, number]> = {
  A01: [-2.85, 1.34],
  A02: [-3.12, 1.33],
  A03: [0.42, 2.52],
  A04: [1.96, 0.92],
  A05: [0.55, 2.42],
  A06: [-0.18, 1.54],
  A07: [0.67, 1.16],
  A08: [2.49, 1.19],
}
const brass = '#edb753',
  cream = '#ffe1a2',
  jade = '#3bc9c3',
  ink = '#24425b'
function bind(parent: T.Group, parts: Parts, name: string, action = '', pos: Point = [0, 0, 0]) {
  const mesh = parts.finish()
  mesh.userData = { unique: true, action, origin: pos }
  mesh.name = name
  mesh.position.set(...pos)
  parent.add(mesh)
  return mesh
}
export function animateScenery(root: T.Object3D, t: number) {
  root.traverseVisible((o) => {
    const { action, origin } = o.userData
    if (!action) return
    if (action === 'gear') o.rotation.z = t * 0.44
    if (action === 'drift') {
      o.position.x = origin[0] + 0.28 * Math.sin(t * 0.42)
      o.position.y = origin[1] + 0.105 * Math.sin(t * 0.8)
    }
    if (action === 'hover') o.position.y = origin[1] + 0.112 * Math.sin(t * 1.44)
    if (action === 'mist') {
      o.position.y = origin[1] - 0.25 * (t % 1)
      o.scale.setScalar(0.78 + 0.2 * Math.sin(t * 6.28))
    }
  })
}
function crossing(
  root: T.Group,
  kind: Recipe['feature'],
  height: (x: number, z: number) => number | undefined,
) {
  const stone = kind === 'F02'
  const a = -0.32,
    b = 1.54
  for (const x of [a, b])
    for (const z of [-0.28, 0.28]) if (height(x, z) === undefined) throw Error('Missing bridge support')
  root.traverse((o) => {
    if (o.name.startsWith('Bridge')) o.visible = false
  })
  const m = new Parts()
  const at = (i: number, z: number, offset = 0): Point => [
    a + ((b - a) * i) / 16,
    0.045 + (stone ? 0.24 : 0.12) * Math.sin((Math.PI * i) / 16) + offset,
    z,
  ]
  for (let i = 0; i <= 16; i++) {
    const col = stone ? (i % 2 ? '#c99469' : '#efc996') : i % 2 ? '#ba7440' : '#f1a851'
    m.box(at(i, 0), [0.124, stone ? 0.18 : 0.084, 0.76], col)
    for (const side of [-0.33, 0.33]) {
      if (i % 4 === 0) {
        const h = stone ? 0.32 : i % 16 === 0 ? 0.74 : 0.4
        m.beam(at(i, side, -0.12), at(i, side, h), stone ? 0.052 : 0.035, stone ? cream : '#703e33')
        m.rock(at(i, side, h), [0.069, 0.069, 0.069], brass)
      }
      if (i) {
        const up = (j: number) => (stone ? 0.27 : 0.69 - 0.41 * Math.sin((j * Math.PI) / 16))
        m.beam(at(i - 1, side, up(i - 1)), at(i, side, up(i)), 0.027, stone ? '#a45d40' : '#e49858')
        if (!stone && i % 2 === 0) m.beam(at(i, side), at(i, side, up(i)), 0.012, ink)
      }
    }
  }
  bind(root, m, kind)
}
export function scenery(root: T.Group, r: Recipe, far: boolean) {
  let cap: T.Mesh | undefined
  root.traverse((o) => {
    if (o instanceof T.Mesh && o.name.startsWith('Meadow')) cap = o
  })
  if (!cap) throw Error('Missing terrain')
  const probe = new T.Raycaster()
  const height = (x: number, z: number) => {
    probe.set(new T.Vector3(x, 2, z), new T.Vector3(0, -1, 0))
    return probe.intersectObject(cap!, false)[0]?.point.y
  }
  const [x, z] = docks[r.shape]
  const y = height(x, z)
  if (y === undefined) throw Error('Missing scenery support ' + r.shape)
  const m = new Parts()
  const pos: Point = [x, y, z]
  const raised: Point = [x, y + 0.77, z]
  const f = r.feature
  if (f === 'F02' || f === 'F06') {
    if (r.shape !== 'A02') throw Error('Bridge needs two banks')
    crossing(root, f, height)
  } else {
    if (f === 'F01' || f === 'F03') {
      // A spring supplies the water even on an arid island.
      m.column([0, 0.027, 0], 0.398, 0.414, 0.113, '#45cbd3', 22)
      for (let j = 0; j < 16; j++) {
        const a = (j * tau) / 16
        if (f === 'F01' && Math.cos(a) > 0.77) continue
        m.rock(
          [0.41 * Math.sin(a), 0.053, 0.41 * Math.cos(a)],
          [0.127, 0.11, 0.11],
          j % 2 ? '#927574' : '#d1b296',
          a,
        )
      }
      m.ring([0, 0.089, 0], 0.239, 0.012, '#d2fffb')
      if (f === 'F01') {
        let end = 0.42,
          level = 0.085
        for (; end < 3.6; end += 0.08) {
          const h = height(x, z + end)
          if (h === undefined) break
          const target = Math.max(0.042, h - y + 0.054)
          m.box([0, target, end], [0.45, 0.084, 0.127], jade)
          level = target
        }
        if (end >= 3.6) throw Error('No cliff drop')
        for (let i = -2; i <= 2; i++) {
          const u = i * 0.091
          const base: Point = [u, level, end - 0.09]
          const bend: Point = [u, level - 0.175, end + 0.36]
          const tail: Point = [u, -1.62 - 0.25 * Math.cos(i * 1.5) - y, end + 0.52]
          m.beam(base, bend, 0.074, i % 2 ? '#b7ffff' : jade)
          m.beam(bend, tail, 0.068, i % 2 ? '#7edbea' : '#46aedb', 0.021, 6)
        }
        if (!far) {
          const spray = new Parts()
          for (let i = 0; i < 9; i++)
            spray.rock(
              [0.29 * Math.sin(i * 1.75), 0.16 * Math.cos(i * 2), 0.12 * Math.sin(i)],
              [0.033, 0.074, 0.034],
              cream,
            )
          bind(root, spray, 'Spray', 'mist', [x, -1.66, z + end + 0.52])
        }
      }
    } else if (f === 'F04' || f === 'F08') {
      if (f === 'F04') {
        m.column([0, 0.06, 0], 0.36, 0.28, 0.15, ink, 8)
        m.ring([0, 0.15, 0], 0.29, 0.028, brass)
        const crystal = new Parts()
        crystal.beam([0, -0.41, 0], [0, 0.064, 0], 0.012, '#5d7dd0', 0.212, 6)
        crystal.beam([0, 0.064, 0], [0, 0.384, 0], 0.212, '#78e3fb', 0.008, 6)
        crystal.ring([0, 0.057, 0], 0.26, 0.014, brass, 1.2)
        bind(root, crystal, 'Gem', 'hover', raised)
      } else {
        for (let i = 0; i < 5; i++) {
          const k = (i - 2) * 0.14
          m.rock([k, 0, 0.12 * Math.sin(i)], [0.19, 0.18, 0.16], ink)
          m.beam(
            [k, 0.08, 0],
            [1.32 * k, 0.57 + 0.234 * Math.cos(k * 9), 0],
            0.105,
            i % 2 ? '#c1a1ff' : jade,
            0.014,
            5,
          )
        }
      }
    } else if (f === 'F05') {
      for (const k of [-1, 1]) {
        const h = k === 1 ? 0.48 : 0.83
        m.column([k * 0.26, h * 0.5 - 0.04, 0], 0.135, 0.117, h + 0.11, '#c8b597', 8)
        for (const l of [0.046, h]) m.box([k * 0.26, l, 0], [0.324, 0.113, 0.328], cream)
        m.rock([k * 0.26, h + 0.073, 0], [0.15, 0.076, 0.161], '#6eaa5b')
      }
      m.box([-0.156, 0.92, 0], [0.53, 0.14, 0.3], '#d79d6c')
    } else {
      m.column([0, 0.215, 0], 0.269, 0.149, 0.531, ink, 8)
      m.beam([0, 0.682, -0.05], [0, 0.682, 0.17], 0.123, ink)
      const wheel = new Parts()
      wheel.ring([0, 0, 0], 0.322, 0.078, brass, 0)
      for (let i = 0; i < 12; i++) {
        const a = (i * tau) / 12
        const point: Point = [0.417 * Math.cos(a), 0.417 * Math.sin(a), 0]
        if (i % 2 === 0) wheel.beam([0, 0, 0], point, 0.031, brass)
        wheel.rock(point, [0.074, 0.071, 0.069], brass, a)
      }
      bind(root, wheel, 'Wheel', 'gear', [x, y + 0.682, z + 0.086])
    }
    bind(root, m, f, '', pos)
  }
  if (!far) atmosphere(root, r.air)
}

function atmosphere(root: T.Group, id: Recipe['air']) {
  const m = new Parts()
  const rand = seeded(+id.slice(1) * 713)
  let origin: Point = [0, 0, 0]
  switch (id) {
    case 'G01':
    case 'G02':
      for (const side of [-1, 1])
        for (let i = 0; i < 5; i++) {
          const w = 0.21 + rand() * 0.32
          const cloud = id === 'G01'
          m.rock(
            [side * (3.56 + i * 0.241), -1.35 + rand() * 0.58, -0.85 + rand() * 0.52],
            cloud ? [w * 1.5, w * 0.55, w] : [w * 0.45, w * 0.69, w * 0.42],
            cloud ? '#b5e3ff' : '#776780',
            i,
          )
        }
      break
    case 'G03':
      for (let i = 0; i < 26; i++) {
        const a = 0.21 + i * 0.105
        const p: Point = [4.36 * Math.cos(a), 0.8 + 0.7 * Math.sin(a), -3.52 * Math.sin(a)]
        const r = i % 5 ? 0.028 : 0.073
        m.rock(p, [r, r * 1.44, r], cream)
      }
      break
    case 'G04':
      origin = [2.41, 2.1, -2.6]
      for (let i = 0; i < 3; i++) {
        const p: Point = [0.43 * i, 0.24 * Math.sin(i * 2), -0.38 * i]
        for (let k of [-1, 1])
          m.tri(
            p,
            [p[0] + k * 0.238, p[1] + 0.134, p[2] - 0.06],
            [p[0] + k * 0.064, p[1] + 0.034, p[2] + 0.116],
            cream,
          )
      }
      break
    case 'G05':
      for (let i = 0; i < 4; i++) {
        const p: Point = [2.69 + 0.56 * i, 1.54 + rand() * 1.06, -2.02 + rand() * 0.52]
        m.rock(p, [0.102, 0.18, 0.101], '#ffba58')
        m.column([p[0], p[1] - 0.147, p[2]], 0.089, 0.089, 0.046, '#e0603a', 8)
      }
      break
    case 'G06':
    case 'G07':
      for (let i = 0; i < 19; i++) {
        const p: Point = [(rand() - 0.5) * 8, 1.45 + rand() * 1.83, -1.2 - rand() * 2.5]
        m.rock(
          p,
          id === 'G07' ? [0.063, 0.029, 0.028] : [0.018, 0.039, 0.018],
          id === 'G07' ? '#ff91ad' : '#ffe19a',
          rand() * tau,
        )
      }
      break
    case 'G08': {
      const curtain = (j: number, t: number): Point => {
        const x = j / 8 - 3.5
        const h = Math.sin((Math.PI * j) / 56) * (0.68 + 0.26 * Math.cos(x))
        return [x + 0.35 * t * h, 1.79 + 0.42 * Math.sin(x * 1.48) + t * h, -4 + 0.33 * Math.sin(x)]
      }
      for (let i = 0; i < 56; i++)
        for (let k = 0; k < 9; k++) {
          const c = [
            '#6dffdd',
            '#4cdccc',
            '#49c4bd',
            '#46adbf',
            '#5281b9',
            '#54589e',
            '#523986',
            '#342260',
            '#151538',
          ][k]
          const a = curtain(i, k / 9),
            b = curtain(i + 1, k / 9),
            d = curtain(i, (k + 1) / 9),
            e = curtain(i + 1, (k + 1) / 9)
          m.tri(a, b, d, c)
          m.tri(d, b, e, c)
        }
      break
    }
  }
  const air = bind(root, m, id, 'drift', origin)
  air.castShadow = air.receiveShadow = false
  if (id === 'G08') air.material.blending = T.AdditiveBlending
  air.material.transparent = true
  air.material.depthWrite = false
  air.material.opacity = id === 'G08' ? 0.24 : id === 'G01' ? 0.48 : 0.91
}
