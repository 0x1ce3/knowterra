import * as T from 'three'
import { Parts, polar, tau, type Point } from './parts'
import type { LandmarkId } from './recipe'

const brass = '#daa152',
  ivory = '#fff0c7',
  wood = '#66372c',
  jade = '#197174',
  navy = '#18384a'
function drum(m: Parts, y: number, r: number, h: number, c: string) {
  m.column([0, y, 0], r, r, h, c, 32)
}

function foundation(m: Parts) {
  drum(m, 0.05, 1.23, 0.11, '#797678')
  drum(m, 0.14, 1.16, 0.12, '#c7ae86')
  drum(m, 0.225, 1.09, 0.075, '#f0d4a1')
  for (let i = 0; i < 32; i++) {
    const a = (i * tau) / 32
    m.box(polar(1.14, a, 0.15), [0.21, 0.105, 0.062], i % 3 ? '#b98c65' : '#dfb887', a)
  }
}

function gallery(m: Parts, y: number, r: number) {
  drum(m, y, r, 0.09, wood)
  drum(m, y + 0.05, r + 0.015, 0.033, brass)
  m.ring([0, y + 0.36, 0], r - 0.035, 0.026, wood)
  m.ring([0, y + 0.21, 0], r - 0.035, 0.014, brass)
  for (let i = 0; i < 24; i++) {
    const a = (i * tau) / 24
    m.column(polar(r - 0.035, a, y + 0.21), 0.022, 0.022, 0.34, wood, 6)
    if (i % 3 === 0) {
      m.rock(polar(r - 0.035, a, y + 0.4), [0.048, 0.06, 0.048], brass)
      m.beam(polar(r * 0.56, a, y - 0.39), polar(r * 0.94, a, y), 0.045, wood)
    }
  }
}

function openings(m: Parts, y: number, r: number, n: number, door: boolean) {
  for (let i = 0; i < n; i++) {
    const a = (i * tau) / n
    const entry = door && i === 0
    const w = entry ? 0.43 : 0.22,
      h = entry ? 0.71 : 0.34
    const center = entry ? 0.62 : y
    m.box(polar(r, a, center), [w + 0.075, h + 0.095, 0.095], wood, a)
    m.box(polar(r + 0.055, a, center), [w, h, 0.036], entry ? jade : navy, a)
    if (!entry) {
      m.box(polar(r + 0.08, a, center), [w * 0.8, h * 0.88, 0.025], '#ffca6e', a)
      m.box(polar(r + 0.1, a, center), [0.025, h, 0.025], wood, a)
      m.box(polar(r + 0.1, a, center + 0.03), [w, 0.024, 0.02], wood, a)
    } else {
      for (const offset of [-0.15, -0.075, 0, 0.075, 0.15]) {
        m.box([offset, center, r + 0.078], [0.008, h, 0.011], navy)
      }
      for (const level of [-0.24, 0.24]) {
        m.box([-0.13, center + level, r + 0.084], [0.18, 0.04, 0.027], brass)
      }
      for (const sign of [-1, 1]) {
        const x = sign * 0.343
        m.box([x, center + 0.18, r + 0.06], [0.08, 0.16, 0.09], '#ffbf5e')
        m.column([x, center + 0.286, r + 0.06], 0.09, 0.025, 0.076, wood, 6)
        m.column([x, center + 0.09, r + 0.06], 0.061, 0.061, 0.023, wood, 6)
      }
      m.rock(polar(r + 0.105, 0.12, center), [0.045, 0.045, 0.045], brass)
    }
    m.box(polar(r + 0.05, a, center + h / 2 + 0.05), [w + 0.13, 0.064, 0.19], entry ? jade : wood, a)
    m.box(polar(r + 0.045, a, center - h / 2), [w + 0.11, 0.056, 0.175], brass, a)
  }
}

