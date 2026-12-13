import type { AtlasWorld } from './api'
import { habitats, walls, vistas, type Habitat, type Island, type Wonder, type Vista, type Wall, mounts, landforms, wonders, vistaSite } from './island-plan.ts'
import forms from '../asset-lab/models/landforms.json' with { type: 'json' }
import legacy from '../asset-lab/models/climates.json' with { type: 'json' }
import valley from '../asset-lab/models/valley.json' with { type: 'json' }
import planting from '../asset-lab/models/planting.json' with { type: 'json' }

type Coast = keyof typeof mounts
export const edition = 'atlas85-1'
export const radius:Record<Coast,number> = {grove:14.1,mesa:14.8,fjord:14.5,crescent:13.2,caldera:12.3,lagoon:14.3,spine:16.7,bloom:12.7}
// Near/far floor footprint, swept horizontal radius including vertex motion.
export const envelope: Record<Wonder,[number,number]> = {
  mobius:[1.79,2.73],planet:[1.46,2],jelly:[1.46,2.63],chrono:[1.5,2.2],
  antlers:[1.5,2.8],scroll:[2.11,2.39],starflower:[1.5,2.33],droplet:[1.46,1.92],
}
const warm:Habitat[]=['ember','autumn','dune','sakura','meadow']
const cool:Habitat[]=['aurora','reef','dream','cloud','astral']
// Wall, compatible foliage accent and sky. Ground remains the dominant colour.
const harmony:Record<Habitat,[Wall,Habitat,Habitat]> = {
  ember:['strata','autumn','dune'],autumn:['roots','dune','sakura'],dune:['strata','autumn','cloud'],
  sakura:['roots','dream','cloud'],meadow:['roots','autumn','reef'],aurora:['geode','cloud','astral'],
  reef:['geode','meadow','cloud'],dream:['roots','astral','aurora'],cloud:['geode','aurora','sakura'],
  astral:['geode','dream','aurora'],
}
const avoid:Partial<Record<Habitat,Wonder[]>>={
  sakura:['starflower'],ember:['chrono'],reef:['droplet','jelly'],aurora:['droplet'],meadow:['antlers'],dream:['jelly'],
}
function hash(s:string) {
  let h=2166136261
  for(const c of s) h=Math.imul(h ^ c.codePointAt(0)!,16777619)
  h=Math.imul(h ^ h>>>16,0x7feb352d)
  return (h ^ h>>>15)>>>0
}

const routeClearance:Partial<Record<Coast,number>>={}
export function clearance(key:Coast,w:Wonder,base:Island) {
  const [x,,z,scale]=mounts[key]
  const [foot,sweep]=envelope[w]
  const geo: {anchors:number[][];paths?:Record<string,number[][]>} =
    key==='grove'?valley:key==='fjord'||key==='mesa'?{anchors:legacy[key]}:forms[key]
  const dist=([a,,b]:number[])=>Math.hypot(a-x,b-z)
  // Keep a clear walking corridor, including the footprint of clustered crystals.
  const path=routeClearance[key] ??= Math.min(...Object.values(geo.paths??{}).flat().map(dist))
  const pad=Math.min(...base.slots.map(slot=>dist(geo.anchors[slot])-((base.clusterSizes?.[slot]??0)>1?1.14:0)))
  return Math.min(scale, (path-.19)/foot, (pad-1.27)/sweep)
}

export type Decision = { id:string; status:'first'|'repair'|'fallback'|'failed'; reasons:string[] }
export const savedEdition='atlas91-1'
const reasonText: Record<string,string> = {
  'invalid-id':'已忽略目录外选项', 'chapter-conflict':'合并章节建议',
  'terrain-duplicate':'错开重复地貌', 'wonder-duplicate':'错开重复地标',
  'habitat-duplicate':'错开重复生态', 'wonder-compatibility':'调整地标净空',
  'terrain-compatibility':'匹配地标尺寸', 'habitat-compatibility':'提高地标辨识度',
  'native-fallback':'使用原生地貌',
}

