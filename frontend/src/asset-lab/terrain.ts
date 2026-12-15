import { ShapeUtils, Vector2 } from 'three'
import { Parts, seeded, tau, type Point } from './parts'
import type { ShapeId } from './recipe'

import { coasts, anchor } from './coasts'
type Loop = Vector2[]
type Island = { rim: Loop; hole?: Loop; center: Vector2 }
type Terrain = { plots: Island[]; anchor: Point; radius: number }
const v = (x: number, z: number) => new Vector2(x, z)
const at = (p: Vector2, y: number): Point => [p.x, y, p.y]
const point = (p: Vector2, target: Vector2, t: number) => p.clone().lerp(target, t)
function oval(x: number, z: number, rx: number, rz: number, count: number, seed: number) {
  const rand = seeded(seed)
  return Array.from({ length: count }, (_, i) => {
    const a = (i * tau) / count
    const k = 0.965 + rand() * 0.07 + Math.sin(a * 3) * 0.034
    return v(x + rx * Math.cos(a) * k, z + rz * Math.sin(a) * k)
  })
}

function footprint(id: ShapeId): Terrain {
  if (id === 'A02')
    return {
      plots: [
        { rim: oval(-1.98, 0, 2.22, 2.34, 32, 17), center: v(-1.98, 0) },
        { rim: oval(2.7, -0.12, 1.52, 1.82, 26, 3), center: v(2.7, -0.12) },
      ],
      anchor: [-1.98, 0, -0.17],
      radius: 1.39,
    }
  if (id === 'A03')
    return {
      plots: [
        { rim: oval(0, 0, 4.05, 3.2, 46, 12), hole: oval(0.93, 0.28, 1.3, 1.5, 26, 7), center: v(0, 0) },
      ],
      anchor: [-1.94, 0, -0.35],
      radius: 1.37,
    }
  if (id !== 'A01')
    return {
      plots: coasts[id].islands.map(({ rings, keel }) => ({
        rim: rings[0].map(([x, z]) => v(x, z)),
        center: v(keel[0], keel[1]),
      })),
      anchor: anchor(id),
      radius: 1.3,
    }
  // Both horns turn back towards the viewer around a deep, open cove.
  const rim = [
    [-3.95, 0.1],
    [-3.78, -0.88],
    [-3.39, -1.66],
    [-3, -2],
    [-2.7, -2.42],
    [-1.7, -2.81],
    [-1.23, -2.77],
    [-0.35, -3.01],
    [0.48, -2.91],
    [1.1, -2.67],
    [1.85, -2.6],
    [2.65, -2.1],
    [3.06, -1.58],
    [3.57, -1.25],
    [3.9, -0.16],
    [3.7, 0.84],
    [3.4, 1.48],
    [2.76, 1.95],
    [2.17, 2.14],
    [1.84, 1.98],
    [2.12, 1.49],
    [2.22, 0.81],
    [1.99, 0.24],
    [1.38, -0.17],
    [0.86, -0.22],
    [0.23, 0.04],
    [-0.15, 0.51],
    [-0.51, 1.04],
    [-0.54, 1.81],
    [-0.23, 2.18],
    [0.29, 2.58],
    [-0.36, 2.75],
    [-1.16, 2.55],
    [-1.7, 2.61],
    [-2.56, 2.13],
    [-3.27, 1.7],
    [-3.64, 1.15],
  ].map(([x, z]) => v(x, z))
  return { plots: [{ rim, center: v(0, 0) }], anchor: [-1.33, 0, -1.04], radius: 1.38 }
}

function inside(p: Vector2, loop: Loop) {
  let odd = false
  loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd
  })
  return odd
}

function clearance(p: Vector2, { rim, hole }: Island) {
  if (!inside(p, rim) || (hole && inside(p, hole))) return 0
  let d = Infinity
  for (const ring of hole ? [rim, hole] : [rim]) {
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      const delta = b.clone().sub(a)
      const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(delta) / delta.lengthSq()))
      d = Math.min(d, p.distanceTo(point(a, b, t)))
    })
  }
  return d
}

