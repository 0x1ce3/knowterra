import { useState } from 'react'
import { Check, Navigation, Route, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { KnowledgeNode, Project } from '@/lib/api'
import { matchRoute, type courseIndex, type routeSteps } from '@/lib/study-route'

type Props = {
  index: ReturnType<typeof courseIndex>
  route: ReturnType<typeof routeSteps>
  entries: Map<string, {node: KnowledgeNode}>
  project: Project
  weakCounts: Map<string,number>
  goTo: (id:string)=>boolean
}

// Keep typing and list filtering local so no WebGL scene is rebuilt while searching.
export function Journey({index,route,entries,project,weakCounts,goTo}:Props){
  const [open,setOpen]=useState(false)
  const [query,setQuery]=useState('')
  const [error,setError]=useState(false)
  const {order,pending,prerequisites}=route
  const next=pending[0]
  const matches=open ? order.map((id,i)=>({id,number:i+1})).filter(({id})=>matchRoute(index.paths.get(id)!,entries.get(id)!.node.title,query)) : []
  function jump(id:string){
    if(!goTo(id)){setError(true);return}
    setOpen(false)
  }
  return <Dialog open={open} onOpenChange={v=>{
    setOpen(v)
    setQuery('')
    setError(false)
  }}>
    <DialogTrigger asChild>
      <Button variant="ghost" size="sm" aria-label="学习路径与跨层传送"
        className="h-7 gap-1 rounded-lg bg-sky-300/10 px-2 text-xs text-sky-100 hover:bg-sky-300/20">
        <Route className="size-3.5" />路径
      </Button>
    </DialogTrigger>
    <DialogContent aria-describedby={undefined}
      className="dark data-[state=closed]:animate-none! max-h-[82dvh] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 overflow-hidden border-sky-200/15 bg-[#101d32]/95 p-4 text-sky-50 shadow-2xl backdrop-blur-xl sm:max-w-xl sm:p-5">
      <DialogTitle className="flex items-center gap-2 pr-6 text-base">
        <Route className="size-4 text-sky-200"/>学习路径
        <span className="text-xs font-normal tabular-nums text-sky-200/80">已探索 {order.length-pending.length} / {order.length}</span>
      </DialogTitle>
      <div className="relative">
        <Search className="absolute top-2.5 left-3 size-4 text-sky-200/70"/>
        <Input type="search" value={query} onChange={e=>setQuery(e.target.value)}
          aria-label="搜索章节或知识点" placeholder="搜索章节或知识点" className="border-sky-200/20 pl-9" />
        {error && <p role="alert" className="mt-2 text-xs text-amber-200">镜头切换中，请稍后重试</p>}
      </div>
      <div className="min-h-0 space-y-1 overflow-y-auto overscroll-contain" aria-label="传送目的地">
        {!matches.length && <p role="status" className="p-4 text-sm text-sky-200/70">未找到匹配的知识点</p>}
        {matches.map(({id,number})=>{
          const path=index.paths.get(id)!
          const title=entries.get(id)!.node.title
          const trail=path.map(m=>m.title).join(' › ')
          const state=project.progress[id]
          const weak=weakCounts.get(id)??0
          const prior=Array.from(prerequisites.get(id)??[],key=>entries.get(key)!.node.title)
          const done=state?.mastered||state?.explored
          return <Button key={id} variant="ghost" aria-label={'传送至 '+trail+' › '+title}
            className="group flex h-auto min-h-16 w-full justify-start gap-3 rounded-xl border border-transparent px-3 py-3 text-left whitespace-normal hover:border-sky-200/20 hover:bg-sky-200/10 aria-[current=step]:border-amber-300/35 aria-[current=step]:bg-amber-300/10"
            aria-current={id===next ? 'step' : undefined} onClick={()=>jump(id)}>
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-sky-100/10 text-xs tabular-nums text-sky-100">
              {done ? <Check className="size-4 text-emerald-300"/> : number}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs leading-5 wrap-anywhere text-sky-200/75">{trail}</span>
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {title}
                {id===next && <Badge className="bg-amber-200 text-amber-950">下一站</Badge>}
                {done && <span className="text-xs text-emerald-300">{state.mastered?'已掌握':'已探索'}</span>}
                {weak>0 && <span className="text-xs text-orange-200">待巩固 · {weak}</span>}
              </span>
              {!!prior.length && <span className="text-xs text-sky-200/80">先修 · {prior.join('、')}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-xs text-sky-200"><Navigation className="size-3.5" />传送</span>
          </Button>
        })}
      </div>
    </DialogContent>
  </Dialog>
}
