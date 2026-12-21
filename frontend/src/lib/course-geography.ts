import type { Project } from './api'
import type { courseDirectory } from './study-route'

type Directory = ReturnType<typeof courseDirectory>
type SiteNode = { id: string; group: string; area: string; parent: string | null; order: number }
type Link = { source: string; target: string; weight: number }
export type Coordinate = [number, number, number]
export type Landmark = { pos: Coordinate; angle: number }
export type Geography = { key: string; regions: Map<string, Landmark>; lessons: Map<string, Landmark>; bounds: { center: [number, number]; span: number } }

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const compare = (a: string, b: string) => a < b ? -1 : a === b ? 0 : 1
function hash(value: string) {
  let x = 2166136261
  for (let i = 0; i < value.length; i++) x = Math.imul(x ^ value.charCodeAt(i), 16777619)
  return (x >>> 0) / 4294967296
}
function angle(center: [number, number], point: [number, number]) {
  return Math.atan2(center[1] - point[1], center[0] - point[0])
}
function linksFor(project: Project, directory: Directory) {
  const links = new Map<string, Link>()
  const add = (source: string, target: string, weight: number) => {
    if (source === target || !directory.byId.has(source) || !directory.byId.has(target)) return
    const key = source + '>' + target
    if ((links.get(key)?.weight ?? 0) < weight) links.set(key, { source, target, weight })
  }
  for (const { node } of directory.byId.values()) if (node.parent_id) add(node.parent_id, node.id, 5)
  for (const link of project.edges) add(link.source, link.target, link.relation === 'prerequisite' ? 4 : 2)
  for (const link of project.cross_links ?? []) add(link.source, link.target, 2)
  return [...links.values()].sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
}
export function geographyKey(project: Project, directory: Directory) {
  const order = project.study_route?.ids.filter(id => directory.byId.has(id)) ?? []
  const nodes: SiteNode[] = [...directory.byId.entries()].map(([id, value]) => ({
    id, provenance: provenance(project, directory, id), group: directory.sections[value.group]?.id ?? '', area: value.area.id, parent: value.node.parent_id ?? null, order: order.indexOf(id),
  })).sort((a, b) => compare(a.id, b.id))
  return JSON.stringify({ seed: project.atlas_world?.seed ?? project.id, nodes, links: linksFor(project, directory),
    sections: directory.sections.map(s => s.id), areas: [...directory.areas.values()].map(a => [a.id, a.children.map(c => c.id), a.direct]) })
}
const anchors: Coordinate[] = [
  [-32, 14, 7], [0, 28, 5], [31, 3, 4], [0, 0, 2], [-32, -22, 6], [24, -22, 3],
  [-45, -4, 3], [20, 31, 4], [46, 27, 3], [-49, 28, 4], [48, -18, 3], [-8, -32, 3],
  [48, 5, 3], [-47, -27, 3], [10, -37, 2], [58, 36, 2],
]
function generatedAnchors(seed: string, count: number) {
  const out: Coordinate[] = []
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; out.length < count && i < count * 14 + 100; i++) {
    const radius = 9 + 7.1 * Math.sqrt(i + 1), theta = i * golden + hash(seed + '/a/' + i) * .3
    const point: Coordinate = [clamp(Math.cos(theta) * radius * 1.18, -59, 59), clamp(Math.sin(theta) * radius * .72, -38, 39), 2.2 + hash(seed + '/z/' + i) * 3.8]
    if (out.every(([x, y]) => Math.hypot(x - point[0], y - point[1]) > 8.5)) out.push(point)
  }
  return out
}
function graphByGroup(nodes: SiteNode[], links: Link[]) {
  const owners = new Map(nodes.map(node => [node.id, node.group]))
  const graph = new Map<string, Map<string, number>>()
  const add = (a: string, b: string, weight: number) => {
    if (!a || !b || a === b) return
    for (const [from, to] of [[a, b], [b, a]]) {
      const row = graph.get(from) ?? new Map<string, number>()
      row.set(to, (row.get(to) ?? 0) + weight); graph.set(from, row)
    }
  }
  for (const link of links) add(owners.get(link.source) ?? '', owners.get(link.target) ?? '', link.weight)
  return graph
}
function placeGroups(groups: string[], nodes: SiteNode[], links: Link[], seed: string) {
  const graph = graphByGroup(nodes, links), pool = [...anchors, ...generatedAnchors(seed, 48)]
  const placed = new Map<string, Coordinate>()
  for (const id of groups) {
    if (!pool.length) pool.push(...anchors)
    let best = pool[0], score = -Infinity
    for (const point of pool) {
      const related = [...(graph.get(id)?.entries() ?? [])].reduce((sum, [other, weight]) => {
        const target = placed.get(other); return sum + (target ? weight / (1 + Math.hypot(point[0] - target[0], point[1] - target[1])) : 0)
      }, 0)
      const crowding = [...placed.values()].reduce((sum, other) => sum + 1 / (1 + Math.hypot(point[0] - other[0], point[1] - other[1])), 0)
      const nearest = Math.min(40,...[...placed.values()].map(([x,y]) => Math.hypot(point[0]-x,point[1]-y)))
      const value = Math.min(1, related) - crowding + hash(seed + id + point.join('/')) -
        Math.max(0, 31 - nearest) * .13 - Math.hypot(point[0],point[1]) * .018
      if (value > score) { score = value; best = point }
    }
    placed.set(id, best); pool.splice(pool.indexOf(best), 1)
  }
  return placed
}
export type Surface = ((x: number, y: number) => number) & {
  width?: number
  scale?: number
  global?: (x: number,y: number) => [number,number]
}

