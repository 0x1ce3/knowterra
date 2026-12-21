import { lazy, Suspense, useEffect, useRef, type ReactNode, type ComponentProps } from 'react'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { StudyLens } from './StudyGlass'
import { cn } from '@/lib/utils'

// Keep the kit's lens, including its optical sampling, motion and reduced-motion
// path. Radix remains the owner of focus, arrow navigation and the actual value.
const GlassLens = lazy(() => import('../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-lens'))

function useSegmentGesture() {
  const cancel = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => cancel.current?.(), [])
  return {
    onPointerDownCapture(e: React.PointerEvent<HTMLDivElement>) {
      if (!e.isPrimary || e.button !== 0 || !(e.target as Element).closest('[role=tab],[role=radio]')) return
      cancel.current?.()
      suppressClick.current = false
      const { pointerId, clientX, currentTarget: track } = e
      // GlassLens selects on release with a synthetic click. Touch browsers
      // can then click the *starting* option again due to implicit capture.
      const move = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId && Math.abs(ev.clientX - clientX) >= 4) suppressClick.current = true
      }
      const abort = () => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId }))
      const end = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        window.removeEventListener('pointermove', move, true)
        window.removeEventListener('pointerup', end, true)
        window.removeEventListener('pointercancel', end, true)
        window.removeEventListener('blur', abort)
        cancel.current = null
        if (ev.type !== 'pointerup') return
        const bounds = track.getBoundingClientRect()
        if (ev.clientY < bounds.top - 24 || ev.clientY > bounds.bottom + 24 ||
            ev.clientX < bounds.left - 24 || ev.clientX > bounds.right + 24) {
          suppressClick.current = true
          abort()
        }
      }
      window.addEventListener('pointermove', move, true)
      window.addEventListener('pointerup', end, true)
      window.addEventListener('pointercancel', end, true)
      window.addEventListener('blur', abort)
      cancel.current = abort
    },
    onClickCapture(e: React.MouseEvent<HTMLDivElement>) {
      if (!suppressClick.current || !e.detail || !e.isTrusted) return
      e.preventDefault()
      e.stopPropagation()
    },
  }
}

type Option = { value: string; label: ReactNode; title?: string }
type Segments = { value: string; options: Option[]; label: string; className?: string }

function Face({ selected, children }: { selected: boolean; children: ReactNode }) {
  return <>
    {selected && <span data-glass-highlight="" aria-hidden="true" />}
    <span className="relative z-20 inline-flex items-center gap-1.5">{children}</span>
  </>
}

function Lens({ value }: { value: string }) {
  return <Suspense fallback={null}><GlassLens value={value} orientation="horizontal" /></Suspense>
}

export function GlassTabBar({ value, label, options, className, clear }: Segments & { clear?: boolean }) {
  const gestures = useSegmentGesture()
  return <TabsList data-glass-host="" data-segments="" className={cn('terra-lesson-tabs max-w-full', className)}
    aria-label={label} {...gestures}>
    <StudyLens stationary tinted={!clear} />
    <Lens value={value} />
    {options.map(o => <TabsTrigger key={o.value} value={o.value} title={o.title}
      // Radix normally opens tabs on mousedown. Do not load a quiz or
      // remount a live exercise while the student is still deciding.
      onMouseDown={e => e.preventDefault()}
      onClick={e => {
        if (!e.ctrlKey && e.button === 0) e.currentTarget.focus({ preventScroll: true })
      }}>
      <Face selected={value === o.value}>{o.label}</Face>
    </TabsTrigger>)}
  </TabsList>
}

export function GlassChoices({ value, options, label, onChange, className, size }: Segments & {
  onChange: (value: string) => void
  size?: ComponentProps<typeof ToggleGroup>['size']
}) {
  const gestures = useSegmentGesture()
  return <ToggleGroup type="single" value={value} size={size} aria-label={label}
    onValueChange={v => { if (v && v !== value) onChange(v) }}
    data-glass-host="" data-segments="" className={cn('isolate rounded-full p-1', className)} {...gestures}>
    <Lens value={value} />
    {options.map(o => <ToggleGroupItem key={o.value} value={o.value} title={o.title}>
      <Face selected={value === o.value}>{o.label}</Face>
    </ToggleGroupItem>)}
  </ToggleGroup>
}
