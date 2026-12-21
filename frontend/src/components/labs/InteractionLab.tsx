import { AskExperiment, StudyButton } from '@/components/StudyGlass'
import { createContext, Fragment, memo, useContext, useRef } from 'react'
import { useReadingNumber, useReadingState } from '../ReadingMemory'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { LabSlider } from './LabSlider'
import { inspectEvidence, isInteractionBlock, observeRange, type InteractionBlock, type RangeActivity } from '@/lib/interaction'
import { guidance, readSession, saveSession, sessionKey, updateAttempt, type InteractionSession } from '@/lib/interaction-guidance'
import { cn } from '@/lib/utils'

export const LabSessionScope = createContext<string | null>(null)

export const InteractionLab = memo(function InteractionLab({ lab }: { lab: unknown }) {
  const scope = useContext(LabSessionScope)
  if (!isInteractionBlock(lab)) {
    return <p role="status" className="text-sm text-muted-foreground">实验资料待核，暂不判分。</p>
  }
  // The protocol has no revision ID. Reset even when only a source or one tick changes.
  const content = JSON.stringify(lab)
  const storageKey = sessionKey(scope, content)
  return <Prediction key={storageKey ?? content} lab={lab} storageKey={storageKey} />
})

function Quote({ text, highlight }: { text: string; highlight?: string }) {
  if (!highlight) return text
  return text.split(highlight).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <mark className="bg-amber-200 font-medium text-amber-950">{highlight}</mark>}
      {part}
    </Fragment>
  ))
}

function useControls(name: string, lab?: InteractionBlock) {
  const range = lab?.activity.kind === 'range' ? lab.activity : undefined
  const center = range ? range.observe === 'increments' ? range.initial + 1 : range.target : 0
  const [index, seek] = useReadingNumber(name + '.tick', center, 0, (range?.values.length ?? 1) - 1)
  const [reference, anchor] = useReadingNumber(name + '.anchor', range?.initial ?? 0, 0, (range?.values.length ?? 1) - 1)
  const [selected, inspect] = useReadingNumber(name + '.inspection', -1, -1, (lab?.sources.length ?? 0) - 1)
  return { index, seek, reference, anchor, inspection: lab?.sources[selected]?.id, inspect }
}

