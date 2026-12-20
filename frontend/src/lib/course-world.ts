import type { ExplorationMap, KnowledgeNode, Project } from './api'
import { keys, slots } from '../asset-lab/recipe.ts'
import { courseDirectory, isTeachingTarget, type CourseDirectory } from './study-route.ts'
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
