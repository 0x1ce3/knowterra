import { arrangePortals, portals, type Portal } from '@/lib/atlas-portals'
import { newMastery } from '@/lib/practice-route'
import { chooseRealm, themes } from '@/lib/realm-themes'
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, Compass, MapPin, Navigation, Route } from 'lucide-react'
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { clearance, composeWorld, edition, savedEdition } from '@/lib/world-recipe'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { courseIndex, isTeachingTarget, progressFor, readingTargets, routeSteps, type MapScope } from '@/lib/study-route'
import { Journey } from './Journey'
import { Progress } from '@/components/ui/progress'
import { api, errorText, type ChapterOrchestrateStatus, type ExplorationMap, type KnowledgeNode,
  type Project, type Region } from '@/lib/api'
import { assignAtlasBiomes, atlasBiomeVariables } from '@/lib/atlas-biomes'
import type { Atlas3DEdgeInput, Atlas3DSiteInput, Atlas3DStatus } from '@/lib/atlas-3d-scene'
import type { Atlas3DCanvasHandle } from './Atlas3DCanvas'

import { spatialZones, locateZones, sceneKey, localCoasts } from '@/lib/spatial-zones'
import { clearingLayout, walls, vistas, assembleIsland, type Layers, clearingProgress, ecologyFor, habitats, type Habitat, type Island, wonders, type Wonder, landforms, planIslands } from '@/lib/island-plan'
import type { Site } from '@/lib/world-view'
import { keys, slots } from '@/asset-lab/recipe'
import { crystalKind, trace } from '@/lib/crystal-kind'

const WorldCanvas = lazy(() => import('./WorldCanvas'))
const ClassicCanvas = lazy(() => import('./Atlas3DCanvas'))

interface ProgressGain {
  explored: boolean
  mastered: boolean
}
interface MapFeedback {
  id: number
  gains: Map<string, ProgressGain>
}

type AtlasEntry = { node: KnowledgeNode; region: Region }

const guideLabels = { domain: '本洲导览', chapter: '本章导览', section: '本节导览' }

function guideLabel(node: KnowledgeNode) {
  return node.level && node.level !== 'leaf' ? guideLabels[node.level] : '本层导览'
}

function studyLabel(progress: Project['progress'][string]) {
  return progress?.mastered ? '已掌握' : progress?.explored ? '已探索' : progress ? '探索中' : '待探索'
}

function WeakBadge({ count }: { count: number }) {
  return count > 0 ? <Badge variant="outline" className="border-amber-300/30 text-amber-100">
    待巩固 · {count}
  </Badge> : null
}

function chapterScope(
  map: ExplorationMap, scope: MapScope, project: Project, entries: Map<string, AtlasEntry>, isRoot: boolean,
) {
  if (project.format !== 'custom') return null
  const chapter = scope.overviewIds.find(id => entries.get(id)?.node.level === 'chapter')
  if (chapter) {
    const children = new Map<string, KnowledgeNode[]>()
    for (const { node } of entries.values()) {
      if (!node.parent_id) continue
      const siblings = children.get(node.parent_id) ?? []
      siblings.push(node)
      children.set(node.parent_id, siblings)
    }
    const descendants: KnowledgeNode[] = []
    const pending = [...(children.get(chapter) ?? [])]
    for (const node of pending) {
      if (isTeachingTarget(node)) descendants.push(node)
      pending.push(...(children.get(node.id) ?? []))
    }
    if (descendants.length) return { id: chapter, nodes: descendants }
  }
  if (isRoot) return null
  const regionIds = [...new Set(scope.ids.map(id => entries.get(id)?.region.id).filter((id): id is string => Boolean(id)))]
  if (regionIds.length !== 1) return null
  const region = project.regions.find(item => item.id === regionIds[0])
  if (!region || region.nodes.some(node => !scope.ids.includes(node.id))) return null
  return { id: region.id, nodes: region.nodes.filter(isTeachingTarget) }
}

