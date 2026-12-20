import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, Circle, CircleCheck,
  Compass, LocateFixed, MapPin, Minus, PanelLeft, Plus, Scan, Search, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useTheme } from './ThemeProvider'
import { UnmappedSources } from './AppSidebar'
import type { KnowledgeNode, Project, Region } from '@/lib/api'
import { identity, learnerScope } from '@/lib/identity'
import { courseDirectory, matchRoute } from '@/lib/study-route'
import { world, type LandscapeRenderer } from '../../prototypes/V4.7-实验交互/src/world'
import { GlassCard } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-card'
import { GlassLayer } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-layer'

// These are camera presets on the continuous terrain, never course IDs.
// Both the overview and a district can have multiple sheets of markers.
const sites = [
  { focus: [-32,13,7,-.23], pin: [-32,7,5], stops: [[-36,14,8,-.47],[-28,11,10,.41]] },
  { focus: [0,28,8,.16], pin: [0,22,4], stops: [[-9,23,8,-.47],[0,29,10,.18],[10,23,7,.54]] },
  { focus: [35,9,6,.26], pin: [35,-2,2], stops: [[28,3,5,-.42],[39,15,10.9,.32],[35,3,5,.63]] },
  { focus: [0,0,2,-.16], pin: [0,-7,1], stops: [[-8,-6,2,-.45],[0,0,5,.16],[8,5,3,.62]] },
  { focus: [-32,-22,5,-.15], pin: [-31,-29,4], stops: [[-42,-19,4,-.56],[-30,-22,6,.25]] },
  { focus: [26,-23,2,.28], pin: [24,-29,1], stops: [[20,-21,3,-.55],[24,-23,3.4,.29],[34,-26,2,.68]] },
]
const desktop = '(min-width: 960px)'