// The terrain is shared with the renderer. Reserve an actual piece of dry
// land for each lesson, across chapter boundaries. Region labels are a
// separate zoom layer, so they don't compete with lessons for the same slots.
function drySites(height: Surface, count: number) {
  const width = height.width ?? 59, depth = height.width ?? 38
  const gaps = height.width ? [7.6,7,6.5,6,5.5,5,4.5] : [4.9,4,3.45,3,2.5,2.1]
  for (const gap of gaps) {
    const sites: Coordinate[] = []
    for (let i = -Math.floor(depth / (.87 * gap)); i <= depth / (.87 * gap); i++) {
      const y = i * gap * .87
      // Integer lattice indices keep identical coordinates bit-for-bit when
      // adding new columns to the west. Never accumulate a floating step.
      for (let j = -Math.floor(width/gap); j <= Math.floor(width/gap); j++) {
        const x = (j+Math.abs(i%2)*.5)*gap
        if (x>width) continue
        const z = height(x, y)
        if (Number.isFinite(z) && z >= .4) sites.push([x, y, z + .85])
      }
    }
    if (sites.length >= count) return sites
  }
  return []
}

// Reserve room for a neighbourhood, not just an isolated marker. A chapter
// can reach the outer coast even when all the original landmarks are busy.
function districts(directory: Directory, plots: Coordinate[], height: Surface, seed: string, graph: ReturnType<typeof graphByGroup>) {
  const size = height.width!
  type District = {x:number;y:number;r:number;owner:string}
  const used: District[] = []
  // Bounded cell lists avoid scanning every previously placed section for
  // every dry plot in deeply nested courses.
  const cells = new Map<number,District[]>()
  const coord = (v:number)=>Math.floor(v/64)
  const keyFor = (x:number,y:number)=>x*4096+y
  function adjacent(x:number,y:number) {
    const items:District[]=[]
    for(let i=x-2;i<=x+2;i++)for(let j=y-2;j<=y+2;j++){
      const bin=cells.get(keyFor(i,j))
      if(bin) items.push(...bin)
    }
    return items
  }
  const seats = new Map<string,Coordinate>()
  const centres = new Map<string, Coordinate>()
  const room = (count: number) => 6 + 5.3 * Math.sqrt(count)
  function pick(owner: string, key: string, count: number, near?: Coordinate) {
    const reach = room(count)
    const angle = hash(seed + '/' + key) * 2 * Math.PI
    const related = graph.get(owner)
    const target = near ? room(count) + 16 : size * (.33 + .51 * hash(key + seed))
    const tx = (near?.[0] ?? 0) + target * Math.cos(angle)
    const ty = (near?.[1] ?? 0) + target * Math.sin(angle)
    let best = plots[0], min = Infinity
    const local = new Map<number,District[]>()
    for (const p of plots) {
      const [x,y,z] = p
      // Prefer sheltered ground near the desired location, with a soft
      // penalty at the water line. Keep separated coasts in the same world.
      let cost = Math.hypot(x-tx,y-ty)*.21 + Math.max(0,z-6)*.9
      if (near) cost += .39 * Math.hypot(x-near[0],y-near[1])
      if(cost>=min) continue
      const cell=keyFor(coord(x),coord(y))
      if(!local.has(cell)) local.set(cell,adjacent(coord(x),coord(y)))
      for (const site of local.get(cell)!) {
        const d = Math.sqrt((x-site.x)**2+(y-site.y)**2)
        const spacing = (reach+site.r)*(site.owner===owner ? .96 : 1.31)
        cost += Math.max(0,spacing-d)**2*.21
        if(cost>=min) break
      }
      if (cost<min && related) for (const site of used) {
        const w=related.get(site.owner)
        if(w) cost+=Math.min(2,w/3)*Math.hypot(x-site.x,y-site.y)*.06
      }
      if (cost < min) { min = cost; best = p }
    }
    const site={x:best[0],y:best[1],r:reach,owner}
    const bin=keyFor(coord(best[0]),coord(best[1]))
    if(!cells.has(bin))cells.set(bin,[])
    cells.get(bin)!.push(site)
    if (!near) used.push(site)
    return best
  }
  for (const section of directory.sections) {
    const root = pick(section.id,section.id,Math.min(40,section.ids.length))
    function spread(area: Directory['sections'][number], center: Coordinate) {
      centres.set(area.id,center)
      const groups = lessonClusters(area.direct)
      if (!groups.length) groups.push(area.direct)
      groups.forEach((ids,i) => {
        const spot = i ? pick(section.id,area.id+'/'+i,ids.length,center) : center
        for (const id of ids) seats.set(id,spot)
      })
      for (const child of area.children) spread(child,pick(section.id,child.id,Math.min(32,child.ids.length),center))
    }
    spread(section,root)
  }
  return {centres,seats}
}

