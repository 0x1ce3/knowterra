import { createContext, lazy, Suspense, useContext, useLayoutEffect, useRef, type ComponentProps } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTheme } from './ThemeProvider'

// Keep the map's optical engine out of the entry chunk for classic/low-power views.
const GlassLayer = lazy(() => import('../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-layer'))

const rim = {
  borderColor: '#fff', borderAlpha: .7, shadow: .55,
  dark: { tintColor: '#102232', tint: .56, borderColor: '#d5f6ff', borderAlpha: .27 },
}

// Sample a small strip of the paused landscape once. No scene renders, live DOM
// snapshots or per-frame copies while typing, following a lesson or playing a lab.
export function StudyBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null)
  const { resolvedTheme } = useTheme()
  useLayoutEffect(() => {
    const strip = ref.current!
    const header = strip.parentElement!
    const dark = resolvedTheme === 'dark'
    const draw = () => {
      const w = Math.min(header.clientWidth, 1024)
      const h = Math.min(header.clientHeight, 100)
      if (!w || !h) return
      strip.width = w
      strip.height = h
      const ctx = strip.getContext('2d')
      if (!ctx) return
      const map = document.querySelector<HTMLCanvasElement>('canvas[data-atlas-source]')
      if (map?.width && map.height) {
        const crop = Math.min(map.height / 2, map.width * h / w)
        ctx.globalAlpha = dark ? .36 : .32
        ctx.filter = 'blur(2px)'
        ctx.drawImage(map, 0, map.height * .32, map.width, crop, -4, -4, w + 8, h + 8)
        ctx.filter = 'none'
      }
      // Fine contours in the header also provide an optical reference in 2D mode.
      ctx.globalAlpha = dark ? .13 : .38
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = .8
      for (let i = -2; i < 9; i++) {
        const y = i * 9
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.bezierCurveTo(w * .24, y + 50, w * .45, y - 70 + i * 3, w * .7, y)
        ctx.quadraticCurveTo(w * .86, y + 38, w, y - 8)
        ctx.stroke()
      }
      header.querySelectorAll('[data-glass-host]').forEach(el => el.dispatchEvent(new Event('glass-backdrop')))
    }
    const observer = new ResizeObserver(draw)
    observer.observe(header)
    return () => observer.disconnect()
  }, [resolvedTheme])
  return <canvas ref={ref} className="study-contours" aria-hidden="true" />
}

export function StudyLens({ stationary = false, tinted = false }: { stationary?: boolean; tinted?: boolean }) {
  return <Suspense fallback={null}>
    <GlassLayer material={tinted ? 'tinted' : 'clear'} backdrop={tinted ? undefined : '[data-study-surface]'}
      except={tinted ? undefined : '[data-glass-host]'} tint={.5} blur={2} optics={rim} pull={!stationary} swell={!stationary} />
  </Suspense>
}

// Clear glass only over a bounded study surface. Tinted controls sample their
// own Shadcn fill so a long lesson never becomes a refraction texture.
export function StudyButton({ clear, children, ...props }: ComponentProps<typeof Button> & { clear?: boolean }) {
  return <Button type="button" {...props} data-glass-host="" data-study-control={clear ? 'clear' : 'tinted'}>
    <StudyLens tinted={!clear} />
    {children}
  </Button>
}

export const ExperimentQuestion = createContext<((text: string) => void) | undefined>(undefined)

export function AskExperiment({ describe }: { describe: () => string }) {
  const ask = useContext(ExperimentQuestion)
  if (!ask) return null
  return <StudyButton size="sm" variant="outline" onClick={() => {
    const context = describe().replace(/[。，、]+(?=，|$)/g, '').replace(/([？！])，/g, '$1')
    ask(context + '\n我应该先观察哪一步？请给我一条线索，先别揭晓答案。')
  }}>
    <MessageCircleQuestion aria-hidden="true" />带着当前状态提问
  </StudyButton>
}
