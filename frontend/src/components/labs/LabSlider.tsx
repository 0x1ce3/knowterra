import { memo, useEffect, useRef, useState } from 'react'
import { Slider } from '@/components/ui/slider'
import { useElementSize } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/shared'
import { drawTrack } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/draw'
import { PRESS, pressedLens, saturate, stepSpring } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/physics'
import type { GlassViewSpec, GlassViewHandle } from '../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/runtime'

type Props = {
  valueText?: string; describedBy?: string
  label: string; value: number; min: number; max: number; step: number
  onChange: (value: number) => void
}

// Radix owns all input and focus. Only the optics use the shared WebGL2
// renderer. An unavailable GPU leaves a real Shadcn slider.
export function LabSlider({ label, valueText, describedBy, value, min, max, step, onChange }: Props) {
  const [ready, setReady] = useState(false)
  const [pressed, setPressed] = useState(false)
  const [host, size] = useElementSize<HTMLDivElement>()
  const pointer = useRef<number | null>(null)
  const release = () => { pointer.current = null; setPressed(false) }
  useEffect(() => {
    if (!pressed) return
    window.addEventListener('blur', release)
    return () => window.removeEventListener('blur', release)
  }, [pressed])
  return <div ref={host} data-lab-slider="" data-pressed={pressed || undefined}
    className="relative mx-2 min-w-0 rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
    <Slider min={min} max={max} step={step} value={[value]} aria-label={label} aria-valuetext={valueText} aria-describedby={describedBy}
      className={'h-10 cursor-grab active:cursor-grabbing ' + (ready ? 'opacity-0' : '')}
      onValueChange={([next]) => onChange(next)}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary || pointer.current !== null) {
          e.preventDefault()
          return
        }
        pointer.current = e.pointerId
        setPressed(true)
      }}
      onLostPointerCapture={e => { if (e.pointerId === pointer.current) release() }}
      onPointerUp={e => { if (e.pointerId === pointer.current) release() }}
      onPointerCancel={e => { if (e.pointerId === pointer.current) release() }} onBlur={release} />
    {size.width > 0 && max > min && <Lens width={size.width} fraction={saturate((value - min) / (max - min))}
      down={pressed} onReady={setReady} />}
  </div>
}

const Lens = memo(function Lens({ width, fraction, down, onReady }: {
  width: number; fraction: number; down: boolean; onReady: (ready: boolean) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<GlassViewHandle | null>(null)
  const state = useRef({ x: { x: fraction, v: 0 }, press: { x: 0, v: 0 }, stretch: 0 })
  // RangeSlider's 32-unit track, 245 × 120 pressed lens, 22-unit lead,
  // velocity filter and spring. Scale the whole optical frame on short tracks.
  // The real Slider stays at full hit height and owns the reachable value.
  const unit = Math.min(12 / 32, width / 320)
  const pad = 80 * unit
  const length = width / unit
  const spec: GlassViewSpec = {
    onPaint: onReady, unit, width: width + pad * 2, height: 300 * unit, cursorLight: true,
    step(dt, reduced) {
      const sim = state.current
      if (reduced) {
        sim.x.x = fraction
        sim.press.x = Number(down)
        sim.x.v = sim.press.v = sim.stretch = 0
        return false
      }
      const slide = stepSpring(sim.x, fraction, 30, 1, dt)
      const press = stepSpring(sim.press, Number(down), PRESS.omega, PRESS.zeta, dt)
      const stretch = Math.max(-.04, Math.min(.04, sim.x.v * length * 3e-5 * 3))
      sim.stretch += (stretch - sim.stretch) * Math.min(1, dt * 18)
      return slide || press || Math.abs(sim.stretch) > 1e-4
    },
    draw(bg, _fg, tokens, theme) {
      const { x, press, stretch } = state.current
      const lens = pressedLens(press.x, { w: 132, h: 68 }, { w: 245, h: 120 }, 1)
      const hold = saturate(press.x)
      const inset = lens.hx * (1 - .44 * hold)
      const center = Math.min(length - inset, Math.max(inset, x.x * length - 22 * hold))
      drawTrack(bg, { x: pad, y: pad, length: width, height: 32 * unit, fillEnd: pad + x.x * width,
        track: tokens.track, accent: theme === 'dark' ? '#79dcd0' : '#137a72' })
      return { ...lens, x: 80 + center, y: 80,
        stretchX: 1 + Math.abs(stretch), stretchY: 1 - Math.abs(stretch) * .45,
        shiftX: -stretch * 60, frostCenter: '#ffffff', frostEdge: '#e9ebef' }
    },
  }
  const current = useRef(spec)
  current.current = spec
  useEffect(() => {
    let alive = true
    // Let the shared runtime follow theme changes even during an active experiment.
    import('../../../prototypes/V4.7-实验交互/src/components/liquid-glass/controls/glass/runtime')
      .then(m => m.getGlassRuntime()).then(async runtime => {
        if (!alive || !canvas.current) return
        const handle = await runtime.createView(canvas.current, () => current.current)
        if (!alive) return handle.dispose()
        view.current = handle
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
    className="pointer-events-none absolute max-w-none"
    style={{ left: -pad, top: 20 - pad, width: width + pad * 2, height: 300 * unit }} />
})
