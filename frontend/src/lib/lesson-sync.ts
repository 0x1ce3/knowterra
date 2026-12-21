import type { Project, KnowledgeNode, LessonPage } from './api'
import { isTeachingTarget } from './study-route.ts'

// A prefetch response can be older than the reader's current assessment,
// teacher publish, or foreground generation. Fill only genuinely empty slots.
export function mergePrefetched(current: Project, snapshot: Project) {
  if (snapshot.id !== current.id || current.created_at !== snapshot.created_at) return current
  const generated = new Map(snapshot.regions.flatMap(r => r.nodes.map(n => [n.id, n] as const)))
  let changed = false
  const regions = current.regions.map(region => {
    let touched = false
    const nodes = region.nodes.map(node => {
      if (node.lesson || node.blocks.length || !isTeachingTarget(node)) return node
      const fresh = generated.get(node.id)
      if (!fresh?.lesson || node.origin?.revision !== fresh.origin?.revision ||
          fresh.teaching_role !== node.teaching_role) return node
      touched = changed = true
      return { ...node, lesson: fresh.lesson, can_generate_lab: fresh.can_generate_lab }
    })
    return touched ? { ...region, nodes } : region
  })
  return changed ? { ...current, regions } : current
}

// Counts can move from partial to ready without increasing the number
// of available lessons. Check the exact draft seen before the GET. Never
// replace an open lesson, a newer foreground result or a teacher release.
export function mergeDeliveries(current: Project, fresh: Project, requested: Project, readingId?: string | null) {
  if ([current,fresh].some(p => p.id !== requested.id || p.created_at !== requested.created_at)) return current
  let merged = mergePrefetched(current,fresh)
  const original = new Map(requested.regions.flatMap(r=>r.nodes.map(n=>[n.id,n] as const)))
  for (const region of fresh.regions) for (const node of region.nodes) {
    if (node.id === readingId || node.lesson?.status !== 'ready' || node.lesson.publication_issue) continue
    const old = original.get(node.id)
    if (!old?.lesson || old.lesson.published_at || old.lesson.reviewed_by_teacher) continue
    if (old.lesson.status !== 'partial' && old.lesson.status !== 'failed' && !old.lesson.publication_issue) continue
    merged = mergeCompletedLesson(merged,fresh,node.id,old)
  }
  return merged
}

// Reader jobs may finish after somebody publishes or replaces the draft.
// Only apply the requested node to its original version. An explicit teacher
// refresh / rewrite / rollback has no pending reader request to compare.
export function mergeCompletedLesson(current: Project, snapshot: Project, id: string, requested?: KnowledgeNode) {
  if (current.id !== snapshot.id || current.created_at !== snapshot.created_at) return current
  const generated = snapshot.regions.flatMap(r => r.nodes).find(n => n.id === id)
  const region = current.regions.find(r => r.nodes.some(n => n.id === id))
  const node = region?.nodes.find(n => n.id === id)
  if (!generated?.lesson || !node || !region || !isTeachingTarget(node) || !isTeachingTarget(generated)) return current
  if (node.origin?.revision !== generated.origin?.revision || node.teaching_role !== generated.teaching_role) return current
  if (requested && (requested.id !== id || node.lesson !== requested.lesson ||
      requested.origin?.revision !== node.origin?.revision)) {
    return current
  }
  // A job supplies lesson content only. Never import a stale owner, source,
  // learner error count or title from a second project snapshot.
  const replacement = { ...node, lesson: generated.lesson, can_generate_lab: generated.can_generate_lab }
  const updated = { ...region, nodes: region.nodes.map(n => n === node ? replacement : n) }
  return { ...current, regions: current.regions.map(r => r === region ? updated : r) }
}

// Keep page IDs and positions intact. A pending screen can be inspected
// explicitly, but must not displace real material on a student's first visit.
export function firstReadingPage(pages: LessonPage[], saved?: string | null) {
  const bookmark = saved && pages.find(page => page.id === saved && !page.placeholder)
  return (bookmark || pages.find(page => !page.placeholder) || pages[0])?.id
}

// Include the source binding and delivery, never layout, theme or a map slot.
// Only page IDs are stored. The server continues to own scores and answers.
export function readingKey(mode: string, learner: string, projectId: string, node: KnowledgeNode) {
  return 'knowterra:reading:' + JSON.stringify([
    mode, learner, projectId, node.id, node.origin?.revision, node.lesson?.delivery_key ?? node.lesson?.published_at,
  ])
}
