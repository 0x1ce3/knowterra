export const shapes = {
  A01: '新月海湾',
  A02: '双生岛',
  A03: '环形天井',
  A04: '风脊长洲',
  A05: '三峰岬',
  A06: '碎玉群岛',
  A07: '层阶高地',
  A08: '六瓣星洲',
} as const
export const walls = {
  B01: '玄武岩柱',
  B02: '倒悬峰',
  B03: '晶矿脉',
  B04: '沉积岩',
  B05: '古树根',
  B06: '机械遗迹',
  B07: '石拱廊',
  B08: '冰川',
}
export const landmarks = {
  D01: '晨风磨坊',
  D02: '观测台',
  D03: '藏书塔',
  D04: '流云阁',
  D05: '海角灯塔',
  D06: '知识树',
  D07: '传送门',
  D08: '机械城堡',
} as const
export const grounds = {
  C01: '晨风原野',
  C02: '极光雪境',
  C03: '樱霞山谷',
  C04: '琉金沙海',
  C05: '赤焰熔原',
  C06: '幻梦森林',
  C07: '碧海群屿',
  C08: '星辉遗境',
}
export const plants = {
  E01: '枫松林',
  E02: '雪松',
  E03: '垂樱',
  E04: '仙人掌',
  E05: '焰珊瑚',
  E06: '月光菇',
  E07: '椰林',
  E08: '星晶花',
}
export const climates: Record<keyof typeof grounds, [keyof typeof walls, keyof typeof plants]> = {
  C01: ['B01', 'E01'],
  C02: ['B08', 'E02'],
  C03: ['B05', 'E03'],
  C04: ['B04', 'E04'],
  C05: ['B02', 'E05'],
  C06: ['B03', 'E06'],
  C07: ['B07', 'E07'],
  C08: ['B06', 'E08'],
}
export const features = {
  F01: '瀑布',
  F02: '石桥',
  F03: '温泉',
  F04: '浮晶',
  F05: '遗迹',
  F06: '吊桥',
  F07: '齿轮',
  F08: '晶脉',
}
export const skies = {
  G01: '云海',
  G02: '浮石',
  G03: '星轨',
  G04: '飞鸟',
  G05: '灯笼',
  G06: '星尘',
  G07: '花瓣',
  G08: '极光',
}
export const bridge = (id: string) => id === 'F02' || id === 'F06'
export const slots = {
  feature: features,
  air: skies,
  ground: grounds,
  flora: plants,
  shape: shapes,
  wall: walls,
  landmark: landmarks,
}
export type Recipe = { [K in keyof typeof slots]: keyof (typeof slots)[K] }
export type ShapeId = Recipe['shape']
export type LandmarkId = Recipe['landmark']
export type Mode = 'climates' | 'group' | 'world' | 'shape' | 'landmark' | 'crystal'
export const initial: Recipe = {
  feature: 'F01',
  air: 'G04',
  shape: 'A01',
  ground: 'C01',
  flora: 'E01',
  wall: 'B01',
  landmark: 'D01',
}
export const storageKey = 'knowterra:asset-lab:v1'
export const keys = Object.keys(slots) as (keyof Recipe)[]
export const unlocked = Object.fromEntries(keys.map((k) => [k, false])) as Record<keyof Recipe, boolean>
export function loadRecipe(): Recipe | null {
  try {
    const source = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (!source) return null
    const recipe = { ...initial }
    for (const key of keys)
      if (typeof source[key] === 'string' && Object.hasOwn(slots[key], source[key]))
        Object.assign(recipe, { [key]: source[key] })
    if (bridge(recipe.feature) && recipe.shape !== 'A02') recipe.feature = 'F04'
    return recipe
  } catch {
    return null
  }
}
export function shuffle(current: Recipe, fixed: typeof unlocked): Recipe {
  const result = { ...current }
  for (const key of keys) {
    if (fixed[key]) continue
    const choices = Object.keys(slots[key]).filter((id) => id !== current[key])
    if (choices.length) Object.assign(result, { [key]: choices[Math.floor(Math.random() * choices.length)] })
  }
  if (bridge(result.feature) && result.shape !== 'A02') {
    if (fixed.feature) result.shape = 'A02'
    else result.feature = 'F08'
  }
  return result
}
