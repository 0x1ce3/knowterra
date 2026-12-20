import { useReadingState } from '@/components/ReadingMemory'
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { StudyButton as Button } from '@/components/StudyGlass'
import { LabSlider } from './LabSlider'

interface StepControlsProps {
  step: number
  length: number
  onChange: (step: number) => void
  nextDisabled?: boolean
  lastReachable?: number
  waitingForAnswer?: boolean
  onReset?: () => void
  playback?: boolean
}

export function StepControls({ step, length, onChange, nextDisabled, lastReachable, waitingForAnswer, onReset, playback }: StepControlsProps) {
  const gateId = useId()
  const gate = lastReachable !== undefined && (lastReachable < length - 1 || nextDisabled && waitingForAnswer)
  const root = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useReadingState('StepControls.speed', 1)
  const stop = nextDisabled || step >= (lastReachable ?? length - 1)
  const advance = useRef(onChange)
  useEffect(() => { advance.current = onChange }, [onChange])
  useEffect(() => {
    if (!playing) return
    const host = root.current
    const hidden = () => !host?.isConnected || document.hidden || !!host.closest('[hidden],[inert],[aria-hidden="true"]')
    if (stop || hidden()) { setPlaying(false); return }
    const pause = () => { if (hidden()) setPlaying(false) }
    const observer = new MutationObserver(pause)
    for (let el: HTMLElement | null = host; el; el = el.parentElement)
      observer.observe(el, { attributeFilter: ['hidden','inert','aria-hidden'] })
    document.addEventListener('visibilitychange', pause)
    const timer = window.setTimeout(() => {
      if (hidden()) setPlaying(false)
      else advance.current(step + 1)
    }, 1500 / speed)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', pause)
      clearTimeout(timer)
    }
  }, [playing, speed, step, stop])
  const seek = (n: number) => { setPlaying(false); onChange(n) }
  if (length <= 1) return null
  return (
    <div ref={root} className="study-dock study-transport mt-2 flex flex-wrap items-center gap-1">
      {playback && <>
        <Button size="icon-sm" type="button" aria-label={playing ? '暂停演示' : '播放演示'}
          disabled={stop} onClick={() => setPlaying(!playing)}>{playing ? <Pause /> : <Play />}</Button>
        <Button size="sm" type="button" variant="outline" className="min-w-12 px-1 tabular-nums"
          aria-label={'播放速度 ' + speed + ' 倍'} onClick={() => setSpeed(speed === 2 ? .5 : speed * 2)}>{speed}×</Button>
      </>}
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label="重置演示"
        onClick={() => { setPlaying(false); if (onReset) onReset(); else onChange(0) }}
      >
        <RotateCcw className="size-3.5" />
      </Button>
      <div className="study-scrubber min-w-0 flex-1">
        <LabSlider label="演示进度" describedBy={gate ? gateId : undefined}
          valueText={`第 ${step + 1} 步，共 ${length} 步`} min={0} max={length - 1} step={1} value={step}
          onChange={value => seek(Math.min(value, lastReachable ?? length - 1))} />
      </div>
      <Badge variant="secondary" className="ml-auto min-w-12 justify-center font-mono text-xs tabular-nums">
        {step + 1} / {length}
      </Badge>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="上一步"
          disabled={step === 0}
          onClick={() => seek(step - 1)}
        >
          <ChevronLeft className="size-3.5" />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="下一步"
          disabled={stop}
          onClick={() => seek(step + 1)}
        >
          <ChevronRight className="size-3.5" />
        </Button>
      </div>
      {gate && <p id={gateId} role="status" className="w-full px-1 text-xs leading-5 text-muted-foreground">
        {step === lastReachable ? '已停在预测点，完成上方判断后继续。' : `第 ${lastReachable + 1} 步有预测，播放和拖动都会停在那里。`}
      </p>}
    </div>
  )
}
