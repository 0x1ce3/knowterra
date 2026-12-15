import type { Climate } from './atmosphere'
import type { Study } from './landmarks'
import type { AtlasWorld, ExplorationMap } from './api'
export const landforms = {
  crescent: 'grove', caldera: 'mesa', lagoon: 'grove', spine: 'fjord', bloom: 'grove',
} as const
export type Landform = keyof typeof landforms
export const habitats = {
  meadow:'晨风原野', sakura:'樱霞春境', dream:'幻梦森林', aurora:'极光雪境', dune:'琉金沙海',
  ember:'赤焰熔原', reef:'碧海群屿', astral:'星辉遗境', autumn:'秋日金境', cloud:'云上天境',
} as const
export type Habitat = keyof typeof habitats
export const wonders = {mobius:'莫比乌斯花园', planet:'星球孵化器', jelly:'倒生水母', chrono:'时间果核',
  antlers:'梦境鹿角', scroll:'云端画卷', starflower:'捕星花', droplet:'失重水滴'} as const
export type Wonder = keyof typeof wonders
// Fit both LODs and shrink the footprint near study routes.
export const mounts = {
  grove:[.42,1.09,-1.36,1], fjord:[2,1.31,-.2,.86], mesa:[0,.75,-1.8,.94],
  crescent:[-5,1.34,-5.2,.72], caldera:[-6,1.06,-3.4,.95],
  lagoon:[0,2.11,-5.8,.88], spine:[.8,2.07,-1.4,.9], bloom:[4,.63,-.1,.73],
} as const satisfies Record<Landform | Climate, readonly [number,number,number,number]>
export const walls = { geode:'潮晶洞脉', roots:'古木悬根', strata:'赤金断层' } as const
export const vistas = { falls:'云瀑', stones:'引力浮石', gate:'残月星门', none:'无' } as const
export type Wall = keyof typeof walls
export type Vista = keyof typeof vistas
// Paired near/far seaward sockets at y=-1.1. The crescent has an open bay.
export const sockets = {
  grove:[[-5,7.5],[5,8.3]], fjord:[[-5,7.3],[5,7.1]], mesa:[[-5,9],[5,7.5]],
  crescent:[[-5,9.4],[-1,10.7]], caldera:[[-5,8.4],[5,9.6]],
  lagoon:[[-5,9.6],[5,8.3]], spine:[[-5,7.3],[5,4.2]], bloom:[[-5,10.4],[5,9.7]],
} as const
export type Layers = { wall?: Wall; vista?: Vista; flora?: Habitat; falls?: boolean; air?: Habitat }
export type Island = Layers & {
  composed?: boolean
  wonderScale?: number
  wonder?: Wonder
  habitat?: Habitat
  relief?: Landform
  id: string
  climate: Climate
  landmark?: Study
  coastSlot?: number
  slots: number[]
  clusterSizes?: number[]
  seed: number
  progress?: number[]
  ecology?: Ecology
}
export type District = { island: Island; region?: number; index: number }
const presets: Pick<Island, 'climate' | 'landmark'>[] = [
  { climate: 'grove', landmark: 'L01' },
  { climate: 'fjord' },
  { climate: 'mesa' },
  { climate: 'grove', landmark: 'L02' },
  { climate: 'fjord' },
  { climate: 'grove' },
  { climate: 'mesa' },
  { climate: 'grove', landmark: 'L01' },
]
// Profiles name complete, matched far/near meshes. No remote asset URLs.
const coasts = {
  ...Object.fromEntries(Object.entries(landforms).map(([relief,climate]) => [relief,{relief,climate}])) as
    Record<Landform,{relief:Landform; climate:Climate}>,
  whale: { climate: 'grove', landmark: 'L01' },
  book: { climate: 'grove', landmark: 'L02' },
  grove: { climate: 'grove' },
  fjord: { climate: 'fjord' },
  mesa: { climate: 'mesa' },
} as const

export function assembleIsland(base: Island, choice: Wonder | null | undefined, layers: Layers = {}): Island {
  const island = {...base}
  if (choice && Object.hasOwn(wonders, choice)) {
    island.wonder = choice
    delete island.landmark
  } else delete island.wonder
  for (const slot of ['flora','air'] as const) {
    const key = layers[slot]
    if (key && Object.hasOwn(habitats,key)) island[slot] = key
  }
  if (typeof layers.falls === 'boolean') island.falls = layers.falls
  if (layers.wall && Object.hasOwn(walls,layers.wall)) island.wall = layers.wall
  if (layers.vista && Object.hasOwn(vistas,layers.vista)) island.vista = layers.vista
  return island
}

export function activeVista(island: Island): Vista {
  return island.vista ?? ((island.falls ?? (island.habitat === 'cloud')) ? 'falls' : 'none')
}

export function vistaSite(sites: number[][], island: Island) {
  const [mx,,mz] = mounts[island.relief ?? island.climate]
  let best = -1, score = -Infinity
  for (let i=0; i<Math.min(14,sites.length); i++) {
    const [x,y,z] = sites[i]
    if (z < 2 || y < 0 || Math.hypot(mx-x,mz-z) < 4.1) continue
    const weight = z - Math.abs(Math.abs(x)-5)*.58 - Math.abs(y-.8)
    if (weight>score) { best=i; score=weight }
  }
  return best
}