function mill(m: Parts) {
  m.column([0, 1.49, 0], 0.83, 0.545, 2.49, ivory, 16)
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12 + tau / 24
    m.beam(polar(0.836, a, 0.27), polar(0.55, a, 2.73), 0.042, wood, 0.027)
    m.beam(polar(0.704, a, 1.52), polar(0.645, a + tau / 12, 2.03), 0.023, wood)
  }
  for (const y of [0.34, 1.12, 1.46, 2.04, 2.62, 2.74]) drum(m, y, 0.89 - y * 0.113, 0.08, wood)
  openings(m, 0.77, 0.795, 6, true)
  openings(m, 2.35, 0.588, 6, false)
  gallery(m, 1.3, 1.035)
  // Interleaved eaves, slate bands and raised roof seams.
  for (let j = 0; j < 6; j++) {
    const r = 0.94 - j * 0.138
    m.column([0, 2.78 + j * 0.15, 0], r, r - 0.18, 0.205, j % 2 ? jade : '#205a66', 24)
    m.ring([0, 2.68 + j * 0.15, 0], r, 0.018, j === 0 ? brass : '#16394b')
  }
  for (let k = 0; k < 8; k++) m.beam(polar(0.95, (k * tau) / 8, 2.7), [0, 3.65, 0], 0.022, brass, 0.012)
  m.column([0, 3.8, 0], 0.07, 0.025, 0.6, brass)
  m.rock([0, 4.08, 0], [0.08, 0.09, 0.08], brass)
  m.tri([0, 3.99, 0], [0.54, 3.88, 0], [0, 3.79, 0], '#b84027')
  m.beam([0, 2.63, 0.49], [0, 2.63, 1.26], 0.116, wood)
  const rotor = new Parts()
  for (let i = 0; i < 4; i++) {
    const a = (i * tau) / 4
    const blade = (x: number, y: number, z = 0): Point => [
      x * Math.cos(a) - y * Math.sin(a),
      x * Math.sin(a) + y * Math.cos(a),
      z,
    ]
    rotor.beam(blade(0, 0), blade(0, 1.93), 0.056, wood, 0.031)
    rotor.beam(blade(0.22, 0.49), blade(0.43, 1.89), 0.026, wood)
    for (let j = 0; j < 8; j++) {
      const u = j / 8,
        t = (j + 1) / 8
      const p = blade(0.02, 0.49 + u * 1.4),
        q = blade(0.22 + u * 0.21, 0.49 + u * 1.4)
      const b = blade(0.02, 0.49 + t * 1.4),
        c = blade(0.22 + t * 0.21, 0.49 + t * 1.4)
      const fabric = j === 6 ? '#c65232' : j % 2 ? '#ffdc97' : '#fff5d6'
      rotor.tri(p, q, b, fabric)
      rotor.tri(q, c, b, fabric)
      rotor.beam(
        blade(-0.045, 0.49 + u * 1.4, 0.016),
        blade(0.26 + u * 0.21, 0.49 + u * 1.4, 0.016),
        0.014,
        wood,
      )
    }
    rotor.beam(blade(-0.065, 1.89), blade(0.47, 1.89), 0.027, brass)
  }
  rotor.beam([0, 0, -0.14], [0, 0, 0.14], 0.205, brass)
  rotor.beam([0, 0, 0.14], [0, 0, 0.18], 0.13, navy)
  rotor.rock([0, 0, 0.195], [0.098, 0.098, 0.073], brass)
  const blades = rotor.finish()
  blades.position.set(0, 2.63, 1.25)
  blades.name = 'mill-sails'
  blades.rotation.z = 0.56
  return blades
}