function ChapterPreparation({ projectId, chapterId, needsLessons }: {
  projectId: string; chapterId: string; needsLessons: boolean
}) {
  const [status, setStatus] = useState<ChapterOrchestrateStatus | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const shouldCheck = needsLessons || attempt > 0

  useEffect(() => {
    if (!shouldCheck) return
    const controller = new AbortController()
    let timer: number | undefined

    async function poll() {
      const next = await api.chapterOrchestrateStatus(projectId, chapterId, controller.signal)
      if (controller.signal.aborted) return
      setStatus(next)
      setSubmitting(false)
      if (next.summary.queued + next.summary.running > 0) {
        timer = window.setTimeout(() => void poll().catch(handleError), 2000)
      }
    }

    function handleError(cause: unknown) {
      if (controller.signal.aborted) return
      setError(errorText(cause))
      setSubmitting(false)
    }

    async function start() {
      if (attempt > 0) await api.orchestrateChapter(projectId, chapterId, controller.signal)
      if (!controller.signal.aborted) await poll()
    }

    void start().catch(handleError)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [projectId, chapterId, shouldCheck, attempt])

  const summary = status?.summary
  const active = Boolean(summary && summary.queued + summary.running > 0)
  const ready = summary?.ready ?? 0
  const total = status?.nodes.length ?? 0
  const complete = Boolean(summary && ready === total)
  if (!needsLessons && !active && !submitting && !attempt) return null

  return <div className="flex flex-wrap items-center gap-2">
    {!complete && <Button size="sm" variant="outline" className="h-7" disabled={submitting || (active && !error)}
      onClick={() => {
        setError('')
        setSubmitting(true)
        setAttempt(current => current + 1)
      }}>{submitting ? '正在提交…' : '预生成本章'}</Button>}
    {summary && (attempt > 0 || active || complete) && <span role="status" className="text-xs text-slate-300">
      本章预生成：{ready}/{total} 就绪{summary.failed > 0 && ` · ${summary.failed} 项待重试`}
    </span>}
    {error && <Alert variant="destructive" className="w-full py-1.5">
      <AlertDescription>{error}</AlertDescription>
    </Alert>}
  </div>
}

interface ExplorationAtlasProps {
  followNode?: string
  root: ExplorationMap
  atlasVersion?: string
  project: Project
  feedbackPaused: boolean
  onOpenNode: (node: KnowledgeNode, region: Region) => void
}

function layoutArchipelago(count: number, index: number, spacingX: number, spacingZ: number): [number, number] {
  if (count <= 1) return [0, 0]
  if (count === 2) return [(index - 0.5) * spacingX * 1.15, (index === 0 ? -0.8 : 0.8)]
  const cols = count >= 5 ? 3 : 2
  const rows = Math.ceil(count / cols)
  const col = index % cols
  const row = Math.floor(index / cols)
  const rowItems = row === rows - 1 ? count - row * cols : cols
  const xOffset = (col - (rowItems - 1) / 2) * spacingX
  const zOffset = (row - (rows - 1) / 2) * spacingZ + ((col % 2) * 1.25 - 0.6)
  return [xOffset, zOffset]
}

// Validate all reachable islands before mounting the renderer. Legacy courses stay navigable.
const terrainLabels = {
  grove:'环抱山谷', fjord:'双峰峡湾', mesa:'阶梯高原', crescent:'月牙海岸',
  caldera:'火山盆地', lagoon:'千湖湿地', spine:'天脊长洲', bloom:'星瓣丘陵',
} as const

function hasWorld(map: ExplorationMap, atlas: NonNullable<Project['atlas_world']>): boolean {
  return map.children.every(child => {
    const island = atlas.islands?.[atlas.by_map?.[child.id]]
    return !!island && Array.isArray(island.position) && island.position.length === 2 &&
      island.position.every(Number.isFinite) && !!island.choices &&
      keys.every(k => Object.hasOwn(slots[k], island.choices[k])) && hasWorld(child, atlas)
  })
}

export function ExplorationAtlas({ root, project, feedbackPaused, onOpenNode, atlasVersion, followNode }: ExplorationAtlasProps) {
  const rawAtlas = project.atlas_world
  const atlas = useMemo(() => rawAtlas?.version === 'atlas-1' && hasWorld(root, rawAtlas)
    ? rawAtlas : undefined, [rawAtlas, root])
  const classic = new URLSearchParams(window.location.search).has('classic')
  const world = atlas && !classic
  const notice = project.map_fallback ? '层级或区域数量超出三维预算，已按原章节分组。展开导览可查看完整目录。' : world ? '' : classic ? '已选择经典地图'
    : !atlasVersion && !rawAtlas ? '服务未返回新版地图，请重启后端。当前使用经典地图。'
    : (rawAtlas?.version ?? atlasVersion) !== 'atlas-1' ? '地图版本不兼容，已切换到经典地图。'
    : '课程缺少完整的地形配方，已切换到经典地图。'
  const Atlas3DCanvas = world ? WorldCanvas : ClassicCanvas
  const [path, setPath] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    const child = world && project.id === 'binary-tree-traversal' && ['clay', 'meadow', 'grove', 'fjord', 'mesa', ...Object.keys(landforms)].includes(params.get('terrain') ?? '')
      && root.children.find(m => m.id === params.get('map'))
    return child ? [root, child] : [root]
  })
  const current = path[path.length - 1]
  const preview = new URLSearchParams(window.location.search)
  const forcedClimate = world && project.id === 'binary-tree-traversal' && preview.get('map') === current.id
    ? preview.get('terrain') : null
  const currentKit = atlas?.islands[atlas.by_map[current.id]]?.choices
  const continentBiomes = useMemo(() => assignAtlasBiomes(project.id, root.children.map(map => map.id)),
    [project.id, root.children])
  const biome = continentBiomes.get(path[1]?.id ?? '') ?? 'astral'

  const atlasRef = useRef<Atlas3DCanvasHandle>(null)
  const [hudExpanded, setHudExpanded] = useState(false)

  const navigateToPath = useCallback((nextPath: ExplorationMap[]) => {
    if (nextPath.length < path.length && atlasRef.current) {
      atlasRef.current.ascend(() => setPath(nextPath))
    } else {
      setPath(nextPath)
    }
  }, [path.length])

  const enterMaps = useCallback((...maps: ExplorationMap[]) => {
    setPath(previous => {
      if (maps.some(map => previous.some(ancestor => ancestor.id === map.id))) return previous
      return [...previous, ...maps]
    })
  }, [])

  const breadcrumb = useRef<HTMLDivElement>(null)
  const previousProgress = useRef(project.progress)
  const pendingGains = useRef(new Map<string, ProgressGain>())
  const feedbackSequence = useRef(0)
  const [feedback, setFeedback] = useState<MapFeedback | null>(null)

  useEffect(() => {
    if (previousProgress.current !== project.progress) {
      for (const [id, progress] of Object.entries(project.progress)) {
        const previous = previousProgress.current[id]
        const explored = Boolean(progress?.explored && !previous?.explored)
        const mastered = newMastery(previous, progress)
        if (!progress?.mastered && pendingGains.current.get(id)?.mastered) {
          if (pendingGains.current.get(id)?.explored) pendingGains.current.set(id, { explored: true, mastered: false })
          else pendingGains.current.delete(id)
        }
        if (!explored && !mastered) continue
        const pending = pendingGains.current.get(id)
        pendingGains.current.set(id, {
          explored: explored || Boolean(pending?.explored),
          mastered: mastered || Boolean(pending?.mastered),
        })
      }
      previousProgress.current = project.progress
    }
    if (feedbackPaused || !pendingGains.current.size) return
    setFeedback({ id: ++feedbackSequence.current, gains: pendingGains.current })
    pendingGains.current = new Map()
  }, [project.progress, feedbackPaused])

  useEffect(() => {
    if (!feedback) return
    if (window.matchMedia('(pointer: coarse) and (prefers-reduced-motion: no-preference)').matches) {
      navigator.vibrate?.(45)
    }
    const timer = window.setTimeout(() => setFeedback(null), 3600)
    return () => window.clearTimeout(timer)
  }, [feedback])

  useLayoutEffect(() => {
    if (breadcrumb.current) breadcrumb.current.scrollLeft = breadcrumb.current.scrollWidth
  }, [current.id])

  const entries = useMemo(() => new Map(project.regions.flatMap(region =>
    region.nodes.map(node => [node.id, { node, region }] as const)
  )), [project.regions])
  const index = useMemo(() => courseIndex(root, [...entries.values()].map(e=>e.node)), [root,entries])
  const {scopes} = index
  const plan=project.study_route
  const destinations = useMemo(() => readingTargets(project.regions).map(node => node.id), [project.regions])
  const route = useMemo(() => routeSteps(index,project.edges,project.progress,plan,destinations),
    [index,project.edges,project.progress,plan,destinations])
  const scope = scopes.get(current.id)!
  const sheets = useMemo(()=>spatialZones(root,scopes,!!world,plan),[root,scopes,world,plan])
  const [positions,setPositions] = useState(new Map<string,number>())
  const sheet = sheets.get(current.id)!
  const selected = useCallback((map:ExplorationMap)=>{
    const n=positions.get(map.id) ?? 0
    return sheets.get(map.id)?.zones[n] ? n : 0
  },[positions,sheets])
  const zoneNumber=selected(current)
  const zone=sheet.zones[zoneNumber]
  const sceneId=sceneKey(current.id,zoneNumber)
  const [layers, setLayers] = useState<Record<string, Layers>>({})
  const [localWonder, setLocalWonder] = useState<Record<string, Wonder | null>>({})
  const [localHabitat, setLocalHabitat] = useState<Record<string, Habitat>>({})
  const [localTerrain, setLocalTerrain] = useState<Record<string, string>>({})
  const [code,setCode]=useState(()=>preview.get('worldSeed')?.trim().slice(0,48) ?? '')
  const fromCourse=atlas?.edition===savedEdition && !['terrain','landforms','wonder','wonders','habitats','habitat','walls','vistas'].some(k=>preview.has(k))
  const automatic=!!code || fromCourse
  const [draft,setDraft]=useState(code)
  const [missing,setMissing]=useState<Set<string>>(()=>new Set())
  const unavailable=useCallback((key:string)=>setMissing(prev=>prev.has(key)?prev:new Set([...prev,key])),[])
  function remix(next:string) {
    const value=next.trim().slice(0,48)
    setCode(value); setDraft(value)
    setLocalTerrain({}); setLocalWonder({}); setLocalHabitat({}); setLayers({})
    const url=new URL(location.href)
    if(value) {
      url.searchParams.set('worldSeed',value)
      url.searchParams.set('project',project.id)
    } else url.searchParams.delete('worldSeed')
    history.replaceState(history.state,'',url)
  }
  const recipe = useMemo(() => {
    const params = new URLSearchParams(window.location.search)
    const enabled = params.get('archipelago') ?? '1'
    if (!world || enabled !== '1' || ['clay', 'meadow'].includes(params.get('terrain') ?? '')) return undefined
    // Match art within each archipelago. Off-screen zones keep only recipe metadata.
    const combined:ReturnType<typeof composeWorld>={islands:new Map(),audit:[]}
    const sizes=new Map(root.children.map(m=>[m.id,sheets.get(m.id)!.zones[0].end]))
    for (const {children} of sheets.get(root.id)!.zones) {
      if (!children.length) continue
      const bases=planIslands({...root,children},scopes,params,project.id,atlas,sizes)
      const group=composeWorld(bases,code,missing,fromCourse?atlas:undefined)
      const rendered = children.length < root.children.length ? localCoasts(group.islands) : group.islands
      for(const [id,base] of rendered)combined.islands.set(id,base)
      combined.audit.push(...group.audit)
    }
    return combined
  }, [sheets, root, scopes, project.id, world, atlas, code, missing, fromCourse])
  const islands = useMemo(() => {
    if(!recipe) return
    const result = new Map(recipe.islands)
    for (const [id, key] of Object.entries(localTerrain)) {
      const base = result.get(id)
      if (!base || (automatic && missing.has(key))) continue
      const relief = Object.hasOwn(landforms,key) ? key as keyof typeof landforms : undefined
      const climate = relief ? landforms[relief] : key as 'grove' | 'fjord' | 'mesa'
      result.set(id,{...base,relief,climate,landmark:undefined})
    }
    for (const [id, habitat] of Object.entries(localHabitat)) {
      const base = result.get(id)
      if (base) result.set(id,{...base,habitat})
    }
    for (const [id, base] of result) {
      const choice = Object.hasOwn(localWonder,id) ? localWonder[id] : base.wonder
      const custom = layers[id]
      const next = assembleIsland(base, choice, custom)
      if (custom && Object.hasOwn(custom,'wall') && !custom.wall) delete next.wall
      if (custom && Object.hasOwn(custom,'vista') && !custom.vista) delete next.vista
      if (custom && Object.hasOwn(custom,'air') && !custom.air) delete next.air
      if (custom && Object.hasOwn(custom,'flora') && !custom.flora) delete next.flora
      if(localTerrain[id] || Object.hasOwn(localWonder,id)) delete next.wonderScale
      if(next.composed && next.wonder){
        const size=clearance(next.relief??next.climate,next.wonder,next)
        if(size<.58 || missing.has(next.wonder)) delete next.wonder
        else next.wonderScale=size
      }
      result.set(id, next)
    }
    return result
  }, [recipe, automatic, missing, localTerrain, localHabitat, localWonder, layers])

  const ids = scope.ids
  const chapter = useMemo(() => chapterScope(current, scope, project, entries, current.id === root.id),
    [current, scope, project, entries, root.id])

  const seenProgress = useRef(project.progress)
  const [refreshedMetrics, setRefreshedMetrics] = useState<Project | null>(null)
  const hasMetrics = Boolean(project.exploration_summary)
  useEffect(() => {
    if (!hasMetrics || feedbackPaused || seenProgress.current === project.progress) return
    const controller = new AbortController()
    void api.project(project.id, controller.signal).then(snapshot => {
      if (controller.signal.aborted) return
      seenProgress.current = project.progress
      setRefreshedMetrics(snapshot)
    }).catch(() => {})
    return () => controller.abort()
  }, [project.id, project.progress, feedbackPaused, hasMetrics])

  const serverProject = refreshedMetrics ?? project
  const weakCounts = useMemo(() => new Map(serverProject.regions.flatMap(region =>
    region.nodes.map(node => [node.id, node.weak_count ?? 0] as const)
  )), [serverProject.regions])

  const leafStatus = useCallback((id: string): Atlas3DStatus => {
    const progress = project.progress[id]
    return progress?.mastered ? 'complete' : progress?.explored ? 'explored' : progress ? 'active' : 'unseen'
  }, [project.progress])

  const mapMetrics = useCallback((map: ExplorationMap) =>
    progressFor(map === root ? destinations : scopes.get(map.id)!.ids.filter(id => isTeachingTarget(entries.get(id)!.node)),
      project.progress, weakCounts), [root, destinations, scopes, entries, project.progress, weakCounts])

  const livingIslands = useMemo(() => {
    const result = new Map(islands)
    for (const map of root.children) {
      const base = result.get(map.id)
      if (!base) continue
      const area=sheets.get(map.id)!.zones[selected(map)]
      const local={...base,...clearingLayout(area.end-area.start)}
      const progress = [
        ...area.children.map(child => {
          const m = mapMetrics(child)
          return m.total && m.mastered === m.total ? 2 : m.explored || m.mastered ? 1 : 0
        }),
        ...area.leaves.map(id => project.progress[id]?.mastered ? 2 : project.progress[id]?.explored ? 1 : 0),
      ]
      result.set(map.id, { ...local, progress: clearingProgress(local, progress), ecology: ecologyFor(mapMetrics(map)) })
    }
    return result
  }, [islands, root, sheets, selected, mapMetrics, project.progress])
  const island = livingIslands.get(path[1]?.id ?? '')
  const [previewId, setPreviewId] = useState('')
  // Only the preview controls use this fallback. The world itself has no district.
  const previewIsland = island ?? (path.length === 1 && root.children.every(m => livingIslands.has(m.id))
    ? livingIslands.get(previewId) ?? livingIslands.get(root.children[0]?.id)
    : undefined)
  const region = island && path.length > 2
    ? island.slots[sheets.get(path[1].id)!.zones[selected(path[1])].children.findIndex(child => child.id === path[2].id)] : undefined
  const realm = region === undefined ? undefined : current.children.length ? 'region' : 'sanctuary'
  const [themeOverrides,setThemeOverrides] = useState<Record<string,string>>({})
  const themeKey=JSON.stringify([project.id,current.id])
  const [gateOverrides,setGateOverrides]=useState<Record<string,Portal>>({})
  const themeAt=useCallback((parentId:string,child:ExplorationMap,land:Island)=>{
    const kind=child.children.length?'region':'sanctuary'
    const selection=themeOverrides[JSON.stringify([project.id,child.id])]
      ?? new URLSearchParams(location.search).get(kind+'Theme') ?? atlas?.islands[atlas.by_map[child.id]]?.room
    return chooseRealm(kind,project.id,parentId,child.id,land.habitat??land.climate,selection)
  },[themeOverrides,project.id,atlas])
  const gatesAt=useCallback((parent:ExplorationMap,land?:Island)=>{
    const choices=parent.children.map(child=>({
      id:child.id,title:child.title,requested:atlas?.islands[atlas.by_map[child.id]]?.gate,
      room:land ? themeAt(parent.id,child,land) : undefined,
    }))
    const gates=arrangePortals(JSON.stringify([project.id,parent.id]),choices)
    for(const child of parent.children){
      const custom=gateOverrides[JSON.stringify([project.id,child.id])]
      if(custom)gates.set(child.id,custom)
    }
    return gates
  },[themeAt,atlas,project.id,gateOverrides])
  const gatePlan=useMemo(()=>gatesAt({...current,children:zone.children},island),[gatesAt,current,island,zone])
  const theme=realm && island ? themeAt(path.at(-2)!.id,current,island) : undefined
  const climate = island?.climate ?? forcedClimate
  const metrics = mapMetrics(current)
  const overviewOnHud = new Set(scope.overviewIds.filter(id => !scope.visibleIds.includes(id) && isTeachingTarget(entries.get(id)!.node)))
  const destination=route.pending[0]
  const nextId = plan ? destination && scope.targets.includes(destination) ? destination : undefined
    : route.nextByMap.get(current.id)
  const [arrival,setArrival] = useState<string>()
  const goTo = useCallback((id:string)=>{
    const maps=index.paths.get(id)
    const entry=entries.get(id)
    if(!maps || !entry)return false
    const targetZones=locateZones(sheets,maps,id)
    const commit=()=>{
      setPositions(previous=>{
        const updated=new Map(previous)
        maps.forEach((m,i)=>updated.set(m.id,targetZones[i]))
        return updated
      })
      setPath(maps)
      setArrival(id)
      setHudExpanded(false)
    }
    if(world && atlasRef.current?.teleport){
      const land=livingIslands.get(maps[1]?.id)
      const target=maps.at(-1)!
      const area=sheets.get(target.id)!.zones[targetZones.at(-1)!]
      const assets={
        count:area.end-area.start,
        coast:maps.length===2 ? land : undefined,
        theme:land && maps.length>2 ? themeAt(maps.at(-2)!.id,target,land) : undefined,
        portals:land ? [...gatesAt({...target,children:area.children},land).values()] : [],
      }
      return atlasRef.current.teleport(maps.map((m,i)=>sceneKey(m.id,targetZones[i])),id,entry.node.title,commit,assets)
    }
    commit()
    return true
  },[sheets,world,index,entries,livingIslands,gatesAt,themeAt])
  // User jumps can open guides and unplaced lessons directly. Automatic
  // follow after closing a reader must only move the camera, never reopen it.
  function visitDestination(id: string) {
    if (index.paths.has(id)) return goTo(id)
    const entry = entries.get(id)
    if (!entry || !isTeachingTarget(entry.node)) return false
    onOpenNode(entry.node, entry.region)
    return true
  }
  const followed=useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(feedbackPaused || !followNode || followed.current===followNode)return
    if(goTo(followNode))followed.current=followNode
  },[feedbackPaused,followNode,goTo])
  const recommended=nextId ? locateZones(sheets,index.paths.get(nextId)!,nextId)[path.length-1] : undefined
  function hintZone(number:number) {
    const area=sheet.zones[number]
    if(!area?.children.length)return
    const coasts=current===root ? area.children.flatMap(m=>livingIslands.get(m.id) ?? []) : []
    const gates=island ? [...gatesAt({...current,children:area.children},island).values()] : []
    atlasRef.current?.prefetchZone?.(coasts,gates)
  }
  function showZone(number:number) {
    if (!sheet.zones[number] || number===zoneNumber) return
    const commit=()=>{
      setPositions(previous=>new Map(previous).set(current.id,number))
      setArrival(undefined)
    }
    if (atlasRef.current?.changeZone) atlasRef.current.changeZone(commit)
    else commit()
  }
  const arrived=arrival && zone.leaves.includes(arrival) ? entries.get(arrival) : undefined
  useEffect(()=>{
    if(feedbackPaused || (arrival && !scope.visibleIds.includes(arrival)))setArrival(undefined)
  },[feedbackPaused,arrival,scope])
  const crossLinks = useMemo(()=>project.cross_links ?? [],[project.cross_links])
  const crossEdges = useMemo(() => new Set(crossLinks.map(link => `${link.source}->${link.target}`)), [crossLinks])
  const scopeIds = useMemo(() => new Set(ids), [ids])
  const relatedLinks = useMemo(
    () => crossLinks.filter(link => scopeIds.has(link.source) || scopeIds.has(link.target)),
    [crossLinks, scopeIds],
  )

  const activeFeedback = feedbackPaused ? null : feedback
  const progressGain = metrics.progressIds.filter(id => activeFeedback?.gains.get(id)?.explored).length
  const startPercent = progressGain && metrics.total
    ? Math.max(0, metrics.percent - Math.round(progressGain / metrics.total * 100)) : metrics.percent
  const completed = activeFeedback
    ? Array.from(activeFeedback.gains, ([id, gain]) => ({
        title: entries.get(id)?.node.title,
        verb: gain.mastered ? '已掌握' : '已探索',
      })).filter(item => item.title)
    : []

  const { sites3D, edges3D, actions } = useMemo(() => {
    const owners = new Map<string, string>()
    const nextSites: Site[] = []
    const nextActions = new Map<string, () => void>()

    const childCount = zone.children.length
    zone.children.forEach((map, index) => {
      const id = `map:${map.id}`
      const childScope = scopes.get(map.id)!
      const leaves = childScope.targets
      for (const leaf of leaves) owners.set(leaf, id)
      const childMetrics = mapMetrics(map)
      const ready = leaves.filter(leafId => {
        const lesson = entries.get(leafId)?.node.lesson
        return lesson && lesson.status !== 'partial' && lesson.status !== 'failed'
      }).length
      const childBiome = current.id === root.id ? continentBiomes.get(map.id) ?? biome : biome
      const saved = world ? atlas?.islands[atlas.by_map[map.id]] : undefined
      const [x, z] = saved
        ? [saved.position[0], saved.position[1] * 1.84]
        : layoutArchipelago(childCount, index, 10.6, world ? 17.6 : 8.6)

      nextSites.push({
        id,
        title: map.title,
        studyStep: plan && leaves.length ? Math.min(...leaves.map(key=>route.number.get(key)!)) : undefined,
        kit: saved?.choices,
        island: current === root ? livingIslands.get(map.id) : undefined,
        district: island ? { island, region, index } : undefined,
        realm, theme,
        portal: island ? gatePlan.get(map.id) : undefined,
        gateway: island ? (map.children.length ? 'region' : 'sanctuary') : undefined,
        terrain: true,
        biome: childBiome,
        status: childMetrics.status,
        next: Boolean(nextId && leaves.includes(nextId)),
        weakCount: childMetrics.weakCount,
        percent: childMetrics.percent,
        countText: ready
          ? `已就绪 ${ready}/${leaves.length} 节 · ${childMetrics.percent}% 探索`
          : `共 ${leaves.length} 节 · 待开荒`,
        x,
        z,
      })
      nextActions.set(id, () => enterMaps(map))
    })

    const leafCount = zone.leaves.length
    const leafBaseZ = world && childCount ? Math.max(...nextSites.map(site=>site.z)) + 11 + Math.ceil(leafCount/(leafCount>=5?3:2))*4.8 : childCount > 0 ? Math.ceil(childCount / (childCount >= 5 ? 3 : 2)) * 3.8 + 3.2 : 0
    zone.leaves.forEach((id, index) => {
      const entry = entries.get(id)
      if (!entry) return
      const progress = project.progress[id]
      owners.set(id, id)
      const blocks = [...(entry.node.blocks ?? []), ...(entry.node.lesson?.pages.flatMap(p => p.blocks) ?? [])]
      const traversal = world && blocks.find(block => block.type === 'binary-traversal')
      const output = traversal ? trace(traversal).at(-1)?.output : undefined
      const compareOrders = output && traversal && traversal.mode === 'orders' &&
        /三种输出|三序|三种遍历/.test(traversal.title + (entry.node.lesson?.goal ?? ''))
      const applied = /迁移|综合应用|换个场景/.test(entry.node.title)
      const contrast = /辨析|能否唯一|唯一性|判断.*唯一/.test(entry.node.title)
      const comparison = compareOrders && traversal
        ? (['pre', 'in', 'post'] as const).map(order =>
            trace({ ...traversal, default_order: order }).at(-1)?.output ?? [])
        : undefined
      const [lx, lz] = layoutArchipelago(leafCount, index, 5.6, world ? 9.6 : 4.6)
      nextSites.push({
        id,
        title: entry.node.title,
        district: island ? { island, region, index: childCount + index } : undefined,
        realm, theme,
        terrain: false,
        order: output && traversal && !compareOrders && traversal.mode === 'orders' ? traversal.default_order : undefined,
        family: compareOrders || contrast ? 'K05' : applied ? 'K06'
          : crystalKind(blocks, /应用|综合/.test(entry.node.title)),
        output,
        comparison,
        goal: entry.node.lesson?.goal ?? undefined,
        biome,
        status: leafStatus(id),
        next: id === nextId,
        studyStep: plan ? route.number.get(id) : undefined,
        parallel: Boolean(plan?.parallel[id]?.length),
        reason: plan?.conflicts.includes(id) ? '顺序待核' : plan?.reasons[id],
        weakCount: weakCounts.get(id) ?? 0,
        percent: progress?.mastered ? 100 : progress?.explored ? 60 : 0,
        countText: studyLabel(progress),
        guide: scope.overviewIds.includes(id) ? guideLabel(entry.node) : undefined,
        x: lx,
        z: leafBaseZ + lz,
      })
      nextActions.set(id, () => onOpenNode(entry.node, entry.region))
    })

    const recommendedSite = nextId ? owners.get(nextId) : undefined
    const edgeMap = new Map<string, Atlas3DEdgeInput>()
    for (const edge of project.edges) {
      if(edge.relation==='parallel')continue
      if (!(current === root && islands?.size) && crossEdges.has(`${edge.source}->${edge.target}`)) continue
      const source = owners.get(edge.source)
      const target = owners.get(edge.target)
      if (!source || !target || source === target) continue
      const id = `${source}->${target}`
      if (!edgeMap.has(id)) {
        edgeMap.set(id, { id, source, target, recommended: target === recommendedSite })
      }
    }

    return { sites3D: nextSites, edges3D: [...edgeMap.values()], actions: nextActions }
  }, [zone,gateOverrides,gatePlan,livingIslands, islands, island, region, realm, theme, world, atlas, current, root, biome, continentBiomes, scopes, scope, entries, project.progress, project.edges, crossEdges, weakCounts, nextId, mapMetrics, leafStatus, enterMaps, onOpenNode, plan,route])

  const handleOpenSite = useCallback((id: string) => {
    actions.get(id)?.()
  }, [actions])

  return (
    <div
      className="terra-world relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      data-sectors={sheet.zones.length}
      data-sector={zoneNumber+1}
      data-placed={sites3D.length}
      data-missing-sites={zone.end-zone.start-sites3D.length}
      data-biome={biome}
      style={atlasBiomeVariables(biome) as CSSProperties}
      data-celebrating={activeFeedback ? true : undefined}
    >
      {current===root && sheet.zones.length>1 && <ArchipelagoNav zones={sheet.zones}
        active={zoneNumber} recommended={recommended} hint={hintZone} visit={showZone} />}
      <Suspense
        fallback={
          <div className="flex flex-1 items-center justify-center bg-[#060b14] text-sm text-sky-200/80">
            正在展开 3D 探索星海…
          </div>
        }
      >
        <Atlas3DCanvas
          ref={atlasRef}
          {...(world ? {projectId:project.id, located:arrived?.node.id, goal:nextId ? entries.get(nextId)?.node.title : undefined} : {})}
          {...(automatic ? {onUnavailable:unavailable} : {})}
          {...(atlas ? { ground: climate === 'fjord' ? 'C02' : climate === 'mesa' ? 'C04' : climate === 'grove' ? 'C01' : currentKit?.ground, gains: activeFeedback?.gains } : {})}
          mapId={sceneId}
          depth={path.length}
          biome={biome}
          sites={sites3D}
          edges={edges3D}
          onOpenSite={handleOpenSite}
        />
      </Suspense>

      <div className={current===root && sheet.zones.length>1
        ? 'terra-hud pointer-events-none relative z-10 order-first min-w-0 shrink-0 p-2 pb-0 lg:absolute lg:top-0 lg:left-0 lg:w-[min(46vw,44rem)] lg:p-4'
        : 'terra-hud pointer-events-none relative z-10 order-first min-w-0 shrink-0 p-2 pb-0 sm:absolute sm:inset-x-0 sm:top-0 sm:p-4'}>
        <Card className="terra-glass pointer-events-auto dark max-h-[42dvh] w-full min-w-0 gap-2 overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl p-2 text-slate-100 sm:max-h-[66dvh] sm:w-fit sm:max-w-full sm:px-3 sm:py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <nav className={path.length>1 ? "flex min-w-0 basis-full items-center gap-0.5 sm:flex-1" : "flex min-w-0 flex-1 items-center gap-0.5"} aria-label="地图层级">
              {path.length > 1 && <Button size="icon-sm" variant="ghost" className="size-7 shrink-0" aria-label="返回上层地图"
                onClick={() => navigateToPath(path.slice(0, -1))}><ArrowLeft className="size-3.5" /></Button>}
              <div ref={breadcrumb} className="terra-breadcrumb flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
                {path.map((map, index) => (
                  <Fragment key={map.id}>
                  {index>0 && <ChevronRight aria-hidden className="size-3 shrink-0 text-sky-200/55" />}
                  <Button variant="ghost" size="sm" className="h-7 max-w-[min(10rem,100%)] shrink-0 justify-start px-1.5 text-xs"
                    title={map.title} aria-current={map.id === current.id ? 'page' : undefined}
                    onClick={() => navigateToPath(path.slice(0, index + 1))}><span className="truncate">{map.title}</span></Button>
                  </Fragment>
                ))}
              </div>
            </nav>

            <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px] tabular-nums sm:border-l sm:border-sky-200/15 sm:pl-2">
              <span className="text-sky-200" title="已探索进度">探索 {metrics.percent}%</span>
              <span className="text-emerald-300" title="已掌握进度">掌握 {metrics.masteredPercent}%</span>
              {metrics.weakCount > 0 && <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200">薄弱 {metrics.weakCount}</span>}
              <Journey index={index} entries={entries} route={route} project={project}
                weakCounts={weakCounts} goTo={visitDestination} />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-1.5 text-[11px] text-slate-300 hover:text-white"
                aria-expanded={hudExpanded}
                onClick={() => setHudExpanded(open => !open)}
              >
                <span>{hudExpanded ? '收起' : previewIsland ? '导览 · 换景' : '导览'}</span>
                <ChevronDown className={`size-3 transition-transform ${hudExpanded ? 'rotate-180' : ''}`} aria-hidden="true" />
              </Button>
            </div>
          </div>

          {current!==root && sheet.zones.length>1 && <nav aria-label="地图分区" className="flex flex-wrap items-center gap-1 border-t border-sky-100/10 pt-1 text-xs tabular-nums">
            <Button variant="ghost" size="icon-sm" aria-label="上一分区" disabled={!zoneNumber} onPointerEnter={()=>hintZone(zoneNumber-1)} onFocus={()=>hintZone(zoneNumber-1)} onClick={()=>showZone(zoneNumber-1)}><ArrowLeft/></Button>
            <span aria-live="polite" className="text-sky-100">
              流域 {zoneNumber+1}/{sheet.zones.length}
              <span className="ml-2 text-sky-200/75">{zone.start+1}–{zone.end} / {sheet.total}</span>
            </span>
            <Button variant="ghost" size="icon-sm" aria-label="下一分区" disabled={zoneNumber+1===sheet.zones.length} onPointerEnter={()=>hintZone(zoneNumber+1)} onFocus={()=>hintZone(zoneNumber+1)} onClick={()=>showZone(zoneNumber+1)}><ArrowRight/></Button>
            {recommended!==undefined && recommended!==zoneNumber && <Button variant="ghost" size="sm" className="h-7 text-xs text-amber-200"
              onPointerEnter={()=>hintZone(recommended)} onFocus={()=>hintZone(recommended)} onClick={()=>showZone(recommended)}><Compass/>推荐分区 {recommended+1}</Button>}
          </nav>}
          {plan && destination && (!nextId || recommended!==zoneNumber) &&
            <Button size="sm" variant="ghost" className="justify-start gap-2 text-xs text-amber-100"
              onClick={()=>visitDestination(destination)}>
              <Compass/>下一站 {route.number.get(destination)}<ArrowRight/>
              <span className="truncate">{entries.get(destination)?.node.title}</span>
            </Button>}
          {arrived && <div className="flex min-w-0 items-center gap-2 border-t border-sky-200/15 pt-2 text-xs text-sky-100">
            <span role="status" className="min-w-0 flex-1 truncate">已定位 · {arrived.node.title}</span>
            <Button size="sm" className="h-7 bg-sky-200 text-xs text-sky-950 hover:bg-sky-100 hover:!text-sky-950"
              onClick={()=>onOpenNode(arrived.node,arrived.region)}>打开微课</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={()=>setArrival(undefined)}>收起定位</Button>
          </div>}
          {notice && <p role="status" className="max-w-xs text-xs text-amber-200">{notice}</p>}
          {hudExpanded && (
            <div className="space-y-2 border-t border-sky-200/12 pt-2">
              <div className="grid grid-cols-2 gap-x-3 gap-y-1" aria-label="地图探索进度">
                <ExplorationProgress key={current.id} explored={metrics.explored} total={metrics.total} percent={metrics.percent}
                  startPercent={startPercent} feedbackId={activeFeedback?.id} />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-1 text-xs text-emerald-100">
                    <span>已掌握</span><span className="font-medium tabular-nums">{metrics.mastered}/{metrics.total} · {metrics.masteredPercent}%</span>
                  </div>
                  <Progress value={metrics.masteredPercent} aria-label="已掌握"
                    className="h-1 bg-emerald-950 [&_[data-slot=progress-indicator]]:bg-emerald-400" />
                </div>
              </div>
              {project.hierarchy_version === 2 && <Collapsible key={current.id} className="text-xs text-sky-100">
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" size="sm">本层目录 · {scope.ids.length} 项<ChevronDown /></Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="max-h-48 overflow-y-auto" aria-label="本层学习目录">
                  {scope.ids.map(id => {
                    const entry = entries.get(id)!
                    return <Button key={id} variant="ghost" size="sm"
                      className="flex h-auto w-full justify-start whitespace-normal text-left text-xs"
                      onClick={() => index.paths.has(id) ? goTo(id) : onOpenNode(entry.node, entry.region)}>
                      <span className="text-sky-200/70">{entry.region.title}</span>{entry.node.title}
                    </Button>
                  })}
                </CollapsibleContent>
              </Collapsible>}
              {island && current.children.length>0 && <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button size="sm" variant="ghost">入口造型 · 本次预览<ChevronDown /></Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-2">
                  {zone.children.map(child=>{
                    const key=JSON.stringify([project.id,child.id])
                    const selected=gatePlan.get(child.id)
                    return <div key={child.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span>{child.title}</span>
                        {gateOverrides[key] && <Button size="sm" variant="link" className="h-6 text-xs text-sky-200"
                          onClick={()=>setGateOverrides(prev=>{
                            const next={...prev}
                            delete next[key]
                            return next
                          })}>还原入口</Button>}
                      </div>
                      <div className="grid grid-cols-3 gap-1" role="group" aria-label={child.title+'入口'}>
                        {(Object.keys(portals) as Portal[]).map(id=>
                          <Button key={id} size="sm" variant="outline" aria-pressed={selected===id}
                            className="h-7 px-1 text-xs aria-pressed:border-sky-300 aria-pressed:bg-sky-800"
                            onClick={()=>setGateOverrides(prev=>({...prev,[key]:id}))}>{portals[id]}</Button>)}
                      </div>
                    </div>
                  })}
                </CollapsibleContent>
              </Collapsible>}
              {realm && <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-sky-100">
                  <span>{realm==='region'?'地区':'秘境'}主题 · 仅本次预览</span>
                  {themeOverrides[themeKey] && <Button size="sm" variant="link" className="h-6 text-xs text-sky-200"
                    onClick={()=>setThemeOverrides(previous=>{
                      const next={...previous}
                      delete next[themeKey]
                      return next
                    })}>还原</Button>}
                </div>
                <div className="flex flex-wrap gap-1">
                  {Object.entries(themes[realm]).map(([id,label])=><Button key={id} size="sm"
                    className="h-7 px-2 text-xs" variant={theme===id?'secondary':'ghost'}
                    aria-pressed={theme===id} onClick={()=>setThemeOverrides(prev=>({...prev,[themeKey]:id}))}>
                    {theme===id && <Check className="size-3" />}{label}
                  </Button>)}
                </div>
              </div>}
              {previewIsland && <div className="space-y-1">
                <div className="space-y-1.5 border-b border-sky-200/15 pb-2 text-xs text-sky-100">
                  <div className="flex items-center justify-between">
                    <span>世界种子</span>
                    <Button size="sm" variant="link" className="h-6 px-1 text-xs text-sky-200"
                      onClick={()=>remix('')}>还原课程</Button>
                  </div>
                  <div className="flex items-center gap-1">
                    <Input aria-label="世界种子" maxLength={48} placeholder="输入种子" value={draft}
                      className="h-8 min-w-0 flex-1 text-xs" onChange={e=>setDraft(e.target.value)}
                      onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing && draft.trim()) remix(draft)}} />
                    <Button size="sm" variant="outline" className="h-8 px-2 text-xs"
                      disabled={!draft.trim()} onClick={()=>remix(draft)}>复现</Button>
                    <Button size="sm" className="h-8 px-2 text-xs"
                      onClick={()=>remix(crypto.getRandomValues(new Uint32Array(1))[0].toString(36))}>随机世界</Button>
                  </div>
                  {automatic && <div className="max-w-64 break-all text-[11px] text-sky-200/80" data-edition={code?edition:savedEdition}>
                     {code ? '当前种子 · '+code+' · 已写入链接' : '课程配方 · 随课程保存'}
                    {missing.size>0 && <div>部分模型不可用，已重新搭配</div>}
                    {recipe?.audit.filter(a=>a.id===previewIsland.id && a.reasons.length>0)
                      .map(a=><div key={a.id}>{a.reasons.join(' · ')}</div>)}
                  </div>}
                </div>
                {!island && <div className="grid grid-cols-2 gap-1" role="group" aria-label="选择预览大陆">
                  {root.children.map(map => livingIslands.has(map.id) &&
                    <Button key={map.id} size="sm" variant="outline" title={map.title}
                      aria-pressed={previewIsland.id === map.id}
                      className="h-8 min-w-0 justify-start px-2 text-xs aria-pressed:border-sky-300 aria-pressed:bg-sky-900"
                      onClick={() => setPreviewId(map.id)}>
                      {previewIsland.id === map.id && <Check aria-hidden="true" className="size-3 text-sky-200" />}
                      <span className="truncate">{map.title}</span>
                    </Button>)}
                </div>}
                <div className="flex h-6 items-center justify-between text-xs text-sky-100">
                  <span>地貌 · {terrainLabels[previewIsland.relief ?? previewIsland.climate]}</span>
                  {localTerrain[previewIsland.id] && <Button size="sm" variant="link" className="h-6 text-xs text-sky-200"
                    onClick={() => setLocalTerrain(previous => {
                      const copy = {...previous}
                      delete copy[previewIsland.id]
                      return copy
                    })}>还原</Button>}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {Object.entries(terrainLabels).map(([key,name]) =>
                    <Button size="sm" key={key} variant="outline" className="h-7 gap-0.5 px-0 text-xs aria-pressed:border-sky-300 aria-pressed:bg-sky-800"
                      disabled={automatic && missing.has(key)}
                      aria-pressed={key === (previewIsland.relief ?? previewIsland.climate)}
                      onClick={() => setLocalTerrain(previous => ({...previous,[previewIsland.id]:key}))}>
                      {key === (previewIsland.relief ?? previewIsland.climate) && <Check aria-hidden="true" className="size-3 text-sky-200" />}
                      {name}
                    </Button>)}
                </div>
                <div className="flex h-6 items-center justify-between text-xs text-sky-100">
                  <span>生态 · {previewIsland.habitat ? habitats[previewIsland.habitat] : '原生'}</span>
                  {localHabitat[previewIsland.id] && <Button variant="link" size="sm" className="h-6 text-xs text-sky-200"
                    onClick={() => setLocalHabitat(previous => {
                      const copy = {...previous}
                      delete copy[previewIsland.id]
                      return copy
                    })}>还原生态</Button>}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(Object.keys(habitats) as Habitat[]).map(key =>
                    <Button size="sm" key={key} variant="outline" className="h-7 gap-0.5 px-0 text-xs aria-pressed:border-sky-300 aria-pressed:bg-sky-800"
                      aria-pressed={key === previewIsland.habitat}
                      onClick={() => setLocalHabitat(previous => ({...previous,[previewIsland.id]:key}))}>
                      {key === previewIsland.habitat && <Check aria-hidden="true" className="size-3 text-sky-200" />}
                      {habitats[key]}
                    </Button>)}
                </div>
                <details className="text-xs text-sky-100">
                  <summary className="cursor-pointer py-1">局部搭配 · 岩腹 / 植被 / 景观 / 天空</summary>
                  {(['wall','flora','vista','air'] as const).map(slot =>
                    <label key={slot} className="flex items-center justify-between gap-2 py-1">
                      {{wall:'岩腹',flora:'植被',vista:'景观',air:'天空'}[slot]}
                      <select className="rounded border border-sky-200/20 bg-slate-900 p-1"
                        value={previewIsland[slot] ?? ''}
                        onChange={event => {
                          const raw = event.target.value
                          const id = previewIsland.id
                          setLayers(prev => ({...prev,[id]:{...prev[id],
                            [slot]: raw || undefined}}))
                        }}>
                        <option value="">{slot === 'wall' ? '原生岩腹' : '跟随生态'}</option>
                        {Object.entries(slot === 'wall' ? walls : slot === 'vista' ? vistas : habitats).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    </label>)}
                </details>
                <div className="grid grid-cols-2 gap-1" role="group" aria-label="大陆地标">
                    <Button variant="outline" size="sm" className="col-span-2 h-7 px-0 text-xs"
                      aria-pressed={!previewIsland.wonder}
                      onClick={() => setLocalWonder(prev => ({...prev,[previewIsland.id]:null}))}>
                      原有地标
                    </Button>
                    {(Object.keys(wonders) as Wonder[]).map(id =>
                      <Button key={id} variant="outline" size="sm" className="h-7 gap-0.5 px-0 text-xs aria-pressed:bg-sky-800"
                        disabled={automatic && (missing.has(id) || clearance(previewIsland.relief??previewIsland.climate,id,previewIsland)<.58)}
                        aria-pressed={previewIsland.wonder === id}
                        onClick={() => setLocalWonder(prev => ({...prev,[previewIsland.id]:id}))}>
                        {previewIsland.wonder === id && <Check className="size-3" />}
                        {wonders[id]}
                      </Button>)}
                </div>
                <p className="text-[11px] text-slate-400">手动微调仅本次有效，切换种子或刷新后还原</p>
              </div>}
              {metrics.weakCount > 0 && <WeakBadge count={metrics.weakCount} />}
              {current.route && <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-300">
                <Compass className="mt-0.5 size-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                <span className="line-clamp-2 wrap-anywhere" title={current.route}>{current.route}</span>
              </p>}
              {overviewOnHud.size > 0 && (
                <div className="flex flex-wrap gap-2" aria-label="本层导览">
                  {[...overviewOnHud].map(id => {
                    const { node, region } = entries.get(id)!
                    return <Button key={id} size="sm" variant="outline" className="h-auto max-w-full flex-wrap py-1"
                      title={node.title} onClick={() => onOpenNode(node, region)}>
                      {overviewOnHud.size > 1 ? node.title : guideLabel(node)}
                      <span className="text-xs text-slate-300">{studyLabel(project.progress[id])}</span>
                      <WeakBadge count={weakCounts.get(id) ?? 0} />
                    </Button>
                  })}
                </div>
              )}
              {current === root && index.unassigned.length > 0 && (
                <Collapsible className="rounded-lg border border-amber-200/20 bg-amber-950/10">
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-7 w-full justify-start gap-1.5 text-xs text-amber-100">
                      <MapPin aria-hidden="true" className="size-3.5" />待编入地图的知识点
                      <span className="text-amber-200/70 tabular-nums">{index.unassigned.length}</span>
                      <ChevronDown className="ml-auto size-3.5" aria-hidden="true" />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="space-y-1 p-1" aria-label="待编入地图的知识点">
                    <p className="px-2 text-[11px] leading-relaxed text-amber-100/75">
                      这些知识点已从课件提取，但当前地图没有安全的空间归属。先从这里学习，不用等待地图重建。
                    </p>
                    {index.unassigned.map(id => {
                      const entry = entries.get(id)
                      if (!entry) return null
                      return <Button key={id} variant="ghost" size="sm"
                        className="flex h-auto w-full justify-start whitespace-normal text-left text-xs text-amber-50"
                        onClick={() => onOpenNode(entry.node, entry.region)}>
                        <span className="min-w-0 flex-1 wrap-anywhere">{entry.node.title}</span>
                        <WeakBadge count={weakCounts.get(id) ?? 0} />
                      </Button>
                    })}
                  </CollapsibleContent>
                </Collapsible>
              )}
              {chapter && <ChapterPreparation key={`${current.id}:${chapter.id}`} projectId={project.id}
                chapterId={chapter.id} needsLessons={chapter.nodes.some(node => !node.lesson
                  || node.lesson.status === 'partial' || node.lesson.status === 'failed')} />}
              {relatedLinks.length > 0 && (
                <Collapsible key={current.id} className="terra-routes rounded-lg border">
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-7 w-full justify-start gap-1.5 text-xs">
                      <Route aria-hidden="true" />星际航线
                      <span className="text-slate-300 tabular-nums">{relatedLinks.length}</span>
                      <ChevronDown className="terra-route-chevron ml-auto" aria-hidden="true" />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="max-h-36 space-y-1 overflow-y-auto overscroll-contain p-1">
                    {relatedLinks.map(link => (
                      <div key={`${link.source}->${link.target}`} className="terra-route-row space-y-1 rounded-md border px-2 py-1.5 text-xs">
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2">
                          {([link.source, link.target] as const).map((id, side) => {
                            const entry = entries.get(id)
                            const title = side === 0 ? link.source_title : link.target_title
                            const scopeTitle = side === 0 ? link.source_scope : link.target_scope
                            return <Fragment key={id}>
                              {side === 1 && <ArrowRight className="size-3 shrink-0 text-sky-300" aria-label="指向" />}
                              <div className="min-w-0">
                                <p className="truncate text-slate-400" title={scopeTitle}>{scopeTitle}</p>
                                {entry ? <Button variant="link" size="sm" className="h-auto max-w-full p-0 text-start text-xs text-sky-200 whitespace-normal wrap-anywhere"
                                  onClick={() => index.paths.has(id) ? goTo(id) : onOpenNode(entry.node, entry.region)}>{title}</Button> : <span>{title}</span>}
                              </div>
                            </Fragment>
                          })}
                        </div>
                        <p className="flex flex-wrap items-baseline gap-1 text-slate-300 wrap-anywhere">
                          <Badge variant="outline" className="border-sky-300/25 text-[10px] text-sky-100">
                            {route.prerequisites.get(link.target)?.has(link.source) ? '先修' :
                              plan?.parallel[link.source]?.includes(link.target) ? '并列' : '关联'}
                          </Badge>
                          {link.label}
                        </p>
                      </div>
                    ))}
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>
          )}
          <div role="status" aria-atomic="true" className={completed.length ? 'text-sm font-medium text-emerald-200' : 'sr-only'}>
            {completed.map(item => `${item.title}${item.verb}`).join('、')}
            {metrics.percent > startPercent && ` · 本图探索度 +${metrics.percent - startPercent} 个百分点`}
          </div>
        </Card>
      </div>
    </div>
  )
}

