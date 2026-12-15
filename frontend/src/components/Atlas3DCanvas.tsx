import { LocateFixed, Minus, Plus } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { atlasBiomes, type AtlasBiome } from '@/lib/atlas-biomes'
import {
  Atlas3DEngine,
  type Atlas3DEdgeInput,
  type Atlas3DSiteInput,
  type ProjectedLabel,
} from '@/lib/atlas-3d-scene'

export interface Atlas3DCanvasHandle {
  prefetchZone?: (coasts:import('@/lib/island-plan').Island[], gates:import('@/lib/atlas-portals').Portal[])=>void
  changeZone?: (commit:()=>void)=>void
  teleport?: (path:string[], id:string, title:string, arrive:()=>void, assets:import('@/lib/world-view').TravelAssets) => boolean
  ascend: (onDone: () => void) => void
}

interface Atlas3DCanvasProps {
  mapId: string
  depth: number
  biome: AtlasBiome
  sites: Atlas3DSiteInput[]
  edges: Atlas3DEdgeInput[]
  onOpenSite: (id: string) => void
}

export const Atlas3DCanvas = forwardRef<Atlas3DCanvasHandle, Atlas3DCanvasProps>(function Atlas3DCanvas(
  { mapId, depth, biome, sites, edges, onOpenSite },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Atlas3DEngine | null>(null)
  const labelEls = useRef(new Map<string, HTMLDivElement>())
  const onOpenRef = useRef(onOpenSite)
  const sitesRef = useRef(sites)
  const lastMapRef = useRef<{ id: string; depth: number } | null>(null)
  const [veil, setVeil] = useState(false)
  const [webglError, setWebglError] = useState(false)

  onOpenRef.current = onOpenSite
  sitesRef.current = sites

  function triggerVeil() {
    setVeil(true)
    window.setTimeout(() => setVeil(false), 380)
  }

  useImperativeHandle(ref, () => ({
    ascend(onDone: () => void) {
      triggerVeil()
      if (engineRef.current) {
        engineRef.current.ascendTransition(onDone)
      } else {
        onDone()
      }
    },
  }))

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const handleSelect = (id: string) => {
      const site = sitesRef.current.find(s => s.id === id)
      if (!site) return
      if (site.terrain && engineRef.current) {
        triggerVeil()
        engineRef.current.diveToSite(id, () => onOpenRef.current(id))
      } else if (engineRef.current) {
        engineRef.current.focusSite(id, () => onOpenRef.current(id))
      } else {
        onOpenRef.current(id)
      }
    }

    const handleProject = (labels: ProjectedLabel[]) => {
      for (const item of labels) {
        const el = labelEls.current.get(item.id)
        if (!el) continue
        if (!item.visible) {
          el.style.opacity = '0'
          el.style.pointerEvents = 'none'
          continue
        }
        // Integer pixel positioning with scale(1) guarantees razor-sharp text on Windows HiDPI
        const px = Math.round(item.x)
        const py = Math.round(item.y)
        el.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -18%)`
        el.style.opacity = item.spotlight === 'dimmed' ? '0.42' : '1'
        el.dataset.spotlight = item.spotlight ?? ''
      }
    }

    try {
      const engine = new Atlas3DEngine(host, handleSelect, handleProject)
      engineRef.current = engine
      return () => {
        engine.dispose()
        engineRef.current = null
      }
    } catch {
      setWebglError(true)
      return undefined
    }
  }, [])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    const prev = lastMapRef.current
    const transition: 'none' | 'dive' | 'ascend' = !prev
      ? 'dive'
      : prev.id === mapId
        ? 'none'
        : depth > prev.depth
          ? 'dive'
          : 'ascend'
    lastMapRef.current = { id: mapId, depth }
    engine.setWorld(biome, sites, edges, transition)
  }, [mapId, depth, biome, sites, edges])

  if (webglError) {
    return (
      <div className="mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col gap-2 overflow-y-auto p-4 text-sm text-slate-200 sm:pt-[33vh]">
        <p role="status">WebGL 不可用，可从目录继续学习。</p>
        {sites.map(site => <Button key={site.id} variant="secondary"
          className="h-auto whitespace-normal" onClick={() => onOpenSite(site.id)}>{site.title}</Button>)}
      </div>
    )
  }

  return (
    <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden select-none">
      <div
        ref={hostRef}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        role="application"
        aria-label="知洲 3D 探索大世界"
      />

      {/* Soft luminous cloud-veil transition when diving/ascending between layers */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-350 ease-out"
        style={{
          opacity: veil ? 0.52 : 0,
          background: `radial-gradient(circle at 50% 48%, rgba(255,240,210,0.48) 0%, ${atlasBiomes[biome].coast}66 48%, rgba(20,52,88,0.68) 100%)`,
          backdropFilter: veil ? 'blur(6px)' : 'none',
        }}
      />

      {/* Projected 2D crisp nameplates with bidirectional 3D hover spotlight */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {sites.map(site => {
          const b = atlasBiomes[site.biome]
          const Icon = b.Icon
          const isComplete = site.status === 'complete'
          return (
            <div
              key={site.id}
              ref={el => {
                if (el) labelEls.current.set(site.id, el)
                else labelEls.current.delete(site.id)
              }}
              className="terra-3d-label pointer-events-none absolute top-0 left-0 will-change-transform"
              data-terrain={site.terrain ? 'true' : undefined}
              data-status={site.status}
              style={{ opacity: 0 }}
            >
              <button
                type="button"
                onMouseEnter={() => engineRef.current?.setExternalHover(site.id)}
                onMouseLeave={() => engineRef.current?.setExternalHover(null)}
                onFocus={() => engineRef.current?.setExternalHover(site.id)}
                onBlur={() => engineRef.current?.setExternalHover(null)}
                onClick={() => {
                  if (site.terrain && engineRef.current) {
                    triggerVeil()
                    engineRef.current.diveToSite(site.id, () => onOpenRef.current(site.id))
                  } else if (engineRef.current) {
                    engineRef.current.focusSite(site.id, () => onOpenRef.current(site.id))
                  } else {
                    onOpenRef.current(site.id)
                  }
                }}
                className="terra-3d-plate pointer-events-auto flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-sky-200/30 bg-slate-950/88 px-3.5 py-2 text-center shadow-xl backdrop-blur-md transition-colors hover:border-sky-300/80"
                style={{ borderTopWidth: '2px', borderTopColor: isComplete ? '#34d399' : b.coast }}
              >
                {site.terrain && (
                  <span className="flex items-center gap-1 text-[11px] font-semibold tracking-wide" style={{ color: b.coast }}>
                    <Icon className="size-3.5" aria-hidden="true" />
                    {b.title}
                  </span>
                )}
                <span className={site.terrain
                  ? 'max-w-[12.5rem] text-[15px] leading-snug font-bold tracking-wide text-white'
                  : 'max-w-[12rem] text-[14px] leading-snug font-semibold text-white'}>
                  {site.title}
                </span>
                {site.terrain && (
                  <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(site.percent > 0 ? 6 : 0, site.percent)}%`,
                        backgroundColor: isComplete ? '#34d399' : b.glow,
                      }}
                    />
                  </div>
                )}
                <span className="text-[11.5px] leading-tight text-slate-200/90">{site.countText}</span>
                {(site.next || site.weakCount > 0 || site.guide) && (
                  <div className="mt-0.5 flex flex-wrap justify-center gap-1.5">
                    {site.next && (
                      <span className="rounded-full border border-sky-300/50 bg-sky-500/25 px-2 py-0.5 text-[10.5px] font-medium text-sky-100">
                        推荐下一站
                      </span>
                    )}
                    {site.guide && (
                      <span className="rounded-full border border-indigo-300/45 bg-indigo-500/25 px-2 py-0.5 text-[10.5px] text-indigo-100">
                        {site.guide}
                      </span>
                    )}
                    {site.weakCount > 0 && (
                      <span className="rounded-full border border-amber-400/55 bg-amber-500/25 px-2 py-0.5 text-[10.5px] font-medium text-amber-100">
                        待巩固 · {site.weakCount}
                      </span>
                    )}
                  </div>
                )}
              </button>
            </div>
          )
        })}
      </div>

      {/* Bottom-left 3D Camera Controls */}
      <div className="terra-glass absolute bottom-4 left-4 z-10 flex items-center gap-1 rounded-xl p-1 text-slate-100">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7 text-sky-100 hover:bg-sky-400/15 hover:text-white"
          aria-label="放大视角"
          title="放大视角"
          onClick={() => engineRef.current?.zoomBy(-3.5)}
        >
          <Plus className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7 text-sky-100 hover:bg-sky-400/15 hover:text-white"
          aria-label="缩小视角"
          title="缩小视角"
          onClick={() => engineRef.current?.zoomBy(3.5)}
        >
          <Minus className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7 text-sky-100 hover:bg-sky-400/15 hover:text-white"
          aria-label="复位视角"
          title="复位视角"
          onClick={() => engineRef.current?.resetView()}
        >
          <LocateFixed className="size-3.5" />
        </Button>
      </div>

      {/* Bottom-right subtle 3D control hint */}
      <div className="pointer-events-none absolute right-4 bottom-4 z-10 hidden rounded-full border border-sky-200/15 bg-slate-950/65 px-3 py-1 text-[11px] text-slate-300/90 backdrop-blur-md sm:block">
        左键拖拽漫游 · 滚轮缩放 · 右键倾角旋转
      </div>
    </div>
  )
})

export default Atlas3DCanvas
