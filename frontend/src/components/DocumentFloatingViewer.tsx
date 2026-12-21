import { StudyBackdrop, StudyButton } from '@/components/StudyGlass'
import { LoaderCircle, Maximize2, MessageSquare, Minimize2, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject, type CSSProperties } from 'react'
import { assignAtlasBiomes, atlasBiomes } from '@/lib/atlas-biomes'
import { isTeachingTarget } from '@/lib/study-route'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { api, ApiError, errorText, type KnowledgeNode, type LessonJob, type NodeProgress, type Project, type ReadingPageContext, type Region } from '@/lib/api'
import { LessonReader } from './LessonReader'
import { DocumentCard } from './DocumentCard'

const generationStatus: Record<NonNullable<LessonJob['phase']>, string> = {
  sources: '正在准备课件原图和文字。',
  evidence: '正在核对课件出处和关键知识。',
  composition: '正在编排这一节的讲解、实验和测验。',
  saving: '正在保存微课。',
}

function skipUnfold(view:HTMLElement){
  delete view.dataset.preparingEntry
  for(const effect of view.getAnimations({subtree:true})){
    if(effect instanceof CSSAnimation && effect.animationName.startsWith('terra-sanctum-')) effect.finish()
  }
}

interface DocumentFloatingViewerProps {
  project: Project
  region: Region
  owner?: string
  regionIndex: number
  node: KnowledgeNode
  canCloseOnEscape?: boolean
  fallbackFocus?: RefObject<HTMLButtonElement | null>
  tutorVisible?: boolean
  onClose: () => void
  onAskNode: (node: KnowledgeNode, draft?: string, page?: ReadingPageContext | null, independent?: boolean) => void
  initialPageId?: string | null
  returnIndex?: number
  onReadingPageChange?: (page: ReadingPageContext | null) => void
  modelConfigured: boolean
  onLessonCreated: (next: Project, nodeId: string, requested: KnowledgeNode) => void
  onRelated: (nodeId: string) => void
  onSource: (materialId: string, page: number) => void
  onProgress: (projectId: string, nodeId: string, progress: NodeProgress) => void
}

export function DocumentFloatingViewer(props: DocumentFloatingViewerProps) {
  return <NodeDocumentViewer key={JSON.stringify([props.project.id, props.node.id])} {...props} />
}

