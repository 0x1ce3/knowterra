import type { ExplorationMap, KnowledgeNode, NodeProgress, Project } from './api'

type Link = { source: string; target: string; label?: string; relation?: string | null }

function prerequisite(link: Link) {
  return link.relation ? link.relation === 'prerequisite' : link.label?.includes('先修')
}

// Stable course order breaks ties. A cycle is never a lock on a lesson.
export function studyOrder(ids: string[], links: Link[], done: (id: string) => boolean) {
  const remaining = new Set(ids.filter(id => !done(id)))
  const degree = new Map<string,number>()
  const targets = new Map<string,string[]>()
  for (const link of links) {
    const {source,target} = link
    if (!prerequisite(link) || source === target || !remaining.has(source) || !remaining.has(target)) continue
    degree.set(target,(degree.get(target) ?? 0) + 1)
    if (!targets.has(source)) targets.set(source,[])
    targets.get(source)!.push(target)
  }
  const order: string[] = []
  while (remaining.size) {
    const next = ids.find(id=>remaining.has(id) && !degree.get(id))
    if (!next) return order.concat([...remaining])
    remaining.delete(next)
    order.push(next)
    for (const target of targets.get(next) ?? []) degree.set(target,degree.get(target)! - 1)
  }
  return order
}

export function lit(status: string) {
  return status === 'complete' || status === 'explored'
}

export function reward(before: string, after: string) {
  return after === 'complete' && before !== 'complete' || !lit(before) && lit(after)
}

// A suggested journey is separate from the graph's prerequisite edges.
export function directions<T extends { id: string; status: string; next?: boolean; studyStep?:number }>(sites: T[], edges: Link[]) {
  const next = sites.find(s => s.next)
  const ordered=sites.filter(s=>s.studyStep!==undefined).sort((a,b)=>a.studyStep!-b.studyStep!)
  const links = (incoming: boolean) => edges.flatMap(e => {
    if ((incoming ? e.target : e.source) !== next?.id) return []
    const node = sites.find(s => s.id === (incoming ? e.source : e.target))
    return node && node !== next && lit(node.status) === incoming ? [node] : []
  })
  const pos=next ? ordered.indexOf(next) : -1
  return { next, from: pos>0 && lit(ordered[pos-1].status) ? ordered[pos-1] : links(true).at(-1),
    to: pos>=0 ? ordered.slice(pos+1).find(s=>!lit(s.status)) : links(false)[0] }
}

type AtlasNode = Pick<KnowledgeNode,'id'|'title'|'level'|'parent_id'|'teaching_role'>

export function isTeachingTarget(node: Pick<KnowledgeNode,'teaching_role'>) {
  return !node.teaching_role || node.teaching_role === 'lesson'
}
export type MapScope = {
  ids: string[]
  overviewIds: string[]
  visibleIds: string[]
  targets: string[]
}

export type CourseIndex = {
  ids: string[]
  scopes: Map<string, MapScope>
  paths: Map<string, ExplorationMap[]>
  /** Includes guides that are read from the HUD instead of a spatial pin. */
  owners: Map<string, ExplorationMap[]>
  /** Teachable nodes present in the course data but absent from the spatial map. */
  unassigned: string[]
}

// Index real map paths once, including pure spatial groups. Only visible
// learning destinations form the denominator. An edge never creates a lesson.
export function courseIndex(root:ExplorationMap, nodes:AtlasNode[]): CourseIndex {
  const entries=new Map(nodes.map(n=>[n.id,n]))
  const scopes=new Map<string,MapScope>()
  const paths=new Map<string,ExplorationMap[]>()
  const owners=new Map<string, ExplorationMap[]>()
  function visit(map:ExplorationMap, parents:ExplorationMap[]):MapScope {
    const path=[...parents,map]
    const direct=[...new Set(map.node_ids.filter(id=>entries.has(id)))]
    const children=map.children.map(child=>visit(child,path))
    for(const id of direct)if(!owners.has(id))owners.set(id,path)
    const ids=[...new Set([...direct,...children.flatMap(c=>c.ids)])]
    const parentsHere=new Set(ids.map(id=>entries.get(id)?.parent_id))
    const overviewIds=direct.filter(id=>{
      const node=entries.get(id)!
      if(node.teaching_role) return node.teaching_role==='container'
      return (node.level && node.level!=='leaf') ||
        (map.children.length>0 && node.title.trim()===map.title.trim() && (parentsHere.has(id)||!node.parent_id))
    })
    // A terminal chapter can itself be the only lesson in a flat legacy map.
    const hasChildren=children.length>0 || direct.some(id=>!overviewIds.includes(id))
    // Keep the first real owner if a legacy map repeats a reference.
    const visibleIds=(hasChildren ? direct.filter(id=>!overviewIds.includes(id)) : direct)
      .filter(id=>!paths.has(id) && isTeachingTarget(entries.get(id)!))
    for (const id of visibleIds) if (!paths.has(id)) paths.set(id,path)
    const targets=[...new Set([...visibleIds,...children.flatMap(c=>c.targets)])]
    const scope={ids,overviewIds,visibleIds,targets}
    scopes.set(map.id,scope)
    return scope
  }
  const ids=visit(root,[]).targets
  // A newly teachable parent or a standalone crystal must not jump ahead
  // simply because the spatial traversal visits root-level IDs first.
  if(nodes.some(n=>n.teaching_role)) {
    const position=new Map(nodes.map((n,i)=>[n.id,i]))
    ids.sort((a,b)=>position.get(a)!-position.get(b)!)
  }
  // The map is a spatial view, so an extraction or a hand-edited map can omit a
  // teachable node without making that lesson unreachable from the product. Keep
  // this list explicit. Consumers can expose a deterministic fallback entry and
  // the audit can distinguish "not placed" from "not extracted".
  const unassigned = nodes
    .filter(isTeachingTarget)
    .map(node => node.id)
    .filter(id => !owners.has(id))
  return {ids,scopes,paths,owners,unassigned}
}

