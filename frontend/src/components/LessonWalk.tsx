import { AskExperiment, StudyButton } from '@/components/StudyGlass'
import { useReadingNumber, useReadingState } from '@/components/ReadingMemory'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { Block, LessonPage } from '@/lib/api'
import { recursiveFrames } from '@/lib/binary-traversal'
import { canBindLab, traversalNote } from '@/lib/reading-flow'
import { lineLabel, traversalLines } from '@/lib/lesson-media'
import { matchWalk, pairedTraversal, treeSketch } from '@/lib/reading-layout'
import { AnnotatedSlide } from './LessonMedia'
import { LessonText } from './LessonText'
import { TreeSketch } from './TreeSketch'
import { StepControls } from './labs/StepControls'

export function lessonWalk(page: LessonPage, pages: LessonPage[]) {
  const pair = pairedTraversal(page, pages)
  const blocks = page.blocks.filter(b => b.type === 'steps')
  if (!pair || !canBindLab(pair.block, [], []) || blocks.length !== 1 || page.blocks.some(b => b.type === 'prediction')) return
  const { block, code } = pair
  const order = block.default_order ?? 'pre'
  const tree = treeSketch(block.root, block.children)
  if (!tree) return
  const lines = traversalLines(code.text, block.mode, order, block.code_lines)
  const timeline = recursiveFrames(block, order, 'orders', {})
  const frames = matchWalk(blocks[0].steps, timeline, order)
  if (!frames?.length || frames.some(f => !f.phase || !lines[f.phase])) return
  return { ...pair, lines, tree, frames, timeline, steps: blocks[0] }
}

export function LessonWalk({ walk, projectId, onExperiment }: {
  walk: NonNullable<ReturnType<typeof lessonWalk>>
  projectId: string
  onExperiment?: (step:number) => void
}) {
  const [index, select] = useReadingNumber('LessonWalk.index', 0, 0, walk.frames.length - 1)
  const [sourceOpen, setSourceOpen] = useReadingState('LessonWalk.source', false)
  const { tree, frames, lines, code, image, steps } = walk
  const frame = frames[index]
  const step = steps.steps[index]
  const line = lines[frame.phase!]!
  return <section aria-label="同步讲解" className="@container/walk space-y-3">
    <div className="grid items-start gap-4 @[40rem]/walk:grid-cols-[1fr_1.05fr]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2">
          {steps.steps.map((item,i) => <Button key={i} size="sm" variant={i===index ? 'default' : 'outline'}
            aria-current={i===index ? 'step' : undefined} className="h-auto whitespace-normal" onClick={() => select(i)}>
            {i+1} · {item.title}
          </Button>)}
        </div>
        <LessonText className="text-base leading-8" text={step.text} />
        <Card className="gap-2 p-4 shadow-none" aria-live="polite">
          <span className="text-xs font-medium text-primary">{lineLabel(line,code.first_line)}</span>
          <code className="break-all text-sm">{code.text.split('\n')[line-1].trim()}</code>
          <div className="flex flex-wrap items-center gap-1.5 text-sm">调用栈
            {frame.path?.map(id => <Badge key={id} variant={id===frame.node ? 'default':'secondary'}>{id}</Badge>)}
          </div>
          <div className="text-sm">已输出　<strong className="font-mono tracking-wide">{frame.output.join(' ')}</strong></div>
        </Card>
      </div>
      <div className="min-w-0">
        <TreeSketch tree={tree} title={frame.returnedFrom ? '从 '+frame.returnedFrom+' 返回 '+frame.node : '访问 '+frame.node} path={frame.path} />
        <StepControls step={index} length={frames.length} onChange={select} />
      </div>
    </div>
    <div className="flex flex-wrap items-start gap-2">
      <AskExperiment describe={() => [step.title, '第 ' + (index + 1) + ' 步',
        lineLabel(line, code.first_line), '已输出 ' + (frame.output.join(' ') || '空')].join('，')} />
      {onExperiment && <StudyButton onClick={() => onExperiment(walk.timeline.indexOf(frame))}>在实验中推演</StudyButton>}
      {image && <Collapsible open={sourceOpen} onOpenChange={setSourceOpen} className="min-w-0 flex-1">
        <CollapsibleTrigger asChild><Button variant="outline">对照原图 · 第 {image.source.page} 页</Button></CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <AnnotatedSlide projectId={projectId} slide={image} focusNote={traversalNote(image, frame)} />
        </CollapsibleContent>
      </Collapsible>}
    </div>
  </section>
}

export function Derivation({ items, render }: { items: Block[]; render: (block: Block) => React.ReactNode }) {
  const [index, select] = useReadingNumber('derivation.index', 0, 0, items.length - 1)
  const [all, setAll] = useReadingState('derivation.all', false)
  return <Card className="gap-4 p-4 shadow-none" aria-label="推导过程">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Badge variant="secondary">推导 · {items.length} 步</Badge>
      <Button variant="ghost" size="sm" aria-pressed={all} onClick={() => setAll(!all)}>{all ? '分步看' : '看完整推导'}</Button>
    </div>
    {all ? items.map((b,i) => <div className="space-y-2 border-t pt-4" key={i}>{render(b)}</div>) : <>
      <nav aria-label="推导步骤" className="flex flex-wrap gap-1.5">
        {items.map((b,i) => <Button key={i} size="sm" className="h-auto max-w-full whitespace-normal text-start" onClick={() => select(i)}
          variant={index===i ? 'default' : 'outline'} aria-current={index===i ? 'step' : undefined}>{i+1} · {b.title}</Button>)}
      </nav>
      <div key={index} aria-live="polite">{render(items[index])}</div>
      <AskExperiment describe={() => '推导第 ' + (index + 1) + ' 步 · ' + items[index].title} />
      <StepControls step={index} length={items.length} onChange={select} />
    </>}
  </Card>
}