// Coordinates are disposable presentation data. Never store a lesson, its
// content revision or a learner's progress in the spatial cache.
export type Survey = {
  scale:number; radius:number
  stops: [string,string,number,number,number][]
}
function provenance(project:Project, directory:Directory, id:string) {
  const origin=directory.byId.get(id)?.node.origin
  return JSON.stringify([origin?.project_id ?? project.id,origin?.node_id ?? id])
}
export function surveyKey(project:Project, kind:string) {
  return 'knowterra:survey:5:'+JSON.stringify([project.id,project.created_at,project.atlas_world?.seed,kind])
}
export function snapshot(project:Project, directory:Directory, geo:Geography, profile:{scale:number;radius:number}):Survey {
  return {scale:profile.scale,radius:profile.radius,
    stops:Array.from(geo.lessons,([id,{pos:[x,y],angle}])=>[id,provenance(project,directory,id),x,y,angle])}
}
export function readSurvey(key:string):Survey|undefined {
  try {
    const data=JSON.parse(localStorage.getItem(key) ?? 'null')
    if(Array.isArray(data?.stops)&&data.stops.length<=2048&&data.stops.every((s:unknown)=>
      Array.isArray(s)&&s.length===5&&typeof s[0]==='string'&&typeof s[1]==='string'&&s.slice(2).every(Number.isFinite)))return data
  } catch { /* private browsing and stale cache */ }
}

