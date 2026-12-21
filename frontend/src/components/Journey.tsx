import { useMemo, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Flag, Navigation, Route, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { KnowledgeNode, Project } from '@/lib/api'
import { routeSearch, type CourseDirectory, type courseIndex, type routeSteps } from '@/lib/study-route'

type Props = {
  course: CourseDirectory
  index: ReturnType<typeof courseIndex>
  route: ReturnType<typeof routeSteps>
  entries: Map<string, {node: KnowledgeNode; region: Project['regions'][number]}>
  project: Project
  lightTrigger?: boolean
  weakCounts: Map<string,number>
  goTo: (id:string)=>boolean
}

const pageSize=16

// A static chart, so opening the route book costs no additional render loop.
function TrailChart(){
  return <svg aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 h-full w-[65%] opacity-80" viewBox="0 0 370 108" preserveAspectRatio="xMaxYMid slice">
    <defs>
      <linearGradient id="trailSky"><stop stopColor="#112239"/><stop offset=".7" stopColor="#295269"/><stop offset="1" stopColor="#263957"/></linearGradient>
      <linearGradient id="trailFade"><stop stopColor="#112239"/><stop offset=".52" stopColor="#112239" stopOpacity="0"/></linearGradient>
    </defs>
    <path fill="url(#trailSky)" d="M0 0H370V108H0Z"/>
    <circle cx="268" cy="55" r="31" fill="#ffebbb"/>
    <g fill="none" stroke="#ffedc1" opacity=".48" strokeWidth=".65">
      <circle cx="268" cy="55" r="38"/><circle cx="268" cy="55" r="42" strokeDasharray="1 5"/>
      <path d="M145 30Q248 6 352 56M177 16v10m-5-5h10M320 31v10m-5-5h10"/>
    </g>
    <path fill="#509193" d="M40 92L112 48 155 68 196 36 223 62 253 46 291 68 335 45 370 67V108H40Z"/>
    <path fill="#2b596b" d="M70 89L136 60 192 86 250 54 269 70 309 51 370 83V108H70Z"/>
    <path fill="#152f48" d="M0 76L90 58 174 94 220 80 245 89 309 59 341 78 370 67V108H0Z"/>
    <path fill="none" stroke="#ffe5a1" strokeWidth="1.6" strokeDasharray="3 4" d="M40 101Q130 44 179 77T290 69"/>
    <path fill="#ffd486" d="M289 70V41l19 5-17 6v18ZM179 71l5 6-5 6-5-6Z"/>
    <path fill="url(#trailFade)" d="M0 0H370V108H0Z"/>
  </svg>
}

// Keep typing and list filtering local so no WebGL scene is rebuilt while searching.
export function Journey({course,index,route,entries,project,weakCounts,goTo,lightTrigger}:Props){
  const [open,setOpen]=useState(false)
  const [query,setQuery]=useState('')
  const [error,setError]=useState(false)
  const {order,pending,prerequisites}=route
  const next=pending[0]
  const [offset,setOffset]=useState(0)
  const matches=useMemo(()=>open ? order.flatMap((id,i)=>
    !query || routeSearch(course,id,query) ? [{id,number:i+1}] : []
  ) : [],[open,order,course,query])
  const start=offset<matches.length ? offset : 0
  function jump(id:string){
    if(!goTo(id)){setError(true);return}
    setOpen(false)
  }
  return <Dialog open={open} onOpenChange={v=>{
    setOpen(v)
    setOffset(Math.max(0,Math.floor(order.indexOf(next)/pageSize)*pageSize))
    setQuery('')
    setError(false)
  }}>
    <DialogTrigger asChild>
      <Button variant="ghost" size="sm" aria-label="学习路径与跨层传送"
        className={lightTrigger ? 'h-7 gap-1 rounded-full px-2 text-xs text-inherit' :
          'h-7 gap-1 rounded-lg bg-sky-300/10 px-2 text-xs text-sky-100 hover:bg-sky-300/20'}>
        <Route className="size-3.5" />路径
      </Button>
    </DialogTrigger>
    <DialogContent aria-describedby={undefined}
      className="dark data-[state=closed]:animate-none! max-h-[85dvh] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-2xl border-sky-200/20 bg-[#0e1a2d] p-0 text-sky-50 shadow-2xl sm:max-w-xl">
      <div className="relative isolate overflow-hidden border-b border-sky-200/10 bg-[#112239] px-5 py-5">
        <TrailChart/>
        <DialogTitle className="relative flex items-center gap-2 text-lg tracking-wider">
          <Flag className="size-4 text-amber-200"/>学习路径
        </DialogTitle>
        <p className="relative mt-1 text-xs tabular-nums text-teal-100">已探索 {order.length-pending.length} / {order.length}</p>
      </div>
      <div className="relative mx-4 my-3">
        <Search className="absolute top-2.5 left-3 size-4 text-sky-200/70"/>
        <Input type="search" value={query} onChange={e=>{setOffset(0);setQuery(e.target.value)}}
          aria-label="搜索章节或知识点" placeholder="搜索章节或知识点" className="border-sky-200/20 pl-9" />
        {error && <p role="alert" className="mt-2 text-xs text-amber-200">镜头切换中，请稍后重试</p>}
      </div>
      <div key={query+start} className="min-h-0 px-3 pb-3 overflow-y-auto overscroll-contain" aria-label="传送目的地">
        {!matches.length && <p role="status" className="p-4 text-sm text-sky-200/70">未找到匹配的知识点</p>}
        {matches.slice(start,start+pageSize).map(({id,number})=>{
          const path=index.owners.get(id)
          const title=entries.get(id)!.node.title
          const trail=path?.map(m=>m.title).join(' › ') ?? entries.get(id)!.region.title
          const state=project.progress[id]
          const weak=weakCounts.get(id)??0
          const prior=Array.from(prerequisites.get(id)??[],key=>entries.get(key)!.node.title)
          const done=state?.mastered||state?.explored
          return <Button key={id} variant="ghost" data-journey-node={id} aria-label={'传送至 '+trail+' › '+title}
            className="group relative flex h-auto overflow-hidden min-h-16 w-full justify-start gap-3 rounded-xl border border-transparent px-2 py-4 sm:px-3 text-left whitespace-normal hover:border-sky-200/20 hover:bg-sky-200/10 aria-[current=step]:border-amber-300/35 aria-[current=step]:bg-linear-to-r aria-[current=step]:from-amber-300/12 aria-[current=step]:to-amber-300/3"
            aria-current={id===next ? 'step' : undefined} onClick={()=>jump(id)}>
            <span className="relative grid w-9 shrink-0 place-items-center">
              <span aria-hidden="true" className="absolute -top-28 -bottom-28 border-l border-dashed border-teal-100/35 group-first:top-1/2 group-last:bottom-1/2"/>
              <span className={'relative grid size-7 rotate-45 place-items-center rounded-lg border text-xs tabular-nums '+(done
                ? 'border-teal-300/60 bg-[#17444a] text-teal-200' : id===next
                ? 'border-amber-200 bg-[#493b29] text-amber-100 ring-4 ring-amber-200/10'
                : 'border-sky-100/30 bg-[#1b3149] text-sky-100')}>
                {done ? <Check className="size-4 -rotate-45"/> : <span className="-rotate-45">{number}</span>}
              </span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs leading-5 wrap-anywhere text-sky-200/75">{trail}</span>
              <span className="flex flex-wrap items-center gap-2 text-[15px] font-medium wrap-anywhere">
                {title}
                {id===next && <Badge className="bg-amber-200 text-amber-950">下一站</Badge>}
                {project.study_route?.conflicts.includes(id) && <Badge variant="outline">顺序待核</Badge>}
                {!!project.study_route?.parallel[id]?.length && <Badge variant="outline">并列可选</Badge>}
                {done && <span className="text-xs text-emerald-300">{state.mastered?'已掌握':'已探索'}</span>}
                {weak>0 && <span className="text-xs text-orange-200">待巩固 · {weak}</span>}
              </span>
              {!!prior.length && <span className="text-xs text-sky-200/80">先修 · {prior.join('、')}</span>}
              {!project.study_route?.conflicts.includes(id) && project.study_route?.reasons[id] &&
                <span className="text-xs text-teal-100/80">{project.study_route.reasons[id]}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-xs text-sky-200 group-aria-[current=step]:text-amber-200"><Navigation className="size-3.5" />传送</span>
          </Button>
        })}
      </div>
      {matches.length>pageSize && <div className="flex items-center justify-between border-t border-sky-100/10 px-4 py-2 text-xs tabular-nums">
        <Button variant="ghost" size="sm" disabled={!start} onClick={()=>setOffset(start-pageSize)}><ChevronLeft/>上一段</Button>
        <span aria-live="polite">{start+1}–{Math.min(start+pageSize,matches.length)} / {matches.length}</span>
        <Button variant="ghost" size="sm" disabled={start+pageSize>=matches.length} onClick={()=>setOffset(start+pageSize)}>下一段<ChevronRight/></Button>
      </div>}
    </DialogContent>
  </Dialog>
}
