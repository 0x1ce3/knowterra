import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import asset from '../asset-lab/models/star-ray.glb?url'

// The ray is scenery only. It never joins the atlas' selectable island roots.
export function starRay(scene: T.Scene) {
  const pivot = new T.Group()
  pivot.visible = false
  scene.add(pivot)
  const phase = { value: 0 }
  let disposed = false,
    loading = false,
    mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial> | undefined
  let path: T.CatmullRomCurve3 | undefined
  let distance = 0,
    elapsed = 0,
    previous: number | undefined
  const ahead = new T.Vector3(),
    forward = new T.Vector3(),
    up = new T.Vector3(0, 1, 0)

  async function load() {
    loading = true
    try {
      const model = await new GLTFLoader().loadAsync(asset)
      const source = model.scene.getObjectByName('StarRay')
      if (!(source instanceof T.Mesh) || !source.geometry.hasAttribute('color'))
        throw new Error('Invalid star ray')
      source.material.dispose()
      if (disposed) {
        source.geometry.dispose()
        return
      }
      const material = new T.ShaderMaterial({
        uniforms: { phase },
        side: T.DoubleSide,
        transparent: true,
        forceSinglePass: true,
        vertexShader: `
          attribute vec4 color;
          uniform float phase;
          varying vec4 tint;
          void main(){
            vec3 p=position;
            float span=smoothstep(.27,1.92,abs(p.x));
            float beat=phase-1.52*span+.68*p.z;
            float flex=sin(beat)+.13*sin(2.*beat);
            p.y+=span*(.5*flex+.14);
            p.x*=1.-.085*span*flex*flex;
            float trail=smoothstep(.8,2.8,-p.z);
            p.x+=.31*trail*sin(.79*phase+2.84*p.z);
            p.y+=.18*trail*cos(.88*phase+2.1*p.z);
            tint=vec4(color.rgb*(1.+.13*span*flex),1.-.21*span);
            gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
          }`,
        fragmentShader: `
          varying vec4 tint;
          void main(){
            gl_FragColor=tint;
            #include <colorspace_fragment>
          }`,
      })
      mesh = new T.Mesh(source.geometry, material)
      mesh.renderOrder = 2
      pivot.add(mesh)
    } catch (error) {
      if (!disposed) console.warn('Atlas wildlife unavailable', error)
    }
  }
  function route(coasts: T.Group[], narrow: boolean) {
    const axis = new T.Vector3(0, 1, 0)
    const yaw = Math.atan2(15, 85)
    const centers = coasts.map((c) => c.position.clone().applyAxisAngle(axis, -yaw))
    const box = new T.Box3().setFromPoints(centers)
    const middle = box.getCenter(new T.Vector3())
    const spread = box.getSize(new T.Vector3()).multiplyScalar(0.5)
    const x = spread.x + 9,
      z = spread.z + 9
    // The four-island layout reserves the central strait. Around irregular
    // layouts use a high pass across the middle and dive only at the rim.
    const strait = coasts.length === 4 && !narrow
    const knots = strait
      ? [
          [0, 2.15, 0],
          [0, 2.4, 0.35],
          [-0.06, 3.4, 0.59],
          [-0.28, 5.7, 0.68],
          [-0.44, 6.35, 0.51],
          [-0.39, 6.1, 0.24],
          [-0.18, 4.85, 0.055],
          [0.02, 3.7, 0],
          [0.44, 3.6, 0],
          [0.82, 1.3, -0.02],
          [0.94, -1.2, -0.39],
          [0.71, -1.25, -0.84],
          [0.33, -0.76, -0.92],
          [0.04, 1.4, -0.72],
          [0, 2.25, -0.34],
        ]
      : [
          [0, 7, 0],
          [0.08, 7, 0.67],
          [0.3, 7, 0.97],
          [0.84, 6, 0.99],
          [1, 3, 0.64],
          [1, -1, -0.46],
          [0.9, 3, -0.94],
          [0.44, 7, -0.95],
          [0, 7, -0.57],
        ]
    const points = knots.map(([a, h, b]) =>
      new T.Vector3(middle.x + a * x, h, middle.z + b * z).applyAxisAngle(axis, yaw),
    )
    path = new T.CatmullRomCurve3(points, true)
    distance = path.getLength()
    pivot.scale.setScalar(narrow ? 1 : 0.81)
  }
  function update(now: number, enabled: boolean) {
    if (!enabled || !path || disposed) {
      pivot.visible = false
      previous = undefined
      return
    }
    if (!loading) void load()
    if (!mesh) return
    if (previous !== undefined) elapsed += Math.min(0.1, Math.max(0, now - previous))
    previous = now
    phase.value = elapsed * 2.45
    const u = (1 + (elapsed * 2.65 - 5) / distance) % 1
    path.getPointAt(u, pivot.position)
    path.getTangentAt(u, forward)
    path.getTangentAt((u + 0.022) % 1, ahead)
    const bank = Math.atan2(forward.z * ahead.x - forward.x * ahead.z, forward.dot(ahead))
    pivot.up.copy(up)
    pivot.lookAt(ahead.copy(pivot.position).add(forward))
    pivot.rotateZ(T.MathUtils.clamp(-bank * 1.2, -0.51, 0.51))
    pivot.visible = true
  }
  return {
    route,
    update,
    dispose() {
      disposed = true
      pivot.removeFromParent()
      mesh?.geometry.dispose()
      mesh?.material.dispose()
    },
  }
}
