import * as T from 'three'
import { CatmullRom } from 'three/src/extras/core/Interpolations.js'
import type { Island } from './island-plan'

// A coastline is sampled in polar order. Even deep inlets have a single
// radius at each bearing, so subdivision cannot make a self-crossing shore.
const profiles = {
  grove:    [96,102, 88, 85, 67, 89, 92, 74, 98, 91, 94, 68, 82, 95, 78, 69, 87, 96, 98, 84, 93, 64, 83, 94],
  L01:      [81, 76, 85, 96, 74, 64, 84, 91, 89, 86, 64, 90, 99, 88, 79, 94, 94, 74, 75, 67, 48, 71, 99, 89],
  L02:      [98, 96, 90, 94, 83, 86, 75, 68, 60, 55, 72, 89, 94, 70, 47, 71, 70, 80, 99, 93, 77, 81, 70, 86],
  fjord:    [89, 80, 56, 80, 96, 61, 45, 80, 91, 65, 81, 96, 99, 85, 57, 88, 93, 70, 93, 97, 71, 60, 74, 83],
  mesa:     [93, 86, 88, 81, 75, 76, 90, 84, 79, 85, 91, 92, 95, 72, 61, 76, 86, 86, 68, 69, 94, 94, 83, 89],
  crescent: [44, 54, 77, 99, 89, 98, 91, 98, 78, 91, 83, 97, 89, 95, 88, 80, 98, 91, 89, 95, 81, 96, 74, 51],
  caldera:  [88, 81, 80, 93, 91, 99, 89, 54, 83, 93, 98, 85, 79, 73, 89, 99, 84, 89, 91, 78, 96, 74, 91, 92],
  lagoon:   [94, 55, 52, 57, 79, 92,100, 94, 88, 94, 90, 73, 99, 77, 65, 89, 88, 74, 69, 81, 99, 99, 96, 80],
  spine:    [96, 86, 64, 52, 64, 61, 70, 78, 93, 99, 94, 90, 97, 87, 65, 60, 77, 74, 58, 79, 92, 95, 98, 89],
  bloom:    [98, 99, 71, 61, 85, 96,102, 83, 60, 76, 96, 89, 77, 62, 81, 96,100, 77, 60, 88, 99, 94, 67, 84],
}

export const SAND = 0xf5e4b8
const tau = Math.PI * 2
type Point = T.Vector2
type Vertex = [number, number, number]

function coastSeed(island: Island) {
  let hash = island.seed
  for (const letter of island.id) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619)
  return hash >>> 0
}

export function coastline(island: Island) {
  const key = island.relief ?? island.landmark ?? island.climate
  const seed = coastSeed(island)
  const phase = (seed % 241) / 241 * tau
  const tilt = ((seed >>> 8) % 11 - 5) * .055
  const shape = profiles[key]
  const points: Point[] = []
  for (let i = 0; i < shape.length * 8; i++) {
    const j = Math.floor(i / 8)
    const t = (i % 8) / 8
    const a = i * tau / (shape.length * 8)
    const sample = (d: number) => shape[(j + d + shape.length) % shape.length]
    const r = CatmullRom(t, sample(-1), sample(0), sample(1), sample(2)) / 100
      + .035 * Math.sin(5 * a + phase) + .037 * Math.sin(17 * a - phase)
      + .022 * Math.cos(27 * a + phase) + .013 * Math.sin(46 * a + phase)
    const x = 4.85 * Math.cos(a) * r
    const z = (key === 'L02' || key === 'spine' ? 3.76 : 4.32) * Math.sin(a) * r
    points.push(new T.Vector2(x * Math.cos(tilt) - z * Math.sin(tilt), x * Math.sin(tilt) + z * Math.cos(tilt)))
  }
  return points
}

// Bake the side lighting into the vertices. A single, unlit sand colour
// covers every top triangle, independent of weather, camera or progress.
class Surface {
  private positions: number[] = []
  private colors: number[] = []
  private indices: number[] = []

