import { forwardRef, useLayoutEffect, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Scan, ListTree, LocateFixed, Plus, Minus, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { createWorld, type Site } from '@/lib/world-view'
import { directions } from '@/lib/study-route'
import { families, states } from '@/lib/crystal-kind'
import type { Atlas3DEdgeInput } from '@/lib/atlas-3d-scene'
import type { Atlas3DCanvasHandle } from './Atlas3DCanvas'
import type { AtlasBiome } from '@/lib/atlas-biomes'
import type { Recipe } from '@/asset-lab/recipe'

type Props = {
  located?: string
  goal?: string
  onUnavailable?: (key:string)=>void
  gains?: ReadonlyMap<string, unknown>
  sites: Site[]
  edges: Atlas3DEdgeInput[]
  projectId?: string
  mapId: string
  depth: number
  biome: AtlasBiome
  onOpenSite: (id: string) => void
  ground?: Recipe['ground']
}
const weather = {
  C01: ['#38675e', '#16354a', '#8bb653'],
  C02: ['#558ca7', '#152850', '#c2def6'],
  C03: ['#945c80', '#332553', '#d99a9b'],
  C04: ['#915b38', '#352338', '#d99045'],
  C05: ['#773b3f', '#251b30', '#a14e41'],
  C06: ['#375b71', '#211749', '#46a993'],
  C07: ['#347e94', '#0d3455', '#7bcfc2'],
  C08: ['#544880', '#161838', '#a299d5'],
}

function IslandCaption({ site, focus, linked }: { site: Site; focus: boolean; linked: boolean }) {
  const color = site.next ? 'text-[#d86630]' : site.status === 'complete' ? 'text-[#20846d]' : 'text-[#33667b]'
  return (
    <>
      <svg viewBox="0 0 52 45" aria-hidden="true" className={cn(
        'size-11 overflow-visible group-data-[size=small]:size-6 group-data-[size=tiny]:hidden', color,
      )}>
        <ellipse cx="28" cy="41" rx="10" ry="3" fill="#81581e" opacity=".18" />
        <ellipse cx="24" cy="39.5" rx="5" ry="2" fill="#fffaf0" />
        <path d="M24 39V4" fill="none" stroke="#37454a" strokeWidth="2.6" strokeLinecap="round" />
        <path d="M25 6Q32 3 38 6Q44 9 50 7L45 14L50 21Q43 23 37 20Q31 17 25 20Z" fill="currentColor" />
        <path d="M37 6Q41 8 44 8L40 21L36 19Z" fill="white" opacity=".22" />
        <path d="M25 6Q31 3 37 6L34 6L25 8Z" fill="white" opacity=".26" />
        <circle cx="24" cy="3" r="2.3" fill="#37454a" />
      </svg>
      <span className="flex max-w-full items-center gap-1 font-semibold tracking-wide group-data-[size=small]:text-xs group-data-[size=tiny]:text-xs">
        {site.studyStep && <span className="font-mono text-[.8em] text-[#506161]">{String(site.studyStep).padStart(2, '0')}</span>}
        <span className="truncate">{site.title}</span>
      </span>
      <span className="flex max-w-full items-center gap-1.5 text-xs leading-4 font-medium text-[#49565a] tabular-nums group-data-[size=small]:text-[10px] group-data-[size=tiny]:text-[10px]">
        {site.next && <span className="font-semibold text-[#913b15]">{site.studyStep === 1 ? '起点' : '下一站'}</span>}
        {linked && <span className="text-[#1a6468]">关联</span>}
        {focus ? <span className="truncate">{site.countText}</span> : <span>{site.percent}%</span>}
        {site.weakCount > 0 && <span className="text-[#923d1d]">• {site.weakCount}</span>}
      </span>
    </>
  )
}

export default forwardRef<Atlas3DCanvasHandle, Props>(function WorldCanvas(
  { sites, edges, onOpenSite, projectId, mapId, ground, gains, onUnavailable, located, goal },
  ref,
) {
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef(new Map<string, HTMLButtonElement>())
  const engine = useRef<ReturnType<typeof createWorld> | null>(null)
  const unavailable=useRef(onUnavailable)
  unavailable.current=onUnavailable
  const open = useRef(onOpenSite)
  open.current = onOpenSite
  const [fallback, setFallback] = useState<'graphics' | 'asset' | null>(null)
  const [destination, setDestination] = useState<string | null>(null)
  const [directory, setDirectory] = useState(false)
  const [focus, setFocus] = useState<string | null>(null)
  const directoryButton = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const {from,next,to} = directions(sites,edges)
  const chart = sites.some(s => s.island) && sites.every(s => s.terrain)
  const current = sites.find((s) => s.id === focus)
  const output = current?.output
  const orderHint = current?.order && {
    pre: '先序 · 进入子树，先记下根',
    in: '中序 · 左子树结束，再记下根',
    post: '后序 · 左右子树都结束，最后记下根',
  }[current.order]
  const [step, setStep] = useState(0)
  useEffect(() => {
    setStep(0)
    if (!output?.length) return
    const count = output.length
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    let timer = 0
    function play() {
      window.clearInterval(timer)
      if (reduce.matches) {
        setStep(-1)
        return
      }
      setStep(0)
      let n = 0
      if (count === 1) return
      timer = window.setInterval(() => {
        n++
        setStep(n)
        if (n >= count - 1) window.clearInterval(timer)
      }, 660)
    }
    play()
    reduce.addEventListener('change', play)
    return () => {
      window.clearInterval(timer)
      reduce.removeEventListener('change', play)
    }
  }, [output])
  useEffect(() => {
    if (directory) listRef.current?.querySelector('button')?.focus()
  }, [directory])
  const [fog, sky, tone] = ground ? weather[ground] : ['#285672', '#101932', '#789e67']
  useImperativeHandle(
    ref,
    () => ({
      prefetchZone(gates) { engine.current?.prefetchZone(gates) },
      changeZone(commit){
        setDirectory(false)
        if(engine.current)engine.current.changeZone(commit)
        else commit()
      },
      teleport(path,id,title,arrive,assets) {
        setDirectory(false)
        if(engine.current)return engine.current.teleport(path,id,title,arrive,assets)
        arrive()
        return true
      },
      ascend(done) {
        if (engine.current) engine.current.ascend(done)
        else done()
      },
    }),
    [],
  )
  useLayoutEffect(() => {
    if (!host.current || fallback) return
    try {
      engine.current = createWorld(
        host.current,
        labels.current,
        (id) => open.current(id),
        setFallback,
        setFocus,
        setDestination,
        key=>unavailable.current?.(key),
        projectId,
      )
    } catch {
      setFallback('graphics')
    }
    return () => {
      engine.current?.dispose()
      engine.current = null
    }
  }, [fallback,projectId])
  useLayoutEffect(() => {
    engine.current?.setWorld(mapId, sites, edges, tone)
  }, [mapId, sites, edges, tone])
  useEffect(() => {
    setFocus(null)
    setDirectory(false)
  }, [mapId])
  function select(id: string) {
    setDirectory(false)
    if (engine.current) engine.current.travel(id)
    else open.current(id)
  }
  function highlight(id: string | null) {
    engine.current?.hover(id)
  }
  const list = (
    <Card
      ref={listRef}
      onKeyDown={(e) => {
        if (directory && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          setDirectory(false)
          directoryButton.current?.focus()
        }
      }}
      className="terra-glass dark grid gap-1 overflow-y-auto p-2 text-white"
      aria-label="本层目录"
    >
      {sites.map((s) => (
        <Button
          key={s.id}
          variant="ghost"
          className="h-auto min-h-11 justify-start whitespace-normal text-left hover:bg-white/10"
          onClick={() => select(s.id)}
        >
          {s.studyStep && <span className="font-mono text-sky-200">{String(s.studyStep).padStart(2,'0')}</span>}
          <span className="min-w-0 flex-1 wrap-anywhere">{s.title}</span>
          {s.next && <Badge variant="outline">下一站</Badge>}
          <span className="text-xs text-sky-100">{s.terrain ? s.percent + '%' : states[s.status]}</span>
          {s.weakCount > 0 && <Badge variant="outline">历史错题 {s.weakCount}</Badge>}
          <ChevronRight />
        </Button>
      ))}
    </Card>
  )
  return (
    <div
      className={cn('relative isolate flex min-h-0 flex-1 overflow-hidden', chart ? 'bg-white text-slate-800' : 'text-white')}
      data-world={mapId.split('::zone:')[0]}
      data-fallback-count={fallback ? sites.length : 0}
      style={chart ? undefined : { background: 'radial-gradient(ellipse at 50% 40%,' + fog + ' 0%, ' + sky + ' 66%,#070f1f)' }}
    >
      {!chart && <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
        <defs>
          <pattern id="sky-dust" width="421" height="359" patternUnits="userSpaceOnUse">
            {Array.from({ length: 43 }, (_, i) => (
              <circle
                key={i}
                cx={(i * i * 47 + 13) % 421}
                cy={(i * 137 + 23) % 359}
                r={i % 9 ? 0.75 : 1.48}
                fill="#ffefcb"
                opacity={0.22 + (i % 5) * 0.11}
              />
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#sky-dust)" />
      </svg>}
      {fallback ? (
        <div className="relative mx-auto flex min-w-0 max-w-lg flex-1 flex-col p-3 sm:pt-[33vh]">
          <p className="mb-2 text-sm" role="status">
            {fallback === 'asset' ? '地图模型加载失败' : 'WebGL 2 不可用或连接中断'}，{sites.length} 个位置已转入目录。
          </p>
          {list}
        </div>
      ) : (
        <>
          <div
            ref={host}
            className="absolute inset-0 cursor-grab active:cursor-grabbing"
            aria-label={chart ? '知识群岛海图' : '知识群岛三维地图'}
          />
          {sites.map((s) => (
            <Button
              key={s.id}
              hidden
              data-next={s.next || undefined}
              data-located={s.id===located || undefined}
              data-site={s.id}
              data-gateway={s.gateway}
              data-status={s.status}
              aria-label={[
                s.title,
                s.studyStep && '第'+s.studyStep+'站',
                s.parallel && '并列分支',
                s.gateway && (s.gateway === 'region' ? '进入地区' : '进入秘境'),
                s.guide,
                s.family && families[s.family],
                states[s.status],
                s.countText,
                s.next ? '推荐下一站' : '',
                s.weakCount ? '历史错题 ' + s.weakCount : '',
              ]
                .filter(Boolean)
                .join('，')}
              ref={(el) => {
                if (el) labels.current.set(s.id, el)
                else labels.current.delete(s.id)
              }}
              variant="ghost"
              title={[s.title,s.reason,s.countText].filter(Boolean).join(' · ')}
              onClick={() => select(s.id)}
              onPointerEnter={() => highlight(s.id)}
              onPointerLeave={() => highlight(null)}
              onFocus={() => highlight(s.id)}
              onBlur={() => highlight(null)}
              className={s.island
                ? 'group absolute top-0 left-0 h-24 flex-col gap-1 rounded-xl px-1 py-0 text-[17px] leading-5 text-[#28383d] transition-colors hover:bg-white/65 hover:text-[#183942] focus-visible:bg-white/85 focus-visible:ring-[#317485] has-[>svg]:px-1 data-[size=small]:h-16 data-[size=small]:gap-0 data-[size=tiny]:h-10 data-[size=tiny]:gap-0 data-[size=tiny]:bg-white/85 dark:hover:bg-white/65'
                : 'absolute top-0 left-0 h-auto min-h-8 max-w-[calc(100%-12px)] flex-col gap-0.5 rounded-xl border border-sky-100/15 bg-[#081627]/85 px-2 py-1.5 text-xs text-sky-50 shadow-md transition-opacity hover:bg-[#102a43] hover:text-white focus-visible:ring-2 focus-visible:ring-sky-200 data-[status=complete]:border-emerald-300/65 data-[status=active]:border-sky-300/70 data-[next=true]:border-amber-200 data-[next=true]:bg-[#382508]/95 data-[located=true]:ring-2 data-[located=true]:ring-sky-200 data-[located=true]:ring-offset-2 data-[located=true]:ring-offset-sky-950/60'}
            >
              {gains?.has(s.id) && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-xl border-2 border-emerald-200 motion-safe:animate-[ping_1.2s_ease-out_2]"
                />
              )}
              {s.island ? (
                <IslandCaption site={s} focus={focus === s.id} linked={!!focus && edges.some(e =>
                  (e.source === s.id && e.target === focus) || (e.source === focus && e.target === s.id))} />
              ) : <>
              <span className="flex w-full min-w-0 items-center justify-center gap-1.5">
                {s.id===located && <LocateFixed className="size-3 shrink-0 text-sky-100" />}
                {s.next && (
                  <span className="text-amber-200" aria-label="推荐下一站">
                    {s.studyStep===1 ? '起点' : '下一站'}
                  </span>
                )}
                {s.gateway && <span className={s.gateway==='region'?'text-teal-200':'text-violet-200'}>{s.gateway==='region'?'地区':'秘境'}</span>}
                {s.studyStep && <span className="shrink-0 font-mono text-sky-200">{String(s.studyStep).padStart(2,'0')}</span>}
                <span className="truncate">{s.title}</span>
                {s.parallel && <span className="shrink-0 text-teal-200">并列</span>}
                {s.terrain ? (
                  <span className="text-[10px] text-sky-200">{s.percent}%</span>
                ) : s.status === 'complete' ? (
                  <span className="text-emerald-200">✓</span>
                ) : null}
                {s.weakCount > 0 && (
                  <span className="text-amber-300" aria-label={'历史错题 ' + s.weakCount}>
                    • {s.weakCount}
                  </span>
                )}
              </span>
              {focus === s.id && (
                <span className="max-w-full truncate text-[11px] text-sky-200">
                  {s.next ? '推荐 · ' : ''}
                  {s.countText}
                </span>
              )}
              </>}
            </Button>
          ))}
          {destination && (
            <Button variant="secondary" size="sm"
              className="absolute top-16 left-1/2 z-[7] max-w-[80%] -translate-x-1/2 rounded-full bg-slate-950/85 text-xs text-sky-50 hover:bg-slate-800 sm:top-auto sm:bottom-16"
              onClick={() => engine.current?.cancelTravel()}>
              <span className="truncate">前往{destination}</span>
              <span className="shrink-0 border-l border-sky-100/25 pl-2">取消</span>
            </Button>
          )}
          {next && !directory && !destination && (
            <nav aria-label="推荐学习路径" className={cn(
              'absolute right-3 bottom-3 z-[5] flex h-11 max-w-[calc(100%-13.5rem)] max-[399px]:max-w-[calc(100%-12.5rem)] items-center gap-1 rounded-xl px-1.5 text-xs md:left-1/2 md:right-auto md:max-w-[45%] md:-translate-x-1/2',
              chart ? 'border border-slate-200 bg-white/95 text-slate-700 shadow-md shadow-slate-900/5' : 'terra-glass text-sky-100',
            )}>
              <span className={cn('hidden shrink-0 px-2 md:block', !chart && 'text-amber-100')}>{next.studyStep===1 ? '从这里开始' : '继续学习'}</span>
              {from && <>
                <Button variant="ghost" size="sm" className={cn('hidden min-w-0 max-w-36 text-xs md:flex', chart ? 'text-teal-800' : 'text-emerald-200')} title={from.title} onClick={()=>select(from.id)}>
                  ✓ <span className="truncate">{from.title}</span>
                </Button>
                <ChevronRight className="hidden size-3 shrink-0 md:block" />
              </>}
              <Button size="sm" className={cn('min-w-0 max-w-48 text-xs', chart ? 'bg-[#245b69] text-white hover:bg-[#174856]' : 'bg-amber-200 text-amber-950 hover:bg-amber-100')} title={next.title} onClick={()=>select(next.id)}>
                <span className="shrink-0 max-[359px]:hidden md:hidden">{next.studyStep===1 ? '开始' : '下一站'}</span><span className="truncate">{next.title}</span>
              </Button>
              {next.terrain && goal && goal!==next.title && <>
                <ChevronRight className="hidden size-3 shrink-0 opacity-60 md:block" />
                <span className="hidden max-w-40 truncate px-1 md:block" title={goal}>{goal}</span>
              </>}
              {to && !next.terrain && <>
                <ChevronRight className="hidden size-3 shrink-0 md:block" />
                <Button variant="ghost" size="sm" className="hidden min-w-0 max-w-48 text-xs md:flex" title={to.title} onClick={()=>select(to.id)}>
                  {to.studyStep && <span className="text-sky-200">{String(to.studyStep).padStart(2,'0')}</span>}
                  <span className="truncate">{to.title}</span>
                </Button>
              </>}
            </nav>
          )}
          <Card className={cn(
            'absolute bottom-3 left-3 z-[5] flex-row gap-0 rounded-xl p-1',
            chart ? 'border-slate-200 bg-white/95 text-slate-700 shadow-md shadow-slate-900/5' : 'terra-glass text-white',
          )}>
            {(
              [
                ['放大视角', Plus, () => engine.current?.zoom(1.25)],
                ['缩小视角', Minus, () => engine.current?.zoom(0.8)],
                ...(sites.some((s) => s.island)
                  ? [['全景总览', Scan, () => engine.current?.overview()] as const]
                  : []),
                ['复位视角', LocateFixed, () => engine.current?.reset()],
                ['本层目录', ListTree, () => setDirectory((v) => !v)],
              ] as const
            ).map(([name, Icon, run]) => (
              <Button
                variant="ghost"
                key={name}
                ref={name === '本层目录' ? directoryButton : undefined}
                aria-expanded={name === '本层目录' ? directory : undefined}
                size="icon"
                title={name}
                aria-label={name}
                onClick={run}
                className={cn('size-9 max-[399px]:size-8', chart ? 'hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-100' : 'hover:bg-white/10 hover:text-white')}
              >
                <Icon />
              </Button>
            ))}
          </Card>
          {current?.family && !directory && (output?.length || current.goal) ? (
            <Card className="terra-glass pointer-events-none absolute bottom-16 left-3 z-[5] max-w-[min(80%,25rem)] gap-1 px-3 py-2 text-xs text-sky-50">
              <span className="text-sky-200">{families[current.family]} · {orderHint ??
                (current.comparison ? '同一棵树，比较根的位置' : current.title)}</span>
              {current.next && current.district && (
                <span className="truncate text-amber-200">
                  {from ? '已探索「' + from.title + '」，沿金色光点继续学习' : '按本图学习顺序，建议从这里开始'}
                </span>
              )}
              {output?.length ? (current.comparison ?? [output]).map((row, i) => (
                <span key={i} data-trace className="truncate font-mono text-amber-100">
                  {current.comparison && ['先序　', '中序　', '后序　'][i]}
                  {row.slice(0, step < 0 ? undefined : step + 1).join(' → ')}
                </span>
              )) : <span className="line-clamp-2">{current.goal}</span>}
            </Card>
          ) : null}
          {directory && (
            <div className="absolute bottom-16 left-3 z-[6] flex max-h-[55%] w-[min(90%,22rem)] flex-col">
              {list}
            </div>
          )}
        </>
      )}
    </div>
  )
})
