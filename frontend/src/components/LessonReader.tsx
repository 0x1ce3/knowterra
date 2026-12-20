import { ExperimentQuestion, StudyButton } from '@/components/StudyGlass'
import { PanelRightClose, PanelRightOpen, FlaskConical, ArrowLeft, ArrowRight, FileText, Map as MapIcon, ArrowRightLeft, BookOpen, Check, CircleCheck, CircleHelp, Lightbulb, ListOrdered, TriangleAlert } from 'lucide-react'
import { LessonText } from './LessonText'
import { continuation } from '@/lib/study-route'
import { firstReadingPage, readingKey } from '@/lib/lesson-sync'
import { acknowledgeSubmission, corrections, feedbackDetails, learnerKey, legacyChoices, practiceStart, prepareSubmission, readDraft, saveDraft } from '@/lib/practice-route'
import { identity, learnerScope } from '@/lib/identity'
import { SubmissionHistory, VersionNotice, type StaleAnswers } from './SubmissionHistory'
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { createPortal } from 'react-dom'
import { ReadingRoute } from './ReadingRoute'
import { TreeSketch } from './TreeSketch'
import { companionIndex, pairedTraversal, forkLabels, isScreenCue, readingRole, readingScreens, resolvePageKind,
  reviewIndex, sharedExample, treeSketch, type ReadingScreen } from '@/lib/reading-layout'
import { Derivation, LessonWalk, lessonWalk } from './LessonWalk'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import { GlassTabBar } from './GlassSegments'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { api, ApiError, errorText, type KnowledgeNode, type LessonJob, type LessonPage, type NodeProgress, type Project, type ReadingPageContext } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { TraversalFocus } from './BinaryTraversal'
import { DocumentSection } from './DocumentCard'
import { LabSessionScope } from './labs/InteractionLab'
import { ReadingMemory, ReadingPart, useReadingNumber, useReadingState } from './ReadingMemory'
import { sessionKey } from '@/lib/interaction-guidance'
import { AnnotatedCode, AnnotatedSlide, SearchTrace } from './LessonMedia'
import { activityDirectory, activityLabel, canBindLab, evidenceImagesFor, hasExperiment, hasModel, proofRuns, readingFlowParts, traversalNote } from '@/lib/reading-flow'

const GlassPicker = lazy(() => import('./GlassPicker'))

const ReferenceLab = lazy(() => import('./labs/ReferenceLab'))
type ReferenceId = 'fourier' | 'wavefunction'

type UpdateProgress = (projectId: string, nodeId: string, progress: NodeProgress) => void

type LessonTab = 'reading' | 'lab' | 'practice'

const pageKinds = {
  hook: { label: '悬念引入', Icon: CircleHelp },
  intuition: { label: '直觉画面', Icon: Lightbulb },
  formal: { label: '核心规则', Icon: BookOpen },
  demo: { label: '分步演示', Icon: ListOrdered },
  counter: { label: '易错反例', Icon: TriangleAlert },
  transfer: { label: '迁移思考', Icon: ArrowRightLeft },
  close: { label: '本节收束', Icon: CircleCheck },
}

type ScreenNavigation = {
  screen: ReadingScreen
  onRevisit: () => void
  returnTo?: { position: number; onClick: () => void }
}

function PageHeading({ page, navigation }: { page: LessonPage; navigation?: ScreenNavigation }) {
  const kind = resolvePageKind(page)
  const metadata = kind ? pageKinds[kind] : null
  const simplified = page.degraded && !page.placeholder
  const part = navigation?.screen
  return <header className="terra-beat space-y-2" data-kind={kind ?? undefined}>
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="outline" className="border-[var(--beat-rule)] bg-[var(--beat-paper)] text-[var(--beat-ink)]">
        {metadata && <><metadata.Icon aria-hidden="true" />{metadata.label} · </>}{readingRole(page)}
      </Badge>
      {simplified && <Badge variant="outline">内容已简化</Badge>}
      {navigation && part && part.count > 1 && <>
        <span className="text-xs text-muted-foreground tabular-nums">本环节 {part.position} / {part.count} 屏</span>
        {part.position > 1 && <Button size="sm" variant="link" className="px-0 text-xs" onClick={navigation.onRevisit}>回看起点</Button>}
        {navigation.returnTo && <Button size="sm" variant="link" className="px-0 text-xs" onClick={navigation.returnTo.onClick}>
          返回第 {navigation.returnTo.position} 屏
        </Button>}
      </>}
    </div>
    <h3 className={cn('text-2xl leading-tight font-semibold tracking-tight sm:text-3xl',
      kind === 'counter' && 'text-[var(--beat-ink)]')}>{page.title}</h3>
  </header>
}