function observatory(m: Parts) {
  drum(m, 0.85, 0.897, 1.19, ivory)
  openings(m, 0.92, 0.9, 10, true)
  for (let i = 0; i < 10; i++) {
    const a = ((i + 0.5) * tau) / 10
    m.column(polar(0.911, a, 0.875), 0.088, 0.066, 1.18, '#c9976f', 8)
    m.column(polar(0.911, a, 1.35), 0.116, 0.135, 0.15, brass)
  }
  gallery(m, 1.48, 1.28)
  drum(m, 1.79, 0.957, 0.51, navy)
  for (const y of [1.65, 1.95, 2.07]) drum(m, y, 1.04, 0.052, brass)
  for (let i = 0; i < 48; i++) {
    const a = (i * tau) / 48
    m.box(polar(0.96, a, 1.84), [0.023, i % 4 ? 0.084 : 0.175, 0.06], brass, a)
  }
  // Segmented copper dome with an open slot for the equatorial telescope.
  const origin: Point = [0, 2.05, 0]
  const dome = (a: number, b: number): Point => [
    Math.sin(a) * Math.cos(b),
    2.05 + Math.sin(b),
    Math.cos(a) * Math.cos(b),
  ]
  for (let i = 0; i < 16; i++) {
    const a = 0.34 + (i * (tau - 0.68)) / 16
    const end = 0.34 + ((i + 1) * (tau - 0.68)) / 16
    for (let j = 0; j < 10; j++) {
      const b = (j * tau) / 40,
        t = ((j + 1) * tau) / 40
      const p = dome(a, b),
        q = dome(a, t),
        u = dome(end, b),
        w = dome(end, t)
      const c = i % 2 ? '#277378' : '#164960'
      m.tri(p, q, u, c)
      if (j < 9) m.tri(q, w, u, c)
      m.beam(p, q, 0.022, brass)
      if (i === 15) m.beam(u, w, 0.022, brass)
    }
  }
  m.column([0, 3.26, 0], 0.053, 0.018, 0.44, brass)
  m.ring([0, 3.55, 0], 0.17, 0.026, brass, 0.1)
  m.rock([0, 3.55, 0], [0.075, 0.13, 0.075], '#74e9da')
  m.rock(origin, [0.58, 0.48, 0.56], navy)
  const axis = (r: number): Point => [0, 2.05 + 0.53 * r, 0.848 * r]
  m.beam(axis(0), axis(1.85), 0.136, navy, 0.249, 32)
  for (const [r, w] of [
    [0.71, 0.201],
    [1.04, 0.219],
    [1.39, 0.258],
    [1.72, 0.296],
    [1.91, 0.304],
  ]) {
    m.beam(axis(r - 0.075), axis(r + 0.036), w, brass, w, 32)
  }
  m.beam(axis(1.74), axis(1.92), 0.274, jade, 0.28, 32)
  m.beam(axis(1.934), axis(1.955), 0.234, navy, 0.234, 32)
  m.beam(axis(1.951), axis(1.968), 0.183, '#58d4dd', 0.178, 32)
  m.rock([0.061, 3.155, 1.637], [0.048, 0.053, 0.03], ivory)
}

export function building(id: LandmarkId) {
  const model = new T.Group()
  const m = new Parts()
  foundation(m)
  if (id === 'D01') model.add(mill(m))
  else observatory(m)
  model.add(m.finish())
  return model
}

