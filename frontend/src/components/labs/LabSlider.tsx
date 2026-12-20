import { memo, useEffect, useRef, useState } from 'react'
import { Slider } from '@/components/ui/slider'
import { useElementSize } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/shared'
import { drawTrack } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/draw'
import { PRESS, pressedLens, stepSpring } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/physics'
import type { GlassViewSpec, GlassViewHandle } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/runtime'

type Props = {
  label: string; value: number; min: number; max: number; step: number
  onChange: (value: number) => void
}

// Radix owns all input and focus. Only the optics use the shared WebGL2
// renderer. An unavailable GPU leaves a real Shadcn slider.
export function LabSlider({ label, value, min, max, step, onChange }: Props) {
  const [ready, setReady] = useState(false)
  const [pressed, setPressed] = useState(false)
  const [host, size] = useElementSize<HTMLDivElement>()
  return <div ref={host} className="relative mx-2 min-w-0 rounded-lg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
    <Slider min={min} max={max} step={step} value={[value]} aria-label={label}
      className={'h-9 cursor-pointer ' + (ready ? 'opacity-0' : '')}
      onValueChange={([next]) => onChange(next)}
      onPointerDown={e => { if (e.button === 0) setPressed(true) }}
      onLostPointerCapture={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)} onPointerUp={() => setPressed(false)} onBlur={() => setPressed(false)} />
    {size.width > 96 && max > min && <Lens width={size.width} fraction={(value - min) / (max - min)}
      down={pressed} onReady={setReady} />}
  </div>
}

const Lens = memo(function Lens({ width, fraction, down, onReady }: {
  width: number; fraction: number; down: boolean; onReady: (ready: boolean) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<GlassViewHandle | null>(null)
  const state = useRef({ x: { x: fraction, v: 0 }, press: { x: 0, v: 0 } })
  const unit = .32
  const pad = 16
  const spec: GlassViewSpec = {
    unit, width: width + pad * 2, height: 84, cursorLight: true,
    step(dt, reduced) {
      const { x, press } = state.current
      if (reduced) {
        x.x = fraction
        press.x = Number(down)
        press.v = x.v = 0
        return false
      }
      const slide = stepSpring(x, fraction, 30, 1, dt)
      const pressMotion = stepSpring(press, Number(down), PRESS.omega, PRESS.zeta, dt)
      return slide || pressMotion
    },
    draw(bg, _fg, tokens, theme) {
      const { x, press } = state.current
      const lens = pressedLens(press.x, { w: 132, h: 68 }, { w: 245, h: 120 }, 1)
      const inset = unit * lens.hx * (1 - .44 * press.x)
      const center = Math.max(inset, Math.min(width - inset, x.x * width))
      drawTrack(bg, { x: pad, y: 32, length: width, height: 10, fillEnd: pad + center,
        track: tokens.track, accent: theme === 'dark' ? '#79dcd0' : '#137a72' })
      const stretch = Math.min(.04, Math.abs(x.v * width) * .00015)
      return { ...lens, x: (pad + center) / unit, y: 32 / unit, stretchX: 1 + stretch, stretchY: 1 - stretch * .45,
        shiftX: -stretch * 60, frostCenter: '#ffffff', frostEdge: '#e9ebef' }
    },
  }
  const current = useRef(spec)
  current.current = spec
  useEffect(() => {
    let alive = true
    // The world and the lesson paper may use different color schemes.
    if (canvas.current) canvas.current.dataset.theme = getComputedStyle(canvas.current).colorScheme
    import('../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/runtime')
      .then(m => m.getGlassRuntime()).then(async runtime => {
        if (!alive || !canvas.current) return
        const handle = await runtime.createView(canvas.current, () => current.current)
        if (!alive) return handle.dispose()
        view.current = handle
        onReady(true)
      }).catch(() => { if (alive) onReady(false) })
    return () => {
      alive = false
      view.current?.dispose()
      view.current = null
      onReady(false)
    }
  }, [onReady])
  useEffect(() => { view.current?.invalidate() })
  return <canvas ref={canvas} aria-hidden="true" data-lab-lens=""
    className="pointer-events-none absolute -top-3.5 -left-4 h-[84px]" style={{ width: width + pad * 2 }} />
})