function Prediction({ lab: original, storageKey }: { lab: InteractionBlock; storageKey: string | null }) {
  // Independent local attempts. Swapping tasks unmounts the old evidence and
  // controls so a learner can't see the previous solution behind a new task.
  const [session, setSession] = useReadingState('attempts', () => readSession(storageKey, original))
  const { practice, main, extra } = session
  const lab: InteractionBlock = practice && original.variant ? original.variant : original
  const attempt = practice ? extra : main
  const { sources, activity, checkpoint, teaching } = lab
  const question = useRef<HTMLParagraphElement>(null)
  const resolved = attempt.phase === 'resolved'
  const highlight = resolved && activity.kind !== 'range' ? activity.highlight : undefined
  const answerLabel = (id: string) => checkpoint.options.find(option => option.id === id)?.label
  const correct = checkpoint.correct_id === attempt.selected
  const first = attempt.first
  const corrected = correct && first !== undefined && first !== null && first !== checkpoint.correct_id
  const baseControls = useControls('main', original)
  const extraControls = useControls('variant', original.variant)
  const { index, seek, reference, anchor, inspection, inspect } = practice ? extraControls : baseControls
  const [expanded, expand] = useReadingState('details', true)
  const reading = resolved && activity.kind === 'range' ? observeRange(activity, index, reference) : null
  const evidence = inspectEvidence(lab, resolved ? inspection ?? undefined : attempt.selected, resolved)

  function remember(next: InteractionSession) {
    setSession(next)
    saveSession(storageKey, original, next)
  }

  function act(action: Parameters<typeof updateAttempt>[2]) {
    remember({ ...session, [practice ? 'extra' : 'main']: updateAttempt(lab, attempt, action) })
    question.current?.focus({ preventScroll: true })
    // Updating a reading can insert the entire derivation above the question.
    // Keep feedback within reach without moving the world behind the reader.
    requestAnimationFrame(() => {
      const target = question.current
      const reader = target?.closest('[data-lesson-scroll]')
      if (!target || !reader) return
      const bounds = reader.getBoundingClientRect(), box = target.getBoundingClientRect()
      if (box.top < bounds.top || box.bottom > bounds.bottom - 96) reader.scrollTop += box.top - bounds.top - 18
    })
  }

  function switchTask() {
    remember({ ...session, practice: !practice })
    requestAnimationFrame(() => question.current?.focus())
  }

  return (
    <div className="nodrag nowheel @container/task min-w-0 space-y-3 text-sm leading-6 wrap-anywhere">
      {practice && <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">独立练习 · {lab.title}</h3>
        <Button type="button" size="sm" variant="outline" onClick={switchTask}>回看原题</Button>
      </div>}
      <div className="grid min-w-0 items-start gap-4 @[43rem]/task:grid-cols-[minmax(0,1.06fr)_minmax(0,1fr)] @[43rem]/task:gap-6">
        <div className="min-w-0 space-y-3 @[43rem]/task:sticky @[43rem]/task:top-4" aria-label="实验操作" role="group">
          <p className="text-[15px] leading-7">{lab.goal}</p>
          <div className="grid min-w-0 gap-3">
            {sources.map((source, index) => (
              <figure key={source.id} className={cn('min-w-0 space-y-1 border-l-2 pl-3',
                activity.kind === 'compare' && (resolved ? inspection ?? checkpoint.correct_id : attempt.selected) === source.id
                  ? 'border-primary' : 'border-primary/25')}>
                <figcaption className="text-xs leading-5 text-muted-foreground" title={source.material_id}>
                  <span className="font-medium text-foreground">材料{'甲乙丙丁'[index]}</span> · 第 {source.page} 页
                </figcaption>
                <blockquote className="whitespace-pre-wrap">
                  <Quote text={source.quote} highlight={resolved && activity.kind === 'compare'
                    && source.id !== checkpoint.correct_id ? activity.contrast : highlight} />
                </blockquote>
              </figure>
            ))}
          </div>
          {resolved && activity.kind === 'range' && <RangeExplorer activity={activity} index={index} setIndex={seek} />}
          {resolved && activity.kind === 'compare' && <div className="flex flex-wrap gap-2">
            {sources.map(source => <Button key={source.id} size="sm" variant="outline"
              aria-pressed={(inspection ?? checkpoint.correct_id) === source.id}
              onClick={() => inspect(sources.indexOf(source))}>核对{answerLabel(source.id)}</Button>)}
          </div>}
          {evidence && 'verb' in evidence && <Card className="gap-2 bg-muted/40 p-3 shadow-none">
            <span className="text-xs text-muted-foreground">{resolved ? '原文中的直接关系' : attempt.selected ? '你的假设 · 待核对' : '只找直接相连的一步'}</span>
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              <Badge variant="secondary" className="max-w-full whitespace-normal">{evidence.from}</Badge>
              <span>{evidence.verb} →</span>
              <Badge variant="secondary" className="max-w-full whitespace-normal">{evidence.to}</Badge>
            </div>
            {!resolved && <p>{evidence.note}</p>}
          </Card>}
        </div>
        <aside aria-label="联动讲解" className="study-notes min-w-0 space-y-3 p-3 @[43rem]/task:p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-primary">
            <span>{!resolved ? attempt.phase === 'predict' ? '先做判断' : '回到依据' : '对照讲解'}</span>
            <Separator className="min-w-0 flex-1" />
          </div>
          {reading && activity.kind === 'range' && <>
            <div className="space-y-2 tabular-nums" aria-live="polite" aria-atomic="true" aria-label="当前读数讲解">
              <p className="font-medium">{reading.total}</p>
              {reading.comparison && <p className="text-primary">{reading.comparison.label} · {reading.comparison.calculation}</p>}
              {reading.steps.map(step => <div key={step.label} className="border-l-2 border-primary/30 pl-3">
                <p className="text-xs text-muted-foreground">{step.label}</p>
                <p className="font-medium">{step.calculation}</p>
              </div>)}
              <p>{reading.observation}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="h-auto max-w-full whitespace-normal"
                disabled={reference === index}
                onClick={() => anchor(index)}>以 {reading.current} 为参照</Button>
              {reference !== activity.initial && <>
                <Button size="sm" variant="outline" onClick={() => seek(reference)}>回到参照点</Button>
                <Button size="sm" variant="ghost" onClick={() => anchor(activity.initial)}>恢复原题参照</Button>
              </>}
            </div>
          </>}
          {evidence && 'label' in evidence && <div aria-live="polite" className="space-y-1">
            <p className="font-medium">{evidence.label}{evidence.quote && <> · 「{evidence.quote}」</>}</p>
            <p>{evidence.note}</p>
          </div>}
          <div className="space-y-2.5">
            {!resolved && activity.kind === 'range' && (
              <p className="text-muted-foreground">
                起点{activity.output_label} <span className="font-medium text-foreground tabular-nums">
                  {activity.values[activity.initial][1]} {activity.output_unit}
                </span>
              </p>
            )}
            <p ref={question} tabIndex={-1} className="font-semibold outline-none">{resolved && reading && '原题 · '}{checkpoint.question}</p>
            {first !== undefined && (
              <p className="text-xs text-muted-foreground">
                {first === null ? '首次未作答' : <>首次选择 · {answerLabel(first)}</>}
              </p>
            )}
            {attempt.phase === 'predict' ? (
              <div role="group" aria-label="预测选项" className="flex flex-wrap gap-2">
                {checkpoint.options.map(option => (
                  <StudyButton key={option.id} type="button" variant="outline" onClick={() => act({ type: 'choose', id: option.id })}
                    className="h-auto min-h-9 max-w-full min-w-16 whitespace-normal px-4 py-2 shadow-none">
                    {option.label}
                  </StudyButton>
                ))}
                <Button type="button" variant="secondary" onClick={() => act({ type: 'uncertain' })}>我不确定</Button>
                <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => act({ type: 'skip' })}>
                  跳过预测
                </Button>
              </div>
            ) : !resolved ? (
              <div className="space-y-3">
                <div role="status" className="space-y-1 border-l-2 border-amber-400 pl-3">
                  <p className="font-medium">
                    {attempt.selected ? <>你选了「{answerLabel(attempt.selected)}」，再核对一步。</> : '先从材料里找一个线索。'}
                  </p>
                  <p>{guidance(lab, attempt)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StudyButton type="button" size="sm" onClick={() => act({ type: 'retry' })}>再试一次</StudyButton>
                  {!attempt.clue && <StudyButton type="button" size="sm" variant="outline" onClick={() => act({ type: 'clue' })}>查看线索</StudyButton>}
                  <StudyButton type="button" size="sm" variant="ghost" onClick={() => act({ type: 'reveal' })}>查看完整解析</StudyButton>
                </div>
              </div>
            ) : (
              <>
                <div role="status" className="space-y-1">
                  <p className={cn('w-fit font-medium',
                    correct && 'rounded-md bg-emerald-50 px-2 py-1 text-emerald-900')}>
                    {correct ? (corrected ? '订正正确' : '预测正确') : '核对答案'} · {answerLabel(checkpoint.correct_id)}
                  </p>
                  <p className="whitespace-pre-wrap tabular-nums">{checkpoint.explanation}</p>
                </div>
                {teaching && <Collapsible open={expanded} onOpenChange={expand}>
                  <CollapsibleTrigger asChild><Button size="sm" variant="outline">{expanded ? '收起推理' : '为什么这样判断'}</Button></CollapsibleTrigger>
                  <CollapsibleContent className="space-y-2 pt-2">
                    <p>{teaching.why}</p>
                    {teaching.transfer && <p>{teaching.transfer}</p>}
                  </CollapsibleContent>
                </Collapsible>}
                <div className="flex flex-wrap gap-2">
                  {!practice && original.variant && <Button type="button" size="sm" onClick={switchTask}>独立试一题</Button>}
                  <Button type="button" size="sm" variant="ghost" onClick={() => act({ type: 'retry' })}>重新预测</Button>
                </div>
              </>
            )}
          </div>
          <AskExperiment describe={() => [
            lab.title, checkpoint.question,
            attempt.selected && '我选了「' + answerLabel(attempt.selected) + '」',
            reading && activity.kind === 'range' && [
              '当前' + activity.input_label, reading.current,
              activity.output_label, activity.values[index][1], activity.output_unit,
            ].filter(Boolean).join(' '),
            reading?.total,
            evidence && 'label' in evidence && '正在核对「' + evidence.label + '」',
            reading?.comparison?.calculation,
          ].filter(Boolean).join('，')} />
        </aside>
      </div>
    </div>
  )
}

