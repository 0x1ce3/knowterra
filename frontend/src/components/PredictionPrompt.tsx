import { useState } from 'react'
import { Check, CircleHelp, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Prediction } from '@/lib/api'
import { LessonText } from './LessonText'

export function PredictionPrompt({ prediction, answer, onAnswer }: {
  prediction: Prediction
  answer: number | null
  onAnswer: (option: number) => void
}) {
  const answered = answer !== null
  const correct = answer === prediction.answer_index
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
          const selected = answer === index
          return (
            <Button key={index} variant="outline" aria-pressed={selected}
              className={cn('h-auto min-w-0 justify-start gap-3 whitespace-normal border-amber-200 bg-card px-3 py-2 text-start shadow-none hover:border-amber-500 hover:bg-amber-50',
                selected && !solution && 'border-amber-600 bg-amber-100 text-amber-950',
                solution && 'border-emerald-600 bg-emerald-50 text-emerald-950 hover:border-emerald-600 hover:bg-emerald-50')}
              onClick={() => onAnswer(index)}>
              <Badge aria-hidden="true" variant="outline" className="size-6 shrink-0 rounded-md bg-card p-0">
                {String.fromCharCode(65 + index)}
              </Badge>
              <span className="min-w-0 flex-1 wrap-anywhere">{option}</span>
              {solution && <Check aria-label="正确答案" className="shrink-0" />}
            </Button>
          )
        })}
      </div>
      {answered && <div role="status" className={cn('space-y-1 rounded-lg border px-3 py-2.5',
        correct ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-200 bg-amber-100/70 text-amber-950')}>
        <strong className="flex items-center gap-2">
          {correct ? <Check className="size-4" aria-hidden="true" /> : <RotateCcw className="size-4" aria-hidden="true" />}
          {correct ? '预测正确。' : '再对照这个例子。'}
        </strong>
        <LessonText className="leading-6" text={prediction.explanation} />
      </div>}
    </Card>
  )
}

export function PredictionExercise({ prediction, onAnswered }: { prediction: Prediction; onAnswered?: () => void }) {
  const [answer, setAnswer] = useState<number | null>(null)
  return <PredictionPrompt prediction={prediction} answer={answer} onAnswer={option => {
    setAnswer(option)
    onAnswered?.()
  }} />
}