function NodeDocumentViewer({
  project,
  region,
  regionIndex,
  owner,
  node,
  canCloseOnEscape = true,
  fallbackFocus,
  tutorVisible,
  onClose,
  onAskNode,
  initialPageId,
  returnIndex,
  onReadingPageChange,
  modelConfigured,
  onLessonCreated,
  onRelated,
  onSource,
  onProgress,
}: DocumentFloatingViewerProps) {
  const currentPage = useRef<ReadingPageContext | null>(null)
  const acceptExperiment = useCallback((next: Project, id: string) =>
    onLessonCreated(next, id, node), [node, onLessonCreated])
  const closeButton = useRef<HTMLButtonElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const view = backdrop.current
    if (!view || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // A cold first paint may stall after the tab portal mounts. Start the
    // compositor timeline once frames settle, with a bounded wait on slow devices.
    view.dataset.preparingEntry = ''
    const start = performance.now()
    let last = start
    let settled = 0
    function ready(now: number) {
      if (!view?.hasAttribute('data-preparing-entry')) return
      settled = now - last <= 40 ? settled + 1 : 0
      last = now
      if (settled >= 3 || now - start >= 150) delete view.dataset.preparingEntry
      else frame = requestAnimationFrame(ready)
    }
    let frame = requestAnimationFrame(ready)
    return () => {
      cancelAnimationFrame(frame)
      delete view.dataset.preparingEntry
    }
  }, [])
  const [tabBar, setTabBar] = useState<HTMLDivElement | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [retry, setRetry] = useState(0)
  const [requested, setRequested] = useState(false)
  const [job, setJob] = useState<LessonJob>({ state: 'queued', error: null })
  const [reconnecting, setReconnecting] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const teachable = isTeachingTarget(node)
  const shouldPrepare = teachable && modelConfigured && (node.lesson ? regenerating
    : requested || (project.format === 'custom' && node.blocks.length === 0))
  const preparing = shouldPrepare && job.state !== 'failed'
  const previewPages = job.state === 'running' ? job.preview_pages ?? [] : []
  // A retry keeps the saved reading position and pages until the server accepts the repair.
  const preview = !node.lesson && previewPages.length > 0
  const lesson = preview ? { pages: previewPages, practice_count: 0 } : node.lesson
  const hasContent = Boolean(lesson)
  const handleReadingPage = useCallback((page: ReadingPageContext | null) => {
    currentPage.current = page
    onReadingPageChange?.(page)
  }, [onReadingPageChange])
  // One teaching action can make several reading screens available at once.
  const readyActions = job.ready_pages ?? 0
  const totalActions = job.total_pages ?? 0

  useEffect(() => {
    if (!preparing) return
    const startedAt = Date.now()
    const clock = window.setInterval(() => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(clock)
  }, [preparing, retry])

  function retryLesson() {
    setRequested(true)
    if (node.lesson) setRegenerating(true)
    setReconnecting(false)
    setElapsedSeconds(0)
    setJob({ state: 'queued', error: null })
    setRetry(current => current + 1)
  }

  useEffect(() => {
    if (!shouldPrepare) return
    const controller = new AbortController()
    let timer: number | undefined
    let connectionFailures = 0
    let receivedPages = 0

    function recover(cause: unknown, again: () => Promise<void>) {
      if (controller.signal.aborted) return
      if (cause instanceof ApiError && (cause.status === undefined || [502, 503, 504].includes(cause.status))) {
        setReconnecting(true)
        connectionFailures += 1
        timer = window.setTimeout(() => void again(), Math.min(5000, 1500 * connectionFailures))
      } else {
        setReconnecting(false)
        setJob({ state: 'failed', error: errorText(cause) })
      }
    }

    async function poll() {
      try {
        const next = await api.lessonJob(project.id, node.id, controller.signal, receivedPages)
        if (controller.signal.aborted) return
        connectionFailures = 0
        setReconnecting(false)
        if (next.state === 'ready' && next.project) {
          if (next.error && node.lesson) {
            setJob({ state: 'failed', error: next.error })
            return
          }
          setJob(next)
          setRegenerating(false)
          onLessonCreated(next.project, node.id, node)
          return
        }
        if (next.state === 'idle') {
          // The request may have been interrupted before the server accepted it.
          await submit(retry > 0)
          return
        }
        setJob(next)
        receivedPages = next.preview_pages?.length ?? 0
        if (next.state !== 'failed') timer = window.setTimeout(() => void poll(), next.supports_wait ? 0 : 1500)
      } catch (cause) {
        recover(cause, poll)
      }
    }

    async function submit(retryFailed: boolean) {
      try {
        const next = await api.requestLesson(project.id, node.id, retryFailed, controller.signal)
        if (controller.signal.aborted) return
        connectionFailures = 0
        setReconnecting(false)
        setJob(next)
        receivedPages = next.preview_pages?.length ?? 0
        if (next.state !== 'failed') await poll()
      } catch (cause) {
        recover(cause, () => submit(retryFailed))
      }
    }

    void submit(retry > 0)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [shouldPrepare, retry, project.id, node.id, onLessonCreated])

  useEffect(() => {
    const opener = document.activeElement
    closeButton.current?.focus({ preventScroll: true })
    return () => {
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
        else fallbackFocus?.current?.focus({ preventScroll: true })
      })
    }
  }, [fallbackFocus])

  useEffect(() => {
    if (!canCloseOnEscape) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (fullscreen) setFullscreen(false)
      else onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [canCloseOnEscape, fullscreen, onClose])

  const bookmark = useMemo(()=>{
    const root=project.exploration_map
    if(!root)return undefined
    const keys=assignAtlasBiomes(project.id,root.children.map(m=>m.id))
    const colors=atlasBiomes[owner && keys.get(owner) || 'astral']
    return 'color-mix(in srgb, '+colors.glow+' 72%, '+colors.fog+')'
  },[project.id,project.exploration_map,owner])
  const generationLabel = reconnecting ? '本地服务暂时断开，正在恢复连接。'
    : job.retrying ? '模型服务暂时繁忙，本节会自动重试。'
    : job.state === 'queued' ? '本节已优先排队。'
    : node.lesson?.practice_only && job.phase === 'composition' ? '正在生成并核验测验。'
    : node.lesson && job.phase === 'composition' ? '正在补全讲解并核对课件。'
    : job.phase === 'composition' && totalActions > 0 && readyActions < totalActions
      ? `正在写第 ${readyActions + 1} 个环节`
      : generationStatus[job.phase ?? 'composition']

  return (
    <div
      ref={backdrop}
      className="absolute inset-0 z-20 flex items-center justify-center terra-sanctum-backdrop p-3 sm:p-6"
      role="dialog"
      data-reading-node={node.id}
      data-tutor-open={tutorVisible || undefined}
      data-fullscreen={fullscreen || undefined}
      aria-label={node.title}
      onPointerDownCapture={event=>skipUnfold(event.currentTarget)}
      onKeyDownCapture={event=>skipUnfold(event.currentTarget)}
      onPointerDown={event => {
        if (event.target === event.currentTarget && event.button === 0) onClose()
      }}
    >
      <Card
        className={`terra-sanctum @container/reader flex max-h-full w-full flex-col gap-0 overflow-hidden py-0 ${hasContent ? 'h-full max-h-[62rem]' : ''}`}
        style={{ maxWidth: fullscreen ? undefined : hasContent ? '94rem' : '48rem', '--bookmark':bookmark } as CSSProperties}
      >
        <div data-study-surface="" className="terra-sanctum-header flex shrink-0 flex-wrap items-center justify-between gap-1 border-b px-2 py-2 @lg/reader:px-5">
          <StudyBackdrop />
          <div ref={setTabBar} className="min-w-0 empty:hidden" />
          {!hasContent && <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
            <span className="truncate">{region.title}</span>
            <span>/</span>
            <span className="truncate font-medium text-foreground">{node.title}</span>
          </div>}
          <div className="ml-auto flex shrink-0 items-center gap-0.5 @lg/reader:gap-2">
            {teachable && !node.lesson && modelConfigured && !shouldPrepare && (
              <StudyButton clear type="button" size="sm" onClick={() => setRequested(true)}>生成微课</StudyButton>
            )}
            <StudyButton clear
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 px-2 text-xs"
              aria-label="关联到问答"
              onClick={() => onAskNode(node, undefined, currentPage.current)}
            >
              <MessageSquare className="size-3.5" />
              <span className="hidden @lg/reader:inline">AI 助教</span>
            </StudyButton>
            <StudyButton clear type="button" variant="ghost" size="icon-sm" aria-pressed={fullscreen}
              aria-label={fullscreen ? '退出全屏阅读' : '全屏阅读'}
              title={fullscreen ? '退出全屏阅读' : '全屏阅读'}
              onClick={() => setFullscreen(open => !open)}>
              {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
            </StudyButton>
            <StudyButton clear
              type="button"
              variant="ghost"
              size="icon-sm"
              ref={closeButton}
              aria-label="关闭文档"
              onClick={onClose}
            >
              <X className="size-4" />
            </StudyButton>
          </div>
        </div>

        <div className={`min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain ${hasContent ? '[container-type:size]' : ''}`} role="region" aria-label="课程阅读区" data-lesson-scroll tabIndex={0}>
          <div className={hasContent ? 'mx-auto w-full min-w-0 max-w-[96rem]' : 'mx-auto w-full min-w-0 max-w-3xl space-y-4 px-4 py-5 sm:px-6 sm:py-8'}>
            {shouldPrepare && (job.state === 'failed' ? (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center gap-2 wrap-anywhere">
                  {job.error || '微课暂时无法生成。'}
                  <Button type="button" size="sm" variant="outline" onClick={retryLesson}>重试生成</Button>
                </AlertDescription>
              </Alert>
            ) : (
              <div role="status" className={preview ? 'space-y-2 border-b px-5 py-3 text-sm' : 'space-y-2 text-sm'}>
                <p className="flex items-center gap-2">
                  <LoaderCircle className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  <span>{generationLabel} · 已用 {elapsedSeconds} 秒</span>
                </p>
                {preview && (
                  <>
                    <p className="text-muted-foreground">
                      {totalActions > 0 && <>讲解进度 {readyActions} / {totalActions} 个环节 · </>}{previewPages.length} 屏可读
                    </p>
                    {totalActions > 0 && <Progress aria-label="微课生成进度" value={Math.min(100, 100 * readyActions / totalActions)} />}
                  </>
                )}
              </div>
            ))}
            {lesson ? (
              <LessonReader returnIndex={returnIndex} tabBar={tabBar} initialPageId={initialPageId} onReadingPageChange={handleReadingPage} project={project} node={node} lesson={lesson} preview={preview}
                modelConfigured={modelConfigured}
                onProgress={onProgress} onSource={onSource} onRelated={onRelated} onClose={onClose}
                onExperimentReady={acceptExperiment} onRetry={modelConfigured ? retryLesson : undefined}
                retryDisabled={preparing || job.state === 'failed'}
                onAsk={modelConfigured ? (question, page, independent) => onAskNode(node, question, page, independent) : undefined} />
            ) : node.blocks.length === 0 || shouldPrepare ? (
              <section className="min-w-0 space-y-4 wrap-anywhere" aria-label="微课准备状态">
                <h2 className="text-2xl font-bold">{node.title}</h2>
                <p className="text-sm leading-relaxed text-muted-foreground">{node.summary}</p>
                {!shouldPrepare && <p className="text-sm text-muted-foreground">{teachable
                  ? '配置模型后即可生成这一节的微课。'
                  : node.teaching_reason || '此处为课程导览，可在目录中选择知识点。'}</p>}
                <div className="flex flex-wrap gap-2" aria-label="课件依据">
                  {node.source_refs.map(source => (
                    <Button key={`${source.material_id}:${source.page}`} type="button" size="sm" variant="outline" className="h-auto max-w-full whitespace-normal text-start"
                      onClick={() => onSource(source.material_id, source.page)}>
                      {project.materials.find(material => material.id === source.material_id)?.filename ?? '课件'} · 第 {source.page} 页
                    </Button>
                  ))}
                </div>
              </section>
            ) : (
              <DocumentCard
                project={project}
                region={region}
                regionIndex={regionIndex}
                node={node}
                className="border-t-0 border-r-0 border-b-0 shadow-none"
                onSource={onSource}
                onProgress={onProgress}
              />
            )}
          </div>
        </div>
      </Card>
    </div>
  )
}