function RangeExplorer({ activity, index, setIndex }: { activity: RangeActivity; index: number; setIndex: (n: number) => void }) {
  // Only the index moves. The server's decimal strings and the prediction stay intact.
  const { values, initial, target, input_label, input_unit, output_label, output_unit } = activity
  const [input, output] = values[index]
  return (
    <div className="space-y-3 rounded-lg bg-muted/60 p-4">
      <dl aria-live="polite" aria-atomic="true"
        className="grid grid-cols-2 gap-2 tabular-nums">
        <div>
          <dt className="text-xs text-muted-foreground">当前{input_label}</dt>
          <dd className="text-base font-medium">{input} {input_unit}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">当前{output_label}</dt>
          <dd className="text-base font-semibold text-primary">{output} {output_unit}</dd>
        </div>
      </dl>
      <LabSlider label={input_label} min={0} max={values.length - 1} step={1} value={index}
        valueText={`${input_label} ${input} ${input_unit}，${output_label} ${output} ${output_unit}`} onChange={setIndex} />
      <div className="flex flex-wrap gap-2">
        <StudyButton type="button" size="sm" variant="outline" disabled={index === 0}
          onClick={() => setIndex(index - 1)}>前一格</StudyButton>
        <StudyButton type="button" size="sm" variant="outline" disabled={index === values.length - 1}
          onClick={() => setIndex(index + 1)}>后一格</StudyButton>
        {activity.boundaries?.map(i => (
          <StudyButton type="button" size="sm" key={i} className="max-w-full h-auto whitespace-normal"
            onClick={() => setIndex(i)}>分界 · {values[i][0]} {input_unit}</StudyButton>
        ))}
        <StudyButton type="button" size="sm" variant="outline" onClick={() => setIndex(initial)}>回到起点</StudyButton>
        <StudyButton type="button" size="sm" variant="outline" onClick={() => setIndex(target)}>回到目标</StudyButton>
      </div>
    </div>
  )
}
