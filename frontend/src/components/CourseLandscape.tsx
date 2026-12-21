import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, Circle, CircleCheck,
  Compass, EyeOff, Eye, LocateFixed, MapPin, Minus, PanelLeft, Pin, PinOff, Plus, Scan, Search, X,
  GitBranch, BookOpenText, Workflow, Sigma, Scale, GraduationCap, CircleDot, CheckCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Journey } from './Journey'
import { ChapterPreparation, CrossChapterLinks, WeakBadge, useMapFeedback } from './AtlasLearning'
import { GlassChoices } from './GlassSegments'
import { teachingCrystal, states } from '@/lib/crystal-kind'
import { Input } from '@/components/ui/input'
import { useTheme } from './ThemeProvider'
import { UnmappedSources } from './AppSidebar'
import type { KnowledgeNode, Project, Region } from '@/lib/api'
import { identity, learnerScope } from '@/lib/identity'
import { progressFor, routeSearch, matchRoute, type CourseSection, type routeSteps } from '@/lib/study-route'
import { chapterForArea, routeNeighbors, type CourseWorld } from '@/lib/course-world'
import { buildGeography, surveyKey, readSurvey, snapshot, geographyKey, lessonClusters, zoomLayer, type Surface } from '@/lib/course-geography'
import { terrainFor, expand, world, type LandscapeRenderer } from '../../prototypes/V4.7-实验交互/src/world'
import { GlassCard } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-card'
import { warmGlassEngine } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/engine'
import { GlassLayer } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-layer'

// The upstream GlassInput optical preset and separating droplet. Keep the
// course index and Shadcn input, including IME, search filters and fallback.
const searchOptics = {
  outlineColor: '#000000', outlineAlpha: .13, outlineWidth: .85,
  inner: .25, reflection: .25, caustic: .25, rim: .75, mirror: .25,
  saturation: 2, shadow: 1.74, shadowSoftness: 4.17, shadowOffset: 1.82, shadowFlush: true,
}

