import * as T from 'three'
import { seeded, tau } from '../asset-lab/parts'

// Keep the same amber key direction on the islands and the cloud tops.
export const sunrise = new T.Vector3(-2, 6, -5)

export function cloudSea(seed: number) {
  const random = seeded(seed ^ 0x92ae1)
  const group = new T.Group()
  const formations: T.InstancedMesh[] = []
  function batch(geometry: T.BufferGeometry, mountains: boolean) {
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
        uniforms: { sun: { value: sunrise.clone().normalize() }, mountains: { value: mountains } },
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
          uniform bool mountains;
          varying vec3 n;
          varying vec3 world;
          void main(){
            vec3 N=normalize(n);
            float light=dot(N,sun);
            float dawn=smoothstep(-.7,1.,dot(normalize(world.xz),normalize(sun.xz)));
            float top=smoothstep(-13.,-3.,world.y);
            vec3 shade=mix(vec3(.115,.16,.48),vec3(.29,.26,.61),dawn);
            vec3 high=mix(vec3(.55,.83,1.),vec3(1.,.765,.69),dawn);
            vec3 mid=mix(vec3(.25,.52,.84),vec3(.64,.52,.85),dawn);
            vec3 c=mix(shade,mid,smoothstep(-.45,.7,light)*.6+top*.4);
            c=mix(c,high,smoothstep(.34,1.,light)*(.22+.78*top));
            float rim=pow(1.-max(dot(N,normalize(cameraPosition-world)),0.),3.);
            c+=rim*max(light,0.)*.15;
            if(mountains){
              c=mix(shade,mid,.16+.38*max(0.,light));
              c=mix(c,high,smoothstep(.9,3.8,world.y+N.y)*.54);
            }
            // Premultiplied into the transparent world surface. Only the
            // nearest billow contributes, so dozens of overlapping clouds
            // cannot accumulate to a solid wall.
            float face=smoothstep(0.,.57,dot(N,normalize(cameraPosition-world)));
            float veil=mix(.19,.71,smoothstep(-11.,-2.,world.y))*(.66+.34*face);
            if(mountains) veil=.42*smoothstep(-11.,0.,world.y);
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
  const peaks = batch(ridge, true)
  const mist = batch(new T.IcosahedronGeometry(1, 1), false)
  for (const [count, radius, base, scale] of [
    [18, 36, -10, 1.28],
    [12, 21, -9, 0.83],
    [7, 12, -11, 0.54],
  ]) {
    for (let i = 0; i < count; i++) {
      const a = ((i + random() * 0.6) * tau) / count
      const r = radius + random() * 4
      const y = base + random() * 3
      const x = r * Math.cos(a),
        z = r * Math.sin(a)
      if (radius > 30 && i % 3 === 1) {
        for (let k = -2; k <= 2; k++) {
          const height = 8 + random() * 6 - Math.abs(k) * 2
          peaks.add(
            x * 1.14 - Math.sin(a) * k * 2.3,
            -12 + height / 2,
            z * 1.14 + Math.cos(a) * k * 2.3,
            5.5,
            height,
            3,
            random() * tau,
          )
        }
      }
      const s = scale * (0.7 + random() * 0.55)
      mist.add(x, y - 1.5, z, 4.8 * s, 0.92 * s, 8 * s, a)
      for (let j = -3; j <= 3; j++) {
        const d = j * 1.57 * s
        const b = (1.1 + random() * 1.5) * (1 - 0.14 * Math.abs(j)) * s
        const offset = (random() - 0.5) * 3 * s
        mist.add(
          x - Math.sin(a) * d + Math.cos(a) * offset,
          y + b * 0.35,
          z + Math.cos(a) * d + Math.sin(a) * offset,
          1.55 * b,
          0.76 * b,
          b * 1.62,
          a,
        )
      }
    }
  }
  peaks.finish()
  mist.finish()
  return {
    group,
    seed,
    dispose() {
      group.removeFromParent()
      for (const mesh of formations) {
        mesh.dispose()
        mesh.geometry.dispose()
        ;(mesh.material as T.ShaderMaterial).dispose()
      }
    },
  }
}
