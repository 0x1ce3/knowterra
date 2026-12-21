import { useReadingState } from '@/components/ReadingMemory'
import { useEffect, useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isStaticPreview, type LessonCode, type LessonImage, type LessonPage } from '@/lib/api'
import { lineLabel, searchLines } from '@/lib/lesson-media'
import { cn } from '@/lib/utils'
import { StepControls } from './labs/StepControls'

export function AnnotatedSlide({ projectId, slide, focusNote }: { projectId: string; slide: LessonImage; focusNote?: number }) {
  const [note, setNote] = useReadingState('slide.note', focusNote ?? 0)
  useEffect(() => { if (focusNote !== undefined) setNote(focusNote) }, [focusNote])
  const [loaded, setLoaded] = useState(false)
  const [overlay, setOverlay] = useReadingState('slide.overlay', true)
  const arrow = useId()
  const reading = slide.reading
  const points = reading?.kind === 'current' ? reading.points : null
  const [missing, setMissing] = useState(isStaticPreview)
  const { material_id, page } = slide.source
  const url = `/api/projects/${projectId}/materials/${material_id}/pages/${page}/image`
  return (
    <figure className="@container/media min-w-0 space-y-3 rounded-lg border bg-card p-3">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
        {slide.caption}
        {loaded && (reading || slide.notes.length > 0) && (
          <Button variant="outline" size="sm" aria-pressed={overlay} onClick={() => setOverlay(!overlay)}>{overlay ? '隐藏标注' : '显示标注'}</Button>
        )}
        {!missing && <Button asChild variant="outline" size="sm">
          <a href={url} target="_blank" rel="noreferrer">放大原图</a>
        </Button>}
      </figcaption>
      <div className={cn('grid gap-4', overlay && (reading || slide.notes.length > 0) && '@[41rem]/media:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]')}>
        {missing ? <p className="rounded-md bg-muted p-3 text-sm">当前环境缺少第 {page} 页原图。</p> : (
          <div className="relative self-start rounded border">
            <img src={url} alt={slide.caption} className="block h-auto w-full" onLoad={() => setLoaded(true)}
              onError={() => { setLoaded(false); setMissing(true) }} />
            {loaded && overlay && points && <svg className="pointer-events-none absolute inset-0 size-full"
              aria-label="电流元与场点位矢">
              <defs><marker id={arrow} markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto">
                <path d="M0 0 L6 3 L0 6 Z" fill="context-stroke" />
              </marker></defs>
              {['tip', 'field'].map(key => <line key={key} x1={points.origin[0] + '%'} y1={points.origin[1] + '%'}
                x2={points[key][0] + '%'} y2={points[key][1] + '%'} strokeWidth="3" markerEnd={'url(#' + arrow + ')'}
                stroke={key === 'tip' ? 'var(--chart-1)' : 'var(--chart-2)'} strokeDasharray={key === 'field' ? '6 3' : undefined} />)}
            </svg>}
            {loaded && overlay && slide.notes.map((item, index) => (
              <Button key={index} type="button" size="icon-sm" variant={note === index ? 'default' : 'secondary'}
                aria-label={item.label} aria-pressed={note === index}
                className="absolute rounded-full border border-white"
                style={{ left: `clamp(0px, calc(${item.x}% - ${points ? 0 : 16}px), 100% - 32px)`,
                  top: `clamp(0px, calc(${item.y}% - ${points ? 0 : 16}px), 100% - 32px)` }}
                onClick={() => setNote(index)}>{index + 1}</Button>
            ))}
          </div>
        )}
        {loaded && overlay && <div className="space-y-2 text-sm">
          {(reading || slide.notes.length > 0) && <p className="text-muted-foreground">标注待核 · 第 {page} 页</p>}
          {reading?.relation && <p>图中识读 · {reading.relation}</p>}
          {points && <p>实线 O → A，虚线 O → P。图上两矢量的夹角约 {reading?.angle}°，计算时以题设为准。
            {reading?.direction ? 'I dℓ × r ' + reading.direction + '。' : '两方向近共线，无法可靠判向。'}</p>}
          <ol className="space-y-2">
          {slide.notes.map((item, index) => (
            <li key={index} className={cn('rounded-md border p-2 text-sm', note === index && 'border-primary bg-primary/5')}>
              <Button variant="ghost" size="sm" className="h-auto whitespace-normal px-1 text-start"
                aria-pressed={note === index} onClick={() => setNote(index)}>{index + 1}. {item.label}</Button>
              <p className="px-1 leading-relaxed text-muted-foreground">{item.detail}</p>
            </li>
          ))}
          </ol>
        </div>}
      </div>
    </figure>
  )
}

