import { useReadingState } from '@/components/ReadingMemory'
import dagre from '@dagrejs/dagre'
import { useEffect, useId, useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { LabBlock, LabFrame, LegacyLabBlock } from '@/lib/api'
import { InteractionLab } from './InteractionLab'
import { StepControls } from './StepControls'

interface Point { x: number; y: number }

function graphLayout(frame: LabFrame) {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'TB', ranksep: 50, nodesep: 30, marginx: 34, marginy: 34 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const node of frame.nodes) graph.setNode(node.id, { width: 62, height: 42 })
  for (const edge of frame.links) graph.setEdge(edge.source, edge.target)
  dagre.layout(graph)
  return new Map<string, Point>(frame.nodes.map(node => [node.id, graph.node(node.id)]))
}

function chainLayout(frame: LabFrame) {
  const detached = frame.id === 'save-successor' ? frame.focus[0] : undefined
  const attached = frame.nodes.filter(node => node.id !== detached)
  const positions = new Map<string, Point>(attached.map((node, index) => [node.id, { x: 50 + index * 115, y: 56 }]))
  if (detached) {
    const link = frame.links.find(edge => edge.source === detached)
    const successor = link ? positions.get(link.target) : undefined
    positions.set(detached, { x: successor ? successor.x - 50 : 50 + (attached.length - 1) * 115, y: 126 })
  }
  return positions
}

function LabBoard({ frame, positions, directed }: {
  frame: LabFrame; positions: Map<string, Point>; directed: boolean
}) {
  const marker = useId()
  const width = Math.max(110, ...Array.from(positions.values(), item => item.x + 50))
  const height = Math.max(100, ...Array.from(positions.values(), item => item.y + 45))
  return (
    <div className="overflow-x-auto rounded-md border bg-muted/25">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img"
        aria-label="当前实验节点与连线" className="mx-auto block">
        <defs>
          <marker id={marker} viewBox="0 0 10 10" refX={9} refY={5} markerWidth={6} markerHeight={6} orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 Z" fill="currentColor" />
          </marker>
        </defs>
        {frame.links.map(link => {
          const from = positions.get(link.source)
          const to = positions.get(link.target)
          if (!from || !to) return null
          const dx = to.x - from.x
          const dy = to.y - from.y
          const scale = Math.max(Math.abs(dx) / 32, Math.abs(dy) / 18)
          const trim = Math.min(0.43, 1 / scale)
          return <line key={`${link.source}-${link.target}`} x1={from.x + dx * trim} y1={from.y + dy * trim}
            x2={to.x - dx * trim} y2={to.y - dy * trim} stroke="currentColor"
            className="text-muted-foreground" strokeWidth={1.7} markerEnd={directed ? `url(#${marker})` : undefined} />
        })}
        {frame.nodes.map(node => {
          const point = positions.get(node.id)
          if (!point) return null
          const focused = frame.focus.includes(node.id)
          const visited = frame.visited.includes(node.id)
          const label = Array.from(node.label)
          return <g key={node.id} transform={`translate(${point.x},${point.y})`}>
            <title>{node.label}</title>
            <rect x={-32} y={-18} width={64} height={36} rx={8}
              className={focused ? 'fill-primary stroke-primary' : visited ? 'fill-muted stroke-muted-foreground' : 'fill-card stroke-border'} />
            <text textAnchor="middle" dominantBaseline="central" className={focused ? 'fill-primary-foreground text-xs' : 'fill-foreground text-xs'}>
              {label.length > 5 ? label.slice(0, 4).join('') + '…' : node.label}
            </text>
          </g>
        })}
      </svg>
    </div>
  )
}

export function GenericLab({ lab }: { lab: LabBlock }) {
  if ((lab?.view === 'chain-insert' || lab?.view === 'bfs') && !('version' in lab) && lab.frames?.length) {
    return <FrameLab lab={lab} />
  }
  return <InteractionLab lab={lab} />
}

