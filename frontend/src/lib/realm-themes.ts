export const themes = {
  region: { folio: '浮书群山', whale: '鲸落星湾', falls: '双瀑林泽', dial: '逆时沙庭', moon: '月桂花海', aurora: '极光冰窟', engine: '机械心谷', tea: '云上茶庭' },
  sanctuary: { loop: '无尽回廊', seed: '万物之种', altar: '星轨圣坛', mirror: '镜中世界', amber: '时间琥珀', archive: '记忆藏书阁', abyss: '深海梦境', paper: '折纸宇宙' },
} as const

export type RealmTheme = keyof typeof themes.region | keyof typeof themes.sanctuary
export const themeBudget = { triangles: 40000, calls: 4, bytes: 1.5 * 1024 ** 2 }

export function chooseRealm(kind: keyof typeof themes, project: string, parent: string,
  map: string, habitat: string, preview?: string | null): RealmTheme {
  const ids = Object.keys(themes[kind]) as RealmTheme[]
  const choice = ids.find(id => id === preview)
  if (choice) return choice
  // Weight by the parent climate while keeping every style reachable.
  const affinity = /grove|autumn|sakura|forest/.test(habitat)
    ? (kind === 'region' ? 'folio' : 'seed') : (kind === 'region' ? 'whale' : 'loop')
  const seasonal = /ember|autumn|mesa/.test(habitat)
    ? (kind === 'region' ? 'dial' : 'amber') : (kind === 'region' ? 'moon' : 'mirror')
  const pairs = /ice|snow|fjord|ocean|water/.test(habitat) ? ['aurora','abyss'] as const
    : /ember|autumn|mesa/.test(habitat) ? ['engine','archive'] as const : ['tea','paper'] as const
  ids.push(affinity, seasonal, pairs[kind==='region'?0:1])
  let hash = 2166136261
  for (const c of JSON.stringify([kind,project,parent,map,habitat]))
    hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619)
  return ids[(hash >>> 8) % ids.length]
}