function binarySteps(values: number[], target: number, lines: ReturnType<typeof searchLines>) {
  const steps: Array<{ left: number; right: number; mid: number | null; line: number | undefined; text: string }> = []
  let left = 1
  let right = values.length
  while (left <= right) {
    const mid = Math.floor((left + right) / 2)
    const value = values[mid - 1]
    if (target === value) {
      steps.push({ left, right, mid, line: lines.found, text: `目标等于 ${value}，返回下标 ${mid}。` })
      return steps
    }
    const smaller = target < value
    steps.push({
      left, right, mid, line: smaller ? lines.smaller : lines.larger,
      text: smaller ? `${target} < ${value}，将 right 改为 ${mid - 1}。` : `${target} > ${value}，将 left 改为 ${mid + 1}。`,
    })
    if (smaller) right = mid - 1
    else left = mid + 1
  }
  steps.push({ left, right, mid: null, line: lines.missing, text: 'left > right，区间为空，返回 −1。' })
  return steps
}

export function SearchTrace({ trace, onLine, codeText }: { trace: NonNullable<LessonPage['trace']>; codeText?: string; onLine: (line: number | null) => void }) {
  const targetId = useId()
  const [input, setInput] = useReadingState('LessonMedia.input', String(trace.target))
  const [index, setIndex] = useReadingState('LessonMedia.index', 0)
  const target = Number(input)
  const steps = input.trim() && Number.isSafeInteger(target) ? binarySteps(trace.values, target, searchLines(codeText ?? '')) : []
  const step = steps[index]
  useEffect(() => { onLine(step?.line ?? null) }, [step?.line, onLine])
  return (
    <section className="@container/media min-w-0 space-y-3 rounded-lg border bg-card p-3" aria-label="二分查找推演">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={targetId} className="text-sm font-medium">目标值</label>
        <Input id={targetId} type="number" value={input} className="w-24" onChange={event => {
          const value = event.target.value
          setInput(value)
          setIndex(0)
        }} />
      </div>
      <StepControls key={input} playback step={index} length={steps.length} onChange={setIndex} />
      {step ? <>
        <ol className="flex flex-wrap gap-1" aria-label="数组与下标">
          {trace.values.map((value, offset) => {
            const position = offset + 1
            return <li key={position} className={cn('flex min-w-10 flex-col rounded border px-1.5 py-1 text-center text-xs',
              step.mid === position ? 'border-primary bg-primary text-primary-foreground' :
              position < step.left || position > step.right ? 'bg-muted text-muted-foreground' : '')}>
              <span>{position}</span><strong>{value}</strong>
            </li>
          })}
        </ol>
        <p aria-live="polite" className="text-sm"><code>left</code> {step.left} · <code>mid</code> {step.mid ?? '—'} · <code>right</code> {step.right} · {step.text}</p>
      </> : <p className="text-sm text-muted-foreground">输入一个整数开始推演。</p>}
    </section>
  )
}

export function AnnotatedCode({ projectId, sourceCode, activeLine, onLine, notesOnly }: {
  notesOnly?: boolean; projectId: string; sourceCode: LessonCode; activeLine: number | null; onLine: (line: number) => void
}) {
  const { material_id, page } = sourceCode.source
  const url = `/api/projects/${projectId}/materials/${material_id}/pages/${page}/image`
  return (
    <figure className="@container/media min-w-0 space-y-3 rounded-lg border bg-card p-3">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
        {notesOnly ? '逐行批注' : '课件源代码'} · 第 {page} 页 · {sourceCode.first_line ? '原页文本行号' : '片段行号'}
        {!isStaticPreview && (
          <Button asChild variant="outline" size="sm">
            <a href={url} target="_blank" rel="noreferrer">查看代码原页</a>
          </Button>
        )}
      </figcaption>
      <div className={cn('grid gap-3', !notesOnly && '@[41rem]/media:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]')}>
        {!notesOnly && <pre className="overflow-x-auto rounded-md bg-muted/60 py-2 text-xs leading-6"><code>
          {sourceCode.text.split('\n').map((line, index) => (
            <span key={index} className={cn('block w-full min-w-max pr-3', activeLine === index + 1 && 'bg-primary/15')}>
              <span aria-hidden className="inline-block w-9 pr-2 text-right text-muted-foreground">{(sourceCode.first_line ?? 1) + index}</span>{line}
            </span>
          ))}
        </code></pre>}
        <ol className="space-y-2">
          {sourceCode.notes.map(note => (
            <li key={note.line} className={cn('rounded border p-2 text-sm', activeLine === note.line && 'border-primary bg-primary/5')}>
              <Button variant="ghost" size="sm" onClick={() => onLine(note.line)}>{lineLabel(note.line, sourceCode.first_line)}</Button>
              <p className="px-2 leading-relaxed text-muted-foreground">{note.detail}</p>
            </li>
          ))}
        </ol>
      </div>
    </figure>
  )
}
