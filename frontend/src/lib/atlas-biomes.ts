import { Compass, Gem, Orbit, Waves, Wind, Zap } from 'lucide-react'

export const atlasBiomes = {
  anemo: { title: '青岚浮岛', landmark: '风与探索', glow: '#2dd4bf', coast: '#5eead4', fog: '#0d3b3f', Icon: Wind },
  geo: { title: '琥珀岩洲', landmark: '结构与基石', glow: '#f59e0b', coast: '#fcd34d', fog: '#3d2810', Icon: Gem },
  electro: { title: '雷鸣紫岛', landmark: '场与变换', glow: '#a78bfa', coast: '#c4b5fd', fog: '#2b1c47', Icon: Zap },
  hydro: { title: '星海蓝湾', landmark: '流动与推演', glow: '#38bdf8', coast: '#7dd3fc', fog: '#0f2e4d', Icon: Waves },
  pyro: { title: '绯霞熔原', landmark: '核心与跃迁', glow: '#fb7185', coast: '#fda4af', fog: '#401925', Icon: Orbit },
  astral: { title: '银辉星原', landmark: '规律与定理', glow: '#94a3b8', coast: '#cbd5e1', fog: '#1e293b', Icon: Compass },
} as const

export type AtlasBiome = keyof typeof atlasBiomes
const biomeIds = Object.keys(atlasBiomes) as AtlasBiome[]

export function assignAtlasBiomes(projectId: string, ids: readonly string[]): Map<string, AtlasBiome> {
  const result = new Map<string, AtlasBiome>()
  const used = new Set<AtlasBiome>()
  let previous: AtlasBiome | undefined
  for (const [index, id] of ids.entries()) {
    if (used.size === biomeIds.length) used.clear()
    const key = projectId + ':' + id + ':' + index
    let hash = 2166136261
    for (let char = 0; char < key.length; char++) hash = Math.imul(hash ^ key.charCodeAt(char), 16777619)
    const start = (hash >>> 0) % biomeIds.length
    const order = [...biomeIds.slice(start), ...biomeIds.slice(0, start)]
    const biome = order.find(item => !used.has(item) && item !== previous)!
    result.set(id, biome)
    used.add(biome)
    previous = biome
  }
  return result
}

export function atlasBiomeVariables(id: AtlasBiome) {
  const { glow, coast, fog } = atlasBiomes[id]
  return { '--biome-glow': glow, '--biome-coast': coast, '--biome-fog': fog }
}