export function composeWorld(original:Map<string,Island>, code:string, missing:ReadonlySet<string>=new Set(), atlas?:AtlasWorld): {islands:Map<string,Island>;audit:Decision[]} {
  const islands=new Map(original), audit:Decision[]=[]
  const saved=!code && atlas?.edition===savedEdition ? atlas : undefined
  if(!code && !saved) return {islands,audit}
  const bases=[...original.values()].sort((a,b)=>(a.coastSlot??0)-(b.coastSlot??0)||(a.id<b.id?-1:1))
  const seed=saved ? hash(savedEdition+'|'+saved.seed) : hash(edition+'|'+code)
  const used=new Set<Coast>(), seen=new Set<Wonder>(), colors=new Set<Habitat>()
  const crowded=bases.length>4
  let falls=0
  // Reserve unaffected neighbours before reassigning missing assets.
  const initial=missing.size ? composeWorld(original,code,new Set(),atlas) : undefined
  const pinned=new Map<string,Island>()
  for(const [id,item] of initial?.islands ?? []){
    if(missing.has(item.relief??item.climate) || (item.wonder && missing.has(item.wonder))) continue
    pinned.set(id,item)
    used.add(item.relief??item.climate)
    if(item.habitat) colors.add(item.habitat)
    if(item.wonder) seen.add(item.wonder)
    if(item.vista==='falls') falls++
  }
  // Restore persisted local IDs only. Manual seed previews never overwrite the course.
  if(saved && !initial) for(const base of bases){
    const design=saved.islands[saved.by_map[base.id]]?.design
    const a=design?.applied
    if(!design || !a || ![a.terrain,a.wonder,a.habitat,a.flora,a.air,a.vista,a.wall??''].every(v=>typeof v==='string')
      || !Object.hasOwn(mounts,a.terrain) || !Object.hasOwn(wonders,a.wonder)
      || !Object.hasOwn(habitats,a.habitat) || !Object.hasOwn(habitats,a.flora)
      || !Object.hasOwn(habitats,a.air) || !Object.hasOwn(vistas,a.vista)
      || (a.wall!==null && !Object.hasOwn(walls,a.wall))) continue
    const key=a.terrain as Coast, wonder=a.wonder as Wonder, habitat=a.habitat as Habitat
    const size=clearance(key,wonder,base)
    if(size<.58 || used.has(key) || seen.has(wonder)) continue
    const item:Island={id:base.id,slots:base.slots,coastSlot:base.coastSlot,clusterSizes:base.clusterSizes,
      seed,composed:true,...terrain(key),wonder,habitat,wonderScale:size,wall:(a.wall??undefined) as Wall|undefined,
      air:a.air as Habitat,flora:a.flora as Habitat,vista:a.vista as Vista}
    pinned.set(base.id,item)
    used.add(key); seen.add(wonder); colors.add(habitat)
    if(item.vista==='falls') falls++
  }
  for(const [i,base] of bases.entries()){
    const {id}=base
    const kept=pinned.get(id)
    if(kept){
      islands.set(id,kept)
      if(initial) audit.push(initial.audit[i])
      else {
        const design=saved?.islands[saved.by_map[id]]?.design
        const reasons=Array.isArray(design?.reasons) ? design.reasons.map(k=>Object.hasOwn(reasonText,k)?reasonText[k]:'已调整搭配') : []
        if(kept.wonderScale!<mounts[kept.relief??kept.climate][3]) reasons.push('缩小地标保留通道')
        audit.push({id,status:reasons.length?'repair':'first',reasons})
      }
      continue
    }
    const reasons:string[]=initial?['缺失资源已替换']:saved?['配方不可用，已重新搭配']:[]
    const roll=(tag:string)=>hash(seed+'|'+id+'|'+tag)
    function order<T extends string>(values:T[],tag:string){
      return [...values].sort((a,b)=>roll(tag+a)-roll(tag+b))
    }
    const tones=[...order((i+seed)%2?warm:cool,'tone'),...order((i+seed)%2?cool:warm,'alt')]
    let habitat=tones.find(k=>!colors.has(k)) ?? tones[0]
    const coasts=order(Object.keys(mounts) as Coast[],'land')
    const heroes=order(Object.keys(wonders) as Wonder[],'hero')
    const options=coasts.filter(k=>!used.has(k)&&!missing.has(k))
    const available=heroes.filter(h=>!seen.has(h)&&!missing.has(h))
    // A maximum matching on the remaining coasts prevents a flexible island
    // using the only hero that fits a narrow route. Evaluate at most eight slots.
    const left=bases.slice(i+1).filter(b=>!pinned.has(b.id))
    const needed=Math.min(left.length,options.length-1,available.length-1)
    const candidates=new Map(options.map(k=>[k,available.filter(h=>
      left.every(b=>clearance(k,h,b)>=.58))]))
    function canFinish(key:Coast,hero:Wonder){
      if(needed<=0) return true
      const owners=new Map<Wonder,Coast>()
      function assign(k:Coast,tried:Set<Wonder>):boolean {
        for(const h of candidates.get(k)??[]){
          if(h===hero||tried.has(h)) continue
          tried.add(h)
          const previous=owners.get(h)
          if(!previous || assign(previous,tried)){
            owners.set(h,k)
            return true
          }
        }
        return false
      }
      for(const k of options){
        if(k!==key) assign(k,new Set())
        if(owners.size>=needed) return true
      }
      return false
    }
    let choice:{key:Coast;wonder:Wonder;size:number}|undefined
    let backup:typeof choice | undefined
    outer: for(const key of options){
      for(const wonder of available){
        const size=clearance(key,wonder,base)
        if(size<.58) continue
        backup??={key,wonder,size}
        if(!canFinish(key,wonder)) continue
        choice??={key,wonder,size}
        if(!avoid[habitat]?.includes(wonder)){
          choice={key,wonder,size}
          break outer
        }
      }
      if(choice) break
    }
    choice??=backup
    if(backup && choice && (choice.key!==backup.key||choice.wonder!==backup.wonder)
       && !canFinish(backup.key,backup.wonder)) reasons.push('为后续大陆预留兼容地标')
    const {slots,clusterSizes,coastSlot}=base
    const common={id,slots,clusterSizes,coastSlot,seed,composed:true}
    if(!choice){
      // Never load a missing URL repeatedly. Native valley includes the procedural knowledge tree.
      const safe=coasts.find(k=>!used.has(k)&&!missing.has(k)) ?? coasts.find(k=>!missing.has(k))
      if(!safe){
        audit.push({id,status:'failed',reasons:['地貌不可用，保留课程原图']})
        continue
      }
      used.add(safe)
      islands.set(id,{...common,...terrain(safe)})
      audit.push({id,status:'fallback',reasons:['没有安全的独立地标组合，使用原生地貌']})
      continue
    }
    const {key,wonder,size}=choice
    if(avoid[habitat]?.includes(wonder)){
      habitat=tones.find(t=>!colors.has(t)&&!avoid[t]?.includes(wonder)) ?? habitat
      reasons.push('调整主色，突出地标')
    }
    if(!reasons.length && key!==coasts.find(k=>!used.has(k))) reasons.push('地貌缺失或净空不足')
    const preferred=heroes.find(k=>!seen.has(k))
    if(!reasons.length && wonder!==preferred) reasons.push(preferred&&missing.has(preferred)?'地标缺失':preferred&&avoid[habitat]?.includes(preferred)?'地标与背景同色':'避让学习入口')
    if(size<mounts[key][3]) reasons.push('缩小地标保留通道')
    used.add(key); seen.add(wonder); colors.add(habitat)
    const [wall,flora,air]=harmony[habitat]
    const item:Island={...common,...terrain(key),wonder,wonderScale:size,habitat,
      wall:crowded&&i%2?undefined:wall, flora:roll('forest')%3?habitat:flora,air:roll('sky')%2?habitat:air}
    let vista:Vista=order<Vista>(['none','stones','gate','falls'],'detail')[0]
    if((crowded&&i%2===1) || (vista==='falls'&&(falls>=1||habitat==='ember'||wonder==='scroll')) ||
      (vista!=='falls'&&vistaSite(planting[key],item)<0)){
      if(vista!=='none') reasons.push('减少陪衬或控制同屏开销')
      vista='none'
    }
    if(vista==='falls') falls++
    item.vista=vista
    islands.set(id,item)
    audit.push({id,status:reasons.length?'repair':'first',reasons})
  }
  return {islands,audit}
}
function terrain(key:Coast):Pick<Island,'climate'|'relief'> {
  return key==='grove'||key==='mesa'||key==='fjord'?{climate:key}:{climate:landforms[key],relief:key}
}