function ArchipelagoNav({ zones, active, recommended, visit, hint }: {
  zones: { children: ExplorationMap[]; leaves: string[] }[]
  active: number
  recommended?: number
  visit: (index: number) => void
  hint: (index: number) => void
}) {
  const rail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = rail.current
    const button = list?.children[active] as HTMLElement | undefined
    if (list && button) list.scrollLeft = button.offsetLeft - (list.clientWidth - button.offsetWidth) / 2
  }, [active, zones])
  return (
    <nav aria-label="群岛航线"
      className="relative z-[8] mx-2 mt-1.5 min-w-0 shrink-0 lg:absolute lg:top-4 lg:right-4 lg:m-0 lg:w-[min(52vw,39rem)]">
      <Card className="terra-glass dark flex-row items-center gap-1 rounded-2xl p-1 text-sky-50">
        <Button size="icon-sm" variant="ghost" aria-label="上一分区" disabled={!active}
          onPointerEnter={() => hint(active-1)} onFocus={() => hint(active-1)} onClick={() => visit(active-1)}
          className="rounded-full text-sky-100 enabled:hover:bg-sky-200/15"><ArrowLeft /></Button>
        <div ref={rail} className="terra-breadcrumb relative flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {zones.map(({children, leaves}, i) => {
            const current = active === i
            const label = children.length ? '群岛' : '直属星晶'
            const names = children.map(m => m.title).join(' · ') || leaves.length+' 个知识点'
            return (
              <Button key={i} variant="ghost" aria-current={current ? 'location' : undefined}
                title={names} onPointerEnter={() => !current && hint(i)} onFocus={() => !current && hint(i)}
                onClick={() => visit(i)} aria-label={label+' '+(i+1)+'，'+names}
                className="h-auto min-h-14 min-w-0 basis-[calc(50%-0.125rem)] flex-col items-start gap-0.5 rounded-xl border border-sky-200/15 bg-sky-950/60 px-2 py-1.5 text-left text-sky-50 hover:border-sky-100/60 hover:bg-sky-800/60 hover:text-white aria-[current=location]:border-cyan-200/70 aria-[current=location]:bg-cyan-800/60 focus-visible:ring-inset sm:px-3">
                <span className="flex w-full items-center gap-1.5 text-xs font-semibold tracking-wide sm:text-sm">
                  {current ? <MapPin className="size-3.5 text-cyan-200" /> : <Navigation className="size-3.5 text-amber-200" />}
                  {label} {i+1}
                  <span className={current ? 'ml-auto text-[11px] text-cyan-100' : 'ml-auto text-[11px] text-amber-100'}>
                    {current ? '当前' : recommended===i ? '推荐前往' : '前往'}
                  </span>
                </span>
                <span className="line-clamp-2 w-full text-[11px] leading-4 whitespace-normal text-sky-50/90 sm:text-xs">
                  {children.length ? children.map((m, j) => <Fragment key={m.id}>
                    {j > 0 && ' · '}<span className="inline-block max-w-full truncate align-bottom">{m.title}</span>
                  </Fragment>) : names}
                </span>
              </Button>
            )
          })}
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="下一分区" disabled={active===zones.length-1}
          onPointerEnter={() => hint(active+1)} onFocus={() => hint(active+1)} onClick={() => visit(active+1)}
          className="rounded-full text-sky-100 enabled:hover:bg-sky-200/15"><ArrowRight /></Button>
        <span className="sr-only" aria-live="polite">当前第 {active+1} 组，共 {zones.length} 组</span>
      </Card>
    </nav>
  )
}

