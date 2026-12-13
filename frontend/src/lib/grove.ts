import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import specimens from '../asset-lab/models/star-crystals.glb?url'
import type { Crystal } from './crystal-kind'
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


// CPU templates only. GPU instances belong to the current map and freeInstance.
type Library = Map<string, T.BufferGeometry>
let library: Promise<Library> | undefined
export function loadCrystals() {
  return library ??= new GLTFLoader().loadAsync(specimens).then(({ scene }) => {
    const models: Library = new Map()
    scene.updateMatrixWorld(true)
    scene.traverse(o => {
      if (!(o instanceof T.Mesh)) return
      const mesh = o.geometry.applyMatrix4(o.matrixWorld)
      mesh.computeVertexNormals()
      models.set(o.name, mesh)
      o.material.dispose()
    })
    return models
  }).catch(() => {
    library = undefined
    return new Map<string, T.BufferGeometry>()
  })
}

const beds = {
  grove: ['#254a48','#25805b','#8abb37','#ffe892'],
  mesa: ['#792444','#ba452e','#ec8a34','#ffdf87'],
  fjord: ['#203d81','#397bc2','#66d6de','#ebffff'],
}

export function riverCrystal(
  site: Pick<Atlas3DSiteInput, 'status' | 'next' | 'terrain'> & {
    family?: Crystal['id']; order?: 'pre' | 'in' | 'post'
  },
  index: number, climate: Climate, models: Library,
) {
  const group = new T.Group(), p = new Parts(), rng = seeded(520+index)
  const colors = beds[climate]
  const complete = site.status === 'complete'
  const rim = complete ? '#66ffd1' : site.next ? '#ffce56' : colors[2]
  // A buried root and irregular overlapping scales keep sloping ground visible.
  p.rock([0,-.12,0],[.78,.46,.71],colors[0],index)
  for (let i=0;i<10;i++) {
    const a = i*tau/10 + .14*rng(), r = .59+.16*rng()
    const x = Math.sin(a), z = Math.cos(a)
    const lift = .20+.12*rng()-.12*z
    p.rock([x*r,-.085,z*r],[.31,lift+.14,.34],colors[1+i%2],a)
    const tip: Point = [x*(r+.22),lift+.11,z*(r+.22)]
    const left: Point = [x*.58-.18*z,.2,z*.58+.18*x]
    const right: Point = [x*.58+.18*z,.2,z*.58-.18*x]
    const keel: Point = [x*.68,lift+.18,z*.68]
    for (const side of [left,right]) {
      p.tri([0,.07,0],side,keel,colors[1])
      p.tri(side,keel,tip,side===left ? rim : colors[3])
    }
    if (i%3===0) p.add(new T.OctahedronGeometry(),rim,tip,undefined,[.075,.135,.075])
  }
  // Gold settings open into two arcs on discovery and close on mastery.
  if (site.status !== 'unseen' || site.next) {
    const arc = complete ? Math.PI : site.status === 'explored' ? 2.48 : 1.52
    for (const sign of [-1,1])
      p.add(new T.TorusGeometry(.72,.038,4,16,arc),rim,[0,.38,0],
        new T.Quaternion().setFromEuler(new T.Euler(Math.PI/2,0,sign*Math.PI/2)))
  }
  const family = site.family ?? (site.terrain ? 'K06' : 'K02')
  const name = family === 'K03' && site.order ? family+site.order : family
  const source = models.get(name)
  const geo = source?.clone() ?? new T.OctahedronGeometry(.65).translate(0,1.36,0)
  const material = new T.MeshStandardMaterial({
    vertexColors: !!source, flatShading:true, side:T.DoubleSide,
    roughness: site.status==='unseen' ? .54 : .31, metalness:.11,
    emissive: complete ? '#4bf7ba' : site.next ? '#ffc158' : '#658dfa',
    emissiveIntensity: complete ? .14 : site.next ? .095 : site.status==='unseen' ? .015 : .071,
  })
  const core = new T.Mesh(geo,material)
  core.name = source ? name : 'fallback'
  core.userData.unique = true
  core.position.y = .16
  group.add(batch(p),core)
  return group
}
