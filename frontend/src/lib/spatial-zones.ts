import type { ExplorationMap, Project } from './api'
import type { MapScope } from './study-route'

type Zone = {
  children: ExplorationMap[]
  leaves: string[]
  start: number
  end: number
}
type Sheet = { zones: Zone[]; positions: Map<string, number>; total: number }

// Only the view is partitioned. No artificial chapters, parent IDs or prerequisites.
// Split into balanced basins, then local groups. Never leave a lone 13th crystal.
export function spatialZones(root: ExplorationMap, scopes: ReadonlyMap<string, MapScope>, enabled=true, plan?:Project['study_route']) {
  const sheets = new Map<string, Sheet>()
  const ranks=new Map(plan?.ids.map((id,i)=>[id,i]))
  const rank=(id:string)=>ranks.get(id)??Infinity
  const first=(map:ExplorationMap)=>Math.min(...scopes.get(map.id)!.targets.map(rank))
  function visit(map: ExplorationMap, depth: number) {
    const children = plan ? [...map.children].sort((a,b)=>first(a)-first(b)) : map.children
    const visible=scopes.get(map.id)!.visibleIds
    const leaves = plan ? [...visible].sort((a,b)=>rank(a)-rank(b)) : visible
    const total = children.length + leaves.length
    const zones: Zone[] = []
    const positions = new Map<string, number>()
    function partition(start: number, count: number, limit: number) {
      if (enabled && count > limit) {
        const pages = Math.ceil(count / limit)
        const left = Math.floor(pages / 2)
        const size = Math.floor(count / pages) * left + Math.min(left, count % pages)
        partition(start, size, limit)
        partition(start + size, count - size, limit)
        return
      }
      const end = start + count
      const maps = children.slice(start, end)
      const ids = leaves.slice(Math.max(0,start - children.length), Math.max(0,end - children.length))
      for (const child of maps) positions.set('map:'+child.id, zones.length)
      for (const id of ids) positions.set(id, zones.length)
      zones.push({children: maps, leaves: ids, start, end})
    }
    // Root crystal shelves and orbiting continents use different camera systems.
    if (enabled && !depth && children.length) {
      // Start a second archipelago at six, retaining the eight-coast GPU cap.
      // A regular eight-wide partition handles worlds needing three or more.
      const count = children.length
      const stages=children.map(child=>{
        const values=new Set(scopes.get(child.id)!.targets.map(id=>plan?.stages?.[id]))
        return values.size===1 ? [...values][0] : undefined
      })
      const standalone=plan && leaves.length ? rank(leaves[0]) : Infinity
      const crossing=children.findIndex(child=>first(child)>standalone)
      if (stages.every(Boolean) && new Set(stages).size>1) {
        let start=0
        for(let i=1;i<=count;i++)if(stages[i]!==stages[start]){
          partition(start,i-start,8)
          start=i
        }
      } else if (crossing>0) {
        partition(0,crossing,8)
        partition(crossing,count-crossing,8)
      } else if (count >= 6 && count <= 16) {
        const split = Math.ceil(count / 2)
        partition(0, split, 8)
        partition(split, count - split, 8)
      } else partition(0, count, 8)
      if (leaves.length) partition(count, leaves.length, 8)
      if(plan && leaves.length){
        zones.sort((a,b)=>(a.children.length ? first(a.children[0]) : rank(a.leaves[0]))
          -(b.children.length ? first(b.children[0]) : rank(b.leaves[0])))
        let start=0
        zones.forEach((zone,i)=>{
          zone.start=start
          start+=zone.children.length+zone.leaves.length
          zone.end=start
          zone.children.forEach(child=>positions.set('map:'+child.id,i))
          zone.leaves.forEach(id=>positions.set(id,i))
        })
      }
    } else partition(0,total,!depth ? 8 : depth===1 && !children.length ? 12 : 4)
    sheets.set(map.id, {zones, positions, total})
    for (const child of children) visit(child,depth+1)
  }
  visit(root,0)
  return sheets
}

export function locateZones(sheets: Map<string,Sheet>, path: ExplorationMap[], id: string) {
  return path.map((map,i)=>{
    const key = i+1 < path.length ? 'map:'+path[i+1].id : id
    const position = sheets.get(map.id)?.positions.get(key)
    if (position===undefined) throw new Error('Missing map destination '+key)
    return position
  })
}

export function sceneKey(id:string, zone:number) {
  return zone ? id+'::zone:'+zone : id
}

// Saved coast slots address the full world. A split view can inherit sparse
// berths (e.g. 3,4,5), leaving an ocean-wide hole and clipping both shores.
// Compact only the rendered copy, never the atlas or the recipe's seed/order.
export function localCoasts<T extends {coastSlot?: number}>(islands: Map<string,T>) {
  const items = [...islands].sort((a,b)=>(a[1].coastSlot??0)-(b[1].coastSlot??0))
  if (items.some(([,item])=>item.coastSlot===undefined) ||
      items.every(([,item],i)=>item.coastSlot===i)) return islands
  const local = new Map(islands)
  const start = items.length <= 4 ? (items[0][1].coastSlot! % 4) : 0
  items.forEach(([id,item],i)=>local.set(id,{...item,coastSlot:(i+start)%Math.max(4,items.length)}))
  return local
}
