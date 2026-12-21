import { useReadingNumber } from '@/components/ReadingMemory'
import { useEffect, useMemo, useRef } from 'react'
import {
  Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type Node, type NodeProps,
} from '@xyflow/react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { Block } from '@/lib/api'
import { cn } from '@/lib/utils'
import { LessonText } from './LessonText'
import { StepControls } from './labs/StepControls'

type StepContent = Extract<Block, { type: 'steps' | 'diagram' }>

type FlowStepData = {
  index: number
  title: string
  active: boolean
}

function FlowStepNode({ data }: NodeProps<Node<FlowStepData>>) {
  return (
    <Card
      className={cn(
        'w-[168px] cursor-pointer gap-1.5 py-2.5 shadow-xs transition-all',
        data.active
          ? 'border-primary bg-primary text-primary-foreground ring-2 ring-ring/40'
          : 'bg-card hover:border-foreground/40'
      )}
    >
      <Handle type="target" position={Position.Left} className="opacity-0!" />
      <CardContent className="flex items-center gap-2 px-3">
        <Badge
          variant={data.active ? 'secondary' : 'outline'}
          className="size-5 shrink-0 justify-center rounded-full p-0 text-[11px] font-semibold"
        >
          {data.index + 1}
        </Badge>
        <span className="line-clamp-2 text-xs font-semibold leading-snug">{data.title}</span>
      </CardContent>
      <Handle type="source" position={Position.Right} className="opacity-0!" />
    </Card>
  )
}

const flowNodeTypes = { flowStep: FlowStepNode }

function FlowDiagram({ items }: { items: Array<{ title: string; text: string }> }) {
  const [selected, setSelected] = useReadingNumber('InteractiveBlocks.selected', 0, 0, items.length - 1)
  const safeIndex = Math.min(selected, items.length - 1)
  const containerRef = useRef<HTMLDivElement>(null)
  const { fitView } = useReactFlow()

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const fit = () => requestAnimationFrame(() => void fitView({ padding: 0.2 }))
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    return () => observer.disconnect()
  }, [fitView, items.length])

  const nodes: Node<FlowStepData>[] = useMemo(
    () =>
      items.map((item, index) => ({
        id: String(index),
        type: 'flowStep',
        position: { x: index * 204, y: 12 },
        data: { index, title: item.title, active: index === safeIndex },
      })),
    [items, safeIndex]
  )

  const edges: Edge[] = useMemo(
    () =>
      items.slice(1).map((_, index) => ({
        id: `e-${index}-${index + 1}`,
        source: String(index),
        target: String(index + 1),
        type: 'smoothstep',
        animated: index === safeIndex - 1,
        style: {
          stroke: index < safeIndex ? 'var(--primary)' : 'var(--border)',
          strokeWidth: index < safeIndex ? 2 : 1.5,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: index < safeIndex ? 'var(--primary)' : 'var(--muted-foreground)',
        },
      })),
    [items, safeIndex]
  )

  return (
    <div className="space-y-3">
      <div ref={containerRef} className="nodrag nowheel h-[118px] w-full rounded-lg border bg-muted/20">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={flowNodeTypes}
          fitView
          minZoom={0.25}
          maxZoom={1.2}
          fitViewOptions={{ padding: 0.2 }}
          zoomOnScroll={false}
          panOnScroll={false}
          panOnDrag={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          onNodeClick={(_, node) => setSelected(Number(node.id))}
        />
      </div>

      <Card className="gap-1.5 bg-muted/30 py-3.5 shadow-none">
        <CardHeader className="px-4 pb-0">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Badge variant="outline" className="text-[11px]">{safeIndex + 1}</Badge>
            <span>{items[safeIndex].title}</span>
          </CardTitle>
        </CardHeader>
        <CardContent aria-live="polite" className="px-4 text-sm leading-relaxed text-muted-foreground">
          <LessonText text={items[safeIndex].text} />
        </CardContent>
      </Card>

      <StepControls step={safeIndex} length={items.length} onChange={setSelected} />
    </div>
  )
}

function CompareDiagram({ items }: { items: Array<{ title: string; text: string }> }) {
  const [selected, setSelected] = useReadingNumber('InteractiveBlocks.selected', 0, 0, items.length - 1)
  const safeIndex = Math.min(selected, items.length - 1)

  return (
    <div className="space-y-4">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={String(safeIndex)}
        onValueChange={val => {
          if (val !== '') setSelected(Number(val))
        }}
        className="flex-wrap justify-start"
      >
        {items.map((item, index) => (
          <ToggleGroupItem key={index} value={String(index)}>
            {item.title}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((item, index) => {
          const isActive = index === safeIndex
          return (
            <Card
              key={index}
              role="button"
              tabIndex={0}
              onClick={() => setSelected(index)}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setSelected(index)
                }
              }}
              className={cn(
                'cursor-pointer gap-2 py-3.5 shadow-none transition-colors',
                isActive ? 'border-primary bg-accent/50' : 'hover:border-foreground/30'
              )}
            >
              <CardContent className="space-y-1.5 px-4">
                <div className="text-sm font-semibold">{item.title}</div>
                <LessonText className="text-sm leading-relaxed text-muted-foreground" text={item.text} />
              </CardContent>
            </Card>
          )
        })}
      </div>

      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[150px]">项</TableHead>
              <TableHead>特征</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item, index) => (
              <TableRow
                key={index}
                onClick={() => setSelected(index)}
                className={cn('cursor-pointer', index === safeIndex && 'bg-muted/60 font-medium')}
              >
                <TableCell className="text-sm font-medium">{item.title}</TableCell>
                <TableCell className="text-sm text-muted-foreground"><LessonText text={item.text} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

export function InteractiveBlock({ block }: { block: StepContent }) {
  const items = block.type === 'steps' ? block.steps : block.items
  const isFlow = block.type === 'steps' || block.layout === 'flow'

  if (!isFlow) {
    return <CompareDiagram items={items} />
  }

  return (
    <ReactFlowProvider>
      <FlowDiagram items={items} />
    </ReactFlowProvider>
  )
}
