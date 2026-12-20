import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronRight, Circle, CircleCheck,
  Compass, LocateFixed, MapPin, Minus, PanelLeft, Plus, Scan, Search, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useTheme } from './ThemeProvider'
import { UnmappedSources } from './AppSidebar'
import type { KnowledgeNode, Project, Region } from '@/lib/api'
import { identity, learnerScope } from '@/lib/identity'
import { routeSearch, matchRoute, type CourseSection, type routeSteps } from '@/lib/study-route'
import type { CourseWorld } from '@/lib/course-world'
import { buildGeography, geographyKey, lessonClusters, zoomLayer, type Surface } from '@/lib/course-geography'
import { world, type LandscapeRenderer } from '../../prototypes/V4.7-实验交互/src/world'
import { GlassCard } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-card'
import { GlassLayer } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-layer'

const desktop = '(min-width: 960px)'

type ScanView = { layer: ReturnType<typeof zoomLayer>; x: number; y: number }
type Stop = { group: number | null; areaId?: string; selected: string | null; scan?: ScanView; camera: object }

type Props = {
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

export default function CourseLandscape({ project, course, route, initialNodeId, onLocate, paused, activeNodeId, onOpenNode, onSource }: Props) {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<LandscapeRenderer | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [wide, setWide] = useState(() => matchMedia(desktop).matches)
  const [directory, setDirectory] = useState(wide)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<number | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const recentKey = 'knowterra:recent:' + JSON.stringify([identity().mode, learnerScope(), project.id, project.created_at])
  const [recent, setRecent] = useState(() => {
    try { return localStorage.getItem(recentKey) } catch { return null }
  })
  // Score changes and job counters must never remount the world or reset the camera.
  const { sections, references, byId, order } = course
  const [height, setHeight] = useState<Surface>()
  const [areaId, setAreaId] = useState<string>()
  const [scan, setScan] = useState<ScanView>()
  const lastScan = useRef<ScanView>(undefined)
  const span = useRef(54)
  const history = useRef<Stop[]>([])
  const layoutKey = useMemo(() => geographyKey(project, course), [course, project.cross_links])
  const geography = useMemo(() => buildGeography(project, course, height), [layoutKey, height])
  const done = (id: string) => project.progress[id]?.explored || project.progress[id]?.mastered
  const next = route.pending[0]
  const resume = recent && byId.has(recent) && !done(recent) ? recent : next
  const chapter = group === null ? undefined : sections[group]
  const area = (areaId && course.areas.get(areaId)) || chapter
  const parents = area?.path.slice(1,-1).flatMap(m => course.areas.get('map:'+m.id) ?? []) ?? []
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
      setWide(width.matches)
      setDirectory(width.matches)
    }
    function fallback() {
      renderer.current?.dispose()
      renderer.current = null
      setUnavailable(true)
      setDirectory(true)
    }
    width.addEventListener('change', resize)
    element.addEventListener('webglcontextlost', fallback)
    try {
      renderer.current = world(element, document.documentElement.classList.contains('dark'), navigate)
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
    span.current = geography.bounds.span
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
    renderer.current?.refresh(wide && directory)
  }, [wide, directory, group, sections, areaId, scan, selected])

  function focus(at: number[], close = false) {
    if (close && !wide && !unavailable) setDirectory(false)
    renderer.current?.focus(at.slice(0,3), at[3], close)
  }
  function remember() {
    const camera = renderer.current?.save()
    if (!camera) return
    const stack = history.current
    stack.push({ group, areaId, selected, scan, camera })
    if (stack.length > 32) stack.shift()
  }
  function back() {
    const stop = history.current.pop()
    if (!stop) return overview()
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
    const landmark = geography.regions.get(section.id)
    if (landmark) focus([...landmark.pos, landmark.angle])
  }
  function overview() {
    history.current = []
    scanning()
    onLocate(undefined)
    setAreaId(undefined)
    setGroup(null)
    setSelected(null)
    renderer.current?.frame(geography.bounds.center, geography.bounds.span)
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
    ids: !query ? ids : ids.filter(key => routeSearch(course, key, query)),
  })).filter(item => item.ids.length)
  const sources = references.filter(({node}) => matchRoute([], node.title, query))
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
  function contents(section: CourseSection) {
    const clusters = lessonClusters(section.direct, section.map ? course.sheets.get(section.map.id)?.positions : undefined)
    const direct = clusters.length ? clusters.flatMap(ids => {
      if (ids.length === 1 || (selected && ids.includes(selected))) return ids.map(pin)
      const first = pin(ids[0])
      return [{ ...first, id: 'cluster:'+ids[0], ids, lesson:false, completed:ids.every(done),
        title: first.title + '等', onClick: () => locate(ids[0]) }]
    }) : section.direct.map(pin)
    return [...section.children.map(district), ...direct]
  }
  let markers = scan?.layer === 'lessons' ? order.map(pin)
    : scan?.layer === 'districts' ? sections.flatMap(contents)
    : area ? contents(area) : sections.map(district)
  if (scan && markers.length > 28) {
    const dist = (m: typeof markers[number]) => m.current ? -1 : (m.pos[0]-scan.x)**2 + (m.pos[1]-scan.y)**2
    markers = markers.sort((a,b) => dist(a)-dist(b)).slice(0,28)
  }

  // The existing shader samples in viewport coordinates. The header clips
  // the top 56px of this full-height scene without translating the texture.
  return <div data-atlas-root="" className="absolute inset-x-0 bottom-0 h-dvh overflow-hidden bg-muted" inert={paused}>
    <canvas ref={canvas} data-atlas-source="" aria-label="课程大陆"
      className="absolute inset-0 size-full touch-none" />
    <div data-map-obstacle="" className="pointer-events-none absolute inset-x-0 top-0 h-14" />
    {!unavailable && markers.map(m =>
      <div key={(m.lesson ? 'point/' : 'area/') + m.id} data-selected={m.current || undefined}
        data-kind={m.lesson ? 'lesson' : 'area'} data-glass-skip="" data-pos={m.pos.join(',')}
        className="invisible absolute top-0 left-0 w-fit">
        <Button data-glass-host="" variant="ghost" data-lesson-id={m.lesson ? m.id : undefined} aria-label={m.title} title={m.title} onClick={m.onClick}
          className="relative isolate h-10 max-w-[min(60vw,16rem)] rounded-full border border-white/50 bg-white/80 px-4 text-neutral-900 shadow-md dark:bg-neutral-900/70 dark:text-white">
          <GlassLayer tint={dark ? .6 : .79} blur={2} />
          {m.completed ? <CircleCheck /> : m.current ? <BookOpen /> : <MapPin />}
          <span className="truncate">{m.title}</span>
          {!m.lesson && <span className="flex items-center gap-0.5 text-xs tabular-nums">{m.ids.length} 节<ChevronRight /></span>}
        </Button>
      </div>)}

    <div data-glass-skip="" className="absolute top-[4.5rem] left-4 z-10">
      {directory || unavailable ?
        <GlassCard className="directory w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-3xl">
          <Card className="max-h-[calc(100dvh-11rem)] gap-2 border-0 bg-transparent py-3 text-inherit shadow-none">
            <div className="flex items-center justify-between gap-2 px-4">
              <span className="min-w-0 truncate text-base font-semibold">{project.title}</span>
              <span className="ml-auto shrink-0 text-xs tabular-nums">{order.filter(done).length} / {order.length}</span>
              {!unavailable && <Button variant="ghost" size="icon-sm" aria-label="收起目录" onClick={() => setDirectory(false)}><X /></Button>}
            </div>
            {unavailable && <span role="status" className="px-4 text-xs">三维地图不可用，仍可从目录阅读</span>}
            <div className="relative mx-3">
              <Search className="pointer-events-none absolute top-2.5 left-3 size-4 opacity-60" />
              <Input value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索知识点"
                placeholder="搜索章节、知识点" className="rounded-full border-current/10 bg-black/5 pl-9 text-inherit" />
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-2" aria-label="课程目录">
              {result.map(({title, id, i, ids, total, complete}) => <section key={id} className="py-1">
                <Button variant="ghost" size="sm" className="w-full justify-start rounded-lg font-semibold"
                  onClick={() => group === i && !query ? overview() : enter(sections[i], true)}
                  title={title} aria-expanded={!!query || group === i || unavailable}>
                  <span className="truncate">{title}</span>
                  <span className="ml-auto text-xs tabular-nums opacity-70">{complete}/{total}</span>
                  <ChevronRight className={group === i ? 'rotate-90' : ''} />
                </Button>
                {(query || group === i || unavailable) && ids.map(key => {
                  const {node, path, guide, area: owner} = byId.get(key)!
                  const trail = path.slice(2).map(m => m.title).filter(t => t !== node.title).join(' / ')
                  return <div key={key} className="flex items-center rounded-xl aria-current:bg-current/10"
                    aria-current={key === selected ? 'step' : undefined}>
                    <Button variant="ghost" data-course-node={key} data-owner={owner.id}
                      data-path={JSON.stringify(path.map(m => m.id))} data-step={route.number.get(key)} aria-label={node.title}
                      className="h-auto min-w-0 flex-1 justify-start gap-2 rounded-xl py-2 font-normal"
                      onClick={() => read(key)}>
                      {done(key) ? <Check /> : <Circle className="size-3 opacity-50" />}
                      <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
                        {trail && <span className="w-full truncate text-[11px] opacity-70">{trail}</span>}
                        <span className="whitespace-normal">{node.title}</span>
                        <span className="text-[11px] opacity-70">{guide && '导览 · '}{lessonState(node)}
                          {project.study_route?.conflicts.includes(key) ? ' · 顺序待核' : project.study_route?.parallel[key]?.length ? ' · 并列可选' : ''}
                          {project.progress[key]?.mastered && ' · 已掌握'}{key === next && ' · 下一站'}</span>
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
              {!query && <UnmappedSources project={project} onOpenSource={onSource} />}
              {!result.length && !sources.length && <p className="p-3 text-sm">未找到知识点</p>}
            </div>
            {resume && <Button className="mx-3 shrink-0 rounded-full" onClick={() => read(resume)}>
              <span className="truncate">{resume === recent ? '继续学习' : '下一站'} · {byId.get(resume)!.node.title}</span><ArrowRight />
            </Button>}
          </Card>
        </GlassCard> :
        <Button id="show" data-glass-host="" className="rounded-full bg-background text-foreground" onClick={() => setDirectory(true)}>
          <GlassLayer /><PanelLeft />课程目录
        </Button>}
    </div>
    {!unavailable && <GlassCard data-map-obstacle="" data-glass-skip=""
      className="absolute bottom-5 left-4 flex max-w-[calc(100vw-2rem)] items-center gap-0.5 rounded-full p-1">
      {history.current.length > 0 && <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={back} aria-label="返回上一视角"><ArrowLeft /></Button>}
      {area ? <Button variant="ghost" className="min-w-0 rounded-full" onClick={overview} aria-label="返回全图">
        <Compass /><span className="hidden sm:inline">全图</span>
      </Button> : <Button variant="ghost" size="icon" aria-label="回到全图" onClick={overview}><Compass /></Button>}
      {area && <div className="flex min-w-0 items-center overflow-x-auto" aria-label="地图层级">
        {parents.map(p => <Button key={p.id} variant="ghost" size="sm" title={p.title}
          className="max-w-36 shrink-0 rounded-full" onClick={() => enter(p)}><span className="truncate">{p.title}</span><ChevronRight /></Button>)}
        <span className="max-w-40 shrink-0 truncate px-2 text-sm font-semibold" aria-current="location" title={area.title}>{area.title}</span>
      </div>}
      <Button variant="ghost" size="icon-sm" aria-label="拉远" onClick={() => renderer.current?.zoom(.8)}><Minus /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="拉近" onClick={() => renderer.current?.zoom(1.25)}><Plus /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="重置视角"
        onClick={() => area ? enter(area) : overview()}><Scan /></Button>
    </GlassCard>}
  </div>
}