function FrameLab({ lab }: { lab: LegacyLabBlock }) {
  const { frames } = lab
  const [step, setStep] = useReadingState('GenericLab.step', 0)
  const [playing, setPlaying] = useState(false)
  const [solved, setSolved] = useReadingState<number[]>('GenericLab.solved', [])
  const [wrong, setWrong] = useReadingState<number | null>('GenericLab.wrong', null)
  const nextGate = frames.findIndex((frame, index) => frame.checkpoint && !solved.includes(index))
  const lastReachable = nextGate < 0 ? frames.length - 1 : nextGate
  const frame = frames[step]
  const checkpoint = frame.checkpoint
  const answered = solved.includes(step)
  const canAdvance = step < lastReachable
  const graph = useMemo(() => lab.view === 'bfs' ? graphLayout(frames[0]) : null, [lab.view, frames])
  const positions = graph ?? chainLayout(frame)
  const labels = new Map(frame.nodes.map(node => [node.id, node.label]))

  useEffect(() => {
    if (!playing || !canAdvance) return
    const timer = window.setTimeout(() => {
      setWrong(null)
      setStep(step + 1)
      if (step + 1 >= lastReachable) setPlaying(false)
    }, 850)
    return () => window.clearTimeout(timer)
  }, [playing, canAdvance, step, lastReachable])

  function goTo(next: number) {
    const reachable = Math.max(0, Math.min(next, lastReachable))
    setPlaying(false)
    if (reachable !== step) {
      setWrong(null)
      setStep(reachable)
    }
  }

  function reset() {
    goTo(0)
    setWrong(null)
    setSolved([])
  }

  return (
    <Card className="bg-card py-4" aria-label={lab.title} tabIndex={0} onKeyDown={event => {
      if (event.target !== event.currentTarget) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        goTo(step + (event.key === 'ArrowLeft' ? -1 : 1))
      }
    }}>
      <CardContent className="@container/frame">
        <div className="grid gap-4 @[44rem]/frame:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-3">
            <LabBoard frame={frame} positions={positions} directed={lab.directed} />
            {lab.view === 'bfs' && (
              <div className="space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-2" aria-label="从队首到队尾">
                  <span>队首 → 队尾</span>
                  {frame.queue.length ? frame.queue.map(id => <Badge variant="outline" key={id}>{labels.get(id)}</Badge>) : <span>空队列</span>}
                </div>
                <p className="text-muted-foreground">已出队 · {frame.visited.map(id => labels.get(id)).join(' → ') || '无'}</p>
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-4">
            <p className="text-sm leading-relaxed" role="status">{frame.text}</p>
            {checkpoint && (
              <section aria-label="步骤预测" className="space-y-2 rounded-md border p-3">
                <p className="text-sm font-medium">{checkpoint.question}</p>
                <div className="flex flex-wrap gap-2">
                  {checkpoint.options.map((option, index) => (
                    <Button type="button" key={option} size="sm"
                      variant={answered && index === checkpoint.answer_index ? 'default' : wrong === index ? 'destructive' : 'outline'}
                      disabled={answered} onClick={() => {
                        if (index === checkpoint.answer_index) {
                          setWrong(null)
                          setSolved(previous => [...previous, step])
                        } else setWrong(index)
                      }}>{option}</Button>
                  ))}
                </div>
                {wrong !== null && <p className="text-sm" role="status">再沿当前连线或队列顺序检查一步。</p>}
                {answered && <p className="text-sm" role="status">{checkpoint.explanation}</p>}
              </section>
            )}
            <div className="flex items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" disabled={!canAdvance} onClick={() => setPlaying(value => !value)}>
                {playing && canAdvance ? '暂停' : '播放'}
              </Button>
              {step === frames.length - 1 && nextGate < 0 && <span className="text-sm" role="status">实验已完成</span>}
            </div>
            <StepControls step={step} length={frames.length} onChange={goTo} onReset={reset}
              lastReachable={lastReachable} nextDisabled={!canAdvance} />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