  vertex([x, y, z]: Vertex, c: T.Color) {
    this.positions.push(x, y, z)
    this.colors.push(c.r, c.g, c.b)
    return this.positions.length / 3 - 1
  }
  connect(a: number, b: number, c: number, d: number) {
    this.indices.push(a, b, c, a, c, d)
  }
  top(points: Point[], y: number) {
    const color = new T.Color(SAND)
    const base = points.map(p => this.vertex([p.x, y, p.y], color))
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(points, [])) {
      this.indices.push(base[a], base[b], base[c])
    }
  }
  band(points: Point[], y: number, color: T.Color, next: Point[], bottom: number, shade: T.Color) {
    const ring = points.map((p, i) => [
      this.vertex([p.x, y, p.y], color),
      this.vertex([next[i].x, bottom, next[i].y], shade),
    ])
    ring.forEach(([a, b], i) => {
      const [d, c] = ring[(i + 1) % ring.length]
      this.connect(a, b, c, d)
    })
  }
  mesh(name: string) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geometry.setIndex(this.indices)
    const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({
      vertexColors: true, side: T.DoubleSide, toneMapped: false,
    }))
    mesh.name = name
    mesh.userData.unique = true
    return mesh
  }
}

function shore(land: Surface, sea: Surface, points: Point[], center: Point, height: number, small = false) {
  const expand = (amount: number) => points.map(p =>
    p.clone().addScaledVector(p.clone().sub(center).normalize(), amount))
  const rim = expand(small ? .02 : .058)
  land.top(points, height)
  land.band(points, height, new T.Color(0xfff2cf), rim, height - .037, new T.Color(0xfff1c8))
  const light = new T.Color(0xe9c98a)
  const shade = new T.Color(0xc29359)
  const key = new T.Vector2(-.77, -.64)
  for (let i = 0; i < rim.length; ++i) {
    const a = rim[i], b = rim[(i + 1) % rim.length]
    const normal = new T.Vector2(b.y - a.y, a.x - b.x).normalize()
    const color = shade.clone().lerp(light, .5 + .5 * normal.dot(key))
    const foot = color.clone().multiplyScalar(.87)
    land.connect(
      land.vertex([a.x, height - .037, a.y], color), land.vertex([b.x, height - .037, b.y], color),
      land.vertex([b.x, 0, b.y], foot), land.vertex([a.x, 0, a.y], foot),
    )
  }
  const fade = expand(small ? .14 : .49)
  sea.band(rim, 0, new T.Color(0xb7ced0), fade, -.012, new T.Color(0xffffff))
  if (small) return
  for (const [offset, thickness, tint] of [[.33, .038, 0xb0d2d6], [.64, .028, 0xd1e6e9]]) {
    const smooth = (distance: number) => points.map((p, i) => {
      const q = p.clone()
      for (const d of [-2, -1, 1, 2]) q.add(points[(i + points.length + d) % points.length])
      q.multiplyScalar(.2)
      return q.addScaledVector(q.clone().sub(center).normalize(), distance)
    })
    const color = new T.Color(tint)
    sea.band(smooth(offset), .006, color, smooth(offset + thickness), .006, color)
  }
}

export function chartIsland(island: Island) {
  const coast = coastline(island)
  const land = new Surface()
  const sea = new Surface()
  shore(land, sea, coast, new T.Vector2(), .61)
  // Outlying sandbars belong to this island, without introducing fake nodes.
  const seed = coastSeed(island)
  const head = (seed % 12) * 16
  for (const [delta, size, offset] of [[0, .36, 1.26], [5, .19, 1.03], [99, .24, 1.07]]) {
    const p = coast[(head + delta) % coast.length]
    const center = p.clone().setLength(Math.max(p.length() + offset, 4.7 + size))
    const outline = Array.from({length: 24}, (_, i) => {
      const a = i * tau / 24
      const r = size * (1 + .12 * Math.cos(3 * a) - .08 * Math.sin(5 * a))
      return new T.Vector2(Math.cos(a) * r, Math.sin(a) * r * .77).add(center)
    })
    shore(land, sea, outline, center, .13 + size * .24, true)
  }
  const foam = sea.mesh('Coastal water')
  foam.raycast = () => {}
  return new T.Group().add(land.mesh('Sand'), foam)
}

