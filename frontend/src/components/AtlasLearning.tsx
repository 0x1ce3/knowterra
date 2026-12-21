import { Fragment, useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, Route } from 'lucide-react'
import { api, errorText, isStaticPreview, type ChapterOrchestrateStatus, type Project } from '@/lib/api'
import { newMastery } from '@/lib/practice-route'
import type { CourseWorld } from '@/lib/course-world'
import type { routeSteps } from '@/lib/study-route'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'

interface ProgressGain {
  explored: boolean
  mastered: boolean
}
interface MapFeedback {
  id: number
  gains: Map<string, ProgressGain>
}

export function useMapFeedback(project: Project, feedbackPaused: boolean) {
  const previousProgress = useRef(project.progress)
  const pendingGains = useRef(new Map<string, ProgressGain>())
  const feedbackSequence = useRef(0)
  const [feedback, setFeedback] = useState<MapFeedback | null>(null)

  useEffect(() => {
    if (previousProgress.current !== project.progress) {
      for (const [id, progress] of Object.entries(project.progress)) {
        const previous = previousProgress.current[id]
        const explored = Boolean(progress?.explored && !previous?.explored)
        const mastered = newMastery(previous, progress)
        if (!progress?.mastered && pendingGains.current.get(id)?.mastered) {
          if (pendingGains.current.get(id)?.explored) pendingGains.current.set(id, { explored: true, mastered: false })
          else pendingGains.current.delete(id)
        }
        if (!explored && !mastered) continue
        const pending = pendingGains.current.get(id)
        pendingGains.current.set(id, {
          explored: explored || Boolean(pending?.explored),
          mastered: mastered || Boolean(pending?.mastered),
        })
      }
      previousProgress.current = project.progress
    }
    if (feedbackPaused) { setFeedback(null); return }
    if (!pendingGains.current.size) return
    setFeedback({ id: ++feedbackSequence.current, gains: pendingGains.current })
    pendingGains.current = new Map()
  }, [project.progress, feedbackPaused])

  useEffect(() => {
    if (!feedback) return
    if (window.matchMedia('(pointer: coarse) and (prefers-reduced-motion: no-preference)').matches) {
      navigator.vibrate?.(45)
    }
    const timer = window.setTimeout(() => setFeedback(null), 3600)
    return () => window.clearTimeout(timer)
  }, [feedback])

  return feedbackPaused ? null : feedback
}

export function WeakBadge({ count }: { count: number }) {
  return count > 0 ? <Badge variant="outline" title="累计错答次数，含已订正记录" className="border-amber-300/30 text-amber-900 dark:text-amber-200">
    待巩固 · {count}
  </Badge> : null
}

export function ChapterPreparation({ projectId, chapterId, needsLessons }: {
  projectId: string; chapterId: string; needsLessons: boolean
}) {
  const [status, setStatus] = useState<ChapterOrchestrateStatus | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [retryPoll, setRetryPoll] = useState(0)
  const sent = useRef(0)
  const shouldCheck = !isStaticPreview && (needsLessons || attempt > 0)

  useEffect(() => {
    if (!shouldCheck) return
    const controller = new AbortController()
    let timer: number | undefined

    async function poll() {
      const next = await api.chapterOrchestrateStatus(projectId, chapterId, controller.signal)
      if (controller.signal.aborted) return
      setStatus(next)
      setSubmitting(false)
      if (next.summary.queued + next.summary.running > 0) {
        timer = window.setTimeout(() => void poll().catch(handleError), 2000)
      }
    }

    function handleError(cause: unknown) {
      if (controller.signal.aborted) return
      setError(errorText(cause))
      setSubmitting(false)
    }

    async function start() {
      if (attempt > sent.current) {
        await api.orchestrateChapter(projectId, chapterId, controller.signal)
        sent.current = attempt
      }
      if (!controller.signal.aborted) await poll()
    }

    void start().catch(handleError)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [projectId, chapterId, shouldCheck, attempt, retryPoll])

  const summary = status?.summary
  const active = Boolean(summary && summary.queued + summary.running > 0)
  const ready = summary?.ready ?? 0
  const total = status?.nodes.length ?? 0
  const complete = Boolean(summary && ready === total)
  if (!shouldCheck) return null

  return <div className="flex flex-wrap items-center gap-2">
    {!complete && <Button size="sm" variant="outline" className="h-7" disabled={submitting || (active && !error)}
      onClick={() => {
        setError('')
        setSubmitting(true)
        if (error && sent.current === attempt) setRetryPoll(n => n + 1)
        else setAttempt(current => current + 1)
      }}>{submitting ? '正在提交…' : error && sent.current === attempt ? '重新查询' : '预生成本章'}</Button>}
    {summary && (attempt > 0 || active || complete) && <span role="status" className="text-xs text-inherit">
      本章预生成：{ready}/{total} 就绪{summary.failed > 0 && ` · ${summary.failed} 项待重试`}
    </span>}
    {error && <Alert variant="destructive" className="w-full py-1.5">
      <AlertDescription>{error}</AlertDescription>
    </Alert>}
  </div>
}

export function CrossChapterLinks({ relatedLinks, entries, route, plan, goTo, classic }: {
  relatedLinks: NonNullable<Project['cross_links']>
  entries: CourseWorld['byId']
  route: ReturnType<typeof routeSteps>
  plan: Project['study_route']
  goTo: (id: string) => boolean
  classic?: boolean
}) {
  if (!relatedLinks.length) return null
  return (
    <Collapsible className={classic ? "terra-routes rounded-lg border" : "rounded-xl border border-current/10"}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 w-full justify-start gap-1.5 text-xs">
          <Route aria-hidden="true" />{classic ? '星际航线' : '跨章关联'}
          <span className="opacity-80 tabular-nums">{relatedLinks.length}</span>
          <ChevronDown className="terra-route-chevron ml-auto" aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="max-h-36 space-y-1 overflow-y-auto overscroll-contain p-1">
        {relatedLinks.map(link => (
          <div key={`${link.source}->${link.target}`} className="terra-route-row space-y-1 rounded-md border border-current/10 px-2 py-1.5 text-xs">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2">
              {([link.source, link.target] as const).map((id, side) => {
                const entry = entries.get(id)
                const title = side === 0 ? link.source_title : link.target_title
                const scopeTitle = side === 0 ? link.source_scope : link.target_scope
                return <Fragment key={id}>
                  {side === 1 && <ArrowRight className="size-3 shrink-0 text-inherit" aria-label="指向" />}
                  <div className="min-w-0">
                    <p className="truncate opacity-75" title={scopeTitle}>{scopeTitle}</p>
                    {entry ? <Button variant="link" size="sm" className="h-auto max-w-full p-0 text-start text-xs text-inherit whitespace-normal wrap-anywhere"
                      onClick={() => goTo(id)}>{title}</Button> : <span>{title}</span>}
                  </div>
                </Fragment>
              })}
            </div>
            <p className="flex flex-wrap items-baseline gap-1 opacity-80 wrap-anywhere">
              <Badge variant="outline" className="border-current/20 text-[10px] text-inherit">
                {route.prerequisites.get(link.target)?.has(link.source) ? '先修' :
                  plan?.parallel[link.source]?.includes(link.target) ? '并列' : '关联'}
              </Badge>
              {link.label}
            </p>
          </div>
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}
