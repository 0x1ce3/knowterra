type Link = { source: string; target: string; label?: string }

// Stable course order breaks ties. A cycle is never a lock on a lesson.
export function studyOrder(ids: string[], links: Link[], done: (id: string) => boolean) {
  const remaining = new Set(ids.filter(id => !done(id)))
  const degree = new Map<string,number>()
  const targets = new Map<string,string[]>()
  for (const {source,target,label} of links) {
    if (!label?.includes('先修') || source === target || !remaining.has(source) || !remaining.has(target)) continue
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

// Only draw real, local edges. No inferred connections between siblings.
export function directions<T extends { id: string; status: string; next?: boolean }>(sites: T[], edges: Link[]) {
  const next = sites.find(s => s.next)
  const links = (incoming: boolean) => edges.flatMap(e => {
    if ((incoming ? e.target : e.source) !== next?.id) return []
    const node = sites.find(s => s.id === (incoming ? e.source : e.target))
    return node && node !== next && lit(node.status) === incoming ? [node] : []
  })
  return { next, from: links(true).at(-1), to: links(false)[0] }
}