// Short hand-drawn wave crests sit below the shoreline and share the world's
// clock. The rest of the water is the white canvas, with no sky texture.
export function chartWater(time: { value: number }) {
  const crests = new Surface()
  const wave = (x: number, z: number, span: number, tint: number) => {
    const color = new T.Color(tint)
    let last = 0
    for (let i = 0; i <= 24; ++i) {
      const t = i / 24
      const px = x + (t - .5) * span
      const pz = z + .066 * Math.cos(t * tau * 2) * span
      const w = .026 * Math.sin(Math.PI * t) ** .4
      const next = crests.vertex([px, -.04, pz - w], color)
      crests.vertex([px, -.04, pz + w], color)
      if (i) crests.connect(last, last + 1, next + 1, next)
      last = next
    }
  }
  for (let i = -9; i <= 9; i++) {
    for (let j = -9; j <= 9; j++) {
      const x = i * 5.4 + Math.sin(31.31 * j + i * 71.1) * 1.76
      const z = j * 4.5 + Math.cos(31.47 * i + j * 7.4) * 1.27
      const size = .82 + .22 * Math.sin(i * 1.71 + j * 8.7)
      wave(x, z, size, 0xc6dfe3)
      if ((i + j * 2) % 3 === 0) wave(x + .32, z + .21, size * .68, 0xd7e8eb)
    }
  }
  const water = crests.mesh('Wavelets')
  water.material.onBeforeCompile = shader => {
    shader.uniforms.tide = time
    shader.vertexShader = 'uniform float tide;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       transformed.x += .09 * sin(position.z * .6 + tide * .7);
       transformed.z += .05 * cos(position.x * .6 + tide * .8);`,
    )
  }
  water.raycast = () => {}
  return water
}

// Draw real prerequisite links just above water. Solid land occludes the
// middle of a route even while rotating individual islands around their pins.
export function chartRoute(curve: T.QuadraticBezierCurve3, time: { value: number }, narrow: boolean) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = []
  const length = curve.getLength()
  const width = narrow ? .25 : .19
  const steps = 72
  for (let i = 0; i <= steps; ++i) {
    const t = i / steps
    const p = curve.getPoint(t), direction = curve.getTangent(t)
    for (const side of [-1, 1]) {
      positions.push(p.x + side * width * direction.z, .032, p.z - side * width * direction.x)
      uv.push(t * length / width, side)
    }
    const k = i * 2
    if (i) indices.push(k - 2, k - 1, k, k, k - 1, k + 1)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  const material = new T.MeshBasicMaterial({
    side: T.DoubleSide, toneMapped: false, transparent: true, depthWrite: false,
  })
  material.forceSinglePass = true
  material.onBeforeCompile = shader => {
    shader.uniforms.tide = time
    shader.vertexShader = 'varying vec2 lane;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nlane = uv;',
    )
    shader.fragmentShader = 'uniform float tide; varying vec2 lane;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `float x = lane.x, y = abs(lane.y);
       float aa = max(.05, fwidth(lane.y) * .6);
       float dash = length(vec2(max(abs(mod(x, 1.8) - .9) - .38, 0.), y));
       float arrow = abs(mod(x - tide * 2., 10.) - 5. + y * 1.14);
       float mark = (1. - smoothstep(.17-aa, .17+aa, arrow)) * (1.-smoothstep(.68, .78, y));
       diffuseColor.a *= max(mark, .78 * (1. - smoothstep(.153-aa, .153+aa, dash)));`,
    )
  }
  return new T.Mesh(geometry, material)
}