function ReadingPage({ project, sourceRefs, page, pages, onRelated, onSource, experiment, onOpenLab, entry, navigation }: {
  project: Project; sourceRefs: KnowledgeNode['source_refs']; page: LessonPage; pages?: LessonPage[]; onRelated: (id: string) => void
  experiment?: boolean; onOpenLab?: (id: string, step?:number) => void
  entry?: {step:number}
  navigation?: ScreenNavigation
  onSource: (materialId: string, page: number) => void
}) {
  const [focus, setFocus] = useState<TraversalFocus>()
  const [activeLine, setActiveLine] = useReadingState<number | null>('line', null)
  const [summaryOpen, setSummaryOpen] = useReadingState('summary', false)
  const [through, setThrough] = useReadingNumber('answeredThrough', -1, -1, page.blocks.length - 1)
  const kind = resolvePageKind(page)
  const guided = page.blocks.some(b => b.type === 'lab' && b.view === 'interaction')
  const nextPrediction = page.stage === 'interact' && !page.kind
    ? page.blocks.findIndex((block, index) => block.type === 'prediction' && index > through && canBindLab(block, [], []))
    : -1
  const blocks = nextPrediction < 0 ? page.blocks : page.blocks.slice(0, nextPrediction + 1)
  const refs = useMemo(() => [...(page.sources ?? []), ...(sourceRefs ?? [])], [page.sources, sourceRefs])
  const walk = useMemo(() => !guided && pages && lessonWalk(page, pages), [guided, page, pages])
  const proofs = useMemo(() => proofRuns(page), [page])
  const validBlocks = useMemo(() => page.blocks.map(b => canBindLab(b, project.materials, refs)), [page.blocks, project.materials, refs])
  const traversals = blocks.filter(b => b.type === 'binary-traversal')
  const linkedTraversal = traversals.length === 1 && validBlocks[blocks.indexOf(traversals[0])]
    ? traversals[0] : undefined
  const needsSource = blocks.some((_, i) => !validBlocks[i])
  const sourceLinks = needsSource ? refs.filter((source, i) =>
    project.materials.some(m => m.id === source.material_id && source.page >= 1 && source.page <= m.page_count)
    && refs.findIndex(s => s.material_id === source.material_id && s.page === source.page) === i) : page.sources
  const [inspect, setInspect] = useReadingState('inspectOriginal', false)
  const predicting = focus?.pending ?? Boolean(linkedTraversal?.prediction)
  const pending = predicting && !inspect
  const onTraversal = useCallback((state: TraversalFocus) => {
    setFocus(state)
    setActiveLine(state.line)
  }, [setActiveLine])
  const related = project.regions.flatMap(region => region.nodes).find(node => node.id === page.next_node_id)
  const pair = linkedTraversal && pages && pairedTraversal(page, pages)
  const slides = !page.images.length && pair?.image && pair.lab.id === page.id
    ? [pair.image] : evidenceImagesFor(page, Boolean(experiment || page.stage === 'interact'))
  const companion = experiment || slides.length || page.code || hasModel(page) || proofs.size
    ? -1 : companionIndex(blocks, kind === 'hook' && !needsSource)
  const paired = !guided && (slides.length > 0 || Boolean(page.code) || companion >= 0)
  const [showEvidence, setShowEvidence] = useReadingState('showEvidence', true)
  const [offset] = useReadingState('evidenceScroll', () => ({ top: 0, returnTop: 0 }))
  const side = useRef<HTMLElement>(null)
  const switcher = useRef<HTMLButtonElement>(null)
  const sideId = useId()
  useLayoutEffect(() => {
    const pane = side.current
    if (!paired || !pane || !showEvidence) return
    // Images and the code viewer can settle after the page is mounted.
    const restore = () => { if (pane.scrollHeight > pane.clientHeight) pane.scrollTop = offset.top }
    const observer = new ResizeObserver(restore)
    if (pane.firstElementChild) observer.observe(pane.firstElementChild)
    restore()
    return () => observer.disconnect()
  }, [showEvidence, paired, offset])
  function jumpToEvidence() {
    const pane = side.current
    const reader = pane?.closest<HTMLElement>('[data-lesson-scroll]')
    if (!pane || !reader) return
    offset.returnTop = reader.scrollTop
    setShowEvidence(true)
    requestAnimationFrame(() => {
      if (!pane.isConnected) return
      pane.focus({ preventScroll: true })
      reader.scrollTop += pane.getBoundingClientRect().top - reader.getBoundingClientRect().top - 8
    })
  }
  const fork = companion < 0 ? undefined : forkLabels(blocks[companion])
  const example = pages && companion >= 0 && blocks[companion].type === 'prediction'
    ? sharedExample(page, pages) : undefined
  const sketch = fork && treeSketch('root', { root: ['left', 'right'], left: [null, null], right: [null, null] },
    { root: fork[0], left: fork[1], right: fork[2] })
  const summary = page.claim && !(navigation && isScreenCue(page, navigation.screen)) && <Card data-kind={kind ?? undefined}
    className="terra-beat min-w-0 gap-1 rounded-lg border-[var(--beat-rule)] border-l-4 bg-[var(--beat-paper)] px-4 py-3 shadow-none">
    <p className="text-xs font-semibold text-[var(--beat-ink)]">{kind === 'counter' ? '避坑要点' : '本页要点'}</p>
    <LessonText className="font-medium leading-7 text-foreground" text={page.claim} />
  </Card>
  const deferSummary = guided || blocks.some(b => b.type === 'prediction' || (b.type === 'binary-traversal' && b.prediction))
  const evidence = <>
    {focus?.changed && <Badge variant="outline">课件原例 · 当前为变式，暂停同步</Badge>}
    {slides.map((slide, i) => <ReadingPart key={i} id={'image-' + i}>
      <AnnotatedSlide projectId={project.id} slide={pending ? { ...slide, notes: [], reading: undefined } : slide}
        focusNote={pair?.image === slide ? traversalNote(slide, focus?.frame) : undefined} />
    </ReadingPart>)}
    {page.code && (!focus?.hasCode || (!pending && page.code.notes.length > 0)) && <AnnotatedCode
      projectId={project.id} sourceCode={pending ? { ...page.code, notes: [] } : page.code}
      notesOnly={focus?.hasCode} activeLine={activeLine} onLine={setActiveLine} />}
    {example && <TreeSketch title="本节演示用树" tree={example} />}
    {companion >= 0 && !example && (sketch
      ? <TreeSketch title={blocks[companion].title} tree={sketch} />
      : <ReadingPart id={'block-' + companion}><DocumentSection block={blocks[companion]} /></ReadingPart>)}
  </>
  const flowParts = readingFlowParts({ ...page, blocks }, Boolean(experiment))
  // A segment is mounted once. Its original block index stays the same in
  // reading and focus mode, even when an earlier proof expands to many steps.
  const segments = []
  for (let i = 0; i < blocks.length;) {
    const index = i++
    if (index === companion && !example) continue
    const block = blocks[index]
    const proof = !walk && proofs.get(index)
    if (proof) i = proof.end
    const valid = validBlocks[index]
    const activity = block.type === 'lab' && block.view === 'interaction'
    const view = <ReadingPart key={index} id={'block-' + index}>
      {!valid ? <Alert role="status"><AlertDescription>实验数据或出处待核，暂不判分。{sourceLinks?.length
        ? '可从下方的课件依据查看本节原文。' : '当前没有可核对的原页，请先阅读本页讲解。'}</AlertDescription></Alert>
        : proof ? <Derivation items={proof.items} render={item => <DocumentSection block={item} />} />
        : walk && block === walk.steps
          ? <LessonWalk walk={walk} projectId={project.id}
              onExperiment={onOpenLab ? step => onOpenLab(walk.lab.id,step) : undefined} />
          : <DocumentSection block={block} heading={activity || experiment ? page.title : undefined}
              onPredictionAnswered={page.stage === 'interact' && !page.kind
                ? answered => setThrough(answered ? index : index - 1) : undefined}
              onTraversal={block === linkedTraversal ? onTraversal : undefined}
              entry={block === linkedTraversal ? entry : undefined}
              firstLine={block === linkedTraversal ? page.code?.first_line : undefined}
              codeText={block === linkedTraversal ? page.code?.text : undefined} />}
    </ReadingPart>
    segments.push({ activity, view })
  }
  return (
    <article className={cn('mx-auto grid w-full min-w-0 grid-cols-1 items-start gap-x-6 gap-y-4 wrap-anywhere',
      paired && showEvidence ? '@[64rem]/reader:grid-cols-[minmax(0,1.58fr)_minmax(0,1fr)]'
        : experiment || walk || hasExperiment(page) ? 'max-w-6xl' : 'max-w-3xl')}
      data-reading-flow={flowParts.join(' ')}>
      <div className="min-w-0 space-y-4">
        <PageHeading page={page} navigation={navigation} />
        {paired && <div className="flex flex-wrap items-center gap-2">
          <StudyButton ref={switcher} type="button" variant="outline" size="sm" aria-controls={sideId}
            aria-expanded={showEvidence} onClick={() => setShowEvidence(!showEvidence)}>
            {showEvidence ? <PanelRightClose /> : <PanelRightOpen />}
            {showEvidence ? '收起图解与示例' : '展开图解与示例'}
          </StudyButton>
          <Button type="button" variant="link" size="sm" className="@[64rem]/reader:hidden"
            onClick={jumpToEvidence} aria-controls={sideId}>跳到图解</Button>
        </div>}
        {!deferSummary && summary}
        {segments.map(({ activity, view }) => activity && view)}
        {predicting && <div className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
          <p>逐步执行或跳到预测点，作答后自动展开讲解。</p>
          <Button size="sm" variant="link" onClick={() => setInspect(!inspect)}>{inspect ? '收起讲解' : '提前查看原讲解与批注'}</Button>
        </div>}
        {!pending && <LessonText className="max-w-prose text-base leading-8" text={page.introduction} />}
        {page.trace && <ReadingPart id="search"><SearchTrace trace={page.trace} codeText={page.code?.text} onLine={setActiveLine} /></ReadingPart>}
        {segments.map(({ activity, view }) => !activity && view)}
        {!paired && evidence}
        {deferSummary && summary && <Collapsible open={summaryOpen} onOpenChange={setSummaryOpen} className="space-y-2">
          <CollapsibleTrigger asChild><Button variant="outline" size="sm">核对本页要点</Button></CollapsibleTrigger>
          <CollapsibleContent>{summary}</CollapsibleContent>
        </Collapsible>}
        {!experiment && onOpenLab && hasExperiment(page) && <StudyButton variant="outline" onClick={() => onOpenLab(page.id)}>专注查看 · {activityLabel(page, validBlocks)}</StudyButton>}
        {sourceLinks && sourceLinks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-muted-foreground" aria-label="课件依据">
            <FileText aria-hidden="true" className="mr-1 size-4" />
            {sourceLinks.map(source => {
              const title = project.materials.find(item => item.id === source.material_id)?.filename
              return <Button key={`${source.material_id}:${source.page}`} variant="link" size="sm" className="h-auto max-w-full whitespace-normal px-1 text-start text-xs leading-5 text-muted-foreground underline decoration-border underline-offset-4"
                title={title} aria-label={`${title ?? '课件'} · 第 ${source.page} 页`} onClick={() => onSource(source.material_id, source.page)}>
                {project.materials.length > 1 ? title : '课件'} · 第 {source.page} 页
              </Button>
            })}
          </div>
        )}
        {related && (kind !== 'close' || experiment) && <Button variant="outline" className="h-auto max-w-full whitespace-normal text-start"
          onClick={() => onRelated(related.id)}>继续探索 · {related.title}</Button>}
      </div>
      {paired && <aside ref={side} id={sideId} tabIndex={-1} hidden={!showEvidence} aria-label="本页图解与示例"
        className="min-w-0 @[64rem]/reader:sticky @[64rem]/reader:top-4 @[64rem]/reader:max-h-[calc(100cqh-2rem)] @[64rem]/reader:overflow-y-auto @[64rem]/reader:pr-2"
        onScroll={e => {
          const pane = e.currentTarget
          if (pane.clientHeight && pane.scrollHeight > pane.clientHeight) offset.top = pane.scrollTop
        }}>
        <div className="space-y-4">
          <Button type="button" className="@[64rem]/reader:hidden" variant="outline" size="sm"
            onClick={() => {
              const reader = side.current?.closest<HTMLElement>('[data-lesson-scroll]')
              if (reader) reader.scrollTop = offset.returnTop
              switcher.current?.focus({ preventScroll: true })
            }}><ArrowLeft />返回正文</Button>
          {evidence}
        </div>
      </aside>}
    </article>
  )
}

