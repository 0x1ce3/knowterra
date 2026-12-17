import { createContext, Fragment, memo, useContext, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { isInteractionBlock, readingDifference, type InteractionBlock, type RangeActivity } from '@/lib/interaction'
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
      {index > 0 && <mark className="bg-amber-200 font-medium text-amber-950 dark:bg-amber-800 dark:text-amber-50">{highlight}</mark>}
      {part}
    </Fragment>
  ))
}

function Prediction({ lab: original, storageKey }: { lab: InteractionBlock; storageKey: string | null }) {
  // Independent local attempts. Swapping tasks unmounts the old evidence and
  // controls so a learner can't see the previous solution behind a new task.
  const [session, setSession] = useState(() => readSession(storageKey, original))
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

  function remember(next: InteractionSession) {
    setSession(next)
    saveSession(storageKey, original, next)
  }

  function act(action: Parameters<typeof updateAttempt>[2]) {
    remember({ ...session, [practice ? 'extra' : 'main']: updateAttempt(lab, attempt, action) })
    question.current?.focus({ preventScroll: true })
  }

  function switchTask() {
    remember({ ...session, practice: !practice })
    requestAnimationFrame(() => question.current?.focus())
  }

  return (
    <div className="nodrag nowheel @container min-w-0 space-y-4 text-sm leading-6 wrap-anywhere">
      {practice && <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">独立练习 · {lab.title}</h3>
        <Button type="button" size="sm" variant="outline" onClick={switchTask}>回看原题</Button>
      </div>}
      <p className="text-[15px] leading-7">{lab.goal}</p>
      <div className={cn('grid gap-3', sources.length > 1 && '@lg:grid-cols-2')}>
        {sources.map((source, index) => (
          <figure key={source.id} className="min-w-0 space-y-1 border-l-2 border-primary/25 pl-3">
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
      <Separator />
      <div className="space-y-2.5">
        {!resolved && activity.kind === 'range' && (
          <p className="text-muted-foreground">
            起点{activity.output_label} <span className="font-medium text-foreground tabular-nums">
              {activity.values[activity.initial][1]} {activity.output_unit}
            </span>
          </p>
        )}
        <p ref={question} tabIndex={-1} className="font-semibold outline-none">{checkpoint.question}</p>
        {first !== undefined && (
          <p className="text-xs text-muted-foreground">
            {first === null ? '首次未作答' : <>首次选择 · {answerLabel(first)}</>}
          </p>
        )}
        {attempt.phase === 'predict' ? (
          <div role="group" aria-label="预测选项" className="flex flex-wrap gap-2">
            {checkpoint.options.map(option => (
              <Button key={option.id} type="button" variant="outline" onClick={() => act({ type: 'choose', id: option.id })}
                className="h-auto max-w-full min-w-16 whitespace-normal shadow-none">
                {option.label}
              </Button>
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
              <Button type="button" size="sm" onClick={() => act({ type: 'retry' })}>再试一次</Button>
              {!attempt.clue && <Button type="button" size="sm" variant="outline" onClick={() => act({ type: 'clue' })}>查看线索</Button>}
              <Button type="button" size="sm" variant="ghost" onClick={() => act({ type: 'reveal' })}>查看完整解析</Button>
            </div>
          </div>
        ) : (
          <>
            <div role="status" className="space-y-1">
              <p className={cn('w-fit font-medium',
                correct && 'rounded-md bg-emerald-50 px-2 py-1 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200')}>
                {correct ? (corrected ? '订正正确' : '预测正确') : '核对答案'} · {answerLabel(checkpoint.correct_id)}
              </p>
              <p className="whitespace-pre-wrap tabular-nums">{checkpoint.explanation}</p>
              {teaching && <p>{teaching.why}</p>}
            </div>
            {activity.kind === 'range' && <RangeExplorer activity={activity} />}
            {teaching?.transfer && <p>{teaching.transfer}</p>}
            <div className="flex flex-wrap gap-2">
              {!practice && original.variant && <Button type="button" size="sm" onClick={switchTask}>独立试一题</Button>}
              <Button type="button" size="sm" variant="ghost" onClick={() => act({ type: 'retry' })}>重新预测</Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function RangeExplorer({ activity }: { activity: RangeActivity }) {
  // Only the index moves. The server's decimal strings and the prediction stay intact.
  const { values, initial, target, input_label, input_unit, output_label, output_unit } = activity
  const [index, setIndex] = useState(activity.observe === 'increments' ? initial + 1 : target)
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
      <Slider aria-label={input_label} className="h-7" min={0} max={values.length - 1} step={1}
        value={[index]} onValueChange={([value]) => setIndex(value)} />
      <div className="grid gap-2 tabular-nums @sm:grid-cols-2">
        {[index - 1, index].map(i => (
          <div key={i} className="text-xs leading-5">
            {i < 0 || i + 1 >= values.length ? (
              <span className="text-muted-foreground">{i < 0 ? '已到最小刻度' : '已到最大刻度'}</span>
            ) : (
              <>
                <span className="text-muted-foreground">{values[i][0]} → {values[i + 1][0]} {input_unit}</span>
                <p className="font-medium">{output_label} {readingDifference(values[i][1], values[i + 1][1])} {output_unit}</p>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={index === 0}
          onClick={() => setIndex(index - 1)}>前一格</Button>
        <Button type="button" size="sm" variant="outline" disabled={index === values.length - 1}
          onClick={() => setIndex(index + 1)}>后一格</Button>
        {activity.boundaries?.map(i => (
          <Button type="button" size="sm" key={i} className="max-w-full h-auto whitespace-normal"
            onClick={() => setIndex(i)}>分界 · {values[i][0]} {input_unit}</Button>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => setIndex(initial)}>回到起点</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setIndex(target)}>回到目标</Button>
      </div>
    </div>
  )
}