function ExplorationProgress({ explored, total, percent, startPercent, feedbackId }: {
  explored: number; total: number; percent: number; startPercent: number; feedbackId?: number
}) {
  const [animation, setAnimation] = useState<{ id: number; value: number } | null>(null)
  const shouldAnimate = feedbackId !== undefined && startPercent < percent
  const displayed = shouldAnimate ? (animation?.id === feedbackId ? animation.value : startPercent) : percent

  useEffect(() => {
    if (feedbackId === undefined || startPercent >= percent) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setAnimation({ id: feedbackId, value: percent })
      return
    }
    const id = feedbackId
    const started = performance.now()
    let frame: number
    function advance(now: number) {
      const fraction = Math.min(1, Math.max(0, (now - started) / 670))
      const eased = 1 - (1 - fraction) ** 3
      setAnimation({ id, value: Math.round(startPercent + (percent - startPercent) * eased) })
      if (fraction < 1) frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [feedbackId, startPercent, percent])

  return <div className="space-y-1">
    <div className="flex flex-wrap items-baseline justify-between gap-x-1 text-xs text-sky-100">
      <span>已探索</span><span className="font-medium tabular-nums">{explored}/{total} · {displayed}%</span>
    </div>
    <Progress aria-label="已探索" value={displayed} aria-valuenow={percent} aria-valuetext={`${percent}%`}
      className="h-1 bg-sky-950 [&_[data-slot=progress-indicator]]:bg-sky-400 [&_[data-slot=progress-indicator]]:transition-none" />
  </div>
}