function generationFailure(cause: unknown): LessonJob {
  return { state: 'failed', error: errorText(cause),
    awaiting_review: cause instanceof ApiError && cause.code === 'awaiting_review' }
}

function AwaitingReview({ message, onRefresh }: { message: string; onRefresh: () => void }) {
  return <Alert><AlertDescription className="flex flex-wrap items-center gap-3">
    {message}
    <Button size="sm" variant="outline" onClick={onRefresh}>刷新发布状态</Button>
  </AlertDescription></Alert>
}

function ExperimentGeneration({ projectId, nodeId, onReady }: {
  projectId: string; nodeId: string; onReady: (project: Project, nodeId: string) => void
}) {
  const [job, setJob] = useState<LessonJob>({ state: 'idle', error: null })
  const [attempt, setAttempt] = useState({ generate: false })

  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    function fail(cause: unknown) {
      if (!controller.signal.aborted) setJob(generationFailure(cause))
    }
    function update(next: LessonJob) {
      if (controller.signal.aborted) return
      setJob(next)
      if (next.state === 'ready' && next.project) onReady(next.project, nodeId)
      if (next.state === 'queued' || next.state === 'running') {
        timer = window.setTimeout(() => {
          void api.experimentJob(projectId, nodeId, controller.signal).then(update).catch(fail)
        }, 1500)
      }
    }
    const request = attempt.generate
      ? api.requestExperiment(projectId, nodeId, true)
      : api.experimentJob(projectId, nodeId, controller.signal)
    void request.then(update).catch(fail)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [projectId, nodeId, onReady, attempt])

  if (job.state === 'failed' && (job.awaiting_review || job.error?.includes('待教师审核'))) {
    return <AwaitingReview message={job.error || '等待教师审核。'} onRefresh={() => {
      setJob({ state: 'queued', error: null })
      setAttempt({ generate: false })
    }} />
  }
  if (job.state === 'ready') return null
  if (job.state === 'queued' || job.state === 'running') {
    return <p role="status" className="text-sm text-muted-foreground">
      {job.retrying ? '模型服务暂时繁忙，实验会自动重试。' : '正在生成并校验实验，可以继续阅读讲解。'}
    </p>
  }
  return <div className="space-y-2">
    {job.state === 'failed' && <Alert variant="destructive">
      <AlertDescription>{job.error || '实验暂时无法生成。'}</AlertDescription>
    </Alert>}
    <Button variant="outline" size="sm" onClick={() => {
      setJob({ state: 'queued', error: null })
      setAttempt({ generate: true })
    }}>{job.state === 'failed' ? '重试可执行实验' : '生成可执行实验'}</Button>
  </div>
}

function PracticeGeneration({ projectId, nodeId, onReady }: {
  projectId: string; nodeId: string; onReady: (count: number) => void
}) {
  const [job, setJob] = useState<LessonJob>({ state: 'queued', error: null })
  const [attempt, setAttempt] = useState<{ action: 'load' | 'retry' | 'refresh' }>({ action: 'load' })

  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    function update(next: LessonJob, submitted = false) {
      if (controller.signal.aborted) return
      setJob(next)
      if (next.state === 'ready' && next.count) onReady(next.count)
      if (next.state === 'queued' || next.state === 'running') {
        timer = window.setTimeout(() => {
          void api.practiceJob(projectId, nodeId, controller.signal).then(update).catch(fail)
        }, submitted || next.supports_wait ? 0 : 1500)
      }
    }
    function fail(cause: unknown) {
      if (!controller.signal.aborted) setJob(generationFailure(cause))
    }
    const request = attempt.action === 'refresh'
      ? api.practiceJob(projectId, nodeId, controller.signal)
      : api.requestPractice(projectId, nodeId, attempt.action === 'retry')
    void request.then(next => update(next, true)).catch(fail)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [projectId, nodeId, attempt, onReady])

  if (job.state === 'failed' && (job.awaiting_review || job.error?.includes('待教师审核'))) {
    return <AwaitingReview message={job.error || '等待教师审核。'} onRefresh={() => {
      setJob({ state: 'queued', error: null })
      setAttempt({ action: 'refresh' })
    }} />
  }

  if (job.state === 'failed') {
    return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">
      {job.error || '测验暂时无法生成。'}
      <Button variant="outline" size="sm" onClick={() => {
        setJob({ state: 'queued', error: null })
        setAttempt({ action: 'retry' })
      }}>重试测验</Button>
    </AlertDescription></Alert>
  }

  return <p role="status" className="text-sm text-muted-foreground">
    {job.retrying ? '模型服务暂时繁忙，测验会自动重试。' : '练习题生成中…'}
  </p>
}

