import * as T from 'three'

export type Point = [number, number, number]
export const tau = Math.PI * 2
export const polar = (r: number, a: number, y: number): Point => [r * Math.sin(a), y, r * Math.cos(a)]
export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Bake local transforms and tint into one vertex-coloured mesh per rigid assembly.
// Rotors and other moving parts get their own batch.
export class Parts {
  private positions: number[] = []
  private colors: number[] = []

  add(
    geometry: T.BufferGeometry,
    tone: string,
    p: Point,
    rotation = new T.Quaternion(),
    size: Point = [1, 1, 1],
  ) {
    const matrix = new T.Matrix4().compose(new T.Vector3(...p), rotation, new T.Vector3(...size))
    const v = new T.Vector3()
    const color = new T.Color(tone)
    const positions = geometry.getAttribute('position')
    const indices = geometry.index
    for (let i = 0; i < (indices ?? positions).count; i++) {
      v.fromBufferAttribute(positions, indices ? indices.getX(i) : i).applyMatrix4(matrix)
      this.positions.push(v.x, v.y, v.z)
      this.colors.push(color.r, color.g, color.b)
    }
    geometry.dispose()
  }

  tri(a: Point, b: Point, c: Point, tone: string) {
    this.positions.push(...a, ...b, ...c)
    const color = new T.Color(tone)
    for (let i = 0; i < 3; i++) this.colors.push(color.r, color.g, color.b)
  }

  box(p: Point, size: Point, tone: string, yaw = 0) {
    this.add(
      new T.BoxGeometry(),
      tone,
      p,
      new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw),
      size,
    )
  }

  column(p: Point, bottom: number, top: number, h: number, tone: string, sides = 24) {
    this.add(new T.CylinderGeometry(top, bottom, h, sides), tone, p)
  }

  beam(a: Point, b: Point, r: number, tone: string, top = r, sides = 8) {
    const v = new T.Vector3(...b).sub(new T.Vector3(...a))
    const mid = new T.Vector3(...a).addScaledVector(v, 0.5)
    this.add(
      new T.CylinderGeometry(top, r, v.length(), sides),
      tone,
      mid.toArray(),
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize()),
    )
  }

  rock(p: Point, size: Point, tone: string, angle = 0) {
    this.add(
      new T.DodecahedronGeometry(1),
      tone,
      p,
      new T.Quaternion().setFromEuler(new T.Euler(0.17, angle, 0.22)),
      size,
    )
  }

  ring(p: Point, r: number, tube: number, tone: string, tilt = Math.PI / 2) {
    this.add(
      new T.TorusGeometry(r, tube, 6, 48),
      tone,
      p,
      new T.Quaternion().setFromEuler(new T.Euler(tilt, 0, 0)),
    )
  }

  finish() {
    const geom = new T.BufferGeometry()
    geom.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    geom.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geom.computeVertexNormals()
    const mesh = new T.Mesh(
      geom,
      new T.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.76,
        side: T.DoubleSide,
        shadowSide: T.DoubleSide,
      }),
    )
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
}