export function buildGeography(project: Project, directory: Directory, height: Surface = () => 1, saved?:Survey): Geography {
  const key = geographyKey(project, directory), plan = JSON.parse(key) as { seed: string; nodes: SiteNode[]; links: Link[] }
  const groups = directory.sections.map(section => section.id)
  const regions = new Map<string, Landmark>(), lessons = new Map<string, Landmark>()
  const plots = drySites(height, Math.max(directory.byId.size, directory.areas.size))
  const centers = plots.slice()
  function reserve(pool: Coordinate[], x: number, y: number): Landmark {
    let best = 0, cost = Infinity
    for (let i = 0; i < pool.length; i++) {
      const [a,b] = pool[i]
      const score = (x-a)**2 + (y-b)**2
      if (score < cost) { cost = score; best = i }
    }
    const pos = pool.splice(best, 1)[0]
    if (!pos) throw new Error('地表缺少可用落点')
    return { pos, angle: angle([0,0], [pos[0], pos[1]]) }
  }
  const layout = height.width ? districts(directory,plots,height,plan.seed,graphByGroup(plan.nodes,plan.links)) : undefined
  for (const [id, [x,y]] of layout?.centres ?? placeGroups(groups,plan.nodes,plan.links,plan.seed)) {
    if (layout) { regions.set(id, reserve(centers,x,y)); continue }
    const [a,b] = height.global?.(x,y) ?? [x,y]
    regions.set(id, reserve(centers,a,b))
  }
  function branch(area: Directory['sections'][number]) {
    const [x,y] = regions.get(area.id)!.pos
    const phase = hash(plan.seed + '/' + area.id) * Math.PI * 2
    area.children.forEach((child, i) => {
      const a = phase + i * 2.39996323, r = 8 + 3 * Math.sqrt(i + 1)
      regions.set(child.id, reserve(centers,x + r*Math.cos(a),y + r*Math.sin(a)))
      branch(child)
    })
  }
  if (!layout) directory.sections.forEach(branch)
  const upstream = new Map<string, string[]>()
  for (const {source, target} of plan.links) {
    const row = upstream.get(target) ?? []
    row.push(source)
    upstream.set(target, row)
  }
  // Give exact project-local IDs first refusal. For renames, a unique source
  // may be matched once. Duplicate imports cannot steal another slot.
  if(saved && height.width) {
    const prev=new Map(saved.stops.map(s=>[s[0],s]))
    const origins=new Map<string,Survey['stops'][number]|null>()
    const fresh=new Set<string>(),ambiguous=new Set<string>()
    for (const s of saved.stops) origins.set(s[1],origins.has(s[1])?null:s)
    for(const id of directory.order){
      const key=provenance(project,directory,id)
      if(fresh.has(key))ambiguous.add(key)
      fresh.add(key)
    }
    for(const id of directory.order){
      const key=provenance(project,directory,id)
      const earlier=prev.get(id)
      const site=earlier?.[1]===key?earlier:!ambiguous.has(key)&&origins.get(key)
      if(!site)continue
      const [,,x,y,angle]=site
      const i=plots.findIndex(p=>p[0]===x&&p[1]===y)
      if(i!==-1) lessons.set(id,{pos:plots.splice(i,1)[0],angle})
    }
  }
  // Additions at the end of a reading route cannot displace earlier lessons.
  for (const id of directory.order) {
    if (lessons.has(id)) continue
    const item = directory.byId.get(id)!
    const center = layout?.seats.get(id) ?? regions.get(item.area.id)!.pos
    const nearby = (candidate: string) => directory.byId.get(candidate)?.area === item.area && lessons.has(candidate) && layout?.seats.get(candidate) === layout?.seats.get(id)
    const parent = item.node.parent_id
    const relative = parent && nearby(parent) ? parent : upstream.get(id)?.find(nearby)
    const start = relative ? lessons.get(relative)!.pos : center
    const theta = hash(plan.seed + '/' + item.area.id + '/' + id) * Math.PI * 2
    const bias = relative ? .82 : 0, radius = height.width ? (relative ? 6.8 : 10) : (relative ? 2.8 : 5)
    const point = reserve(plots, center[0] + (start[0]-center[0])*bias + radius*Math.cos(theta),
      center[1] + (start[1]-center[1])*bias + radius*Math.sin(theta))
    point.angle = angle([center[0],center[1]], [point.pos[0],point.pos[1]])
    lessons.set(id, point)
  }
  // Aim at the occupied centre. Empty planning seats never become a
  // synthetic topic or alter the student's saved route.
  if (layout) for (const area of directory.areas.values()) {
    const origin = regions.get(area.id)!
    const members = area.ids.map(id=>lessons.get(id)!.pos)
    const mean = (i:number) => members.reduce((v,p)=>v+p[i],0)/members.length
    const x=mean(0), y=mean(1)
    if (Math.hypot(origin.pos[0]-x,origin.pos[1]-y)>14) {
      const [a,b,z]=members.reduce((p,q)=>
        (p[0]-x)**2+(p[1]-y)**2 < (q[0]-x)**2+(q[1]-y)**2 ? p : q)
      if(height(x,y)>.4) origin.pos=[x,y,height(x,y)+.85]
      else origin.pos=[a,b,z]
    }
  }
  const all = [...regions.values(), ...lessons.values()], xs = all.map(item => item.pos[0]), ys = all.map(item => item.pos[1])
  if (!all.length) return { key, regions, lessons, bounds: { center: [0,0], span: 54 } }
  return { key, regions, lessons, bounds: { center: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2],
    span: Math.max(54, Math.max(...xs) - Math.min(...xs) + 16, Math.max(...ys) - Math.min(...ys) + 16) } }
}

export function zoomLayer(span: number, overview: number) {
  const wide = Math.min(overview, 108)
  return span >= wide * .91 ? 'chapters' : span > Math.max(34,wide * .62) ? 'districts' : 'lessons'
}

// No artificial parent IDs. A dense set of siblings gets a temporary
// viewport partition, using the original atlas sheets when available.
export function lessonClusters(ids: string[], positions?: ReadonlyMap<string, number>): string[][] {
  if (ids.length <= 12) return []
  const bins = new Map<number, string[]>()
  for (const [i,id] of ids.entries()) {
    const part = positions?.get(id) ?? (positions ? -1 : Math.floor(i * Math.ceil(ids.length/10) / ids.length))
    const bin = bins.get(part) ?? []
    bin.push(id)
    bins.set(part,bin)
  }
  return [...bins.values()].flatMap(bin => bin.length > 12 ? lessonClusters(bin) : [bin])
}
