import * as T from 'three'
import { skyReefs } from './sky-reefs'
import { seeded, tau } from '../asset-lab/parts'

// Keep the same amber key direction on the islands and the cloud tops.
export const sunrise = new T.Vector3(-2, 6, -5)

export function cloudSea(seed: number) {
  const random = seeded(seed ^ 0x92ae1)
  const group = new T.Group()
  const reefs=skyReefs(seed,sunrise)
  group.add(reefs)
  const formations: T.InstancedMesh[] = []
  function batch(geometry: T.BufferGeometry) {
    const transforms: T.Matrix4[] = []
    const helper = new T.Object3D()
    function add(x: number, y: number, z: number, w: number, h: number, d: number, angle: number) {
      helper.position.set(x, y, z)
      helper.rotation.set(0, -angle, 0)
      helper.scale.set(w, h, d)
      helper.updateMatrix()
      transforms.push(helper.matrix.clone())
    }
    function finish() {
      const material = new T.ShaderMaterial({
        uniforms: { sun: { value: sunrise.clone().normalize() } },
        vertexShader: `
          varying vec3 n;
          varying vec3 world;
          void main(){
            mat3 m=mat3(instanceMatrix);
            n=normalize(m*(normal/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]))));
            vec4 p=instanceMatrix*vec4(position,1.);
            world=p.xyz;
            gl_Position=projectionMatrix*viewMatrix*p;
          }`,
        fragmentShader: `
          uniform vec3 sun;
          varying vec3 n;
          varying vec3 world;
          void main(){
            vec3 N=normalize(n);
            float light=dot(N,sun);
            float dawn=smoothstep(-.7,1.,dot(normalize(world.xz),normalize(sun.xz)));
            vec3 shade=mix(vec3(.12,.2,.39),vec3(.32,.32,.58),dawn);
            vec3 c=shade+vec3(.18,.21,.28)*max(0.,light);
            c=mix(c,vec3(.66,.73,1.),smoothstep(.9,3.8,world.y+N.y)*.54);
            float veil=.33*smoothstep(-11.,0.,world.y);
            gl_FragColor=vec4(c*veil,veil);
          }`,
      })
      const mesh = new T.InstancedMesh(geometry, material, transforms.length)
      transforms.forEach((m, i) => mesh.setMatrixAt(i, m))
      // Layer one is omitted when producing any moving island cutout.
      mesh.renderOrder = -100
      mesh.layers.set(1)
      mesh.computeBoundingSphere()
      group.add(mesh)
      formations.push(mesh)
    }
    return { add, finish }
  }
  const ridge = new T.CylinderGeometry(0.11, 1, 1, 7, 3).toNonIndexed()
  const positions = ridge.getAttribute('position')
  for (let i = 0; i < positions.count; i++) {
    const h = positions.getY(i) + 0.5
    const x = positions.getX(i),
      z = positions.getZ(i)
    const spread = 1 + 0.22 * Math.sin(5 * x + z * 3 + h * 8)
    positions.setXYZ(i, x * spread + 0.39 * h * h, h - 0.5 + 0.073 * h * Math.sin(12 * x + z * 5), z * spread)
  }
  ridge.computeVertexNormals()
  const peaks = batch(ridge)
  // Two folded veils, below the coastlines. A single repeatable noise tile
  // supplies all scales and is shared by all courses for this scene's lifetime.
  const bytes = new Uint8Array(256 * 256)
  for (let i = 0; i < bytes.length; i++) bytes[i] = random() * 256
  const noise = new T.DataTexture(bytes, 256, 256, T.RedFormat)
  noise.wrapS = noise.wrapT = T.RepeatWrapping
  noise.magFilter = noise.minFilter = T.LinearFilter
  noise.needsUpdate = true
  const vertices: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  for (const [radius, w, y] of [
    [27, 15, -7],
    [14, 9, -10],
  ]) {
    const start = vertices.length / 3
    for (let i = 0; i <= 144; i++) {
      const a = (i * tau) / 144
      for (let j = 0; j <= 8; j++) {
        const t = j / 8
        const r = radius + (t - 0.5) * w + Math.sin(4 * a + radius) * 2.1 + Math.cos(7 * a + t)
        vertices.push(Math.cos(a) * r, y + Math.sin(5 * a + radius + t * 2) * 1.2 + 3 * t, Math.sin(a) * r)
        uv.push(t, radius)
        const k = start + i * 9 + j
        if (i && j) indices.push(k - 10, k - 9, k, k - 10, k, k - 1)
      }
    }
  }
  const sheet = new T.BufferGeometry()
  sheet.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  sheet.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  sheet.setIndex(indices)
  const time = { value: 0 }
  const haze = new T.ShaderMaterial({
    uniforms: { tile: { value: noise }, time },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `
      varying vec3 p;
      varying vec2 band;
      void main(){p=position;band=uv;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}
    `,
    fragmentShader: `
      uniform float time;
      uniform sampler2D tile;
      varying vec3 p;
      varying vec2 band;
      float n(vec2 q){return texture2D(tile,(q+.5)/256.).r;}
      void main(){
        vec2 q=p.xz*.31;
        float a=atan(q.y,q.x);
        float t=time*.052;
        vec2 wind=vec2(-sin(a),cos(a))*sin(t*.2)*5.;
        float drift=n(q*.38+wind*.22);
        float h=band.x+.24*(drift-.5)+.075*sin(a*8.+t);
        vec2 f=vec2(q.x+q.y,h*8.)+drift*1.8;
        float d=.54*n(f+vec2(t,0.))+.27*n(f*2.33-vec2(t*.8,0.))+.13*n(f*5.1)+.06*n(f*11.);
        float thin=sin(3.14*band.x);
        float wisp=n(f*8.0+vec2(t*1.5,drift*6.));
        float cloud=smoothstep(.18,.79,d+.08*wisp)*thin*thin;
        float rim=exp(-abs(h-.43+.12*d)*39.)*thin;
        float pole=.5+.5*cos(3.*a+drift*2.);
        vec3 c=mix(vec3(.24,.19,.65),vec3(.16,.81,.88),pole);
        c=mix(c,vec3(.92,.65,1.),smoothstep(.43,.88,d)*.83);
        c+=rim*.37;
        gl_FragColor=vec4(c,clamp((cloud*.65+rim*.27)*(.38+.62*drift),0.,.78));
      }
    `,
  })
  haze.forceSinglePass = true
  const mist = new T.Mesh(sheet, haze)
  mist.layers.set(1)
  mist.renderOrder = -15
  group.add(mist)
  for (let i = 0; i < 7; i++) {
    const a = ((i + random() * 0.65) * tau) / 7
    for (let k = -2; k <= 2; k++) {
      const h = 9 + random() * 6 - Math.abs(k) * 1.7
      peaks.add(
        32 * Math.cos(a) - Math.sin(a) * k * 2.3,
        -12 + h / 2,
        32 * Math.sin(a) + Math.cos(a) * k * 2.3,
        5.5,
        h,
        3,
        random() * tau,
      )
    }
  }
  peaks.finish()
  return {
    group,
    seed,
    update(now: number) {
      time.value = now
    },
    dispose() {
      reefs.geometry.dispose()
      reefs.material.dispose()
      sheet.dispose()
      haze.dispose()
      noise.dispose()
      group.removeFromParent()
      for (const mesh of formations) {
        mesh.dispose()
        mesh.geometry.dispose()
        ;(mesh.material as T.ShaderMaterial).dispose()
      }
    },
  }
}
