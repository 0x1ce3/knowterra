import type { ExplorationMap, KnowledgeNode, Project } from './api'
import { keys, slots } from '../asset-lab/recipe.ts'
import { courseDirectory, isTeachingTarget, prerequisite, type CourseDirectory } from './study-route.ts'
import { spatialZones } from './spatial-zones.ts'

function hasWorld(map: ExplorationMap, atlas: NonNullable<Project['atlas_world']>): boolean {
  return map.children.every(child => {
    const island = atlas.islands?.[atlas.by_map?.[child.id]]
    return !!island && Array.isArray(island.position) && island.position.length === 2 &&
      island.position.every(Number.isFinite) && !!island.choices &&
      keys.every(k => Object.hasOwn(slots[k], island.choices[k])) && hasWorld(child, atlas)
  })
}

export function chapterScope(project: Project, directory: CourseDirectory, map: ExplorationMap) {
  const { index, entries } = directory
  const scope = index.scopes.get(map.id)
  if (!scope) return null
  if (project.format !== 'custom') return null
  const chapters = map.node_ids.filter(id => entries.get(id)?.node.level === 'chapter' && index.owners.get(id)?.at(-1) === map)
  const chapter = chapters.length === 1 ? chapters[0] : undefined
  if (chapter) {
    const children = new Map<string, KnowledgeNode[]>()
    for (const { node } of entries.values()) {
      if (!node.parent_id) continue
      const siblings = children.get(node.parent_id) ?? []
      siblings.push(node)
      children.set(node.parent_id, siblings)
    }
    const descendants: KnowledgeNode[] = []
    const pending = [...(children.get(chapter) ?? [])]
    const seen = new Set([chapter])
    for (const node of pending) {
      if (seen.has(node.id)) continue
      seen.add(node.id)
      if (isTeachingTarget(node)) descendants.push(node)
      pending.push(...(children.get(node.id) ?? []))
    }
    if (descendants.length) return { id: chapter, nodes: descendants }
  }
  if (map === project.exploration_map) return null
  const regionIds = [...new Set(scope.ids.map(id => entries.get(id)?.region.id).filter((id): id is string => Boolean(id)))]
  if (regionIds.length !== 1) return null
  const region = project.regions.find(item => item.id === regionIds[0])
  if (!region || entries.get(region.id)?.node.level === 'chapter' || region.nodes.some(node => !scope.ids.includes(node.id))) return null
  return { id: region.id, nodes: region.nodes.filter(isTeachingTarget) }
}

// All views use the same addresses. An island berth and a point on the
// mainland are different projections of the same path, never record keys.
export function courseWorld(project: Project) {
  const directory = courseDirectory(project)
  const root = project.exploration_map
  const raw = project.atlas_world
  const atlas = root && raw?.version === 'atlas-1' && hasWorld(root, raw) ? raw : undefined
  const sheets: ReturnType<typeof spatialZones> = root ? spatialZones(root, directory.index.scopes, true, project.study_route) : new Map()
  return { ...directory, atlas, sheets, seed: raw?.seed || project.id }
}
export type CourseWorld = ReturnType<typeof courseWorld>

// A leaf can sit inside several maps. Prefer its real chapter, only fall
// back to a region when the whole set of teaching IDs matches that region.
export function chapterForArea(project: Project, course: CourseWorld, section?: CourseDirectory['sections'][number]) {
  if (project.format !== 'custom' || !section) return null
  let fallback: ReturnType<typeof chapterScope> = null
  for (const map of section.path.slice(1).reverse()) {
    const candidate = chapterScope(project,course,map)
    if (candidate && course.entries.get(candidate.id)?.node.level === 'chapter') return candidate
    fallback ??= candidate
  }
  if (section.map || !section.id.startsWith('region:')) return fallback
  const region = course.byId.get(section.ids[0])?.region
  if (!region || course.entries.get(region.id)?.node.level === 'chapter') return null
  const nodes = region.nodes.filter(isTeachingTarget)
  return nodes.length === section.ids.length && nodes.every(n=>section.ids.includes(n.id)) ? {id:region.id,nodes} : null
}

export function routeNeighbors(course: CourseWorld, project: Project, focus: readonly string[]) {
  const scope = new Set(focus)
  const result = new Map<string, Set<'先修'|'后续'|'关联'>>()
  function add(id: string, kind: '先修'|'后续'|'关联') {
    if (scope.has(id) || !course.byId.has(id)) return
    const row = result.get(id) ?? new Set()
    row.add(kind)
    result.set(id, row)
  }
  for (const edge of project.edges) {
    if (scope.has(edge.target)) add(edge.source, prerequisite(edge) ? '先修' : '关联')
    if (scope.has(edge.source)) add(edge.target, prerequisite(edge) ? '后续' : '关联')
  }
  for (const link of project.cross_links ?? []) {
    if (scope.has(link.target) && !result.has(link.source)) add(link.source,'关联')
    if (scope.has(link.source) && !result.has(link.target)) add(link.target,'关联')
  }
  return result
}
