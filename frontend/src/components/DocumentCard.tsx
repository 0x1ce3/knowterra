import { BinaryTraversal, type TraversalFocus } from './BinaryTraversal'
import { PredictionExercise } from './PredictionPrompt'
import { TreeRepresentation } from './TreeRepresentation'
import { LessonText } from './LessonText'
import {
  AlertCircle, CheckCircle2, CircleHelp, FileText, FlaskConical, Layers3,
} from 'lucide-react'
import { lazy, Suspense, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import {
  api, ApiError, errorText, sourceLabel,
  type Block, type KnowledgeNode, type NodeProgress, type Project, type Region,
} from '@/lib/api'
import { regionTone } from '@/lib/region-colors'
import { learnerScope } from '@/lib/identity'
import { acknowledgeSubmission, learnerKey, prepareSubmission, readDraft, saveDraft } from '@/lib/practice-route'
import { SubmissionHistory, VersionNotice, type StaleAnswers } from './SubmissionHistory'
import { cn } from '@/lib/utils'
import { InteractiveBlock } from './InteractiveBlocks'
import { BuiltInLab, builtInLabs } from './labs/BuiltInLab'
import { GenericLab } from './labs/GenericLab'

const Formula = lazy(() => import('./Formula'))

interface DocumentCardProps {
  project: Project
  region: Region
  regionIndex: number
  node: KnowledgeNode
  className?: string
  onSource: (materialId: string, page: number) => void
  onProgress: (projectId: string, nodeId: string, progress: NodeProgress) => void
}

export function DocumentSection({ block, onTraversal, codeText, firstLine, onPredictionAnswered, entry, heading }: {
  heading?: string
  entry?: { step: number }
  block: Block
  onTraversal?: (focus: TraversalFocus) => void
  codeText?: string
  firstLine?: number | null
  onPredictionAnswered?: (answered: boolean) => void
}) {
  const isBoard = block.type !== 'formula' && block.type !== 'text' && block.type !== 'prediction'
  let content
  switch (block.type) {
    case 'lab':
      content = <GenericLab lab={block} />
      break
    case 'binary-traversal':
      content = <BinaryTraversal block={block} onTraversal={onTraversal} codeText={codeText} firstLine={firstLine} entry={entry} />
      break
    case 'prediction':
      content = <PredictionExercise prediction={block} onAnswered={onPredictionAnswered} />
      break
    case 'tree-representation':
      content = <TreeRepresentation key={block.root} root={block.root} children={block.children} challengeNode={block.challenge_node} />
      break
    case 'steps':
    case 'diagram':
      content = <InteractiveBlock block={block} />
      break
    case 'formula':
      content = <div className="space-y-3">
        <Card className="min-w-0 gap-0 bg-card py-4 shadow-xs">
          <CardContent className="overflow-x-auto px-4 text-center sm:px-6">
            <Suspense fallback={<code className="font-mono text-sm">{block.latex}</code>}>
              <Formula latex={block.latex} />
            </Suspense>
          </CardContent>
        </Card>
        <LessonText className="text-[15px] leading-7 text-foreground/90" text={block.text} />
      </div>
      break
    case 'text':
      content = <LessonText className="text-[15px] leading-7 text-foreground/90" text={block.text} />
  }
  return (
    <section className="min-w-0 space-y-3">
      {block.title !== heading && <h2 className="text-lg font-semibold tracking-tight text-foreground">{block.title}</h2>}
      {isBoard ? <Card className="min-w-0 gap-0 rounded-xl bg-card p-3 shadow-xs sm:p-4">{content}</Card> : content}
    </section>
  )
}

export function DocumentCard(props: DocumentCardProps) {
  const { project, node } = props
  return <NodeCard key={JSON.stringify([learnerScope(), project.id, node.id, node.quiz?.draft_key])} {...props} />
}

function NodeCard({
  project,
  region,
  regionIndex,
  node,
  className,
  onSource,
  onProgress,
}: DocumentCardProps) {
  const saved = project.progress[node.id]
  const tone = regionTone(regionIndex)
  const blocks = node.blocks.filter(block => block.type !== 'lab' && (block.type !== 'text' || block.text.trim() !== node.summary.trim()))
  const labs = node.blocks.filter(block => block.type === 'lab')
  const labTitle = project.format === 'example' ? builtInLabs[node.id] : undefined

  const [tab, setTab] = useState('reading')
  const [labOpened, setLabOpened] = useState(false)
  const learner = learnerScope()
  const [quiz, setQuiz] = useState(node.quiz)
  const [stale, setStale] = useState<StaleAnswers | null>(null)
  const [selection, setSelection] = useState<number | null>(() => quiz?.draft_key
    ? readDraft(learnerKey(quiz.draft_key, learner), [quiz])?.choices[0] ?? null
    : null)
  const [result, setResult] = useState<{ correct: boolean; explanation?: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  const materialMap = new Map(project.materials.map(item => [item.id, item]))
  const refs = node.source_refs.length
    ? node.source_refs
    : project.materials[0]
      ? node.source_pages.map(page => ({ material_id: project.materials[0].id, page }))
      : []

  async function refreshQuiz() {
    setError('')
    setBusy(true)
    try {
      const updated = await api.project(project.id)
      const fresh = updated.regions.flatMap(region => region.nodes).find(item => item.id === node.id)?.quiz
      if (!fresh?.draft_key) throw new Error('测验暂不可用。')
      setQuiz(fresh)
      setSelection(readDraft(learnerKey(fresh.draft_key, learner), [fresh])?.choices[0] ?? null)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function finish(action: 'mark' | 'answer') {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      if (action === 'mark') {
        const next = await api.progress(project.id, node.id, 'mark')
        onProgress(project.id, node.id, next.progress)
        return
      }
      if (!quiz || selection === null || result) return
      const { draft_key, submission_id } = prepareSubmission(learner, quiz.draft_key, [quiz], { choices: [selection], retry: null })
      const submission = { draft_key, submission_id }
      const next = await api.progress(project.id, node.id, 'answer', selection, submission)
      acknowledgeSubmission(learner, submission, [quiz])
      setStale(null)
      onProgress(project.id, node.id, next.progress)
      if (typeof next.correct === 'boolean') {
        setResult({ correct: next.correct, explanation: next.explanation })
      }
    } catch (cause) {
      if (action === 'answer' && quiz && selection !== null && cause instanceof ApiError && cause.status === 409) {
        setStale({ questions: [quiz], choices: [selection] })
        setSelection(null)
        setQuiz(null)
        await refreshQuiz()
        return
      }
      setError(errorText(cause))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <Card
      className={cn('w-full border-l-4 shadow-sm', tone.border, className)}
      aria-label={node.title}
    >
      <CardHeader className="space-y-3 border-b pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className={cn('gap-1.5 font-medium', tone.badge)}>
            <Layers3 className="size-3" />
            {region.title}
          </Badge>
          {saved?.explored && (
            <Badge variant={saved.mastered ? 'default' : 'outline'} className="gap-1">
              <CheckCircle2 className="size-3" />
              {saved.mastered ? '已掌握' : '已探索'}
            </Badge>
          )}
        </div>

        <CardTitle className="text-2xl font-bold tracking-tight">{node.title}</CardTitle>
        <LessonText className="text-sm leading-7 text-muted-foreground" text={node.summary} />
      </CardHeader>

      <Tabs value={tab} onValueChange={value => {
        const scroller = document.activeElement?.closest<HTMLElement>('[data-lesson-scroll]')
        if (value === 'lab') setLabOpened(true)
        setTab(value)
        if (scroller) requestAnimationFrame(() => { scroller.scrollTop = 0 })
      }}>
        <TabsList className="terra-lesson-tabs mx-5 max-w-[calc(100%-2.5rem)]" aria-label="微课内容">
          <TabsTrigger value="reading">基础讲解</TabsTrigger>
          {(labTitle || labs.length > 0) && <TabsTrigger value="lab">交互实验</TabsTrigger>}
          {node.quiz && <TabsTrigger value="practice">测验</TabsTrigger>}
        </TabsList>
        <TabsContent value="reading" forceMount hidden={tab !== 'reading'} className="space-y-7 px-5 py-4">
          {blocks.map((block, index) => (
            <div key={index} className="space-y-7">
              <DocumentSection block={block} />
              {index < blocks.length - 1 && <Separator />}
            </div>
          ))}

          {!node.quiz && (
            <div className="space-y-4">
              {Boolean(saved?.attempts) && <SubmissionHistory projectId={project.id} nodeId={node.id} />}
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant={saved?.explored ? 'secondary' : 'default'}
                  disabled={busy || saved?.explored}
                  onClick={() => void finish('mark')}
                >
                  <CheckCircle2 className="size-4" />
                  {saved?.explored ? '已完成' : '标记完成'}
                </Button>
              </div>
              {error && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </div>
          )}
          <CardFooter className="flex-wrap items-center justify-between gap-2 border-t bg-muted/20 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {refs.map((ref, idx) => {
                const material = materialMap.get(ref.material_id)
                if (!material) return null
                const showFilename = project.materials.length > 1
                return (
                  <Button
                    key={`${ref.material_id}-${ref.page}-${idx}`}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    onClick={() => onSource(material.id, ref.page)}
                  >
                    <FileText className="size-3.5" />
                    <span className="max-w-[180px] truncate">
                      {showFilename ? `${material.filename} · ${sourceLabel(material.format, ref.page)}` : sourceLabel(material.format, ref.page)}
                    </span>
                  </Button>
                )
              })}
            </div>
            {project.materials.length === 1 && (
              <span className="text-xs text-muted-foreground">{project.materials[0].filename}</span>
            )}
          </CardFooter>
        </TabsContent>

        {(labTitle || labs.length > 0) && (
          <TabsContent value="lab" forceMount hidden={tab !== 'lab'} className="space-y-6 px-5 py-4">
            {labOpened && labs.map(lab => <DocumentSection key={lab.title} block={lab} />)}
            {labTitle && <section className="space-y-3">
              <div className="flex items-center gap-2">
                <FlaskConical className="size-4 text-primary" />
                <h2 className="text-lg font-semibold tracking-tight">{labTitle}</h2>
              </div>
              <Card className="bg-muted/20 py-4 shadow-none">
                <CardContent className="px-4 sm:px-5">
                  {labOpened && <BuiltInLab id={node.id} />}
                </CardContent>
              </Card>
            </section>}
          </TabsContent>
        )}

        {node.quiz && (
          <TabsContent value="practice" forceMount hidden={tab !== 'practice'}
            className="space-y-4 px-5 py-4">
            <div className="flex items-center gap-2">
              <CircleHelp className="size-4 text-primary" />
              <h2 className="text-lg font-semibold tracking-tight">测验</h2>
            </div>

            <SubmissionHistory key={saved?.attempts} projectId={project.id} nodeId={node.id} />
            {stale && <VersionNotice draft={stale} />}
            {quiz && <Card className="bg-muted/20 py-4 shadow-none">
              <CardHeader className="pb-3">
                <LessonText className="text-sm font-medium leading-relaxed text-foreground" text={quiz.question} />
              </CardHeader>
              <CardContent className="space-y-4">
                <RadioGroup
                  value={selection !== null ? String(selection) : ''}
                  onValueChange={val => {
                    if (busy || result?.correct) return
                    setSelection(Number(val))
                    setResult(null)
                    setError('')
                    if (quiz.draft_key) saveDraft(learnerKey(quiz.draft_key, learner), { choices: [Number(val)], retry: null })
                  }}
                  disabled={busy || result?.correct}
                  className="gap-2.5"
                >
                  {quiz.options.map((option, index) => {
                    const optionId = `quiz-${node.id}-${index}`
                    const isSelected = selection === index
                    return (
                      <Label
                        key={option}
                        htmlFor={optionId}
                        className={cn(
                          'flex items-center gap-3 rounded-lg border bg-card px-3.5 py-3 text-sm font-normal transition-colors',
                          !(busy || result?.correct) && 'cursor-pointer hover:bg-accent/50',
                          isSelected && 'border-primary bg-accent/60'
                        )}
                      >
                        <RadioGroupItem id={optionId} value={String(index)} />
                        <Badge variant="outline" className="font-mono text-xs">
                          {String.fromCharCode(65 + index)}
                        </Badge>
                        <span className="flex-1 leading-snug">{option}</span>
                      </Label>
                    )
                  })}
                </RadioGroup>

                {result?.correct && (
                  <Alert className="border-primary/40 bg-accent/40">
                    <CheckCircle2 className="size-4" />
                    <AlertTitle>正确</AlertTitle>
                    {result.explanation && <AlertDescription>{result.explanation}</AlertDescription>}
                  </Alert>
                )}

                {result?.correct === false && (
                  <Alert variant="destructive">
                    <AlertCircle className="size-4" />
                    <AlertTitle>错误</AlertTitle>
                  </Alert>
                )}

                {!result?.correct && (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      disabled={busy || selection === null || Boolean(result)}
                      onClick={() => void finish('answer')}
                    >
                      提交
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>}

            {error && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertDescription>{error}
                  {!quiz && <Button variant="outline" disabled={busy} size="sm" onClick={() => void refreshQuiz()}>重新载入</Button>}
                </AlertDescription>
              </Alert>
            )}
          </TabsContent>
        )}
      </Tabs>
    </Card>
  )
}
