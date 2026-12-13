export const themes = {
  region: { folio: '浮书群山', whale: '鲸落星湾', falls: '双瀑林泽' },
  sanctuary: { loop: '无尽回廊', seed: '万物之种', altar: '星轨圣坛' },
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
  ids.push(affinity)
  let hash = 2166136261
  for (const c of JSON.stringify([kind,project,parent,map,habitat]))
    hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619)
  return ids[(hash >>> 8) % ids.length]
}