function PracticeReader({ projectId, nodeId, count, assessment, onReview, onProgress, onAsk, onResult, visited, pages, onRelated }: {
  projectId: string; nodeId: string; count: number
  assessment?: NodeProgress['assessment']
  visited: ReadonlySet<string>; pages: LessonPage[]; onRelated: (id: string) => void
  onReview: (id: string, hint: string) => void; onProgress: UpdateProgress
  onAsk?: (question: string, reviewPage: string) => void
  onResult: (result: NonNullable<Awaited<ReturnType<typeof api.practice>>["result"]>, progress: NodeProgress) => void
}) {
  const [set, setSet] = useState(() => Math.min(count - 1, practiceStart(assessment)))
  const top = useRef<HTMLElement>(null)
  const [reload, setReload] = useState(0)
  function moveTo(index?: number) {
    requestAnimationFrame(() => {
      const target = index === undefined ? top.current : top.current?.querySelector<HTMLElement>(`[data-trial="${index}"]`)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'start', behavior: 'instant' })
    })
  }
  const [data, setData] = useState<Awaited<ReturnType<typeof api.practice>> | null>(null)
  const [choices, setChoices] = useState<number[]>([])
  const [retryOnly, setRetryOnly] = useState<number[] | null>(null)
  const [stale, setStale] = useState<StaleAnswers | null>(null)
  const [legacy, setLegacy] = useState<StaleAnswers | null>(null)
  const learner = learnerScope()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitPending = useRef(false)

  useEffect(() => {
    let active = true
    setData(null)
    setLegacy(null)
    setRetryOnly(null)
    setError('')
    api.practice(projectId, nodeId, set).then(next => {
      if (!active) return
      if (!next.draft_key) throw new Error('缺少题目版本，请重新载入。')
      const oldChoices = legacyChoices(learner, next.legacy_draft_key, next.questions)
      if (oldChoices) setLegacy({ questions: next.questions, choices: oldChoices })
      const draft = readDraft(learnerKey(next.draft_key, learner), next.questions)
      setData(draft ? { ...next, result: null } : next)
      setRetryOnly(draft?.retry ?? null)
      setChoices(draft?.choices ?? next.result?.map(item => item.selected_option) ?? next.questions.map(() => -1))
    }).catch(cause => { if (active) setError(errorText(cause)) })
    return () => { active = false }
  }, [projectId, nodeId, set, reload, learner])

  function edit(next: number[], retry: number[] | null) {
    if (!data || submitPending.current) return
    setChoices(next)
    setRetryOnly(retry)
    setError('')
    saveDraft(learnerKey(data.draft_key, learner), { choices: next, retry })
  }

  function changeSet(next: number) {
    if (next === set || busy) return
    setStale(null)
    setData(null)
    setSet(next)
    moveTo()
  }

  async function submit() {
    if (!data || submitPending.current) return
    submitPending.current = true
    setBusy(true)
    setError('')
    try {
      const submission = prepareSubmission(learner, data.draft_key, data.questions, { choices, retry: retryOnly }, visited)
      const response = await api.submitPractice(projectId, nodeId, set, choices, submission)
      acknowledgeSubmission(learner, submission, data.questions)
      setStale(null)
      setRetryOnly(null)
      setData({ ...data, result: response.result })
      onProgress(projectId, nodeId, response.progress)
      onResult(response.result, response.progress)
      const wrong = response.result.findIndex(item => !item.correct)
      moveTo(wrong < 0 ? undefined : wrong)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setStale({ questions: data.questions, choices })
        setData(null)
        setReload(n => n + 1)
        moveTo()
        return
      }
      setError(errorText(cause))
    } finally {
      submitPending.current = false
      setBusy(false)
    }
  }

  const visible = retryOnly ?? data?.questions.map((_, i) => i) ?? []
  const answered = visible.filter(i => choices[i] >= 0).length
  const missed = data?.result?.flatMap((item, i) => item.correct ? [] : [i]) ?? []
  const next = assessment?.group_states?.findIndex((state, i) => i !== set && state !== 'passed')
  return (
    <section ref={top} tabIndex={-1} aria-label="独立测验" className="space-y-4 outline-none">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xl font-semibold">{retryOnly ? '错题订正' : '独立试炼'}</h3>
          {data && <span role="status" className="text-sm font-medium tabular-nums">
            {data.result ? `答对 ${data.questions.length - missed.length}/${data.questions.length} 题` : `已答 ${answered}/${visible.length} 题`}
          </span>}
        </div>
        {count > 1 && <nav aria-label="测验分组" className="flex flex-wrap gap-2">
          {Array.from({ length: count }, (_, i) => {
            const state = assessment?.group_states?.[i]
            return <StudyButton key={i} size="sm" variant={set === i ? 'default' : 'outline'} disabled={busy}
              aria-current={set === i ? 'step' : undefined} onClick={() => changeSet(i)}>
              第 {i + 1} 组{state === 'passed' ? ' · 通过' : state === 'review' ? ' · 待订正' : ''}
            </StudyButton>
          })}
        </nav>}
        {assessment && assessment.attempted > 0 && <div className="flex flex-wrap items-center gap-2">
          <Badge variant={assessment.mastered ? 'default' : 'secondary'}>{assessment.mastered ? '已掌握' : `通过 ${assessment.passed}/${assessment.groups} 组`}</Badge>
          <Badge variant="outline">首答通过 {assessment.first_passes} 组</Badge>
          {assessment.corrected > 0 && <Badge variant="outline">已订正 {assessment.corrected} 题</Badge>}
          {assessment.has_transfer !== false && <Badge variant="outline">{assessment.transfer === null ? '迁移未测' : !assessment.transfer ? '迁移待回学'
            : assessment.first_transfer ? '迁移首答通过' : '迁移订正通过'}</Badge>}
        </div>}
        {missed.length > 0 && <nav aria-label="定位错题" className="flex flex-wrap items-center gap-2">
          {missed.map(i => <Button size="sm" variant="outline" key={i} onClick={() => moveTo(i)}>错题 {i+1}</Button>)}
        </nav>}
      </header>
      <SubmissionHistory key={assessment?.attempted + '-' + Boolean(data?.result)} projectId={projectId} nodeId={nodeId} />
      {stale && <VersionNotice draft={stale} />}
      {legacy && <VersionNotice draft={legacy} legacy />}
      {error && <Alert variant="destructive"><AlertDescription>{error}
        {!data && <Button variant="outline" size="sm" onClick={() => setReload(n => n + 1)}>重新载入</Button>}
      </AlertDescription></Alert>}
      {!data && !error && <p role="status" className="text-sm text-muted-foreground">正在载入题目…</p>}
      {data && <>
        {data.questions.map((item, index) => {
          if (retryOnly && !retryOnly.includes(index)) return null
          const result = data.result?.[index]
          const source = pages.find(page => page.id === item.review_page)
          return (
            <Card key={`${set}-${index}`} data-trial={index} tabIndex={-1} className="scroll-mt-3 py-4 outline-none">
              <CardContent className="space-y-3">
                {item.skill && <Badge variant="outline">{item.skill}</Badge>}
                <LessonText id={`prompt-${index}`} className="font-medium" text={`${index + 1}. ${item.question}`} />
                <RadioGroup aria-labelledby={`prompt-${index}`} disabled={busy || Boolean(data.result)}
                  value={choices[index] >= 0 ? String(choices[index]) : ''}
                  onValueChange={value => edit(choices.map((choice, i) => i === index ? Number(value) : choice), retryOnly)}>
                  {item.options.map((option, optionIndex) => {
                    const isSelected = choices[index] === optionIndex
                    const isCorrect = result?.answer_index === optionIndex
                    return <Label key={`${set}-${index}-${optionIndex}`} htmlFor={`practice-${index}-${optionIndex}`}
                      className={cn('min-w-0 cursor-pointer justify-start gap-2 rounded-lg border bg-card p-2.5',
                        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring hover:border-primary/50',
                        isSelected && !result && 'border-primary bg-secondary',
                        isSelected && result && !isCorrect && 'border-amber-600 bg-amber-50',
                        isCorrect && 'border-emerald-600 bg-emerald-50')}>
                      <RadioGroupItem value={String(optionIndex)} id={`practice-${index}-${optionIndex}`} />
                      <Badge aria-hidden="true" variant="outline" className="size-6 shrink-0 rounded-md p-0">
                        {String.fromCharCode(65 + optionIndex)}
                      </Badge>
                      <span className="min-w-0 flex-1 leading-6 wrap-anywhere">{option}</span>
                      {isCorrect && <Check className="size-4 shrink-0 text-emerald-700" aria-label="正确答案" />}
                    </Label>
                  })}
                </RadioGroup>
                {result && <div className={cn('space-y-2 rounded-lg border p-3 text-sm wrap-anywhere',
                  result.correct ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : 'border-amber-200 bg-amber-50 text-amber-950')}>
                  <p><strong>{result.correct ? '答对了' : '答错了'}</strong> · 正确答案为「{item.options[result.answer_index]}」</p>
                  {!result.correct && <LessonText className="font-medium" text={`你的选择 · ${item.options[result.selected_option]}`} />}
                  {!result.correct && feedbackDetails(result).map(line => <LessonText text={line} key={line} />)}
                  <LessonText text={result.explanation} />
                  {result.evidence && <div className="space-y-1 border-l-2 pl-3">
                    <p className="font-medium">依据 · {source?.title}</p>
                    <LessonText text={result.evidence} />
                  </div>}
                  {!result.correct && <>
                    <div className="flex flex-wrap gap-2">
                      {result.prerequisite && <Button variant="outline" size="sm" onClick={() => onRelated(result.prerequisite!)}>回顾先修课</Button>}
                      <Button variant="outline" size="sm" onClick={() => onReview(result.review_page, result.hint || result.basis || result.explanation)}>回到对应讲解</Button>
                      {onAsk && <Button variant="outline" size="sm" onClick={() => onAsk(
                        `这道题是：${item.question} 我选了「${item.options[result.selected_option]}」。请结合课件，从我混淆的那一步讲起。`, result.review_page
                      )}>请助教讲这道错题</Button>}
                    </div>
                  </>}
                </div>}
              </CardContent>
            </Card>
          )
        })}
        {!data.result ? <StudyButton disabled={busy || choices.some(choice => choice < 0)} onClick={() => void submit()}>{retryOnly ? '提交错题' : '提交这组测验'}</StudyButton> : (
          <div className="flex flex-wrap items-center gap-2">
            {missed.length > 0 && <StudyButton onClick={() => {
              const retry = corrections(data.result!)
              edit(retry.choices, retry.indices)
              setData({ ...data, result: null })
              moveTo()
            }}>重练错题</StudyButton>}
            {next !== undefined && next >= 0 && <StudyButton variant={missed.length ? 'outline' : 'default'}
              onClick={() => changeSet(next)}>前往第 {next+1} 组</StudyButton>}
            <StudyButton variant="outline" onClick={() => {
              edit(data.questions.map(() => -1), null)
              setData({ ...data, result: null })
              moveTo()
            }}>重做本组</StudyButton>
          </div>
        )}
      </>}
    </section>
  )
}

