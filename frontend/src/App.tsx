import { ClassroomGate, AccountButton } from '@/components/ClassroomGate'
import { canConfigure, identity, projectPreference } from '@/lib/identity'
import { isTeachingTarget, readingTargets, routeSteps } from '@/lib/study-route'
import { courseWorld } from '@/lib/course-world'
import { mergeCompletedLesson, mergeDeliveries } from '@/lib/lesson-sync'
import {
  AlertCircle, Backpack, ClipboardList, LoaderCircle, Map as MapIcon, MessageSquare, Moon, Mountain, Settings2, Sun,
} from 'lucide-react'
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { SidebarProvider } from '@/components/ui/sidebar'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  api, errorText, isStaticPreview, type Citation, type KnowledgeNode, type MaterialDetail,
  type MaterialSummary, type NodeProgress, type Project, type ProjectSummary,
  type PublishLessonResponse, type ReadingPageContext,
  type Region, type ServiceStatus,
} from '@/lib/api'
import { AppSidebar } from './components/AppSidebar'
import { DocumentFloatingViewer } from './components/DocumentFloatingViewer'
import {
  CreateProjectDialog, MaterialDialog, SettingsDialog, SourceDialog,
} from './components/HeaderDialogs'
import { ExplorationAtlas } from './components/ExplorationAtlas'
import { OverviewAtlas } from './components/OverviewAtlas'
import { ThemeProvider, useTheme } from './components/ThemeProvider'
const TeacherWorkbench = lazy(() => import('./components/TeacherWorkbench').then(m => ({default:m.TeacherWorkbench})))
const Tutor = lazy(() => import('./components/Tutor').then(m => ({default:m.Tutor})))

type Overlay = 'create' | 'settings' | 'source' | 'material' | null

const CourseLandscape = lazy(() => import('./components/CourseLandscape'))

function attemptCount(project: Project) {
  return Object.values(project.progress).reduce((n, state) => n + (state?.attempts ?? 0), 0)
}

function summaryOf(project: Project): ProjectSummary {
  const allNodes = readingTargets(project.regions)
  const exploredCount = allNodes.filter(node => project.progress[node.id]?.explored || project.progress[node.id]?.mastered).length
  return {
    id: project.id,
    title: project.title,
    format: project.format,
    created_at: project.created_at,
    material_count: project.materials.length,
    node_count: allNodes.length,
    explored_count: exploredCount,
  }
}

function ThemeToggleButton() {
  const { resolvedTheme, toggleTheme } = useTheme()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={resolvedTheme === 'dark' ? '浅色' : '深色'}
          onClick={toggleTheme}
        >
          {resolvedTheme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{resolvedTheme === 'dark' ? '浅色' : '深色'}</TooltipContent>
    </Tooltip>
  )
}

