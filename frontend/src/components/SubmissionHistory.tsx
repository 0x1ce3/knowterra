import { useEffect, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { api, errorText, type SubmissionRecord } from '@/lib/api'
import { LessonText } from './LessonText'

export type StaleAnswers = {
  questions: NonNullable<SubmissionRecord['questions']>
  choices: number[]
}

export function VersionNotice({ draft, legacy = false }: { draft: StaleAnswers; legacy?: boolean }) {
  return <Alert>
    <AlertTitle>{legacy ? '旧草稿仅供参考，评分依据可能已变。' : '题目版本已变，请核对新版后重新作答。'}</AlertTitle>
    <AlertDescription>
      <Collapsible>
        <CollapsibleTrigger asChild><Button variant="link" size="sm">{legacy ? '查看旧版草稿' : '查看原草稿'}</Button></CollapsibleTrigger>
        <CollapsibleContent>
          {draft.questions.map(({ question, options }, i) => <LessonText key={i}
            text={`${i + 1}. ${question} · ${draft.choices[i] < 0 ? '未作答' : '原选择「' + options[draft.choices[i]] + '」'}`} />)}
        </CollapsibleContent>
      </Collapsible>
    </AlertDescription>
  </Alert>
}

function AnswerRecord({ item }: { item: SubmissionRecord }) {
  const title = item.set_index == null ? '单题测验' : `第 ${item.set_index + 1} 组`
  return <Collapsible>
    <CollapsibleTrigger asChild>
      <Button variant="outline" size="sm">
        {title} · {item.submitted_at ? new Date(item.submitted_at).toLocaleString() : '历史作答'}
        {' · '}{item.result.filter(answer => answer.correct).length}/{item.result.length}
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="space-y-3 p-2 text-sm">
      {item.published_at && <p className="text-muted-foreground">
        版本发布于 <time dateTime={item.published_at}>{new Date(item.published_at).toLocaleString()}</time>
      </p>}
      {!item.questions && <p>这次作答未保存原题，仅显示当时的反馈。</p>}
      {item.result.map((answer, i) => {
        const original = item.questions?.[i]
        return <div className="space-y-1" key={i}>
          {original && <>
            <LessonText className="font-medium" text={`${i + 1}. ${original.question}`} />
            {original.options.map((option, index) => <LessonText key={index}
              text={`${String.fromCharCode(65 + index)}. ${option}${index === answer.selected_option ? ' · 你的选择' : ''}${index === answer.answer_index ? ' · 正确答案' : ''}`} />)}
          </>}
          <p className="font-medium">{answer.correct ? '答对了' : '答错了'}</p>
          {answer.hint && <LessonText text={answer.hint} />}
          {answer.explanation && <LessonText text={answer.explanation} />}
        </div>
      })}
    </CollapsibleContent>
  </Collapsible>
}

export function SubmissionHistory({ projectId, nodeId }: { projectId: string; nodeId: string }) {
  const [open, setOpen] = useState(false)
  const [records, setRecords] = useState<SubmissionRecord[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setRecords(undefined)
    setError('')
    api.submissionHistory(projectId, nodeId, controller.signal).then(({ submissions }) => {
      if (!controller.signal.aborted) setRecords(submissions)
    }).catch(cause => { if (!controller.signal.aborted) setError(errorText(cause)) })
    return () => controller.abort()
  }, [open, projectId, nodeId])

  return <Collapsible open={open} onOpenChange={setOpen}>
    <CollapsibleTrigger asChild><Button size="sm" variant="outline">我的答卷</Button></CollapsibleTrigger>
    <CollapsibleContent className="space-y-2 pt-2">
      {error && <p role="alert">{error}</p>}
      {!error && !records?.length && <p role="status">{records ? '暂无答卷' : '正在读取答卷…'}</p>}
      {records?.map((item, i) => <AnswerRecord key={item.submission_id ?? i} item={item} />)}
    </CollapsibleContent>
  </Collapsible>
}
