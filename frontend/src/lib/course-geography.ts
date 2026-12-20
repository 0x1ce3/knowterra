import type { Project } from './api'
import type { courseDirectory } from './study-route'

type Directory = ReturnType<typeof courseDirectory>
type SiteNode = { id: string; group: string; parent: string | null; order: number }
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
    id, group: directory.sections[value.group]?.id ?? '', parent: value.node.parent_id ?? null, order: order.indexOf(id),
  })).sort((a, b) => compare(a.id, b.id))
  return JSON.stringify({ seed: project.atlas_world?.seed ?? project.id, nodes, links: linksFor(project, directory) })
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
  const graph = graphByGroup(nodes, links), pool = [...anchors, ...generatedAnchors(seed, groups.length)]
  const degree = (id: string) => [...(graph.get(id)?.values() ?? [])].reduce((sum, n) => sum + n, 0)
  const ids = [...groups].sort((a, b) => degree(b) - degree(a) || compare(a, b)), placed = new Map<string, Coordinate>()
  for (const id of ids) {
    let best = pool[0], score = -Infinity
    for (const point of pool) {
      const related = [...(graph.get(id)?.entries() ?? [])].reduce((sum, [other, weight]) => {
        const target = placed.get(other); return sum + (target ? weight / (1 + Math.hypot(point[0] - target[0], point[1] - target[1])) : 0)
      }, 0)
      const crowding = [...placed.values()].reduce((sum, other) => sum + 1 / (1 + Math.hypot(point[0] - other[0], point[1] - other[1])), 0)
      const value = related * 8 - crowding * 1.5 + hash(seed + id + point.join('/'))
      if (value > score) { score = value; best = point }
    }
    placed.set(id, best); pool.splice(pool.indexOf(best), 1)
  }
  return placed
}
function positions(center: Coordinate, ids: string[], seed: string, parents: Map<string, string | null>) {
  // A lesson's own ID, rather than its array index or the current lesson
  // count, chooses its orbit. Adding a new slide therefore cannot move every
  // existing crystal. At most two local parent hops are used to make a real
  // hierarchy feel close without letting a long chain leave the terrain.
  const placed = new Map<string, Coordinate>(), all = new Set(ids)
  const place = (id: string, depth = 0): Coordinate => {
    const cached = placed.get(id)
    if (cached) return cached
    const parent = parents.get(id), parentPoint = parent && all.has(parent) && depth < 2 ? place(parent, depth + 1) : center
    const h = hash(seed + '/' + id), angle = h * Math.PI * 2
    const radius = parentPoint === center ? 6 + hash(seed + '/' + id + '/radius') * 8 : 3.4
    let point: Coordinate = [
      parentPoint[0] + Math.cos(angle) * radius * 1.18,
      parentPoint[1] + Math.sin(angle) * radius * .72,
      center[2] + .35 + hash(seed + '/' + id + '/height') * 1.5,
    ]
    // Hash collisions are rare, but a deterministic tiny nudge makes the
    // uniqueness guarantee explicit without relocating an earlier lesson.
    let tries = 0
    while ([...placed.values()].some(other => other[0] === point[0] && other[1] === point[1]) && tries++ < 12)
      point = [point[0] + .17 * tries, point[1] + .11 * tries, point[2]]
    placed.set(id, point)
    return point
  }
  ids.forEach(id => place(id))
  return placed
}
export function buildGeography(project: Project, directory: Directory): Geography {
  const key = geographyKey(project, directory), plan = JSON.parse(key) as { seed: string; nodes: SiteNode[]; links: Link[] }
  const groups = directory.sections.map(section => section.id), groupPoints = placeGroups(groups, plan.nodes, plan.links, plan.seed)
  const regions = new Map<string, Landmark>(), lessons = new Map<string, Landmark>()
  const stableSections = [...directory.sections].sort((a, b) => compare(a.id, b.id))
  for (const section of stableSections) {
    const center = groupPoints.get(section.id) ?? [0, 0, 3]
    const ordered = [...section.ids].sort((a, b) => (plan.nodes.find(n => n.id === a)?.order ?? 999999) - (plan.nodes.find(n => n.id === b)?.order ?? 999999) || compare(a, b))
    regions.set(section.id, { pos: center, angle: angle([0, 0], [center[0], center[1]]) })
    const parents = new Map(ordered.map(id => [id, directory.byId.get(id)?.node.parent_id ?? null]))
    const placed = positions(center, ordered, plan.seed + '/' + section.id, parents)
    ordered.forEach(id => {
      const point = placed.get(id) ?? [center[0], center[1], center[2] + 1]
      lessons.set(id, { pos: point, angle: angle([center[0], center[1]], [point[0], point[1]]) })
    })
  }
  const all = [...regions.values(), ...lessons.values()], xs = all.map(item => item.pos[0]), ys = all.map(item => item.pos[1])
  return { key, regions, lessons, bounds: { center: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], span: Math.max(54, Math.max(...xs) - Math.min(...xs) + 16, Math.max(...ys) - Math.min(...ys) + 16) } }
}