export function LessonReader({ tabBar, project, node, lesson, modelConfigured, onProgress, onSource, onRelated, onAsk, onExperimentReady, onClose, onRetry, retryDisabled, preview = false, initialPageId, returnIndex, onReadingPageChange }: {
  modelConfigured: boolean
  project: Project; node: KnowledgeNode; lesson: NonNullable<KnowledgeNode['lesson']>; onProgress: UpdateProgress
  onSource: (materialId: string, page: number) => void; onRelated: (id: string) => void
  onAsk?: (question: string, page: ReadingPageContext | null, independent?: boolean) => void
  onExperimentReady: (project: Project, nodeId: string) => void
  onClose: () => void
  onRetry?: () => void
  retryDisabled?: boolean
  preview?: boolean
  tabBar: HTMLDivElement | null
  initialPageId?: string | null
  returnIndex?: number
  onReadingPageChange?: (page: ReadingPageContext | null) => void
}) {
  // Explicit jumps and the existing wrong-answer review take precedence.
  const bookmark = readingKey(identity().mode, learnerScope(), project.id, node)
  const legacyBookmark = learnerKey('atlas:page:' + JSON.stringify([project.id, node.id]), learnerScope())
  const labRevision = lesson.delivery_key ?? lesson.published_at
  const [selectedId, setSelectedId] = useState(() => {
    if (initialPageId) return initialPageId
    if (!preview) {
      try {
        const saved = sessionStorage.getItem(bookmark) ?? localStorage.getItem(bookmark)
          ?? sessionStorage.getItem(legacyBookmark)
        return firstReadingPage(lesson.pages, saved)
      } catch { /* storage disabled */ }
    }
    return firstReadingPage(lesson.pages)
  })
  const [resumeId, setResumeId] = useState<string>()
  const [tab, setTab] = useState<LessonTab>('reading')
  const [labId, setLabId] = useState<string>()
  const [entry, setEntry] = useState<{id:string;step:number}>()
  const [practiceOpened, setPracticeOpened] = useState(false)
  const [generatedPracticeCount, setGeneratedPracticeCount] = useState(0)
  const practiceCount = lesson.practice_count || generatedPracticeCount
  const hasPractice = !preview && (practiceCount > 0 || Boolean(lesson.practice_pending))
  useEffect(() => {
    if (!modelConfigured || preview || !lesson.practice_pending || lesson.source !== 'scripted' || practiceCount || practiceOpened) return
    // Only the opened lesson warms its exercises. Explicit practice requests promote the same job.
    void api.requestPractice(project.id, node.id, false, true).catch(() => {})
  }, [modelConfigured, lesson.practice_pending, lesson.source, node.id, practiceCount, practiceOpened, preview, project.id])
  const activities = useMemo(() => activityDirectory(lesson.pages, project.materials, node.source_refs),
    [lesson.pages, project.materials, node.source_refs])
  const [reference, setReference] = useState<ReferenceId>()
  const preferred = activities.find(item => item.label !== '核对原文' && hasModel(item.page)) ??
    activities.find(item => item.label !== '核对原文') ?? activities[0]
  const canGenerateLab = !preview && Boolean(node.can_generate_lab)
  const hasLab = activities.length > 0 || canGenerateLab
  const activeTab = (tab === 'practice' && !hasPractice) || (tab === 'lab' && !hasLab) ? 'reading' : tab
  const activeLab = activities.find(item => item.page.id === labId)?.page.id ?? preferred?.page.id
  const [scrollPositions] = useState(() => new Map<string, number>())
  const screens = useMemo(() => readingScreens(lesson.pages), [lesson.pages])
  const safeIndex = reviewIndex(lesson.pages, selectedId)
  const page = lesson.pages[safeIndex]
  const screen = screens[safeIndex]
  const resumeIndex = resumeId ? lesson.pages.findIndex(item => item.id === resumeId) : -1
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set())
  const readingPageId = activeTab === 'reading' && !page?.placeholder ? page?.id : undefined
  useEffect(() => {
    if (readingPageId && !preview) {
      try {
        sessionStorage.setItem(bookmark, readingPageId)
        sessionStorage.removeItem(legacyBookmark)
      } catch { /* storage disabled */ }
      try { localStorage.setItem(bookmark, readingPageId) } catch { /* session only */ }
    }
    if (readingPageId) setVisited(previous =>
      previous.has(readingPageId) ? previous : new Set([...previous, readingPageId]))
  }, [readingPageId, bookmark, legacyBookmark, preview])
  const heading = useRef<HTMLHeadingElement>(null)
  const interacted = useRef(Boolean(initialPageId))
  const [marking, setMarking] = useState(false)
  const [markError, setMarkError] = useState('')
  const [review, setReview] = useState<Awaited<ReturnType<typeof api.lessonReview>> | null>(null)

  const activePage = activeTab !== 'lab' ? page : reference ? undefined : lesson.pages.find(item => item.id === activeLab)
  useLayoutEffect(() => {
    onReadingPageChange?.(activePage && !preview ? { id: activePage.id, title: activePage.title, claim: activePage.claim } : null)
    return () => onReadingPageChange?.(null)
  }, [activePage, preview, onReadingPageChange])

  const showExperiment = useCallback((next: Project, nodeId: string) => {
    const updated = next.regions.flatMap(region => region.nodes).find(item => item.id === nodeId)
    const generatedPage = updated?.lesson?.pages.find(item => item.blocks.some(block => block.type === 'lab'))
    if (generatedPage) {
      setReference(undefined)
      setLabId(generatedPage.id)
    }
    onExperimentReady(next, nodeId)
  }, [onExperimentReady])

  useEffect(() => {
    let live = true
    if (preview) interacted.current = true
    if (!preview && lesson.practice_count) {
      void api.lessonReview(project.id, node.id).then(state => {
        if (!live || interacted.current) return
        setReview(state)
        if (state.state === 'review') {
          const position = reviewIndex(lesson.pages, state.page)
          const target = lesson.pages[position]
          if (target) {
            setReview({ ...state, page: target.id })
            setSelectedId(target.id)
          }
        }
      }).catch(() => {})
    }
    return () => { live = false }
  }, [project.id, node.id, lesson.pages, lesson.practice_count, preview])

  async function finishReading() {
    setMarkError('')
    setMarking(true)
    try {
      const result = await api.progress(project.id, node.id, 'mark')
      onProgress(project.id, node.id, result.progress)
    } catch (cause) {
      setMarkError(errorText(cause))
    } finally {
      setMarking(false)
    }
  }

  function switchTab(next: LessonTab, reset = false, selectedLab = activeLab, destination = page?.id, sample?: ReferenceId) {
    interacted.current = true
    const scroller = heading.current?.closest<HTMLElement>('[data-lesson-scroll]')
    if (scroller) scrollPositions.set(activeTab === 'practice' ? activeTab :
      activeTab === 'lab' && reference ? 'example:' + reference : activeTab + ':' + activePage?.id, scroller.scrollTop)
    if (next === 'practice') setPracticeOpened(true)
    if (next === 'lab') {
      setLabId(selectedLab)
      setReference(sample)
    }
    const target = sample ? 'example:' + sample : next === 'practice' ? next :
      next + ':' + (next === 'lab' ? selectedLab : destination)
    setTab(next)
    requestAnimationFrame(() => {
      if (scroller?.isConnected) scroller.scrollTop = reset ? 0 : (scrollPositions.get(target) ?? 0)
    })
  }

  function goTo(next: number, resume?: string, reset = false) {
    if (next < 0 || next >= lesson.pages.length) return
    setResumeId(resume)
    setReference(undefined)
    setSelectedId(lesson.pages[next].id)
    switchTab('reading', reset || Boolean(resume), activeLab, lesson.pages[next].id)
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  // Citations can target the same page multiple times. Navigate in place so the
  // live practice attempt, visited pages and memory for other steps survive.
  const lastReturn = useRef(returnIndex)
  useLayoutEffect(() => {
    if (lastReturn.current === returnIndex) return
    lastReturn.current = returnIndex
    if (initialPageId) goTo(lesson.pages.findIndex(item => item.id === initialPageId), undefined, true)
  })

  function openLab(id: string, step?: number) {
    setEntry(step === undefined ? undefined : {id,step})
    switchTab('lab', step !== undefined, id)
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  // Mount just the visible screen, including when the same task is opened
  // in focus mode. Changed material must not inherit old answers or inputs.
  // Lab persistence already has a versioned contract. Never put the new
  // bookmark key into it: existing answers would be orphaned, and a preview
  // would remount its controls the instant the delivery key arrived.
  const referenceScope = JSON.stringify([identity().mode, legacyBookmark, labRevision])
  const scope = JSON.stringify([identity().mode, legacyBookmark, labRevision, activePage?.id])
  // The delivery key only arrives after preview. Keep the same in-memory
  // controls across that transition when the actual screen is unchanged.
  // Persistent prediction records stay isolated by the delivery key.
  const firstDelivery = useRef(preview ? null : { key: labRevision })
  useLayoutEffect(() => {
    if (!preview && !firstDelivery.current) firstDelivery.current = { key: labRevision }
  }, [preview, labRevision])
  const changed = firstDelivery.current && firstDelivery.current.key !== labRevision
  const revision = changed ? labRevision : null
  const memory = useMemo(() => new Map<string, unknown>(), [revision])
  const inMemoryScope = JSON.stringify([identity().mode, legacyBookmark, activePage?.id])
  const screenKey = useMemo(() => sessionKey(inMemoryScope, JSON.stringify(activePage) ?? '')!, [inMemoryScope, activePage])
  const content = activePage && activeTab !== 'practice' && !activePage.placeholder && (
    <ReadingMemory cells={memory} session={preview ? null : scope}>
      <ReadingPart key={revision ?? ''} id={screenKey}>
        <LabSessionScope.Provider value={preview ? null : scope}>
          <ReadingPage project={project} sourceRefs={node.source_refs} page={activePage} pages={lesson.pages}
            experiment={activeTab === 'lab'} onSource={onSource} onRelated={onRelated}
            navigation={activeTab === 'reading' ? navigationForPage() : undefined}
            onOpenLab={openLab}
            entry={activeTab === 'lab' && entry?.id === activePage.id ? entry : undefined} />
        </LabSessionScope.Provider>
      </ReadingPart>
    </ReadingMemory>
  )
  const pendingPages = lesson.pages.flatMap((item, i) => item.degraded || item.placeholder ? [i + 1] : [])
  const onlyFallback = lesson.pages.some(item => item.placeholder) && pendingPages.length === lesson.pages.length
  const nextAvailable = page?.placeholder ? lesson.pages.findIndex((item, i) => i > safeIndex && !item.placeholder) : -1
  const pendingSources = page?.placeholder && page.sources?.length ? page.sources : node.source_refs
  const hasNext = safeIndex + 1 < lesson.pages.length
  const closePage = page && !page.placeholder && !hasNext && resolvePageKind(page) === 'close'
  const nextNode = closePage ? continuation(project,node.id,page.next_node_id) : undefined
  const canMarkExplored = !preview && lesson.status !== 'failed' && !page?.placeholder
    && !hasPractice && !hasNext && !project.progress[node.id]?.explored
  function navigationForPage(): ScreenNavigation {
    return {
      screen, onRevisit: () => goTo(screen.start, page.id),
      returnTo: screen?.position === 1 && screens[resumeIndex]?.start === screen.start && resumeIndex > safeIndex
        ? { position: screens[resumeIndex].position, onClick: () => goTo(resumeIndex) } : undefined,
    }
  }
  const status = project.progress[node.id]?.mastered ? '已掌握' : review?.state === 'review' ? '待回学' : project.progress[node.id]?.explored ? '已探索' :
    review?.state === 'unseen' ? '未探索' : '探索中'

  const bar = <GlassTabBar clear={!!tabBar} label="微课内容" value={activeTab}
    className="[&_button]:px-2 [&_button]:text-xs @lg/reader:[&_button]:px-4 @lg/reader:[&_button]:text-sm"
    options={[
      { value: 'reading', label: <><BookOpen aria-hidden="true" />基础讲解</> },
      ...(hasLab ? [{ value: 'lab', label: <><FlaskConical aria-hidden="true" />交互实验</>,
        title: Array.from(new Set(activities.map(item => item.label))).join(' · ') || '按需生成实验' }] : []),
      ...(hasPractice ? [{ value: 'practice', label: <><CircleCheck aria-hidden="true" />测验</> }] : []),
    ]} />

  return (
    <div className="mx-auto w-full min-w-0 wrap-anywhere">
      <h2 className="sr-only" tabIndex={-1} ref={heading}>{node.title} · {activePage?.title}</h2>
      {(lesson.status === 'partial' || lesson.status === 'failed') && (
        <Alert variant={lesson.status === 'failed' ? 'destructive' : 'default'}>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {lesson.practice_only ? '测验组装未通过，原讲解可正常阅读。'
              : onlyFallback ? '完整讲解还未生成，可先对照原课件。'
              : lesson.status === 'partial' ? '本节部分内容待完善，其余讲解可正常阅读。' : '本节微课未能生成。'}
            {lesson.status === 'partial' && pendingPages.length > 0 &&
              <span>待补页码 {pendingPages.join('、')}</span>}
            {onRetry && !lesson.published_at && !lesson.reviewed_by_teacher && <Button variant="outline" size="sm" disabled={retryDisabled} onClick={onRetry}>
              {lesson.practice_only ? '仅补测验' : lesson.status === 'partial' ? '补全待完善页' : '重试生成'}
            </Button>}
          </AlertDescription>
        </Alert>
      )}
      {!page ? <Alert><AlertDescription className="flex flex-wrap items-center gap-2">
        暂无可阅读的讲解页。
        <Button variant="outline" size="sm" onClick={onClose}>返回地图</Button>
      </AlertDescription></Alert> : <ExperimentQuestion.Provider value={onAsk && !preview ? text =>
        onAsk(text, activePage ? { id: activePage.id, title: activePage.title, claim: activePage.claim } : null,
          activeTab === 'lab' && !!reference) : undefined}>
      <Tabs value={activeTab} onValueChange={value => {
        if (value === 'lab') {
          if (reference) switchTab('lab', false, activeLab, page.id, reference)
          else openLab(hasExperiment(page) ? page.id : activeLab ?? '')
        } else switchTab(value as LessonTab)
      }}>
        {tabBar ? createPortal(bar, tabBar) : bar}
        <TabsContent value="reading" forceMount hidden={activeTab !== 'reading'}
          className="grid min-w-0 grid-cols-1 @3xl/reader:grid-cols-[clamp(13rem,20%,17rem)_minmax(0,1fr)]">
          <ReadingRoute pages={lesson.pages} screens={screens} node={node} goal={lesson.goal} status={preview ? undefined : status}
            index={safeIndex} visited={visited} onSelect={goTo} visible={activeTab === 'reading'} />
          {activeTab === 'reading' && <div className="flex min-w-0 flex-col gap-5 px-4 py-5 @lg/reader:p-7 @[80rem]/reader:px-10">
            {!preview && identity().role === 'student' && <Badge variant="outline" className="self-start">
              {lesson.reviewed_by_teacher
                ? practiceCount ? '教师已发布 · 含练习' : '教师已发布 · 仅正文'
                : lesson.source === 'scripted' ? '自动生成 · 未经教师审核' : '未经教师审核'}
            </Badge>}
            {review?.state === 'review' && review.page === page.id && !page.placeholder && (
              <Alert className="border-amber-200 bg-amber-50 text-amber-950">
                <AlertDescription className="space-y-2 text-amber-950">
                  <LessonText text={review.hint || '回看本题依据'} />
                  {hasPractice && <Button variant="outline" size="sm" onClick={() => switchTab('practice')}>返回错题</Button>}
                </AlertDescription>
              </Alert>
            )}
            {review?.state === 'passed' && preferred && !page.placeholder && !hasExperiment(page) && (
              <Button variant="outline" size="sm" onClick={() => openLab(preferred.page.id)}>
                已通过练习，直接去实验
              </Button>
            )}
            {page.placeholder ? (
              <div className="space-y-3">
                <PageHeading page={page} navigation={navigationForPage()} />
                <Alert>
                  <AlertDescription className="flex flex-wrap items-center gap-2">
                    该页暂不可用
                    {nextAvailable >= 0 ? <Button variant="outline" size="sm" onClick={() => goTo(nextAvailable)}>到下一可读页</Button>
                      : hasPractice && <Button variant="outline" size="sm" onClick={() => switchTab('practice', true)}>查看测验</Button>}
                  </AlertDescription>
                </Alert>
                <div className="flex flex-wrap gap-1" aria-label="课件依据">
                  {pendingSources.map(ref => <Button variant="outline" size="sm" key={ref.material_id + ':' + ref.page}
                    className="h-auto max-w-full whitespace-normal text-start" onClick={() => onSource(ref.material_id, ref.page)}>
                    {project.materials.find(m => m.id === ref.material_id)?.filename ?? '课件'} · 第 {ref.page} 页
                  </Button>)}
                </div>
              </div>
            ) : content}
            {closePage && !preview && <Card className="gap-3 border-emerald-200 bg-emerald-50 px-4 py-4 shadow-none">
              <h4 className="font-semibold text-emerald-900">探索结算</h4>
              <div className="flex flex-wrap items-center gap-2">
                {hasPractice && <Button onClick={() => switchTab('practice', true)}>进入实战测验</Button>}
                {canMarkExplored && <Button disabled={marking} onClick={() => void finishReading()}>标记已探索</Button>}
                {project.progress[node.id]?.mastered
                  ? <Badge variant="outline" className="border-emerald-300 text-emerald-800"><Check aria-hidden="true" />已掌握</Badge>
                  : project.progress[node.id]?.explored && <Badge variant="outline" className="border-emerald-300 text-emerald-800">已探索</Badge>}
                {nextNode && <Button variant="outline" className="h-auto max-w-full whitespace-normal text-start"
                  onClick={() => onRelated(nextNode.id)}>
                  下一站 · {nextNode.title}<ArrowRight aria-hidden="true" />
                </Button>}
                {!nextNode && <Button variant="outline" onClick={onClose}>返回地图</Button>}
              </div>
            </Card>}
            {!closePage && canMarkExplored && <Button disabled={marking} onClick={() => void finishReading()}>标记已探索</Button>}
            {!hasPractice && !preview && Boolean(project.progress[node.id]?.attempts) &&
              <SubmissionHistory projectId={project.id} nodeId={node.id} />}
            {markError && <Alert variant="destructive"><AlertDescription>{markError}</AlertDescription></Alert>}
            <nav className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-4" aria-label="讲解分页">
              {(!closePage || preview || nextNode) && <StudyButton variant="ghost" size="sm" onClick={onClose}>
                <MapIcon aria-hidden="true" />返回地图
              </StudyButton>}
              <div className="ml-auto flex items-center gap-2">
                <StudyButton variant="outline" size="sm" disabled={safeIndex === 0} onClick={() => goTo(safeIndex - 1)}>
                  <ArrowLeft aria-hidden="true" />上一页
                </StudyButton>
                <StudyButton size="sm" disabled={!hasNext} onClick={() => goTo(safeIndex + 1)}>
                  下一页<ArrowRight aria-hidden="true" />
                </StudyButton>
              </div>
            </nav>
          </div>}
        </TabsContent>

        {hasLab && <TabsContent value="lab" forceMount hidden={activeTab !== 'lab'} className="mx-auto w-full min-w-0 max-w-7xl space-y-5 p-4 sm:p-6">
          <nav aria-label="实验目录" className="study-dock flex flex-wrap items-center gap-2">
            <StudyButton size="sm" variant="outline" onClick={() => switchTab('reading')}><ArrowLeft />回到刚才的讲解</StudyButton>
            {activeTab === 'lab' && <Suspense fallback={<span role="status" className="h-9 text-sm">正在载入实验目录</span>}>
              <GlassPicker label="选择实验或推导" placeholder="选择独立示例"
                className="order-last w-full min-w-0 max-w-full @[36rem]/reader:order-none @[36rem]/reader:max-w-md @[36rem]/reader:flex-1"
                value={reference ?? (activeLab ? 'page:' + activeLab : '')}
                groups={[
                  { title: '本节课件', items: activities.map(({ page: item, number, label }) => ({
                    value: 'page:' + item.id, label: number + ' · ' + label + '　' + item.title,
                  })) },
                  ...(!preview ? [{ title: '独立示例 · 不计成绩', items: [
                    { value: 'fourier', label: 'Fourier 级数 · 三角波' },
                    { value: 'wavefunction', label: '波函数 · 区间概率' },
                  ] }] : []),
                ]}
                onChange={value => {
                  if (value === 'fourier' || value === 'wavefunction') switchTab('lab', false, activeLab, page.id, value)
                  else openLab(value.slice(5))
                }} />
            </Suspense>}
            {!reference && activePage && activePage.id !== page.id &&
              <StudyButton variant="ghost" size="sm" onClick={() => goTo(lesson.pages.indexOf(activePage))}>读这一页</StudyButton>}
            {!reference && canGenerateLab && activeTab === 'lab' && <ExperimentGeneration projectId={project.id} nodeId={node.id}
              onReady={showExperiment} />}
          </nav>
          {activeTab === 'lab' && (reference
            ? <Suspense fallback={<p role="status">正在打开示例…</p>}>
                <ReadingMemory cells={memory} session={referenceScope}>
                  <ReadingPart id={sessionKey(referenceScope, 'example/' + reference)!}>
                    <ReferenceLab id={reference} />
                  </ReadingPart>
                </ReadingMemory>
              </Suspense>
            : content)}
        </TabsContent>}

        {hasPractice && <TabsContent value="practice" forceMount hidden={activeTab !== 'practice'} className="mx-auto w-full min-w-0 max-w-3xl p-4 sm:p-7">
          {!modelConfigured && practiceCount === 0 && <p role="status" className="text-sm text-muted-foreground">本节测验尚未生成。配置模型后可继续准备测验，已有讲解和作答记录仍可查看。</p>}
          {modelConfigured && !practiceOpened && practiceCount === 0 && <p role="status" className="text-sm text-muted-foreground">练习题生成中…</p>}
          {practiceOpened && practiceCount === 0 && Boolean(project.progress[node.id]?.attempts) &&
            <SubmissionHistory projectId={project.id} nodeId={node.id} />}
          {modelConfigured && practiceOpened && practiceCount === 0 && <PracticeGeneration projectId={project.id} nodeId={node.id}
            onReady={setGeneratedPracticeCount} />}
          {practiceOpened && practiceCount > 0 && <PracticeReader projectId={project.id} nodeId={node.id} count={practiceCount} onProgress={onProgress}
            assessment={project.progress[node.id]?.assessment}
            visited={visited} pages={lesson.pages} onRelated={onRelated}
            onAsk={onAsk && ((question, reviewPage) => {
              const target = lesson.pages[reviewIndex(lesson.pages, reviewPage)]
              onAsk(question, target ? { id: target.id, title: target.title, claim: target.claim } : null)
            })} onResult={(results, progress) => {
              if (progress.assessment && !progress.mastered) {
                const { review_page, review_hint } = progress.assessment
                setReview({ state: review_page ? 'review' : 'learning', page: review_page, hint: review_hint })
                return
              }
              const wrong = results.find(result => !result.correct)
              setReview(wrong ? { state: 'review', page: wrong.review_page, hint: wrong.hint || wrong.explanation } :
                { state: 'passed', page: null, hint: null })
            }} onReview={(id, hint) => {
              const position = reviewIndex(lesson.pages, id)
              setReview({ state: 'review', page: lesson.pages[position]?.id ?? null, hint })
              goTo(position, undefined, true)
            }} />}
        </TabsContent>}
      </Tabs>
      </ExperimentQuestion.Provider>}
    </div>
  )
}