function cap(m: Parts, rim: Loop, hole: Loop | undefined, y: number, tone: string) {
  const flat = rim.concat(hole ?? [])
  const tris = ShapeUtils.triangulateShape([...rim], hole ? [[...hole]] : [])
  for (const [a, b, c] of tris) m.tri(at(flat[a], y), at(flat[b], y), at(flat[c], y), tone)
}

function cliffs(m: Parts, plot: Island, rng: () => number) {
  const { rim, hole, center } = plot
  const pick = (colors: string[]) => colors[Math.floor(rng() * colors.length)]
  cap(m, rim, hole, 0, '#94b96a')
  function wall(loop: Loop, inner: boolean) {
    let previous = loop.map((p) => at(p, 0))
    const strata: [number, number, number, string[]][] = [
      [0.04, -0.13, 0.06, ['#77924e', '#84a04c', '#b1be61']],
      [0.025, -0.26, 0.06, ['#b67b45', '#d39f5a', '#c38c50']],
      [0.019, -0.62, 0.26, ['#896151', '#a3755c', '#724d49', '#996b52']],
      [-0.055, -1.04, 0.37, ['#5b4747', '#78534c', '#554753', '#785957']],
      [-0.19, -1.65, 0.57, ['#344051', '#444559', '#545064', '#4d4653']],
      [-0.31, -1.95, 0.5, ['#243447', '#35405a', '#36405c']],
    ]
    for (const [expand, y, jitter, colors] of strata) {
      const layer = loop.map((p) => {
        // Keep the open cove and the through-hole intact all the way to the underside.
        const q = point(p, center, -expand)
        return at(q, y - (y === -1.95 ? 0 : rng() * jitter * 0.6))
      })
      layer.forEach((p, i) => {
        const j = (i + 1) % layer.length
        const c = pick(colors)
        m.tri(previous[i], previous[j], p, c)
        m.tri(p, previous[j], layer[j], pick(colors))
        if (y === -0.62 && rng() < 0.58) {
          const b = point(loop[i], loop[j], 0.5)
          const r = (inner ? 0.11 : 0.16) + rng() * 0.12
          m.rock(at(b, -0.55), [r, 0.25 + rng() * 0.53, r], c, rng() * tau)
        }
      })
      previous = layer
    }
    return previous.map(([x, , z]) => v(x, z))
  }
  const base = wall(rim, false)
  const cut = hole ? wall(hole, true) : undefined
  cap(m, base, cut, -1.95, '#28374a')
  for (let i = 0; i < 90; i++) {
    const p = point(rim[Math.floor(rng() * rim.length)], center, 0.35 + rng() * 0.6)
    const gap = clearance(p, plot) * 0.6
    if (gap < 0.24) continue
    const width = Math.min(gap, 0.24 + rng() * 0.62)
    const q = point(p, center, 0.31)
    m.column(
      at(q, -1.78),
      width * 0.25,
      width,
      0.86 + rng() * 1.45,
      pick(['#263951', '#334356', '#443c4b', '#434454']),
      6,
    )
  }
}

function pine(m: Parts, p: Vector2, h: number, gold: boolean) {
  m.column(at(p, 0.004), h * 0.315, h * 0.28, 0.007, '#698943', 11)
  m.column(at(p, h * 0.24), h * 0.065, h * 0.032, h * 0.54, '#634134', 7)
  const greens = gold
    ? ['#ba572c', '#e38932', '#f7b944', '#ffd473']
    : ['#134e49', '#19715b', '#309264', '#70b466']
  for (let i = 0; i < 4; i++) {
    const r = h * (0.31 - i * 0.058)
    m.column(at(p, h * (0.38 + i * 0.158)), r, 0.01, h * (0.47 - i * 0.032), greens[i], 8)
  }
}

