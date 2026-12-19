import { Box3, Frustum, Matrix4, Uint32BufferAttribute, Vector3 } from 'three'

// Eight map units separate the buildings of nearby districts well enough to
// cull in a street view. Nearby cells should also be neighbours in the index
// buffer, so that most of the panorama can be drawn in just a few ranges.
const CELL = 8
const MAX_GAP = 1200 * 3 // bridge small holes instead of paying for another draw

function spread(coord) {
  let n = (Math.floor(coord / CELL) + 32768) & 0xffff
  n = (n | n << 8) & 0x00ff00ff
  n = (n | n << 4) & 0x0f0f0f0f
  n = (n | n << 2) & 0x33333333
  return (n | n << 1) & 0x55555555
}

function pack(geometry) {
  const position = geometry.getAttribute('position')
  const source = geometry.index?.array
  const count = source ? source.length : position.count
  const cells = new Map()
  const point = new Vector3()
  const cellOf = i => {
    const first = source ? source[i] : i
    return (spread(position.getX(first)) | spread(position.getY(first)) << 1) >>> 0
  }
  for (let i = 0; i < count; i += 3) {
    const key = cellOf(i)
    let cell = cells.get(key)
    if (!cell) {
      cell = { key, bounds: new Box3(), start: 0, end: 0, count: 0 }
      cells.set(key, cell)
    }
    cell.count += 3
    // The first vertex determines ownership only. The other two can reach
    // across a cell boundary, e.g. a bridge spanning an entire channel.
    for (let j = i; j < i + 3; j++) {
      cell.bounds.expandByPoint(point.fromBufferAttribute(position, source ? source[j] : j))
    }
  }
  const ordered = [...cells.values()].sort((a, b) => a.key - b.key)
  let cursor = 0
  for (const cell of ordered) {
    cell.start = cell.end = cursor
    cursor += cell.count
    cell.bounds.expandByScalar(.21) // includes the canopy shader's ±.19 sway
  }
  // Stable within each cell. Keep original vertex attributes (including
  // normals and canopy weights), winding, material and object render order.
  const packed = new Uint32BufferAttribute(count, 1)
  for (let i = 0; i < count; i += 3) {
    const cell = cells.get(cellOf(i))
    for (let j = i; j < i + 3; j++) packed.array[cell.end++] = source ? source[j] : j
  }
  geometry.setIndex(packed)
  geometry.addGroup(0, count, 0) // the first, static shadow pass needs every caster
  return ordered
}

function select(geometry, cells, frustum) {
  geometry.clearGroups()
  let start = -1, end = 0
  for (const cell of cells) {
    if (!frustum.intersectsBox(cell.bounds)) continue
    if (start < 0) start = cell.start
    else if (cell.start - end > MAX_GAP) {
      geometry.addGroup(start, end - start, 0)
      start = cell.start
    }
    end = cell.end
  }
  if (start >= 0) geometry.addGroup(start, end - start, 0)
}

// Call once before rendering the static shadows, then update the draw ranges
// after each camera change. The index buffer is never rewritten during flight.
export function prepareVisibility(scene) {
  const batches = []
  for (const mesh of scene.children) {
    if (!mesh.isMesh || mesh.isInstancedMesh || (!mesh.castShadow && !mesh.geometry.index) ||
        Array.isArray(mesh.material) || mesh.material.transparent) continue
    const g = mesh.geometry
    if (g.groups.length || (g.index?.count ?? g.attributes.position.count) < 30000) continue
    const cells = pack(g)
    mesh.material = [mesh.material] // Three uses geometry groups for material arrays
    batches.push({ mesh, cells })
  }
  const view = new Matrix4(), clip = new Matrix4(), frustum = new Frustum()
  return camera => {
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    for (const {mesh, cells} of batches) {
      clip.multiplyMatrices(view, mesh.matrixWorld)
      frustum.setFromProjectionMatrix(clip)
      select(mesh.geometry, cells, frustum)
    }
  }
}