function DirectorySearch({ query, setQuery }: { query: string; setQuery: (query: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  function clear() {
    setQuery('')
    input.current?.focus({ preventScroll: true })
  }
  return <div data-glass-host="" className="directory-search mx-3 flex h-10 shrink-0 items-center gap-2 rounded-full border border-current/10 bg-background/75 px-3">
    <GlassLayer tint={.74} blur={3.5} swell={false} optics={searchOptics} droplet={query ? 'apart' : 'merged'} />
    <Search className="pointer-events-none size-4 shrink-0 opacity-70" />
    <Input ref={input} value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索知识点"
      onKeyDown={e => {
        if (e.key === 'Escape' && query && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          clear()
        }
      }}
      placeholder="搜索章节、知识点" className="h-full min-w-0 flex-1 border-0 bg-transparent px-0 text-inherit shadow-none placeholder:text-current/65 focus-visible:ring-0 dark:bg-transparent" />
    <Button data-glass-drop="" aria-label="清空搜索" aria-hidden={!query || undefined} tabIndex={query ? 0 : -1}
      variant="ghost" size="icon" onClick={clear} type="button"
      className="absolute -right-px top-1/2 size-10 -translate-y-1/2 rounded-full hover:bg-transparent dark:hover:bg-transparent">
      <X className="size-3.5" />
    </Button>
  </div>
}

const desktop = '(min-width: 960px)'

type ScanView = { layer: ReturnType<typeof zoomLayer>; x: number; y: number }
type Stop = { group: number | null; areaId?: string; selected: string | null; scan?: ScanView; camera: object; rail: boolean }

const kinds = {
  K01: [GitBranch,'结构'], K02: [BookOpenText,'概念'], K03: [Workflow,'过程'],
  K04: [Sigma,'推导'], K05: [Scale,'辨析'], K06: [GraduationCap,'迁移'],
} as const

type Props = {
  weakCounts: Map<string,number>
  project: Project
  course: CourseWorld
  route: ReturnType<typeof routeSteps>
  initialNodeId?: string
  onLocate: (id?: string) => void
  activeNodeId: string | null
  paused: boolean
  onOpenNode: (node: KnowledgeNode, region: Region) => void
  onSource: (materialId: string, page: number) => void
}

function lessonState(n: KnowledgeNode) {
  if (n.lesson?.status === 'failed') return '待重试'
  if (n.lesson?.status === 'partial' || n.lesson?.publication_issue) return '待补全'
  return n.lesson || n.blocks.length ? '可阅读' : '待生成'
}

export default function CourseLandscape(props:Props) {
  const {project,course}=props
  // A structural change can require new mesh buffers. Progress/lesson
  // polling must leave both the canvas and the running camera alone.
  const seed=project.atlas_world?.seed ?? project.id
  return <LandscapeScene key={JSON.stringify([project.id,project.created_at,seed,course.order.length])} {...props}/>
}

function LandscapeScene({ project, course, route, weakCounts, initialNodeId, onLocate, paused, activeNodeId, onOpenNode, onSource }: Props) {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<LandscapeRenderer | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [wide, setWide] = useState(() => matchMedia(desktop).matches)
  const [directory, setDirectory] = useState(wide)
  const [scenic, setScenic] = useState(false)
  const sceneryButton = useRef<HTMLButtonElement>(null)
  const resumeButton = useRef<HTMLButtonElement>(null)
  function leaveScenery() {
    setScenic(false)
    requestAnimationFrame(() => sceneryButton.current?.focus({preventScroll:true}))
  }
  useEffect(() => {
    if (!scenic) return
    resumeButton.current?.focus({preventScroll:true})
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) leaveScenery()
    }
    window.addEventListener('keydown',escape)
    return () => window.removeEventListener('keydown',escape)
  }, [scenic])
  const [pinned, setPinned] = useState(false)
  const gesture = useRef<{id:number; x:number; y:number} | null>(null)
  const directoryRoot = useRef<HTMLDivElement>(null)
  const showIndex = useRef<HTMLButtonElement>(null)
  // Keep the camera's optical centre fixed throughout a drag, even if the
  // directory tucks away. Reframe only on an explicit navigation command.
  const keepRail = useRef(false)
  function foldForTravel() {
    if (!directory || (wide && pinned) || unavailable) return
    keepRail.current = wide
    gesture.current = null
    setDirectory(false)
  }
  function toggleDirectory(open: boolean) {
    keepRail.current = false
    if (!open) setPinned(false)
    setDirectory(open)
    requestAnimationFrame(() => {
      if (open) directoryRoot.current?.querySelector('input')?.focus({ preventScroll:true })
      else showIndex.current?.focus({ preventScroll:true })
    })
  }
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [hover, setHover] = useState<string>()
  const feedback = useMapFeedback(project,paused)
  const [group, setGroup] = useState<number | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const recentKey = 'knowterra:recent:' + JSON.stringify([identity().mode, learnerScope(), project.id, project.created_at])
  const [recent, setRecent] = useState(() => {
    try { return localStorage.getItem(recentKey) } catch { return null }
  })
  // Score changes and job counters must never remount the world or reset the camera.
  const { sections, references, byId, order } = course
  const [{terrain,storageKey}] = useState(() => {
    const profile=terrainFor(project,new URLSearchParams(location.search).get('landform'),order.length)
    const key=surveyKey(project,profile.kind)
    return {terrain:expand(profile,readSurvey(key)),storageKey:key}
  })
  const [height, setHeight] = useState<Surface>()
  const [areaId, setAreaId] = useState<string>()
  const [scan, setScan] = useState<ScanView>()
  const lastScan = useRef<ScanView>(undefined)
  const span = useRef(54)
  const history = useRef<Stop[]>([])
  const layoutKey = useMemo(() => geographyKey(project, course), [course, project.cross_links])
  const geography = useMemo(() => buildGeography(project, course, height, height ? readSurvey(storageKey) : undefined), [layoutKey, height, storageKey])
  useLayoutEffect(()=>{
    if(!height || !order.length)return
    try {
      const raw=JSON.stringify(snapshot(project,course,geography,terrain))
      if(localStorage.getItem(storageKey)!==raw)localStorage.setItem(storageKey,raw)
    } catch { /* An unavailable cache never blocks reading or navigation. */ }
  },[geography,height,storageKey,terrain])
  const done = (id: string) => project.progress[id]?.explored || project.progress[id]?.mastered
  const next = route.pending[0]
  // Only completed prerequisites cast a path. An unvisited successor keeps
  // its own fog and never inherits an exploration or mastery award.
  useLayoutEffect(() => {
    if (!height || !renderer.current) return
    const stops: number[][] = [], trails: number[][] = []
    for (const [id, { pos: [x,y] }] of geography.lessons) {
      const state = project.progress[id]
      stops.push([x,y,state?.mastered ? 2 : state?.explored ? 1 : 0])
      if (!done(id) && id !== next) continue
      for (const source of route.prerequisites.get(id) ?? []) {
        const origin = geography.lessons.get(source)?.pos
        if (!origin || !done(source)) continue
        // Leave the final approach in mist until the lesson is actually explored.
        const fraction = id === next ? .79 : 1
        trails.push([origin[0],origin[1],origin[0]+fraction*(x-origin[0]),
          origin[1]+fraction*(y-origin[1]),id === next ? 1 : 0])
      }
    }
    renderer.current.setExploration(stops,trails)
  }, [height, geography, project.progress, route.prerequisites, next])
  const resume = recent && byId.has(recent) && !done(recent) ? recent : undefined
  const destination = selected || resume || next
  const chapter = group === null ? undefined : sections[group]
  const area = (areaId && course.areas.get(areaId)) || chapter
  const parents = area?.path.slice(1,-1).flatMap(m => course.areas.get('map:'+m.id) ?? []) ?? []
  const prepare = useMemo(() => chapterForArea(project, course, area), [course,area,project.format])
  const scope = area?.ids ?? order
  const metrics = progressFor(scope,project.progress,weakCounts)
  const links = useMemo(() => {
    const inside = new Set(scope)
    return (project.cross_links ?? []).filter(e => byId.has(e.source) && byId.has(e.target) &&
      (inside.has(e.source) || inside.has(e.target)))
  }, [project.cross_links,scope,byId])
  const families = useMemo(() => new Map([...byId].map(([id,entry]) =>
    [id,kinds[teachingCrystal(entry.node)]] as const)), [byId])
  const depthBar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const bar = depthBar.current
    if (bar) bar.scrollLeft = bar.scrollWidth
    setHover(undefined)
  }, [area, selected, scan, paused])
  // Update React only across a scale boundary or one pan cell. Right-drag
  // continues to project labels in the renderer without a React frame loop.
  function navigate(distance: number, x: number, y: number, zoom: boolean) {
    const last = lastScan.current
    if (!last && !zoom) return
    const layer = zoom ? zoomLayer(distance,span.current) : last!.layer
    if (last?.layer === layer && Math.hypot(last.x-x,last.y-y)<8) return
    lastScan.current = {layer,x,y}
    setScan(lastScan.current)
    if (layer === 'chapters') {
      setGroup(null)
      setAreaId(undefined)
      setSelected(null)
      onLocate(undefined)
    }
  }
  function scanning(view?: ScanView) {
    lastScan.current = view
    setScan(view)
  }

  useLayoutEffect(() => {
    const element = canvas.current!
    const width = matchMedia(desktop)
    function resize() {
      keepRail.current = false
      setPinned(false)
      setWide(width.matches)
      setDirectory(width.matches)
    }
    function fallback() {
      renderer.current?.dispose()
      renderer.current = null
      setUnavailable(true)
      setScenic(false)
      setDirectory(true)
    }
    width.addEventListener('change', resize)
    element.addEventListener('webglcontextlost', fallback)
    try {
      warmGlassEngine()
      renderer.current = world(element, document.documentElement.classList.contains('dark'), navigate, terrain)
      const sample = renderer.current.height
      setHeight(() => sample)
    } catch (error) {
      console.warn('无法启动三维地图，保留课程目录', error)
      fallback()
    }
    return () => {
      width.removeEventListener('change', resize)
      element.removeEventListener('webglcontextlost', fallback)
      renderer.current?.dispose()
      renderer.current = null
    }
  }, [])
  useLayoutEffect(() => {
    if (!height) return
    span.current = geography.bounds.span + (terrain.kind === 'basin' ? 0 : 10)
    history.current = []
    if (initialNodeId && byId.has(initialNodeId)) locate(initialNodeId, false)
    else overview()
    renderer.current?.refresh(wide && directory)
  }, [geography])
  useLayoutEffect(() => {
    renderer.current?.setNight(dark)
    canvas.current?.parentElement?.querySelectorAll('[data-glass-host]').forEach(el =>
      el.dispatchEvent(new Event('glass-measure')))
  }, [dark])
  useLayoutEffect(() => renderer.current?.setPaused(paused), [paused])
  useLayoutEffect(() => {
    renderer.current?.refresh(wide && (directory || keepRail.current))
  }, [wide, directory, group, sections, areaId, scan, selected, hover, next, scenic])

  function reframe() {
    if (!keepRail.current) return
    keepRail.current = false
    renderer.current?.refresh(false)
  }
  function focus(at: number[], close = false) {
    reframe()
    if (close && !wide && !unavailable) setDirectory(false)
    renderer.current?.focus(at.slice(0,3), at[3], close)
  }
  function remember() {
    const camera = renderer.current?.save()
    if (!camera) return
    const stack = history.current
    stack.push({ group, areaId, selected, scan, camera, rail: directory || keepRail.current })
    if (stack.length > 32) stack.shift()
  }
  function back() {
    const stop = history.current.pop()
    if (!stop) return overview()
    keepRail.current = wide && !directory && stop.rail
    renderer.current?.refresh(wide && (directory || keepRail.current))
    setGroup(stop.group)
    setAreaId(stop.areaId)
    setSelected(stop.selected)
    onLocate(stop.selected ?? undefined)
    scanning(stop.scan)
    renderer.current?.restore(stop.camera)
  }
  function enter(section: CourseSection, fromDirectory = false) {
    if (area !== section || selected || scan) remember()
    if (!fromDirectory && !wide) setDirectory(false)
    onLocate(undefined)
    setGroup(byId.get(section.ids[0])!.group)
    setAreaId(section.id)
    setSelected(null)
    scanning()
    const visible = contents(section, null)
    if (visible.length === 1) {
      const marker = visible[0]
      focus([...marker.pos, geography.regions.get(section.id)!.angle])
    } else if (visible.length) {
      reframe()
      const xs = visible.map(s=>s.pos[0]), ys = visible.map(s=>s.pos[1])
      const dx = Math.max(...xs)-Math.min(...xs), dy = Math.max(...ys)-Math.min(...ys)
      const span = Math.max(dx * (wide ? .99 : 1.18*innerHeight/innerWidth), dy * 1.04) + 20
      renderer.current?.frame([Math.min(...xs)+dx/2, Math.min(...ys)+dy*.47],span)
    }
  }
  function overview() {
    reframe()
    history.current = []
    scanning()
    onLocate(undefined)
    setAreaId(undefined)
    setGroup(null)
    setSelected(null)
    const [x,y] = geography.bounds.center
    const weight = terrain.radius ? 1 : .88
    renderer.current?.frame([x * weight, y * weight], span.current * Math.max(1, innerHeight / innerWidth))
  }
  function locate(id: string, keep = true) {
    const item = byId.get(id)
    if (!item) return false
    if (keep && (selected !== id || scan)) remember()
    setGroup(item.group)
    setAreaId(item.area.id)
    scanning()
    onLocate(id)
    setSelected(id)
    const landmark = geography.lessons.get(id)
    if (landmark) focus([...landmark.pos, landmark.angle], true)
    return true
  }
  function jump(id: string) {
    if (!byId.has(id)) return false
    setQuery('')
    setFilter('all')
    if (unavailable) { read(id); return true }
    return locate(id)
  }
  function read(id: string) {
    const item = byId.get(id)
    if (item) onOpenNode(item.node, item.region)
  }
  // Also follow the official reader's next lesson, the bag and tutor jumps.
  const lastRead = useRef<string | null>(null)
  useEffect(() => {
    if (activeNodeId && activeNodeId !== lastRead.current && byId.has(activeNodeId)) {
      if (activeNodeId !== selected) locate(activeNodeId)
      setRecent(activeNodeId)
      try { localStorage.setItem(recentKey, activeNodeId) } catch { /* use memory */ }
    }
    lastRead.current = activeNodeId
  }, [activeNodeId, selected, byId, recentKey])
  const result = sections.map(({ title, ids, id }, i) => ({
    title, id, i, total: ids.length, complete: ids.filter(done).length,
    ids: ids.filter(key => (filter === 'all' || (filter === 'read') === !!done(key))
      && (!query || routeSearch(course, key, query))),
  })).filter(item => item.ids.length)
  const searching = !!query || filter !== 'all'
  const sources = filter !== 'all' ? [] : references.filter(({node}) => matchRoute([], node.title, query))
  function pin(id: string) {
    const item = byId.get(id)!
    return { id, ids:[id], lesson: true, title: item.node.title, pos: geography.lessons.get(id)!.pos,
      onClick: () => read(id), current: id === selected, completed: !!done(id) }
  }
  function district(section: CourseSection) {
    const { id, title, ids } = section
    return { id, ids, lesson: false, title, pos: geography.regions.get(id)!.pos, onClick: () => enter(section),
      current: false, completed: ids.every(done) }
  }
  function contents(section: CourseSection, current = selected) {
    const clusters = lessonClusters(section.direct, section.map ? course.sheets.get(section.map.id)?.positions : undefined)
    const direct = clusters.length ? clusters.flatMap(ids => {
      if (ids.length === 1 || (current && ids.includes(current))) return ids.map(pin)
      const first = pin(ids[0])
      return [{ ...first, id: 'cluster:'+ids[0], ids, lesson:false, completed:ids.every(done),
        title: first.title + '等', onClick: () => locate(ids[0]) }]
    }) : section.direct.map(pin)
    return [...section.children.map(district), ...direct]
  }
  let markers = scan?.layer === 'lessons' ? order.map(pin)
    : scan?.layer === 'districts' ? sections.flatMap(s=>contents(s))
    : area ? contents(area) : sections.map(district)
  if (scan && markers.length > 28) {
    const dist = (m: typeof markers[number]) => m.current ? -1 : (m.pos[0]-scan.x)**2 + (m.pos[1]-scan.y)**2
    markers = markers.sort((a,b) => dist(a)-dist(b)).slice(0,28)
  }

  const focused = markers.find(m => m.id === hover)?.ids ?? (selected ? [selected] : [])
  const neighbors = routeNeighbors(course,project,focused)
  const adjacent = useMemo(() => selected ? routeNeighbors(course,project,[selected]) : new Map<string,Set<string>>(),
    [course,project.edges,project.cross_links,selected])
  const announcement = feedback && [...feedback.gains].flatMap(([id,gain]) =>
    byId.has(id) ? [byId.get(id)!.node.title + (gain.mastered ? ' · 已掌握' : ' · 已探索')] : []).join('、')

  // The existing shader samples in viewport coordinates. The header clips
  // the top 56px of this full-height scene without translating the texture.
  return <div data-atlas-root="" data-landform={terrain.kind} data-scenic={scenic || undefined}
    className="absolute inset-x-0 bottom-0 h-dvh overflow-hidden bg-muted" inert={paused}>
    <canvas ref={canvas} data-atlas-source="" aria-label="课程大陆"
      onPointerDown={e => { if (!scenic && directory && !pinned) gesture.current = {id:e.pointerId, x:e.clientX, y:e.clientY} }}
      onPointerMove={e => {
        const start = gesture.current
        if (start?.id === e.pointerId && Math.hypot(e.clientX-start.x,e.clientY-start.y) >= 12) foldForTravel()
      }}
      onLostPointerCapture={() => { gesture.current = null }}
      onWheel={e => { if (!scenic && Math.abs(e.deltaY) >= 4) foldForTravel() }}
      className="absolute inset-0 size-full touch-none" />
    <div data-map-obstacle="" className="pointer-events-none absolute inset-x-0 top-0 h-14" />
    {!scenic && !unavailable && markers.map(m => {
      const state = progressFor(m.ids,project.progress,weakCounts)
      const goal = !!next && m.ids.includes(next)
      const gain = m.ids.some(id => feedback?.gains.has(id))
      const near = m.ids.find(id => neighbors.has(id))
      const relation = near && [...neighbors.get(near)!].join(' / ')
      const [Icon,kind] = m.lesson ? families.get(m.id)! : [MapPin,'区域'] as const
      const detail = [kind,states[state.status],goal && '下一站',state.weakCount && '待巩固 '+state.weakCount,relation].filter(Boolean).join(' · ')
      // The fixed measuring box prevents icon/name changes feeding back
      // through ResizeObserver. Only the visible button receives pointers.
      const titleWidth = Array.from(m.title).reduce((n,ch)=>n+(ch.charCodeAt(0)>255?14:8),0)
      const width = 48+titleWidth+(!m.lesson?59:byId.get(m.id)?.guide?28:0)+(goal?38:0)+(state.weakCount?32:0)
      return <div key={(m.lesson ? 'point/' : 'area/') + m.id} data-selected={m.current || undefined}
        data-kind={m.lesson ? 'lesson' : 'area'} data-status={state.status} data-glass-skip="" data-pos={m.pos.join(',')}
        data-priority={hover===m.id?5:m.current?4:goal?3:relation?2:gain?1:0}
        style={{width: Math.min(width,244)}}
        className="group/pin pointer-events-none invisible absolute top-0 left-0 flex h-9 max-w-[64vw] items-center justify-center">
        {gain && <span key={feedback?.id} aria-hidden className="pointer-events-none absolute inset-y-0 w-full rounded-full ring-2 ring-teal-400 motion-safe:animate-ping motion-safe:[animation-iteration-count:2] group-data-[compact]/pin:w-9" />}
        <Button data-glass-host="" variant="ghost" data-lesson-id={m.lesson ? m.id : undefined} aria-label={m.title}
          aria-description={detail} title={m.title+' · '+detail} onClick={m.onClick}
          data-next={goal || undefined} data-relation={relation || undefined}
          onPointerEnter={() => setHover(m.id)} onPointerLeave={() => setHover(undefined)}
          onFocus={() => setHover(m.id)} onBlur={() => setHover(undefined)}
          className={`pointer-events-auto relative isolate h-9 w-[var(--label,100%)] gap-1.5 rounded-full border border-white/50 bg-white/80 text-neutral-900 shadow-md transition-colors has-[>svg]:px-2 dark:bg-neutral-900/70 dark:text-white group-data-[compact]/pin:w-9 group-data-[compact]/pin:has-[>svg]:px-0
            ${m.current || hover===m.id ? 'ring-2 ring-sky-500' : relation ? 'ring-2 ring-cyan-400' : goal ? 'ring-2 ring-blue-400/80' : ''}
            ${m.completed ? 'border-emerald-500/60' : ''}`}>
          <GlassLayer tint={dark ? .6 : .79} blur={2} />
          {state.status==='complete' ? <CheckCheck className="text-emerald-700 dark:text-emerald-300" />
            : m.completed ? <CircleCheck /> : m.current ? <BookOpen /> : <Icon />}
          <span className="flex min-w-0 items-center gap-1.5 group-data-[compact]/pin:hidden">
          <span className="truncate">{m.title}</span>
          {m.lesson && byId.get(m.id)?.guide && <span className="text-[10px]">导览</span>}
          {goal && <span className="text-[10px] text-blue-800 dark:text-blue-200">下一站</span>}
          {state.weakCount > 0 && <span aria-label={'待巩固 '+state.weakCount} title={'累计答错 '+state.weakCount+' 次，包含已订正记录'} className="rounded-full bg-amber-400/25 px-1.5 text-xs tabular-nums text-amber-950 dark:text-amber-100">{state.weakCount}</span>}
          {!m.lesson && <span className="flex items-center gap-0.5 text-xs tabular-nums">{m.ids.length} 节<ChevronRight /></span>}
          </span>
          {(goal || state.weakCount>0) && <span aria-hidden className={`absolute top-0 right-0 hidden size-2.5 rounded-full border border-white group-data-[compact]/pin:block ${state.weakCount?'bg-amber-500':'bg-sky-500'}`} />}
        </Button>
        {relation && hover && <span aria-hidden className="pointer-events-none absolute -top-2 rounded-full bg-cyan-950 px-1.5 text-[10px] text-white group-data-[compact]/pin:hidden">{relation}</span>}
      </div>
    })}
    {!scenic && announcement && <div key={feedback?.id} role="status" data-exploration-gain=""
      className="pointer-events-none absolute top-20 right-5 max-w-[60%] truncate rounded-full bg-emerald-950/90 px-4 py-2 text-sm text-white">{announcement}</div>}

    <div data-glass-skip="" hidden={scenic} className="absolute top-[4.5rem] left-4 z-10">
      <div ref={directoryRoot} id="atlas-index" hidden={!directory && !unavailable}
        onKeyDown={e => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && !unavailable && !e.defaultPrevented) toggleDirectory(false)
        }}>
        <GlassCard className="directory w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-3xl">
          <Card className={`gap-2 border-0 bg-transparent py-3 text-inherit shadow-none ${pinned || unavailable || !wide ? 'max-h-[calc(100dvh-11rem)]' : 'max-h-[min(62dvh,calc(100dvh-11rem))]'}`}>
            <div className="flex items-center justify-between gap-1 pl-4 pr-2">
              <span className="min-w-0 truncate text-sm font-semibold" title={project.title}>{project.title}</span>
              <span className="ml-auto shrink-0 text-xs tabular-nums">{order.filter(done).length} / {order.length}</span>
              {wide && !unavailable && <Button variant="ghost" size="icon-sm" aria-label="固定目录" aria-pressed={pinned}
                title={pinned ? '取消固定，移动地图时自动收起' : '固定目录，移动地图时保持展开'}
                className="rounded-full aria-pressed:bg-foreground/10" onClick={() => setPinned(!pinned)}>
                {pinned ? <PinOff /> : <Pin />}
              </Button>}
              {!unavailable && <Button variant="ghost" size="icon-sm" aria-label="收起目录" onClick={() => toggleDirectory(false)}><X /></Button>}
            </div>
            {unavailable && <span role="status" className="px-4 text-xs">三维地图不可用，仍可从目录阅读</span>}
            <div className="flex items-center justify-between px-4 text-xs tabular-nums" data-scope={area?.id ?? 'world'}
              title={(area?.title ?? project.title)+' · 含导览，共 '+metrics.total+' 个知识点'}>
              <span>{area ? '本区' : '全课'}探索 {metrics.explored}/{metrics.total}</span>
              <span>掌握 {metrics.mastered}/{metrics.total}</span>
              <WeakBadge count={metrics.weakCount} />
            </div>
            <DirectorySearch query={query} setQuery={setQuery} />
            <div className="mx-3 flex items-center justify-between">
              <GlassChoices size="sm" label="阅读筛选" value={filter} onChange={setFilter} className="directory-filter"
                options={[{ value: 'all', label: '全部' }, { value: 'unread', label: '未读' }, { value: 'read', label: '已读' }]} />
              <Journey course={course} index={course.index} entries={course.entries} route={route} project={project}
                weakCounts={weakCounts} goTo={jump} lightTrigger />
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-2" aria-label="课程目录">
              <div className="mx-1 space-y-1">
                {prepare && <ChapterPreparation key={prepare.id} projectId={project.id} chapterId={prepare.id}
                  needsLessons={prepare.nodes.some(node => !node.lesson || ['partial','failed'].includes(node.lesson.status ?? ''))} />}
                <CrossChapterLinks key={area?.id} relatedLinks={links} entries={byId} route={route} plan={project.study_route} goTo={jump} />
                {selected && adjacent.size > 0 && <div className="flex gap-1 overflow-x-auto" aria-label="相邻知识点">
                  {[...adjacent].map(([id,k]) => <Button variant="ghost" size="sm" key={id} className="h-7 max-w-48 shrink-0 rounded-full bg-black/5 text-xs"
                    title={byId.get(id)!.node.title} onClick={() => jump(id)}>
                    {[...k].join('/')}<span className="truncate">{byId.get(id)!.node.title}</span>
                  </Button>)}
                </div>}
              </div>
              {result.map(({title, id, i, ids, total, complete}) => <section key={id} className="py-1">
                <Button variant="ghost" size="sm" className="w-full justify-start rounded-lg font-semibold"
                  onClick={() => group === i && !searching ? overview() : enter(sections[i], true)}
                  title={title} aria-expanded={searching || group === i || unavailable}>
                  <span className="truncate">{title}</span>
                  <span className="ml-auto text-xs tabular-nums opacity-70">{complete}/{total}</span>
                  <ChevronRight className={group === i ? 'rotate-90' : ''} />
                </Button>
                {(searching || group === i || unavailable) && ids.map(key => {
                  const {node, path, guide, area: owner} = byId.get(key)!
                  const state = project.progress[key]
                  const assessment = state?.assessment
                  const trail = path.slice(2).map(m => m.title).filter(t => t !== node.title).join(' / ')
                  return <div key={key} className="flex items-center rounded-xl aria-current:bg-current/10"
                    aria-current={key === selected ? 'step' : undefined}>
                    <Button variant="ghost" data-course-node={key} data-owner={owner.id}
                      data-path={JSON.stringify(path.map(m => m.id))} data-step={route.number.get(key)} aria-label={node.title}
                      className="h-auto min-w-0 flex-1 justify-start gap-2 rounded-xl py-2 font-normal"
                      onClick={() => read(key)}>
                      {state?.mastered ? <CheckCheck /> : done(key) ? <Check /> : state ? <CircleDot /> : <Circle className="size-3 opacity-50" />}
                      <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
                        {trail && <span className="w-full truncate text-[11px] opacity-70">{trail}</span>}
                        <span className="whitespace-normal">{node.title}</span>
                        <span className="text-[11px] opacity-70">{guide ? '导览' : families.get(key)![1]} · {lessonState(node)}
                          {project.study_route?.conflicts.includes(key) ? ' · 顺序待核' : project.study_route?.parallel[key]?.length ? ' · 并列可选' : ''}
                          {state?.mastered ? ' · 已掌握' : state?.explored ? ' · 已探索' : state ? ' · 探索中' : ''}{key === next && ' · 下一站'}</span>
                        {state?.historical_mastered && !state.mastered && <span className="text-xs">曾掌握 · 当前版待复核</span>}
                        {assessment && assessment.attempted > 0 && <span className="text-xs whitespace-normal">
                          首答通过 {assessment.first_passes} 组{assessment.corrected>0 && ' · 订正 '+assessment.corrected+' 题'}
                          {assessment.has_transfer && assessment.transfer !== null && (assessment.transfer ? ' · 迁移通过' : ' · 迁移待巩固')}
                        </span>}
                        <WeakBadge count={weakCounts.get(key) ?? 0} />
                        {key === next && !project.study_route?.conflicts.includes(key) && project.study_route?.reasons[key] &&
                          <span className="text-xs whitespace-normal">{project.study_route.reasons[key]}</span>}
                      </span>
                    </Button>
                    {!unavailable && <Button variant="ghost" size="icon-sm" aria-label={'定位' + node.title}
                      onClick={() => locate(key)}><LocateFixed /></Button>}
                  </div>
                })}
              </section>)}
              {sources.map(({node}) => <section key={node.id} data-course-source={node.id} className="space-y-1 px-3 py-2 text-xs">
                <div>{node.teaching_role === 'review' ? '待核' : '参考'} · {node.title}</div>
                {node.teaching_reason && <div>{node.teaching_reason}</div>}
                {node.source_refs.map(ref => <Button key={ref.material_id + ':' + ref.page} variant="ghost" size="sm"
                  onClick={() => onSource(ref.material_id, ref.page)} className="h-auto max-w-full whitespace-normal break-all">
                    {project.materials.find(m => m.id === ref.material_id)?.filename} · 第 {ref.page} 页</Button>)}
              </section>)}
              {!searching && <UnmappedSources project={project} onOpenSource={onSource} />}
              {!result.length && !sources.length && <p className="p-3 text-sm">未找到知识点</p>}
            </div>
            {resume && resume !== next && <Button variant="ghost" size="sm" className="mx-3 shrink-0 rounded-full" onClick={() => read(resume)}>
              <BookOpen /><span className="truncate">继续学习 · {byId.get(resume)!.node.title}</span>
            </Button>}
            {next && <Button className="mx-3 shrink-0 rounded-full" onClick={() => read(next)}>
              <span className="truncate">下一站 · {byId.get(next)!.node.title}</span><ArrowRight />
            </Button>}
          </Card>
        </GlassCard>
      </div>
      {!directory && !unavailable && <GlassCard id="show" className="flex max-w-[calc(100vw-2rem)] items-center rounded-full p-1">
        <Button ref={showIndex} variant="ghost" aria-label="课程目录" aria-controls="atlas-index" aria-expanded={false}
          className="gap-2 rounded-full text-inherit" onClick={() => toggleDirectory(true)}>
          <PanelLeft />目录 <span className="text-xs tabular-nums opacity-80">{metrics.explored}/{metrics.total}</span>
        </Button>
        {destination && <Button variant="ghost" size="sm" className="min-w-0 shrink gap-1 rounded-full text-inherit"
          onClick={() => locate(destination)}
          title={'定位' + byId.get(destination)!.node.title}>
          <LocateFixed /><span className="truncate">{selected ? '当前' : resume ? '继续' : '下一站'}</span>
        </Button>}
      </GlassCard>}
    </div>
    {scenic && <GlassCard data-glass-skip="" className="absolute bottom-5 left-4 rounded-full">
      <Button ref={resumeButton} size="icon" variant="ghost" className="rounded-full" aria-label="恢复地图导航"
        title="恢复地图导航 (Esc)" onClick={leaveScenery}><Eye /></Button>
    </GlassCard>}
    {!scenic && !unavailable && <GlassCard data-map-obstacle="" data-glass-skip=""
      className="absolute bottom-5 left-4 flex max-w-[calc(100vw-2rem)] items-center gap-0.5 rounded-full p-1 max-sm:[&_button]:px-1">
      {history.current.length > 0 && <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={back} aria-label="返回上一视角"><ArrowLeft /></Button>}
      {area ? <Button variant="ghost" className="min-w-0 rounded-full" onClick={overview} aria-label="返回全图">
        <Compass /><span className="hidden sm:inline">全图</span>
      </Button> : <Button variant="ghost" size="icon" aria-label="回到全图" onClick={overview}><Compass /></Button>}
      {!directory && <Journey course={course} index={course.index} entries={course.entries} route={route} project={project}
        weakCounts={weakCounts} goTo={jump} lightTrigger />}
      {area && <div ref={depthBar} className="flex min-w-0 items-center overflow-x-auto" aria-label="地图层级">
        {parents.map(p => <Button key={p.id} variant="ghost" size="sm" title={p.title}
          className="max-w-36 shrink-0 rounded-full" onClick={() => enter(p)}><span className="truncate">{p.title}</span><ChevronRight /></Button>)}
        <span className="max-w-[26vw] shrink-0 truncate px-1 text-sm font-semibold sm:max-w-40" aria-current="location" title={area.title}>{area.title}</span>
      </div>}
      <Button variant="ghost" size="icon-sm" aria-label="拉远" onClick={() => renderer.current?.zoom(.8)}><Minus /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="拉近" onClick={() => renderer.current?.zoom(1.25)}><Plus /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="重置视角"
        onClick={() => area ? enter(area) : overview()}><Scan /></Button>
      <Button ref={sceneryButton} variant="ghost" size="icon-sm" className="rounded-full"
        aria-label="仅看风景" title="仅看风景" onClick={() => { setHover(undefined); setScenic(true) }}><EyeOff /></Button>
    </GlassCard>}
  </div>
}
