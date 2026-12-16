import { Fragment, memo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { evaluatePrediction, isInteractionBlock, readingDifference, type InteractionBlock, type RangeActivity } from '@/lib/interaction'
import { cn } from '@/lib/utils'

export const InteractionLab = memo(function InteractionLab({ lab }: { lab: unknown }) {
  if (!isInteractionBlock(lab)) {
    return <p role="status" className="text-sm text-muted-foreground">实验资料待核，暂不判分。</p>
  }
  // The protocol has no revision ID. Reset even when only a source or one tick changes.
  return <Prediction key={JSON.stringify(lab)} lab={lab} />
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

function Prediction({ lab }: { lab: InteractionBlock }) {
  const { sources, activity, checkpoint } = lab
  const [feedback, setFeedback] = useState<ReturnType<typeof evaluatePrediction>>(null)
  const question = useRef<HTMLParagraphElement>(null)
  const highlight = feedback && activity.kind !== 'range' ? activity.highlight : undefined

  function predict(id: string | null) {
    setFeedback(evaluatePrediction(lab, id))
    question.current?.focus({ preventScroll: true })
  }

  return (
    <div className="nodrag nowheel @container min-w-0 space-y-4 text-sm leading-6 wrap-anywhere">
      <p className="text-[15px] leading-7">{lab.goal}</p>
      <div className={cn('grid gap-3', sources.length > 1 && '@lg:grid-cols-2')}>
        {sources.map((source, index) => (
          <figure key={source.id} className="min-w-0 space-y-1 border-l-2 border-primary/25 pl-3">
            <figcaption className="text-xs leading-5 text-muted-foreground" title={source.material_id}>
              <span className="font-medium text-foreground">材料{'甲乙丙丁'[index]}</span> · 第 {source.page} 页
            </figcaption>
            <blockquote className="whitespace-pre-wrap">
              <Quote text={source.quote} highlight={feedback && activity.kind === 'compare'
                && source.id !== checkpoint.correct_id ? activity.contrast : highlight} />
            </blockquote>
          </figure>
        ))}
      </div>
      <Separator />
      <div className="space-y-2.5">
        {!feedback && activity.kind === 'range' && (
          <p className="text-muted-foreground">
            起点{activity.output_label} <span className="font-medium text-foreground tabular-nums">
              {activity.values[activity.initial][1]} {activity.output_unit}
            </span>
          </p>
        )}
        <p ref={question} tabIndex={-1} className="font-semibold outline-none">{checkpoint.question}</p>
        {!feedback ? (
          <div role="group" aria-label="预测选项" className="flex flex-wrap gap-2">
            {checkpoint.options.map(option => (
              <Button key={option.id} type="button" variant="outline" onClick={() => predict(option.id)}
                className="h-auto max-w-full min-w-16 whitespace-normal shadow-none">
                {option.label}
              </Button>
            ))}
            <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => predict(null)}>
              跳过预测
            </Button>
          </div>
        ) : (
          <>
            <div role="status" className="space-y-1">
              <p className={cn('w-fit font-medium',
                feedback.result !== 'skipped' && 'rounded-md px-2 py-1',
                feedback.result === 'correct' && 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
                feedback.result === 'incorrect' && 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200')}>
                {feedback.result === 'skipped' && <>已跳过预测，答案是「{feedback.answer}」。</>}
                {feedback.result === 'correct' && <>预测正确，你选择了「{feedback.selected}」。</>}
                {feedback.result === 'incorrect' && <>你选择了「{feedback.selected}」，正确答案是「{feedback.answer}」。</>}
              </p>
              <p className="whitespace-pre-wrap tabular-nums">{checkpoint.explanation}</p>
            </div>
            {activity.kind === 'range' && <RangeExplorer activity={activity} />}
            <Button type="button" size="sm" variant="ghost" onClick={() => {
              setFeedback(null)
              question.current?.focus()
            }}>重新预测</Button>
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