export function crystal() {
  const m = new Parts()
  drum(m, 0.1, 1.13, 0.2, navy)
  drum(m, 0.22, 1.08, 0.065, brass)
  drum(m, 0.3, 0.986, 0.116, '#276074')
  m.ring([0, 0.36, 0], 0.855, 0.029, brass)
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12
    m.box(polar(0.735, a, 0.36), [0.048, 0.036, i % 3 ? 0.1 : 0.22], ivory, a)
  }
  m.column([0, 0.53, 0], 0.56, 0.21, 0.34, brass, 8)
  m.column([0, 0.76, 0], 0.28, 0.12, 0.38, navy, 8)
  function branch(from: Point, to: Point, r: number) {
    m.beam(from, to, r, brass, r * 0.66, 10)
    m.rock(from, [r * 1.3, r * 1.3, r * 1.3], wood)
  }
  branch([0, 0.69, 0], [0, 2.77, 0], 0.116)
  branch([0, 1.33, 0], [-0.94, 1.8, 0.17], 0.081)
  branch([-0.94, 1.8, 0.17], [-1, 2.18, 0.17], 0.062)
  branch([0, 1.66, 0], [0.89, 2.12, -0.18], 0.078)
  branch([0.89, 2.12, -0.18], [0.89, 2.44, -0.18], 0.058)
  branch([0.48, 1.91, -0.09], [1.38, 1.51, 0.27], 0.055)
  branch([1.38, 1.51, 0.27], [1.38, 1.77, 0.27], 0.042)
  const stones = new Parts()
  const shade = ['#245587', '#328bad', '#84f7ed', '#208b97', '#53ddc6', '#28759d']
  function gem([x, y, z]: Point, s: number) {
    const p = (i: number, h: number, r: number): Point => [
      x + Math.sin((i * tau) / 6 + 0.12) * r * s,
      y + h * s,
      z + Math.cos((i * tau) / 6 + 0.12) * r * s,
    ]
    for (let i = 0; i < 6; i++) {
      const a = p(i, 0.31, 0.31),
        b = p(i + 1, 0.31, 0.31),
        c = p(i, 0.94, 0.34),
        d = p(i + 1, 0.94, 0.34)
      stones.tri(p(0, 0, 0), a, b, shade[(i + 4) % 6])
      stones.tri(a, b, c, shade[i])
      stones.tri(b, c, d, shade[(i + 1) % 6])
      stones.tri(c, d, [x + 0.09 * s, y + 1.4 * s, z], i % 3 === 0 ? '#c7fff1' : shade[(i + 2) % 6])
      m.beam(p(0, -0.06, 0), p(i, 0.43, 0.315), 0.032 * s, brass, 0.005 * s)
      m.beam(a, b, 0.017 * s, brass)
      m.beam(c, d, 0.006 * s, ivory)
      if (i % 2 === 0) m.beam(a, c, 0.005 * s, ivory)
    }
  }
  gem([0, 2.63, 0], 1.16)
  gem([-0.99, 2.08, 0.17], 0.75)
  gem([0.89, 2.39, -0.18], 0.68)
  gem([1.38, 1.72, 0.27], 0.42)
  m.ring([0, 3.24, -0.18], 0.87, 0.018, brass, 0.04)
  for (let i = 0; i < 24; i++) {
    const a = (i * tau) / 24
    m.rock([0.87 * Math.cos(a), 3.24 + 0.87 * Math.sin(a), -0.18], [0.03, i % 6 ? 0.03 : 0.1, 0.03], ivory)
  }
  // Keep a continuous inlaid rosette around the stem.
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12
    m.tri(
      polar(0.36, a - 0.24, 0.36),
      polar(0.36, a + 0.24, 0.36),
      polar(0.69, a, 0.37),
      i % 2 ? brass : '#51c7bd',
    )
    m.rock(polar(1.05, a, 0.208), [0.07, 0.065, 0.07], '#48c6c5')
  }
  const obj = new T.Group()
  const jewels = stones.finish()
  const material = new T.ShaderMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    vertexShader: `
      varying vec3 face, eye, tint;
      varying float height;
      void main(){
        face=normalMatrix*normal;
        vec4 pos=modelViewMatrix*vec4(position,1.);
        eye=-pos.xyz;
        tint=color;
        height=position.y;
        gl_Position=projectionMatrix*pos;
      }`,
    fragmentShader: `
      varying vec3 face, eye, tint;
      varying float height;
      void main(){
        vec3 n=normalize(face);
        vec3 v=normalize(eye);
        float grazing=pow(1.-abs(dot(n,v)),3.);
        float cut=abs(dot(n, normalize(vec3(.7,.8,.2))));
        float flash=pow(abs(dot(n,normalize(v+vec3(-.7,.45,.3)))),18.);
        float band=sin(height*4.6+cut*3.1)*.5+.5;
        vec3 light=vec3(.15,1.,.86);
        vec3 c=mix(tint*.3+vec3(.001,.022,.09),tint*1.45+light*.28,band*band);
        c+=grazing*light*.42+flash*vec3(1.,.94,.72)*.78;
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  })
  jewels.material.dispose()
  obj.add(m.finish(), new T.Mesh(jewels.geometry, material))
  return obj
}
