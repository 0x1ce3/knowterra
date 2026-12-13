import type { ExplorationMap } from './api'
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
export function spatialZones(root: ExplorationMap, scopes: ReadonlyMap<string, MapScope>, enabled=true) {
  const sheets = new Map<string, Sheet>()
  function visit(map: ExplorationMap, depth: number) {
    const children = map.children
    const leaves = scopes.get(map.id)!.visibleIds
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
      if (count >= 6 && count <= 16) {
        const split = Math.ceil(count / 2)
        partition(0, split, 8)
        partition(split, count - split, 8)
      } else partition(0, count, 8)
      if (leaves.length) partition(count, leaves.length, 8)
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