type Progress=Record<string,NodeProgress|undefined>
export function progressFor(ids:string[], progress:Progress, wrong:ReadonlyMap<string,number>){
  const total=ids.length
  let explored=0, mastered=0, weakCount=0, started=false
  for(const id of ids){
    const state=progress[id]
    if(state)started=true
    if(state?.explored || state?.mastered)explored++
    if(state?.mastered)mastered++
    weakCount+=wrong.get(id)??0
  }
  const percent=total ? Math.round(100*explored/total) : 0
  const masteredPercent=total ? Math.round(100*mastered/total) : 0
  const status=total && mastered===total ? 'complete' : total && explored===total ? 'explored' : started ? 'active' : 'unseen'
  return {explored,mastered,total,percent,masteredPercent,weakCount,status,progressIds:ids} as const
}

export function routeSteps(index:CourseIndex,links:Link[],progress:Progress, plan?:Project['study_route'], destinations = index.ids){
  const done=(id:string)=>!!(progress[id]?.explored || progress[id]?.mastered)
  const order=readingOrder(destinations,links,plan)
  const pending=order.filter(id=>!done(id))
  const number=new Map(order.map((id,i)=>[id,i+1]))
  const prerequisites=new Map<string,Set<string>>()
  for(const link of links){
    const {source,target} = link
    if(!prerequisite(link) || source===target || !number.has(source) || !number.has(target))continue
    if(plan && number.get(source)! > number.get(target)!)continue
    if(!prerequisites.has(target))prerequisites.set(target,new Set())
    prerequisites.get(target)!.add(source)
  }
  // A recommendation points at a real immediate child at each depth.
  const nextByMap=new Map<string,string>()
  for(const id of pending){
    for(const map of index.paths.get(id) ?? [])if(!nextByMap.has(map.id))nextByMap.set(map.id,id)
  }
  return {order,pending,nextByMap,prerequisites,number}
}

// A spatial map can omit a lesson or show it as a guide. The course manifest,
// not the number of pins on screen, owns reading, progress and continuation.
export function readingTargets(regions: Project['regions']) {
  return regions.flatMap(region => region.nodes.filter(isTeachingTarget))
}

function readingOrder(ids: string[], edges: Link[], plan?: Project['study_route']) {
  const eligible = new Set(ids)
  return plan
    ? [...new Set([...plan.ids.filter(id => eligible.has(id)), ...ids])]
    : studyOrder(ids, edges, () => false)
}

export function courseDirectory(project: Project) {
  const entries = new Map(project.regions.flatMap(region =>
    region.nodes.map(node => [node.id, { node, region }] as const)))
  const root = project.exploration_map
  const index = root ? courseIndex(root, [...entries.values()].map(entry => entry.node)) : null
  const groups = new Map<string, { id: string; title: string; ids: string[] }>()
  const byId = new Map<string, { node: KnowledgeNode; region: Project['regions'][number]; path: ExplorationMap[]; group: number; position: number }>()
  const references = []
  for (const [id, { node, region }] of entries) {
    if (!isTeachingTarget(node)) {
      if (node.teaching_role !== 'container') references.push({ node, region })
      continue
    }
    const chapter = index?.owners.get(id)?.[1]
    const key = chapter ? 'map:' + chapter.id : 'region:' + region.id
    let group = groups.get(key)
    if (!group) {
      group = { id: key, title: chapter?.title ?? region.title, ids: [] }
      groups.set(key, group)
    }
    group.ids.push(id)
  }
  // No title matching or invented map paths, even for a legacy flat course.
  const sections = [...groups.values()]
  sections.forEach((group, i) => group.ids.forEach((id, position) => {
    byId.set(id, { ...entries.get(id)!, path: index?.owners.get(id) ?? [], group: i, position })
  }))
  return { sections, byId, references, order: readingOrder(readingTargets(project.regions).map(n => n.id), project.edges, project.study_route) }
}

export function continuation(project:Project, current:string, suggested?:string|null){
  const eligible=new Map(readingTargets(project.regions).map(n=>[n.id,n]))
  if(!project.study_route && suggested && suggested!==current && eligible.has(suggested))return eligible.get(suggested)
  const next=readingOrder([...eligible.keys()],project.edges,project.study_route).find(id=>id!==current
    && !project.progress[id]?.explored && !project.progress[id]?.mastered)
  return next ? eligible.get(next) : undefined
}

export function matchRoute(path:ExplorationMap[],title:string,query:string) {
  const key=[...path.map(p=>p.title),title].join(' ').normalize('NFKC').toLowerCase()
  return query.normalize('NFKC').toLowerCase().split(/[\s/＞>→·]+/).every(t=>key.includes(t))
}
