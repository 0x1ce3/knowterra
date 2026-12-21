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

// Keep both index ranges resident. Only very wide, high-altitude views
// sample a coarser grid. Both ranges read the same full normals, light,
// discovery and colour buffers, with no mesh rebuild or streaming pause.
function overviewGrid(geometry) {
  if(!geometry.hasAttribute('discovery'))return
  const p=geometry.attributes.position
  const n=Math.sqrt(p.count)
  if(!Number.isInteger(n))return
  const result=[]
  for(let j=0;j<n-2;j+=2)for(let i=0;i<n-2;i+=2){
    const a=j*n+i,b=a+2,c=a+2*n,d=c+2
    if(Math.max(p.getZ(a),p.getZ(b),p.getZ(c),p.getZ(d))<=-.05)continue
    result.push(a,b,d,a,d,c)
  }
  return result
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
  let far=overviewGrid(geometry)
  const buried=geometry.userData.buried
  if(buried?.length&&!source){
    far=[]
    let cursor=0
    for(const [start,end] of buried){
      while(cursor<start)far.push(cursor++)
      cursor=end
    }
    while(cursor<count)far.push(cursor++)
    delete geometry.userData.buried
  }
  const packed = new Uint32BufferAttribute(count+(far?.length??0), 1)
  if(far)packed.array.set(far,count)
  for (let i = 0; i < count; i += 3) {
    const cell = cells.get(cellOf(i))
    for (let j = i; j < i + 3; j++) packed.array[cell.end++] = source ? source[j] : j
  }
  geometry.setIndex(packed)
  geometry.addGroup(0, count, 0) // the first, static shadow pass needs every caster
  // Morton neighbours share a parent volume. Skip a whole run when the
  // camera is close, and coalesce fully visible runs in an overview.
  function branch(lo,hi) {
    const bounds = new Box3()
    for (let i=lo;i<hi;i++) bounds.union(ordered[i].bounds)
    const node = {bounds,start:ordered[lo].start,end:ordered[hi-1].end}
    if(hi-lo<=8)node.children=ordered.slice(lo,hi)
    else {
      const mid=(lo+hi)>>1
      node.children=[branch(lo,mid),branch(mid,hi)]
    }
    return node
  }
  return {cells:branch(0,ordered.length),far:far&&{start:count,count:far.length,canopy:!!buried}}
}

function contained({min,max},frustum){
  for (const {normal:n,constant:c} of frustum.planes) {
    if (n.x*(n.x<0?max.x:min.x)+n.y*(n.y<0?max.y:min.y)+n.z*(n.z<0?max.z:min.z)+c<0) return false
  }
  return true
}

function select(geometry, cells, frustum) {
  geometry.clearGroups()
  let start = -1, end = 0
  function visit(cell) {
    const {bounds,children}=cell
    if (!frustum.intersectsBox(bounds)) return
    if(children && !contained(bounds,frustum)){
      for(const child of children)visit(child)
      return
    }
    if (start < 0) start = cell.start
    else if (cell.start - end > MAX_GAP) {
      geometry.addGroup(start, end - start, 0)
      start = cell.start
    }
    end = cell.end
  }
  visit(cells)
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
    const ranges = pack(g)
    mesh.material = [mesh.material] // Three uses geometry groups for material arrays
    batches.push({ mesh, ...ranges })
  }
  const view = new Matrix4(), clip = new Matrix4(), frustum = new Frustum()
  return (camera,span=0) => {
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    for (const batch of batches) {
      const {mesh,cells,far}=batch
      if(far){
        // Half a map unit at most for the tips, a fraction of that for
        // twigs. Account for enlarged worlds before hiding fine detail.
        const localSpan=span/Math.max(.01,scene.scale.x)
        batch.wide = far.canopy?localSpan>(batch.wide?148:166):span>(batch.wide?182:204)
        if(batch.wide){
          mesh.geometry.clearGroups()
          mesh.geometry.addGroup(far.start,far.count,0)
          continue
        }
      }
      clip.multiplyMatrices(view, mesh.matrixWorld)
      frustum.setFromProjectionMatrix(clip)
      select(mesh.geometry, cells, frustum)
    }
  }
}
