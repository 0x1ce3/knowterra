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
// A and B share a mesh. Fit both LODs and shrink the footprint near study routes.
export const mounts = {
  grove:[.42,1.09,-1.36,1], fjord:[2,1.31,-.2,.86], mesa:[0,.75,-1.8,.94],
  crescent:[-5,1.34,-5.2,.72], caldera:[-6,1.06,-3.4,.95],
  lagoon:[0,2.11,-5.8,.88], spine:[.8,2.07,-1.4,.9], bloom:[4,.63,-.1,.73],
} as const satisfies Record<Landform | Climate, readonly [number,number,number,number]>
export type Layers = { flora?: Habitat; falls?: boolean; air?: Habitat }
export type Island = Layers & {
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
  return island
}

// One assignment for the whole branch. No per-level reseeding or migration.
export function planIslands(
  root: ExplorationMap,
  scopes: Map<string, { visibleIds: string[] }>,
  query: URLSearchParams,
  courseId: string,
  atlas?: AtlasWorld,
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
  if (root.children.length > 8 || scopes.get(root.id)?.visibleIds.length) return result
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
    if (!dense && !fits(m)) return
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
      slots: [[], [3], [2, 0], [0, 2, 3], [0, 1, 2, 3]][Math.min(4, size(m))],
      ...(dense ? { clusterSizes: [0,1,2,3].map(j => Math.floor(size(m)/4) + Number(j < size(m)%4)) } : {}),
    }, wonder as Wonder | null))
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