function KnowTerraShell() {
  const [landscape, setLandscape] = useState(() => {
    const atlas = new URLSearchParams(location.search).get('atlas')
    if (atlas === 'classic' || atlas === 'landscape') return atlas === 'landscape'
    return localStorage.getItem(projectPreference() + ':atlas') !== 'classic'
  })
  useEffect(() => {
    // Start the optional shader while the course is still being fetched.
    if (landscape) void import('../prototypes/V4.7-实验交互/src/components/liquid-glass/engine')
      .then(m => m.warmGlassEngine())
      .catch(error => console.warn('玻璃预热失败，保留标准控件', error))
  }, [landscape])
  function switchAtlas() {
    const next = landscape ? 'classic' : 'landscape'
    setLandscape(!landscape)
    localStorage.setItem(projectPreference() + ':atlas', next)
    const url = new URL(location.href)
    url.searchParams.set('atlas', next)
    history.replaceState(history.state, '', url)
  }
  const [list, setList] = useState<ProjectSummary[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [service, setService] = useState<ServiceStatus | null>(null)
  const [openNodeId, setOpenNodeId] = useState<string | null>(null)
  const [followNode,setFollowNode] = useState<string>()
  const [returnIndex, setReturnIndex] = useState(0)
  const [initialPageId, setInitialPageId] = useState<string | null>(null)
  const [readingPage, setReadingPage] = useState<ReadingPageContext | null>(null)
  const [deleting, setDeleting] = useState<string>()
  const [teacherMounted, setTeacherMounted] = useState(false)
  const [teacherOpen, setTeacherOpen] = useState(false)
  const [tutorDraft, setTutorDraft] = useState<{ text: string } | null>(null)
  const [tutorPage, setTutorPage] = useState<{ page: ReadingPageContext | null; followReading: boolean } | null>(null)
  const [tutorNodeId, setTutorNodeId] = useState<string | null>(null)
  const [tutorOpen, setTutorOpen] = useState(false)
  const [tutorMounted, setTutorMounted] = useState(false)
  const [bagOpen, setBagOpen] = useState(false)
  const bagTrigger = useRef<HTMLButtonElement>(null)
  const tutorTrigger = useRef<HTMLButtonElement>(null)
  const tutorPanel = useRef<HTMLDivElement>(null)
  const tutorOpener = useRef<HTMLElement | null>(null)
  const bagOpeningDestination = useRef(false)
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [page, setPage] = useState<Citation | null>(null)
  const [sourceError, setSourceError] = useState('')
  const [materialDetail, setMaterialDetail] = useState<MaterialDetail | null>(null)
  const [materialError, setMaterialError] = useState('')
  const [error, setError] = useState('')
  const [loadingProject, setLoadingProject] = useState(true)
  const [prefetch, setPrefetch] = useState<{
    projectId: string
    counts: Awaited<ReturnType<typeof api.lessonPrefetchStatus>>
  } | null>(null)

  const latestProject = useRef(0)
  // A quiz changes cumulative errors independently of the lesson draft.
  // Keep the refresh above both map views and never replay a project snapshot.
  const [lastErrors, setLastErrors] = useState<Map<string, number>>()
  const seenAttempts = useRef(0)
  const sourceRequest = useRef(0)
  const materialRequest = useRef(0)

  function showProject(next: Project) {
    setFollowNode(undefined)
    setLastErrors(undefined)
    seenAttempts.current = attemptCount(next)
    setProject(next)
    setOpenNodeId(null)
    setInitialPageId(null)
    setTeacherOpen(false)
    setTeacherMounted(false)
    setTutorPage(null)
    setTutorNodeId(null)
    setTutorDraft(null)
    localStorage.setItem(projectPreference(), next.id)
    const url = new URL(window.location.href)
    if (url.searchParams.has('project') && url.searchParams.get('project') !== next.id) {
      url.searchParams.delete('worldSeed')
      url.searchParams.set('project', next.id)
      window.history.replaceState(window.history.state, '', url)
    }
  }

  async function loadProject(id: string, request = ++latestProject.current) {
    setLoadingProject(true)
    setError('')
    try {
      const next = await api.project(id)
      if (request === latestProject.current) showProject(next)
    } catch (cause) {
      if (request === latestProject.current) setError(errorText(cause))
    } finally {
      if (request === latestProject.current) setLoadingProject(false)
    }
  }

  async function boot() {
    const request = ++latestProject.current
    setLoadingProject(true)
    setError('')
    try {
      const [status, projects] = await Promise.all([api.status(), api.projects()])
      if (request !== latestProject.current) return
      setService(status)
      setList(projects)
      const last = localStorage.getItem(projectPreference()) ?? (identity().mode === 'local' ? localStorage.getItem('knowterra-world') : null)
      const requested = new URLSearchParams(window.location.search).get('project')
      const exists = (id?: string | null) => projects.find(item => item.id === id)?.id
      const initial = exists(requested) ?? exists(last) ?? exists(status.atlas_example_id) ?? exists(status.example_id) ?? projects[0]?.id
      if (!initial) throw new Error('此账号尚未分配课程。')
      await loadProject(initial, request)
      if (latestProject.current === request && requested && requested !== initial) setError('链接中的课程不存在，已打开可用课程。')
    } catch (cause) {
      if (request !== latestProject.current) return
      setError(errorText(cause))
      setLoadingProject(false)
    }
  }

  useEffect(() => {
    void boot()
  }, [])

  function handleCreatedProject(next: Project) {
    latestProject.current++
    setLoadingProject(false)
    setError('')
    setList(current => [summaryOf(next), ...current.filter(item => item.id !== next.id)])
    showProject(next)
    setOverlay(null)
  }

  async function handleDeleteProject(id: string) {
    setError('')
    try {
      await api.deleteProject(id)
      const remaining = list.filter(item => item.id !== id)
      setList(remaining)
      if (project?.id === id) {
        const fallback = remaining[0]?.id
        if (fallback) await loadProject(fallback)
        else { setProject(null); setError('此账号尚未分配课程。') }
      }
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  const updateProgress = useCallback((projectId: string, nodeId: string, update: NodeProgress) => {
    setProject(current => {
      if (!current || current.id !== projectId) return current
      const previous = current.progress[nodeId]
      if (previous && (previous.attempts > update.attempts || (previous.explored && !update.explored))) {
        return current
      }
      return { ...current, progress: { ...current.progress, [nodeId]: update } }
    })
  }, [])

  const openNodeCard = useCallback((next: KnowledgeNode, _area: Region, pageId: string | null = null) => {
    setInitialPageId(pageId)
    setOpenNodeId(next.id)
    if (isTeachingTarget(next)) setFollowNode(next.id)
    if (project && isTeachingTarget(next) && !project.progress[next.id]) {
      const id = project.id
      void api.progress(id, next.id, 'open')
        .then(result => updateProgress(id, next.id, result.progress))
        .catch(() => {})
    }
  }, [project, updateProgress])

  const openSource = useCallback(async (materialId: string, number: number) => {
    if (!project) return
    const request = ++sourceRequest.current
    setPage(null)
    setSourceError('')
    setOverlay('source')
    try {
      const next = await api.materialPage(project.id, materialId, number)
      if (request === sourceRequest.current) setPage(next)
    } catch (cause) {
      if (request === sourceRequest.current) setSourceError(errorText(cause))
    }
  }, [project])

  const openMaterial = useCallback(async (material: MaterialSummary) => {
    if (!project) return
    const request = ++materialRequest.current
    setMaterialDetail(null)
    setMaterialError('')
    setOverlay('material')
    try {
      const detail = await api.material(project.id, material.id)
      if (request === materialRequest.current) setMaterialDetail(detail)
    } catch (cause) {
      if (request === materialRequest.current) setMaterialError(errorText(cause))
    }
  }, [project])

  const changeTutorOpen = useCallback((open: boolean) => {
    if (open) {
      if (!tutorPanel.current?.contains(document.activeElement)) {
        tutorOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      }
      setTutorMounted(true)
    }
    setTutorOpen(open)
    if (!open) {
      requestAnimationFrame(() => {
        const opener = tutorOpener.current
        if (opener?.isConnected) opener.focus({ preventScroll: true })
        else tutorTrigger.current?.focus({ preventScroll: true })
      })
    }
  }, [])

  const handleAskNode = useCallback((target: KnowledgeNode, draft?: string, page?: ReadingPageContext | null, independent = false) => {
    // An independent example is not evidence from the open course page.
    setTutorNodeId(independent ? null : target.id)
    setTutorPage({ page: page ?? null, followReading: !draft })
    if (draft) setTutorDraft({ text: draft })
    changeTutorOpen(true)
    requestAnimationFrame(() => tutorPanel.current?.focus({ preventScroll: true }))
  }, [changeTutorOpen])

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || overlay || teacherOpen) return
      if (event.key === 'Escape' && tutorOpen && !bagOpen) {
        event.preventDefault()
        changeTutorOpen(false)
      }
      if (event.key.toLowerCase() === 'b' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        bagOpeningDestination.current = false
        setBagOpen(open => !open)
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [bagOpen, changeTutorOpen, overlay, teacherOpen, tutorOpen])

  useEffect(() => {
    if (tutorOpen) tutorPanel.current?.focus({ preventScroll: true })
  }, [tutorOpen])

  function leaveBag(action: () => void, openingDestination = false) {
    bagOpeningDestination.current = openingDestination
    setBagOpen(false)
    action()
  }

  const prefetchProjectId = project?.format === 'custom' && service?.model_configured ? project.id : null
  // One owner for both renderers, reader and route. Progress refreshes
  // the journey without rebuilding the map or the foreground job.
  const course = useMemo(() => project && courseWorld(project), [
    project?.id, project?.created_at, project?.regions, project?.exploration_map,
    project?.atlas_world, project?.edges, project?.study_route,
  ])
  const route = useMemo(() => project && course && routeSteps(course.index, project.edges,
    project.progress, project.study_route, course.destinations), [course, project?.progress])
  const targets = course?.targets ?? []
  const delivery = useMemo(() => {
    let ready=0, available=0
    for (const {lesson,blocks} of targets) {
      if (!lesson && !blocks.length || lesson?.status === 'failed') continue
      available++
      if (lesson?.status !== 'partial' && !lesson?.publication_issue) ready++
    }
    return {ready,available}
  },[targets])
  const live = useRef({project,delivery,openNodeId})
  live.current = {project,delivery,openNodeId}
  useEffect(() => {
    if (!prefetchProjectId) return
    const projectId = prefetchProjectId
    const controller = new AbortController()
    let synced = live.current.delivery
    let deferredId: string | null = null
    let timer: number
    async function update() {
      try {
        const counts = await api.lessonPrefetchStatus(projectId, controller.signal)
        if (controller.signal.aborted) return
        setPrefetch({ projectId, counts })
        const delivered = counts.ready + counts.partial
        const {project:requested,delivery:cached} = live.current
        // An actively repaired chapter can improve the ready count alone.
        if (requested?.id === projectId && (delivered > Math.max(cached.available,synced.available) ||
            counts.ready > Math.max(cached.ready,synced.ready) || (deferredId && deferredId !== live.current.openNodeId))) {
          const fresh = await api.project(projectId, controller.signal)
          if (controller.signal.aborted) return
          const active = live.current.openNodeId
          setProject(current => current ? mergeDeliveries(current, fresh, requested, active) : null)
          // If reading a draft, give it a chance to update after close.
          const reading = active && requested.regions.flatMap(r=>r.nodes).find(n=>n.id===active)?.lesson
          deferredId = reading && reading.status !== 'ready' &&
            fresh.regions.some(r => r.nodes.some(n => n.id === active && n.lesson?.status === 'ready')) ? active : null
          synced = { ready: counts.ready, available: delivered }
        }
      } catch {
        // Keep polling when the local server is temporarily unavailable.
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void update(), 5000)
    }
    void api.prefetchLessons(projectId).catch(() => {}).then(() => {
      if (!controller.signal.aborted) void update()
    })
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [prefetchProjectId])
  const generation = prefetch?.projectId === prefetchProjectId ? prefetch?.counts : undefined

  const mergeLesson = useCallback((next: Project, nodeId: string, requested?: KnowledgeNode) => {
    setProject(current => current ? mergeCompletedLesson(current, next, nodeId, requested) : current)
  }, [])

  const mergePublication = useCallback((projectId: string, published: PublishLessonResponse) => {
    setProject(current => current?.id === projectId ? {
      ...current,
      regions: current.regions.map(region => ({
        ...region, nodes: region.nodes.map(node => node.id === published.node_id && node.lesson
          ? { ...node, lesson: { ...node.lesson,
              reviewed_by_teacher: published.reviewed_by_teacher, published_at: published.published_at,
              status: published.status, delivery_key: published.delivery_key,
            } } : node),
      })),
    } : current)
  }, [])

  const openEntry = openNodeId ? course?.entries.get(openNodeId) : undefined

  const weakCounts = useMemo(() => new Map(targets.map(node =>
    [node.id, lastErrors?.get(node.id) ?? node.weak_count ?? 0] as const)), [targets, lastErrors])
  const attempts = project ? attemptCount(project) : 0
  useEffect(() => {
    if (!project || openEntry || attempts === seenAttempts.current) return
    const controller = new AbortController()
    const { id, created_at } = project
    void api.project(id, controller.signal).then(fresh => {
      if (controller.signal.aborted || fresh.id !== id || fresh.created_at !== created_at) return
      seenAttempts.current = attempts
      setLastErrors(new Map(fresh.regions.flatMap(r => r.nodes.map(n => [n.id, n.weak_count ?? 0] as const))))
    }).catch(() => { /* Keep the last verified count until a later refresh. */ })
    return () => controller.abort()
  }, [project?.id, project?.created_at, attempts, landscape, !!openEntry])

  if (!project || !course || !route) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6">
        {loadingProject ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <LoaderCircle className="size-4 animate-spin" />
            <span>KnowTerra</span>
          </div>
        ) : (
          <div className="max-w-md space-y-4 text-center">
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
            <Button onClick={() => void boot()}>重试</Button> <AccountButton />
          </div>
        )}
      </main>
    )
  }

  const allNodes = targets
  const exploredCount = allNodes.filter(item => project.progress[item.id]?.explored || project.progress[item.id]?.mastered).length
  const quizNodes = allNodes.filter(item => item.lesson ? item.lesson.practice_count > 0 : item.quiz !== null)
  const masteredCount = quizNodes.filter(item => project.progress[item.id]?.mastered).length
  const quizCount = quizNodes.length
  const progressPercent = allNodes.length ? (exploredCount / allNodes.length) * 100 : 0

  const mainWorkspace = (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {landscape ? (
        <Suspense fallback={<LoaderCircle role="status" aria-label="载入大陆" className="m-auto animate-spin" />}>
          <CourseLandscape key={project.id} project={project} course={course} route={route} weakCounts={weakCounts}
            initialNodeId={followNode} onLocate={setFollowNode}
            activeNodeId={openNodeId} onOpenNode={openNodeCard}
            onSource={openSource} paused={Boolean(openEntry || overlay || bagOpen || tutorOpen || teacherOpen)} />
        </Suspense>
      ) : project.exploration_map ? (
        <ExplorationAtlas
          key={project.id}
          root={project.exploration_map} course={course} route={route} weakCounts={weakCounts}
          onLocate={setFollowNode}
          atlasVersion={service?.atlas_version}
          feedbackPaused={Boolean(openEntry || overlay || bagOpen || tutorOpen || teacherOpen)}
          project={project}
          onOpenNode={openNodeCard}
          followNode={followNode}
        />
      ) : (
        <OverviewAtlas project={project} activeNodeId={openNodeId ?? followNode ?? null} onOpenNode={openNodeCard} />
      )}
      {openEntry && (
        <DocumentFloatingViewer
          key={openEntry.node.id}
          returnIndex={returnIndex}
          project={project}
          owner={course.index.owners.get(openEntry.node.id)?.[1]?.id}
          region={openEntry.region}
          regionIndex={openEntry.regionIndex}
          node={openEntry.node}
          canCloseOnEscape={overlay === null && !bagOpen && !tutorOpen && !teacherOpen}
          fallbackFocus={bagTrigger}
          tutorVisible={tutorOpen}
          onClose={() => setOpenNodeId(null)}
          onAskNode={handleAskNode}
          initialPageId={initialPageId}
          onReadingPageChange={setReadingPage}
          modelConfigured={Boolean(service?.model_configured)}
          onLessonCreated={mergeLesson}
          onRelated={id => {
            const entry = course.entries.get(id)
            if (entry) openNodeCard(entry.node, entry.region)
          }}
          onSource={(materialId, number) => void openSource(materialId, number)}
          onProgress={updateProgress}
        />
      )}
    </div>
  )

  return (
    <Sheet open={bagOpen} onOpenChange={open => {
      if (open) bagOpeningDestination.current = false
      setBagOpen(open)
    }}>
      <SheetContent side="left" className="terra-utility-panel terra-sanctum w-[min(90vw,22rem)] max-w-none gap-0 p-0 sm:max-w-none"
        showCloseButton={false} aria-describedby={undefined}
        onCloseAutoFocus={event => {
          if (bagOpeningDestination.current) event.preventDefault()
        }}>
        <div className="flex shrink-0 items-center justify-between border-b px-4 py-2">
          <SheetTitle>行囊</SheetTitle>
          <SheetClose asChild>
            <Button variant="ghost" size="sm">收起行囊</Button>
          </SheetClose>
        </div>
        <SidebarProvider keyboardShortcut={false} className="min-h-0 flex-1">
          <AppSidebar
            project={project}
            projects={list}
            activeRegionId={openEntry?.region.id ?? null}
            activeNodeId={openNodeId}
            onSelectProject={id => leaveBag(() => void loadProject(id))}
            onDeleteProject={id => leaveBag(() => setDeleting(id), true)}
            onSelectNode={(node, region) => leaveBag(() => openNodeCard(node, region), node.id !== openNodeId)}
            onOpenSource={(materialId, page) => leaveBag(() => void openSource(materialId, page), true)}
            onSelectMaterial={material => leaveBag(() => void openMaterial(material), true)}
            onOpenCreateProject={() => leaveBag(() => setOverlay('create'), true)}
          />
        </SidebarProvider>
      </SheetContent>

      <main className="flex h-dvh min-w-0 flex-col overflow-hidden bg-background">
        <header className="terra-world-header flex h-14 shrink-0 items-center justify-between gap-3 border-b px-3 text-foreground sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <SheetTrigger asChild>
              <Button ref={bagTrigger} variant="ghost" size="icon-sm" className="terra-bag-trigger -ml-1"
                aria-label="打开行囊" title="行囊">
                <Backpack aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <Separator orientation="vertical" className="mr-1 h-4" />
            <Breadcrumb className="min-w-0">
              <BreadcrumbList className="flex-nowrap whitespace-nowrap">
                <BreadcrumbItem className="min-w-0">
                  {openEntry ? (
                    <span className="max-w-[140px] truncate text-muted-foreground">{project.title}</span>
                  ) : (
                    <BreadcrumbPage className="max-w-[180px] truncate font-medium">
                      {project.title}
                    </BreadcrumbPage>
                  )}
                </BreadcrumbItem>
                {openEntry && (
                  <Fragment>
                    <BreadcrumbSeparator className="hidden md:inline-flex" />
                    <BreadcrumbItem className="hidden min-w-0 md:inline-flex">
                      <span className="max-w-[110px] truncate text-muted-foreground">{openEntry.region.title}</span>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem className="min-w-0">
                      <BreadcrumbPage className="max-w-[140px] truncate font-medium">
                        {openEntry.node.title}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </Fragment>
                )}
              </BreadcrumbList>
            </Breadcrumb>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-3">
            <Button variant="ghost" size="sm" className="px-2" onClick={switchAtlas}
              aria-label={landscape ? '切换到原地图' : '切换到连续大陆'}>
              {landscape ? <MapIcon /> : <Mountain />}
              <span className="hidden lg:inline">{landscape ? '原地图' : '连续大陆'}</span>
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-1.5">
                  <span className="hidden text-xs text-muted-foreground sm:inline">进度</span>
                  <Progress value={progressPercent} aria-label="学习进度" className="hidden h-1.5 w-10 sm:block sm:w-24" />
                  <span className="text-xs font-medium tabular-nums">
                    {exploredCount}/{allNodes.length}
                  </span>
                  {quizCount > 0 && (
                    <Badge variant="secondary" className="hidden h-5 px-1.5 text-[10px] font-normal md:inline-flex">
                      测验 {masteredCount}/{quizCount}
                    </Badge>
                  )}
                </div>
              </TooltipTrigger>
              <TooltipContent>
                已探索 {exploredCount} / {allNodes.length} 个卡片 · 测验通过 {masteredCount} / {quizCount}
              </TooltipContent>
            </Tooltip>

            {generation && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline" role="status">
                    微课 {generation.ready}/{allNodes.length}
                    {generation.partial > 0 && <span className="hidden md:inline"> · {generation.partial} 节待补全</span>}
                    {generation.running > 0 && <span className="hidden sm:inline"> · {generation.running} 节生成中</span>}
                    {generation.failed > 0 && <span className="hidden sm:inline"> · {generation.failed} 节失败</span>}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {generation.ready} 节就绪 · {generation.partial ?? 0} 节待完善 · {generation.running} 节生成中 · {generation.idle + generation.queued} 节等待 · {generation.failed} 节失败
                </TooltipContent>
              </Tooltip>
            )}
            <div className="flex items-center gap-1.5">
              <Badge variant={service?.model_configured ? 'secondary' : 'outline'} className="hidden font-normal lg:inline-flex">
                {service?.model_configured ? '已配置模型' : isStaticPreview ? '静态预览' : '本地'}
              </Badge>

              {canConfigure() && <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="模型配置" onClick={() => setOverlay('settings')}>
                    <Settings2 className="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>模型配置</TooltipContent>
              </Tooltip>}

              {identity().role !== 'student' && <Button variant="outline" size="sm" aria-label="教师工作台" title="教师工作台"
                className="px-2 sm:px-3" onClick={() => { setTeacherMounted(true); setTeacherOpen(true) }}>
                <ClipboardList aria-hidden="true" />
                <span className="hidden sm:inline">教师工作台</span>
              </Button>}

              <AccountButton />
              <ThemeToggleButton />

            </div>
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {loadingProject && (
            <Card className="absolute top-4 left-1/2 z-30 -translate-x-1/2 py-1.5 shadow-sm" role="status">
              <CardContent className="flex items-center gap-2 px-3 text-xs">
                <LoaderCircle className="size-3.5 animate-spin" />
                <span>{project.title}</span>
              </CardContent>
            </Card>
          )}

          {error && (
            <div className="absolute top-4 left-1/2 z-30 w-full max-w-md -translate-x-1/2 px-4">
              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            </div>
          )}

          {mainWorkspace}

          <Collapsible className="contents" open={tutorOpen} onOpenChange={changeTutorOpen}>
            <div className="terra-tutor-anchor" data-lesson-open={openEntry ? true : undefined}>
              <CollapsibleTrigger asChild>
                <Button ref={tutorTrigger} size="icon" className="terra-tutor-trigger" title="AI 助教"
                  aria-label={tutorOpen ? '收起 AI 助教' : '打开 AI 助教'}>
                  <MessageSquare aria-hidden="true" />
                </Button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent forceMount ref={tutorPanel} data-reading={!!openEntry || undefined} tabIndex={-1}
              className="terra-sanctum terra-tutor-panel data-[state=closed]:hidden">
              {tutorMounted && (
                <Suspense fallback={<Button variant="ghost" className="m-3" onClick={() => changeTutorOpen(false)}>载入助教中 · 关闭</Button>}>
                <Tutor
                  key={project.id}
                  project={project}
                  selectedNodeId={tutorNodeId}
                  draftRequest={tutorDraft}
                  following={Boolean(tutorPage?.followReading && openNodeId === tutorNodeId && openEntry)}
                  onReturn={(id, pageId) => {
                    const { node, region } = course.entries.get(id) ?? {}
                    if (!region || !node?.lesson?.pages.some(page => page.id === pageId)) {
                      setError('这页讲解已更新')
                      return
                    }
                    changeTutorOpen(false)
                    setReturnIndex(previous => previous + 1)
                    openNodeCard(node, region, pageId)
                  }}
                  selectedPage={tutorPage?.followReading && openNodeId === tutorNodeId && openEntry
                    ? readingPage : tutorPage?.page}
                  onSelectNodeId={(nodeId, page) => {
                    setTutorNodeId(nodeId)
                    setTutorPage(page ? { page, followReading: false } : null)
                  }}
                  canChat={Boolean(service?.model_configured)}
                  onConfig={() => setOverlay('settings')}
                  onSource={(materialId, number) => void openSource(materialId, number)}
                  onClose={() => changeTutorOpen(false)}
                />
                </Suspense>
              )}
            </CollapsibleContent>
          </Collapsible>
        </div>
      </main>

      {teacherMounted && identity().role !== 'student' && <Suspense fallback={teacherOpen &&
        <Button className="fixed right-4 top-16 z-50" variant="outline" onClick={() => setTeacherOpen(false)}>载入教师工作台中 · 关闭</Button>}>
        <TeacherWorkbench key={project.id} project={project} open={teacherOpen} onOpenChange={setTeacherOpen}
        modelConfigured={Boolean(service?.model_configured)} onLessonUpdated={mergeLesson} onPublished={mergePublication}
        onOpenLesson={(nodeId, pageId) => {
          const { node, region } = course.entries.get(nodeId) ?? {}
          if (!region || !node?.lesson) return
          setTeacherOpen(false)
          openNodeCard(node, region, pageId)
        }} /></Suspense>}

      <Dialog open={Boolean(deleting)} onOpenChange={open => { if (!open) setDeleting(undefined) }}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>删除「{list.find(item => item.id === deleting)?.title}」？</DialogTitle>
          <Alert><AlertDescription>{identity().mode === 'local'
            ? '课件、所有学习记录和已发布版本将一并删除，无法撤销。'
            : '仅可删除没有学习记录、对话和发布版本的课程。'}</AlertDescription></Alert>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(undefined)}>取消</Button>
            <Button variant="destructive" onClick={() => {
              if (deleting) void handleDeleteProject(deleting)
              setDeleting(undefined)
            }}>确认删除</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={overlay !== null} onOpenChange={open => { if (!open) setOverlay(null) }}>
        {overlay === 'create' && (
          <CreateProjectDialog
            configured={Boolean(service?.model_configured)}
            onCreated={handleCreatedProject}
            onConfig={() => setOverlay('settings')}
          />
        )}
        {overlay === 'settings' && canConfigure() && <SettingsDialog configured={Boolean(service?.model_configured)} />}
        {overlay === 'source' && <SourceDialog page={page} error={sourceError} />}
        {overlay === 'material' && <MaterialDialog material={materialDetail} error={materialError} />}
      </Dialog>
    </Sheet>
  )
}

export function App() {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <ClassroomGate><KnowTerraShell /></ClassroomGate>
      </TooltipProvider>
    </ThemeProvider>
  )
}