function bridge(m: Parts) {
  const deck = (x: number, z: number): Point => [x, 0.045 + 0.2 * Math.sin(((x + 0.25) * Math.PI) / 1.86), z]
  for (let i = 0; i < 16; i++) {
    const x = -0.25 + i * 0.124
    m.box(deck(x, 0), [0.122, 0.075, 0.71], i % 2 ? '#bb8152' : '#d9a262')
    for (const z of [-0.31, 0.31]) {
      const [, , pz] = deck(x, z)
      const y = deck(x, z)[1]
      if (i % 3 === 0) m.column([x, y + 0.14, pz], 0.035, 0.035, 0.38, '#67453e', 6)
      if (i) m.beam([x - 0.124, deck(x - 0.124, z)[1] + 0.28, z], [x, y + 0.28, z], 0.017, '#885330')
    }
  }
}

export function island(id: ShapeId) {
  const data = footprint(id)
  const [x, , z] = data.anchor
  const tower = v(x, z)
  if (clearance(tower, data.plots[0]) < data.radius) throw Error('建筑平台净空不足')
  const m = new Parts()
  const rng = seeded(627 + Number(id.slice(1)))
  for (const plot of data.plots) {
    cliffs(m, plot, rng)
    const taken: { p: Vector2; r: number }[] = []
    for (let i = 0; i < 1350; i++) {
      const p = v(plot.center.x + rng() * 8.4 - 4.2, plot.center.y + rng() * 6.5 - 3.25)
      const gap = clearance(p, plot)
      const size = rng()
      const r = i < 105 ? 0.19 + size * 0.26 : i < 320 ? 0.09 + size * 0.12 : 0.045
      if (
        gap < r * 0.83 ||
        p.distanceTo(tower) < data.radius + r ||
        (id === 'A02' && Math.abs(p.y) < 0.53 && p.x > -0.65 && p.x < 2.5) ||
        (Math.abs(p.x - x) < 0.51 && p.y > z) ||
        taken.some((t) => t.p.distanceTo(p) < t.r + r)
      )
        continue
      taken.push({ p, r })
      if (i < 105) pine(m, p, r * 3.2, rng() < 0.26)
      else if (i < 320)
        m.rock(at(p, 0.044), [r, r * (0.6 + rng()), r], rng() < 0.5 ? '#76775f' : '#b4a88a', rng() * tau)
      else {
        const c = rng() < 0.51 ? '#688d40' : '#c6d665'
        m.beam(at(p, 0), [p.x + 0.044, 0.12, p.y], 0.025, c, 0, 4)
        if (rng() < 0.32) m.rock(at(p, 0.12), [0.058, 0.064, 0.055], rng() < 0.5 ? '#fd6545' : '#fffcd6')
      }
    }
  }
  // Long turquoise seams break up the underside, away from the clear walkable rim.
  for (const plot of data.plots) {
    for (let i = 0; i < plot.rim.length; i += 5) {
      const p = point(plot.rim[i], plot.center, 0.4)
      if (clearance(p, plot) < 0.15) continue
      for (let k = 0; k < 3; k++) {
        const height = 0.63 + rng() * 0.92
        const q = point(p, plot.center, 0.32)
        m.beam(
          [q.x + 0.13 * k, -1.42, q.y],
          [q.x + 0.28 * k - 0.12, -1.42 - height, q.y + 0.13],
          0.12,
          ['#327e88', '#54c7b4', '#24617a'][k],
          0.012,
          5,
        )
      }
    }
  }
  for (let i = 0; i < 10; i++) {
    const p = v(x + Math.sin(i * 0.72) * 0.14, z + 1.04 + i * 0.24)
    if (clearance(p, data.plots[0]) < 0.22) break
    m.rock(at(p, 0.006), [0.29, 0.045, 0.15], i % 2 ? '#dab47b' : '#ecd29c')
  }
  if (id === 'A02') bridge(m)
  return { surface: m.finish(), anchor: data.anchor }
}
