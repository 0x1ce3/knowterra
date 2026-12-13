export const portals = {
  G01:'弦月竖琴', G02:'悬海之滴', G03:'听风铃庭', G04:'寻星镜',
  G05:'织梦蝶翼', G06:'树上秋千', G07:'逐浪帆', G08:'秘钥之环',
  G09:'云游气球', G10:'初生莲', G11:'流光羽笔', G12:'分光棱镜',
} as const

export type Portal = keyof typeof portals
const ids = Object.keys(portals) as Portal[]
const cues: Record<Portal,RegExp> = {
  G01:/波动|声|振动|谐波|频谱|音乐/, G02:/流体|水|流量|传输|渗透/,
  G03:/时间|时序|调度|周期|时钟/, G04:/空间|观测|天文|星系|光学/,
  G05:/变换|变化|演化|映射|对称/, G06:/树|层级|分支|递归|生长/,
  G07:/路径|遍历|路由|导航|网络/, G08:/搜索|查找|索引|检索|密钥/,
  G09:/升力|增长|指数|极限|高度/, G10:/汇聚|集合|聚合|细胞|分类/,
  G11:/语法|语言|写作|编译|文本/, G12:/分解|矩阵|向量|折射|色彩/,
}
const affinities: Record<string, Portal> = {
  folio:'G11', whale:'G07', falls:'G02', dial:'G03', moon:'G10', aurora:'G12', engine:'G01', tea:'G06',
  loop:'G05', seed:'G06', altar:'G04', mirror:'G12', amber:'G03', archive:'G08', abyss:'G02', paper:'G09',
}
export function asPortal(raw:unknown):Portal|undefined {
  return ids.find(id=>id===raw)
}

type Destination = {id:string;title:string;requested?:string; room?:string}
export function arrangePortals(seed:string, children:Destination[]) {
  const chosen = new Map<string,Portal>()
  const used = new Set<Portal>()
  // Reserve model choices before resolving titles. Reordering siblings must not redraw them.
  const sorted=[...children].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
  function claim(id:string,key?:Portal) {
    if(!key || chosen.has(id) || used.has(key))return
    chosen.set(id,key)
    used.add(key)
  }
  for(const c of sorted)claim(c.id,asPortal(c.requested))
  for(const c of sorted)claim(c.id,ids.find(k=>!used.has(k)&&cues[k].test(c.title)))
  for(const c of sorted)if(c.room)claim(c.id,asPortal(affinities[c.room]))
  for(const c of sorted){
    if(chosen.has(c.id))continue
    let h=2166136261
    for(const ch of JSON.stringify([seed,c.id]))h=Math.imul(h^ch.codePointAt(0)!,16777619)
    if(used.size===ids.length)used.clear()
    const start=(h>>>0)%ids.length
    claim(c.id,[...ids.slice(start),...ids.slice(0,start)].find(k=>!used.has(k)))
  }
  return chosen
}