// A sector owns its clearing layout, while all sectors share the same coast.
export function clearingLayout(size:number) {
  return {
    slots: [[], [3], [2, 0], [0, 2, 3], [0, 1, 2, 3]][Math.min(4, size)],
    clusterSizes: size>4 ? [0,1,2,3].map(j => Math.floor(size/4) + Number(j < size%4)) : undefined,
  }
}

// One assignment for the whole branch. No per-level reseeding or migration.
export function planIslands(
  root: ExplorationMap,
  scopes: Map<string, { visibleIds: string[] }>,
  query: URLSearchParams,
  courseId: string,
  atlas?: AtlasWorld,
  sectorSizes?: ReadonlyMap<string,number>,
) {
  const saved = root.children.map(m => atlas?.islands[atlas.by_map[m.id]])
  // Do not mix two coordinate systems in a partial or damaged snapshot.
  const stable = atlas?.layout === 'coast-1' && typeof atlas.seed === 'string' &&
    new Set(saved.map(s => s?.slot)).size === saved.length &&
    saved.every(s => s && Number.isInteger(s.slot) && s.slot >= 0 && s.slot < 8 &&
      typeof s.coast?.profile === 'string' && Object.hasOwn(coasts, s.coast.profile))
  const identity = stable ? atlas.seed : courseId + '|' + root.children.map((m) => m.id).join('|')
  const seed = Array.from(identity).reduce(
    (h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0,
    2166136261,
  )
  const result = new Map<string, Island>()
  const size = (m: ExplorationMap) => m.children.length + (scopes.get(m.id)?.visibleIds.length ?? 0)
  if (root.children.length > 8 || (!sectorSizes && scopes.get(root.id)?.visibleIds.length)) return result
  // Deeper sections share the geographic district selected at the chapter boundary.
  const fits = (m: ExplorationMap): boolean => size(m) > 0 && size(m) <= 4 && m.children.every(fits)
  const used = new Set<number>()
  root.children.forEach((m, i) => {
    const slot = saved[i]?.slot
    let key = slot !== undefined && Number.isInteger(slot) && slot >= 0 ? slot % presets.length : i
    while (used.has(key)) key = (key + 1) % presets.length
    used.add(key)
    // Flat 5–12 point maps use four real clearings. Do not silently
    // remap old projects or flatten chapters into synthetic course nodes.
    const dense = stable && !m.children.length && size(m) > 4 && size(m) <= 12
    const count = sectorSizes?.get(m.id)
    if (count===undefined ? !dense && !fits(m) : count<1 || count>(m.children.length ? 4 : 12)) return
    // QA previews never rewrite a saved course or import an arbitrary URL.
    const forced = query.get('map') === m.id ? query.get('terrain') : query.get('landforms')?.split(',')[i]
    const profile = forced && Object.hasOwn(coasts,forced) ? coasts[forced as keyof typeof coasts] : null
    const selected = query.get('landmark')
    const recipe =
      forced === 'grove' || forced === 'mesa' || forced === 'fjord'
        ? {
            climate: forced as Climate,
            landmark:
              forced === 'grove' && (selected === 'L01' || selected === 'L02')
                ? (selected as Study)
                : undefined,
          }
        : profile ?? (stable ? coasts[saved[i]!.coast!.profile as keyof typeof coasts] : presets[key])
    const pick = query.get('habitats')?.split(',')[i] || query.get('habitat')
    const wonder = query.get('wonders')?.split(',')[i] || query.get('wonder')
    result.set(m.id, assembleIsland({
      ...(pick && Object.hasOwn(habitats,pick) ? {habitat:pick as Habitat} : {}),
      seed,
      id: m.id,
      ...recipe,
      ...(stable ? { coastSlot: slot } : {}),
      ...clearingLayout(count ?? size(m)),
    }, wonder as Wonder | null, {
      wall: query.get('walls')?.split(',')[i] as Wall | undefined,
      vista: query.get('vistas')?.split(',')[i] as Vista | undefined,
    }))
  })
  return result
}

// Count the underlying learning nodes, not the visible slots: a district
// with ten lessons must not have the same weight as a single crystal.
export function ecologyFor({
  explored,
  mastered,
  total,
}: {
  explored: number
  mastered: number
  total: number
}) {
  const coverage = total > 0 ? Math.min(1, Math.max(explored, mastered) / total) : 0
  const mastery = total > 0 ? Math.min(1, mastered / total) : 0
  const stage = coverage === 0 ? 0 : coverage <= 0.3 ? 1 : coverage <= 0.6 ? 2 : coverage < 1 ? 3 : 4
  return { coverage, mastery, stage }
}
export function clearingFor(island: Island, index: number) {
  if (!island.clusterSizes) return { slot: island.slots[index], offset: 0, count: 1 }
  for (const [slot, count] of island.clusterSizes.entries()) {
    if (index < count) return { slot, offset: index, count }
    index -= count
  }
  throw new RangeError('Invalid clearing index')
}

export function clearingProgress(island: Island, states: number[]) {
  if (!island.clusterSizes) return states
  let start = 0
  return island.clusterSizes.map(size => {
    const group = states.slice(start, start + size)
    start += size
    return group.length === size && group.every(n => n === 2) ? 2 : group.some(Boolean) ? 1 : 0
  })
}

export type Ecology = ReturnType<typeof ecologyFor>