type Props = {
  project: Project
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

export default function CourseLandscape({ project, paused, activeNodeId, onOpenNode, onSource }: Props) {
  const { resolvedTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const canvas = useRef<HTMLCanvasElement>(null)
  const renderer = useRef<LandscapeRenderer | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [wide, setWide] = useState(() => matchMedia(desktop).matches)
  const [directory, setDirectory] = useState(wide)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<number | null>(null)
  const [sheet, setSheet] = useState(0)
  const [selected, setSelected] = useState<string | null>(null)
  const recentKey = 'knowterra:recent:' + JSON.stringify([identity().mode, learnerScope(), project.id, project.created_at])
  const [recent, setRecent] = useState(() => {
    try { return localStorage.getItem(recentKey) } catch { return null }
  })
  // Score changes and job counters must never remount the world or reset the camera.
  const { sections, references, byId, order } = useMemo(() => courseDirectory(project),
    [project.regions, project.exploration_map, project.study_route, project.edges])
  const done = (id: string) => project.progress[id]?.explored || project.progress[id]?.mastered
  const next = order.find(id => !done(id))
  const resume = recent && byId.has(recent) && !done(recent) ? recent : next
  const area = group === null ? undefined : sections[group]
  const site = group === null ? undefined : sites[group % sites.length]
  const perSheet = site?.stops.length ?? sites.length
  const sheetCount = Math.ceil((area?.ids.length ?? sections.length) / perSheet)
  const offset = sheet * perSheet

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
      renderer.current = world(element, document.documentElement.classList.contains('dark'))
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
    renderer.current?.setNight(dark)
    canvas.current?.parentElement?.querySelectorAll('[data-glass-host]').forEach(el =>
      el.dispatchEvent(new Event('glass-measure')))
  }, [dark])
  useLayoutEffect(() => renderer.current?.setPaused(paused), [paused])
  useLayoutEffect(() => {
    renderer.current?.refresh(wide && directory)
  }, [wide, directory, group, sheet, sections, selected])

  function focus(at: number[], close = false) {
    if (close && !wide && !unavailable) setDirectory(false)
    renderer.current?.focus(at.slice(0,3), at[3], close)
  }
  function enter(index: number, fromDirectory = false) {
    if (!fromDirectory && !wide) setDirectory(false)
    setGroup(index)
    setSheet(0)
    setSelected(null)
    focus(sites[index % sites.length].focus)
  }
  function changeSheet(index: number) {
    setSheet(index)
    setSelected(null)
    if (site) focus(site.focus)
    else renderer.current?.reset()
  }
  function overview() {
    setSheet(group === null ? 0 : Math.floor(group / sites.length))
    setGroup(null)
    setSelected(null)
    renderer.current?.reset()
  }
  function locate(id: string) {
    const item = byId.get(id)
    if (!item) return
    const stops = sites[item.group % sites.length].stops
    setGroup(item.group)
    setSheet(Math.floor(item.position / stops.length))
    setSelected(id)
    focus(stops[item.position % stops.length], true)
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
    ids: !query ? ids : ids.filter(key => {
      const entry = byId.get(key)!
      return matchRoute(entry.path, title + ' ' + entry.region.title + ' ' + entry.node.title, query)
    }),
  })).filter(item => item.ids.length)
  const sources = references.filter(({node}) => matchRoute([], node.title, query))
  const markers = area && site
    ? area.ids.slice(offset, offset + perSheet).map((id, i) => ({
        id, title: byId.get(id)!.node.title, pos: site.stops[i].slice(0,3), onClick: () => read(id),
        current: id === selected, completed: done(id),
      }))
    : sections.slice(offset, offset + perSheet).map(({ id, title, ids }, i) => ({
        id, title, pos: sites[i].pin, onClick: () => enter(i + offset),
        current: false, completed: ids.every(done),
      }))

  // The existing shader samples in viewport coordinates. The header clips
  // the top 56px of this full-height scene without translating the texture.
  return <div data-atlas-root="" className="absolute inset-x-0 bottom-0 h-dvh overflow-hidden bg-muted" inert={paused}>
    <canvas ref={canvas} data-atlas-source="" aria-label="课程大陆"
      className="absolute inset-0 size-full touch-none" />
    <div data-map-obstacle="" className="pointer-events-none absolute inset-x-0 top-0 h-14" />
    {!unavailable && markers.map(m =>
      <div key={(area?.id ?? '') + '/' + m.id} data-glass-skip="" data-pos={m.pos.join(',')}
        className="invisible absolute top-0 left-0 w-fit">
        <Button data-glass-host="" variant="ghost" aria-label={m.title} title={m.title} onClick={m.onClick}
          className="relative isolate h-10 max-w-[min(60vw,16rem)] rounded-full border border-white/50 bg-white/80 px-4 text-neutral-900 shadow-md dark:bg-neutral-900/70 dark:text-white">
          <GlassLayer tint={dark ? .6 : .79} blur={2} />
          {m.completed ? <CircleCheck /> : m.current ? <BookOpen /> : <MapPin />}
          <span className="truncate">{m.title}</span>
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
                  onClick={() => group === i && !query ? overview() : enter(i, true)}
                  title={title} aria-expanded={!!query || group === i || unavailable}>
                  <span className="truncate">{title}</span>
                  <span className="ml-auto text-xs tabular-nums opacity-70">{complete}/{total}</span>
                  <ChevronRight className={group === i ? 'rotate-90' : ''} />
                </Button>
                {(query || group === i || unavailable) && ids.map(key => {
                  const {node, path} = byId.get(key)!
                  const trail = path.slice(2).map(m => m.title).filter(t => t !== node.title).join(' / ')
                  return <div key={key} className="flex items-center rounded-xl aria-current:bg-current/10"
                    aria-current={key === selected ? 'step' : undefined}>
                    <Button variant="ghost" data-course-node={key} aria-label={node.title}
                      className="h-auto min-w-0 flex-1 justify-start gap-2 rounded-xl py-2 font-normal"
                      onClick={() => read(key)}>
                      {done(key) ? <Check /> : <Circle className="size-3 opacity-50" />}
                      <span className="flex min-w-0 flex-col items-start gap-0.5 text-left">
                        {trail && <span className="w-full truncate text-[11px] opacity-70">{trail}</span>}
                        <span className="whitespace-normal">{node.title}</span>
                        <span className="text-[11px] opacity-70">{lessonState(node)}
                          {project.progress[key]?.mastered && ' · 已掌握'}{key === next && ' · 下一站'}</span>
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
      {area ? <Button variant="ghost" className="min-w-0 rounded-full" onClick={overview} aria-label="返回全图">
        <ArrowLeft /><span className="hidden max-w-40 truncate sm:inline">{area.title}</span>
      </Button> : <Button variant="ghost" size="icon" aria-label="回到全图" onClick={overview}><Compass /></Button>}
      {sheetCount > 1 && <>
        <Button variant="ghost" size="icon-sm" disabled={!sheet} aria-label="上一组"
          onClick={() => changeSheet(sheet - 1)}><ChevronLeft /></Button>
        <span className="text-xs tabular-nums">{sheet + 1}/{sheetCount}</span>
        <Button variant="ghost" size="icon-sm" disabled={sheet + 1 >= sheetCount} aria-label="下一组"
          onClick={() => changeSheet(sheet + 1)}><ChevronRight /></Button>
      </>}
      <Button variant="ghost" size="icon-sm" aria-label="拉远" onClick={() => renderer.current?.zoom(.8)}><Minus /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="拉近" onClick={() => renderer.current?.zoom(1.25)}><Plus /></Button>
      <Button variant="ghost" size="icon-sm" aria-label="重置视角"
        onClick={() => group === null ? overview() : enter(group)}><Scan /></Button>
    </GlassCard>}
  </div>
}
