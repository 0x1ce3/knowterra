import { AskExperiment, StudyButton } from '@/components/StudyGlass'
import { useReadingNumber } from '@/components/ReadingMemory'
import { Check, CircleHelp, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Prediction } from '@/lib/api'
import { LessonText } from './LessonText'

type PredictionProps = {
  prediction: Prediction
  answer: number | null
  onAnswer: (option: number) => void
  onRetry?: () => void
  clue?: string
}

export function PredictionPrompt(props: PredictionProps) {
  return <PredictionStep key={JSON.stringify(props.prediction)} {...props} />
}

function PredictionStep({ prediction, answer, onAnswer, onRetry, clue }: PredictionProps) {
  // Keep the surrounding walkthrough paused until correction or explicit reveal.
  const [miss, setMiss] = useReadingNumber('PredictionPrompt.miss', -1, -1, prediction.options.length - 1)
  const [first, setFirst] = useReadingNumber('PredictionPrompt.first', -1, -1, prediction.options.length - 1)
  const answered = answer !== null
  const correct = answer === prediction.answer_index
  function choose(index: number) {
    if (answered) return
    if (first === -1) setFirst(index)
    if (index === prediction.answer_index) {
      setMiss(-1)
      onAnswer(index)
    } else {
      setMiss(index)
    }
  }
  return (
    <Card className="min-w-0 gap-3 rounded-xl border-amber-200/80 bg-amber-50/45 p-4 text-sm text-foreground shadow-none sm:p-5"
      aria-label="先猜一猜">
      <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
        <CircleHelp aria-hidden="true" />先猜一猜
      </Badge>
      <LessonText className="font-semibold leading-7" text={prediction.question} />
      <div className="grid min-w-0 gap-2" role="group" aria-label="预测选项">
        {prediction.options.map((option, index) => {
          const solution = answered && index === prediction.answer_index
          const selected = (answer ?? miss) === index
          return (
            <Button key={index} variant="outline" disabled={answered} aria-pressed={selected}
              className={cn('h-auto min-w-0 justify-start gap-3 disabled:opacity-100 whitespace-normal border-amber-200 bg-card px-3 py-2 text-start shadow-none hover:border-amber-500 hover:bg-amber-50',
                selected && !solution && 'border-amber-600 bg-amber-100 text-amber-950',
                solution && 'border-emerald-600 bg-emerald-50 text-emerald-950 hover:border-emerald-600 hover:bg-emerald-50')}
              onClick={() => choose(index)}>
              <Badge aria-hidden="true" variant="outline" className="size-6 shrink-0 rounded-md bg-card p-0">
                {String.fromCharCode(65 + index)}
              </Badge>
              <span className="min-w-0 flex-1 wrap-anywhere">{option}</span>
              {solution && <Check aria-label="正确答案" className="shrink-0" />}
            </Button>
          )
        })}
      </div>
      {!answered && miss !== -1 && <div className="space-y-2">
        <div role="status" className="leading-6">
          <LessonText text={prediction.hints?.[miss] ?? clue ??
            '先核对选项 ' + String.fromCharCode(65 + miss) + '。把「' + prediction.options[miss] + '」代回题目，哪一步最先对不上？'} />
        </div>
        <div className="flex flex-wrap gap-2">
          <StudyButton size="sm" type="button" onClick={() => setMiss(-1)}>再试一次</StudyButton>
          <AskExperiment describe={() => prediction.question + ' 我选了「' + prediction.options[miss] + '」'} />
          <StudyButton size="sm" type="button" variant="outline" onClick={() => { setMiss(-1); onAnswer(miss) }}>查看完整解析</StudyButton>
        </div>
      </div>}
      {first >= 0 && (answered || miss === -1) && <p className="text-xs text-muted-foreground">首次选择 · {String.fromCharCode(65 + first)}</p>}
      {answered && <div role="status" className={cn('space-y-1 rounded-lg border px-3 py-2.5',
        correct ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-200 bg-amber-100/70 text-amber-950')}>
        <strong className="flex items-center gap-2">
          {correct ? <Check className="size-4" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
          {correct ? first >= 0 && first !== answer ? '订正正确。' : '预测正确。' : '再对照这个例子。'}
        </strong>
        <LessonText className="leading-6" text={prediction.explanation} />
        {onRetry && <Button size="sm" variant="outline" className="text-foreground" onClick={onRetry}>重新预测</Button>}
      </div>}
    </Card>
  )
}

export function PredictionExercise({ prediction, onAnswered }: { prediction: Prediction; onAnswered?: (answered: boolean) => void }) {
  const [answer, setAnswer] = useReadingNumber('PredictionPrompt.answer', -1, -1, prediction.options.length - 1)
  return <PredictionPrompt prediction={prediction} answer={answer === -1 ? null : answer}
    onRetry={() => { setAnswer(-1); onAnswered?.(false) }}
    onAnswer={option => { setAnswer(option); onAnswered?.(true) }} />
}
