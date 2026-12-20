import { accountRequest } from './identity.ts'
import type { TraversalPhase } from './binary-traversal'
import type { InteractionBlock } from './interaction'
import { staticApi } from './static-api'
export type MaterialFormat = 'example' | 'pdf' | 'pptx'
export type ProjectFormat = 'example' | 'custom'

export interface MaterialSummary {
  id: string
  filename: string
  format: MaterialFormat
  page_count: number
  created_at: string
}

export interface MaterialPage {
  number: number
  text: string
}

export interface MaterialDetail extends MaterialSummary {
  project_id: string
  pages: MaterialPage[]
}

export interface ProjectSummary {
  id: string
  title: string
  format: ProjectFormat
  created_at: string
  material_count: number
  node_count: number
  explored_count: number
}

export interface NodeProgress {
  historical_mastered?: boolean
  assessment?: {
    groups: number
    attempted: number
    passed: number
    first_passes: number
    group_states?: Array<'passed' | 'review' | 'unseen'>
    has_transfer?: boolean
    corrected: number
    transfer: boolean | null
    first_transfer: boolean | null
    review_page: string | null
    review_hint: string | null
    mastered: boolean
  }
  explored: boolean
  mastered: boolean
  attempts: number
  selected_option: number | null
}

export interface Prediction {
  hints?: (string | null)[]
  question: string
  options: string[]
  answer_index: number
  explanation: string
}

export interface LabFrame {
  id: string
  text: string
  nodes: { id: string; label: string }[]
  links: { source: string; target: string }[]
  focus: string[]
  queue: string[]
  visited: string[]
  checkpoint: Prediction | null
}

export interface LegacyLabBlock {
  type: 'lab'
  title: string
  view: 'chain-insert' | 'bfs'
  directed: boolean
  frames: LabFrame[]
}

export type LabBlock = LegacyLabBlock | InteractionBlock

export type Block =
  | LabBlock
  | ({ type: 'prediction'; title: string } & Prediction)
  | { type: 'binary-traversal'; title: string; root: string; children: Record<string, [string | null, string | null]>;
      mode: 'orders' | 'stack' | 'queue' | 'leaves' | 'height' | 'expression' | 'reconstruct';
      labels?: Record<string, string>; default_order?: 'pre' | 'in' | 'post';
      prediction?: (Prediction & { node: string; phase?: TraversalPhase }) | null;
      code_lines?: Partial<Record<TraversalPhase, number>> | null }
  | { type: 'tree-representation'; title: string; root: string; children: Record<string, string[]>; challenge_node?: string | null }
  | { type: 'text'; title: string; text: string }
  | { type: 'formula'; title: string; latex: string; text: string }
  | { type: 'steps'; title: string; steps: Array<{ title: string; text: string }> }
  | { type: 'diagram'; title: string; layout: 'flow' | 'compare'; items: Array<{ title: string; text: string }> }

export interface SourceRef {
  material_id: string
  page: number
}

export interface SourceCorrection extends SourceRef {
  line: number
  quote: string
  before: string
  after: string
  standalone: boolean
  status: 'review'
}

export interface LessonImage {
  source: SourceRef
  caption: string
  reading?: { kind: 'tree' | 'current' | 'ratio'; points: Record<string, [number, number]>; angle?: number | null; direction?: string | null; relation?: string | null } | null
  notes: Array<{ label: string; detail: string; x: number; y: number }>
}

export interface LessonCode {
  first_line?: number | null
  source: SourceRef
  text: string
  notes: Array<{ line: number; detail: string }>
}

export type LessonPageKind = 'hook' | 'intuition' | 'formal' | 'demo' | 'counter' | 'transfer' | 'close'
export type NodeLevel = 'domain' | 'chapter' | 'section' | 'leaf'

export interface LessonPage {
  id: string
  continuation_of?: string | null
  reading_role?: 'core' | 'support' | 'extension'
  title: string
  introduction: string
  stage?: 'why' | 'what' | 'how' | 'interact' | 'warning' | null
  kind?: LessonPageKind | null
  claim?: string | null
  degraded?: boolean
  placeholder?: boolean
  review_flags?: string[]
  sources?: SourceRef[]
  next_node_id?: string | null
  images: LessonImage[]
  code: LessonCode | null
  blocks: Block[]
  trace: { values: number[]; target: number } | null
}

export interface PracticeFeedback {
  selected_option: number
  answer_index: number
  correct: boolean
  explanation: string
  hint?: string | null
  basis?: string
  evidence?: string
  supplement?: string
  prerequisite?: string
  review_page: string
}

interface PracticeSet {
  legacy_draft_key?: string
  draft_key: string
  questions: Array<{ question: string; options: string[]; review_page: string; skill?: string }>
  result: PracticeFeedback[] | null
}

export type SubmissionKey = { draft_key: string; submission_id: string }

export interface SubmissionRecord {
  published_at?: string | null
  submission_id: string | null
  set_index: number | null
  draft_key: string | null
  submitted_at: string | null
  questions: Array<{ question: string; options: string[] }> | null
  result: Array<{ selected_option: number; correct: boolean; answer_index?: number; explanation?: string; hint?: string }>
}

export interface KnowledgeNode {
  teaching_role?: 'lesson' | 'container' | 'reference' | 'review' | null
  teaching_reason?: string
  origin?: { project_id: string; node_id: string; revision: string }
  id: string
  title: string
  summary: string
  source_pages: number[]
  source_refs: SourceRef[]
  blocks: Block[]
  quiz: { question: string; options: string[]; draft_key?: string } | null
  level?: NodeLevel
  parent_id?: string | null
  weak_count?: number
  lesson?: {
    pages: LessonPage[]
    practice_count: number
    generation_stats?: { withheld_pages?: number }
    publication_issue?: string | null
    practice_pending?: boolean
    practice_only?: boolean
    goal?: string | null
    status?: LessonStatus
    source?: LessonSource
    review_flags?: string[]
    reviewed_by_teacher?: boolean
    published_at?: string | null
    delivery_key?: string
  } | null
  can_generate_lab?: boolean
}

export interface Region {
  id: string
  title: string
  summary: string
  nodes: KnowledgeNode[]
}

export interface ExplorationMap {
  id: string
  title: string
  route: string
  children: ExplorationMap[]
  node_ids: string[]
}

export type LessonStatus = 'ready' | 'partial' | 'failed'
export type LessonSource = 'scripted' | 'legacy' | 'builtin'
export type QualityDimension = 'restate' | 'exemplify' | 'distinguish' | 'predict' | 'transfer'
export type ReadingPageContext = Pick<LessonPage, 'id' | 'claim' | 'title'>

export type ContentStatus = 'ready' | 'partial' | 'missing'
export type QualityStatus = 'unscored' | 'stale' | 'incomplete' | 'scored'

export interface NodeHeatmapItem {
  has_published_version?: boolean
  content_status?: ContentStatus
  quality_status?: QualityStatus
  practice_pending?: boolean
  practice_only?: boolean
  first_pass_count?: number
  corrected_count?: number
  transfer_count?: number
  transfer_attempted?: number
  first_transfer_count?: number
  node_id: string
  title: string
  level: NodeLevel
  explored_count: number
  mastered_count: number
  explored_rate: number
  mastered_rate: number
  avg_attempts: number
  wrong_count: number
  reviewed_by_teacher: boolean
  published_at: string | null
  quality_total: number | null
}

export interface LowQualityLesson {
  node_id: string
  node_title: string
  quality_total: number | null
  reason: string
}

export interface LowQualityPage extends LowQualityLesson {
  page_id: string
}

export interface TopMisconception {
  node_id: string
  node_title: string
  review_page: string | null
  hint: string
  count: number
}

export interface KnowledgeAudit {
  pages: number
  referenced_pages: number
  page_counts?: Partial<Record<'mapped' | 'archive' | 'overview' | 'unassigned' | 'correction_pending', number>>
  page_ledger?: Array<SourceRef & {
    printed_number: number | null
    text_group: number[]
    status: 'mapped' | 'archive' | 'overview' | 'unassigned' | 'correction_pending'
    corrections?: SourceCorrection[]
    node_ids: string[]
    review_nodes: string[]
    media_pending: boolean
  }>
  items: Array<SourceRef & {
    status: string; kind: string; reason: string; text: string; node_ids: string[]
    alias?: string; line?: number | null; lesson_status?: string; context_ids?: string[]; inference?: string
    lesson_node?: string; lesson_page?: string; excerpt?: string
  }>
  conflicts: Array<SourceRef & { reason: string; text: string; expected: string[] }>
  duplicate_candidates: Array<{ title: string; node_ids: string[]; reason: string }>
  decisions: Array<{ action: string; target_id?: string; reason: string; sources: Array<{ title: string; refs: SourceRef[] }> }>
}

export interface ProjectAnalytics {
  project_id: string
  learner_count: number
  node_heatmap: NodeHeatmapItem[]
  low_quality_pages: LowQualityPage[]
  low_quality_lessons?: LowQualityLesson[]
  top_misconceptions: TopMisconception[]
}

export type LessonQuality = Record<QualityDimension, number | null> & {
  source: LessonSource
  total: number | null
  evidence: Partial<Record<QualityDimension, Array<{ page_id: string; quote: string }>>>
  weak_pages: string[]
  reason: string
}

export interface LessonQualityResponse {
  status: LessonStatus
  content_status?: ContentStatus
  quality_status?: QualityStatus
  source: LessonSource
  quality: LessonQuality | null
  review_flags: string[]
}

export interface PublishLessonResponse {
  delivery_key?: string
  node_id: string
  reviewed_by_teacher: boolean
  published_at: string
  status: LessonStatus
}

export interface ExplorationMetrics {
  explored_rate: number
  mastered_rate: number
  weak_count: number
  descendant_count: number
}

export interface CrossLink {
  source: string
  target: string
  label: string
  source_title: string
  target_title: string
  source_scope: string
  target_scope: string
}

export interface ChapterOrchestration {
  chapter_id: string
  ordered_nodes: string[]
  skipped_ready: string[]
  queued_nodes: string[]
}

type ChapterNodeState = 'ready' | 'running' | 'queued' | 'failed' | 'pending'

export interface ChapterOrchestrateStatus {
  chapter_id: string
  summary: Record<ChapterNodeState, number>
  nodes: Array<{
    node_id: string
    title: string
    state: ChapterNodeState
    lesson_status: NonNullable<KnowledgeNode['lesson']>['status'] | null
    error: string | null
  }>
  chapter_glossary: Array<{ node_id: string; title: string; goal: string | null; defined_terms: string[] }>
  duplicate_definitions: Array<{
    term: string
    first_node_id: string
    duplicate_node_id: string
    overlap_score: number
    suggestion: string
  }>
}

export interface AtlasWorld {
  edition?: string
  layout?: string
  seed: string
  version: string
  by_map: Record<string, string>
  islands: Record<string, {
    gate?: string
    room?: string
    parent: string
    slot: number
    design?: {
      requested: Record<string,string>
      applied: {terrain:string; wonder:string; habitat:string; wall:string|null; flora:string; air:string; vista:string}
      capacity: number
      reasons: string[]
    }
    coast?: { profile: string; requested: Record<string, string>; reasons: string[] }
    position: [number, number]
    choices: import('../asset-lab/recipe').Recipe
    mounts: { landmark: [number, number]; feature: [number, number][] }
  }>
}

export interface Project {
  study_route?: {
    ids: string[]
    reasons: Record<string,string>
    conflicts: string[]
    parallel: Record<string,string[]>
    stages: Record<string,number>
  }
  hierarchy_version?: 1 | 2
  map_fallback?: "depth" | "capacity" | null
  atlas_world?: AtlasWorld | null
  id: string
  title: string
  description: string
  format: ProjectFormat
  created_at: string
  exploration_map?: ExplorationMap | null
  exploration_summary?: {
    overall_explored_rate: number
    overall_mastered_rate: number
    by_node?: Record<string, ExplorationMetrics>
  }
  cross_links?: CrossLink[]
  source_corrections?: SourceCorrection[]
  source_coverage?: { total: number; unmapped: SourceRef[] }
  regions: Region[]
  edges: Array<{ source: string; target: string; label: string; relation?: string | null }>
  materials: MaterialSummary[]
  progress: Record<string, NodeProgress | undefined>
}

export interface LessonJob {
  awaiting_review?: boolean
  state: 'idle' | 'queued' | 'running' | 'ready' | 'failed'
  error: string | null
  retrying?: boolean
  supports_wait?: boolean
  phase?: 'sources' | 'evidence' | 'composition' | 'saving'
  ready_pages?: number
  total_pages?: number
  preview_pages?: LessonPage[]
  project?: Project
  count?: number
}

export interface ServiceStatus {
  atlas_version?: string
  atlas_example_id?: string
  model_configured: boolean
  example_id: string
  static_preview?: boolean
}

export interface ProgressResult {
  progress: NodeProgress
  correct?: boolean
  explanation?: string
}

export interface Citation {
  image_url?: string | null
  material_id: string
  number: number
  text: string
  filename: string
  format: MaterialFormat
}

export interface CitationRef {
  quote?: string
  lesson_page_id?: string
  material_id: string
  filename: string
  format: MaterialFormat
  page: number
}

export interface ChatSessionSummary {
  id: string
  project_id: string
  title: string
  created_at: string
  updated_at: string
  message_count: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  node_id: string | null
  citations: CitationRef[]
  created_at: string
}

export interface ChatSessionDetail {
  id: string
  project_id: string
  title: string
  created_at: string
  updated_at: string
  messages: ChatMessage[]
}

export interface SendMessageResult {
  session: ChatSessionSummary
  user_message: ChatMessage
  assistant_message: ChatMessage
}

export type ProjectStreamEvent =
  | { stage: 'extracting'; current: number; total: number; filename: string; percent: number }
  | { stage: 'generating'; percent: number }
  | { stage: 'saving'; percent: number }
  | { stage: 'done'; percent: number; project: Project }
  | { stage: 'error'; detail: string }

export class ApiError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) {
    super(message)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await accountRequest(`/api${path}`, init)
  } catch {
    throw new ApiError('无法连接本地服务，请检查后端是否已启动。')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw new ApiError(
      typeof data?.detail === 'string' ? data.detail : '本地服务暂时无法处理请求，请重试。',
      response.ok ? undefined : response.status,
      typeof data?.code === 'string' ? data.code : undefined,
    )
  }
  return data as T
}

function post<T>(path: string, data?: object, signal?: AbortSignal) {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
    signal,
  })
}

type ApiScope = string | { id: string; title: string; level: NodeLevel | 'region' }
type ApiProject = Omit<Project, 'cross_links'> & {
  cross_links?: Array<Omit<CrossLink, 'source_scope' | 'target_scope'> & {
    source_scope: ApiScope
    target_scope: ApiScope
  }>
}
type ApiLessonJob = Omit<LessonJob, 'project'> & { project?: ApiProject }
type ApiProjectEvent = Exclude<ProjectStreamEvent, { stage: 'done' }>
  | { stage: 'done'; percent: number; project: ApiProject }

function scopeTitle(scope: ApiScope) {
  return typeof scope === 'string' ? scope : scope.title
}

function projectFromApi(project: ApiProject): Project {
  return {
    ...project,
    cross_links: project.cross_links?.map(link => ({
      ...link, source_scope: scopeTitle(link.source_scope), target_scope: scopeTitle(link.target_scope),
    })),
  }
}

function jobFromApi(job: ApiLessonJob): LessonJob {
  return { ...job, project: job.project && projectFromApi(job.project) }
}

export interface ReleaseHistory {
  revision: string
  scope: 'body' | 'full'
  question_count: number
  questions_changed: boolean
  goal_changed: boolean
  order_changed: boolean
  pages: {page_id: string; title: string; change: 'added'|'removed'|'changed'; before: string | null; after: string | null}[]
  practice: {question: string; options: string[]; answer_index: number; explanation: string; feedback?: string[]}[][]
  versions: {version: number; actor: string; published_at: string | null; restored_from: number | null
    page_count: number; question_count: number; scope: 'body'|'full'}[]
}

export const isStaticPreview = (
  import.meta.env.VITE_STATIC_PREVIEW === '1' || import.meta.env.VITE_STATIC_PREVIEW === 'true'
)

const httpApi = {
  knowledgeAudit: (projectId: string, signal?: AbortSignal) =>
    request<KnowledgeAudit>(`/projects/${projectId}/knowledge-audit`, { signal }),
  projectAnalytics: (projectId: string, signal?: AbortSignal) =>
    request<ProjectAnalytics>(`/projects/${projectId}/analytics`, { signal }),
  lessonQuality: (projectId: string, nodeId: string, signal?: AbortSignal) =>
    request<LessonQualityResponse>(`/projects/${projectId}/nodes/${nodeId}/lesson-quality`, { signal }),
  regenerateLessonPage: (projectId: string, nodeId: string, pageId: string) =>
    post<ApiProject>(`/projects/${projectId}/nodes/${nodeId}/lesson/pages/${pageId}/regenerate`).then(projectFromApi),
  publishLesson: (projectId: string, nodeId: string, expected?: string) =>
    post<PublishLessonResponse>(`/projects/${projectId}/nodes/${nodeId}/lesson/publish${expected ? '?expected=' + expected : ''}`),
  lessonVersions: (projectId: string, nodeId: string, signal?: AbortSignal) =>
    request<ReleaseHistory>(`/projects/${projectId}/nodes/${nodeId}/lesson/versions`, { signal }),
  restoreLesson: (projectId: string, nodeId: string, version: number, expected: string) =>
    post<ApiProject>(`/projects/${projectId}/nodes/${nodeId}/lesson/versions/${version}/rollback?expected=${expected}`).then(projectFromApi),
  orchestrateChapter: (projectId: string, chapterId: string, signal?: AbortSignal) =>
    post<ChapterOrchestration>(`/projects/${projectId}/chapters/${chapterId}/orchestrate`, undefined, signal),
  chapterOrchestrateStatus: (projectId: string, chapterId: string, signal?: AbortSignal) =>
    request<ChapterOrchestrateStatus>(`/projects/${projectId}/chapters/${chapterId}/orchestrate`, { signal }),
  prefetchLessons: (projectId: string) => post<{ accepted: boolean }>(`/projects/${projectId}/lesson-prefetch`),
  lessonPrefetchStatus: (projectId: string, signal: AbortSignal) =>
    request<Record<LessonJob['state'] | 'partial', number>>(`/projects/${projectId}/lesson-prefetch`, { signal }),
  requestLesson: (projectId: string, nodeId: string, retry: boolean, signal?: AbortSignal) =>
    post<ApiLessonJob>(`/projects/${projectId}/nodes/${nodeId}/lesson-job?retry=${retry}`, undefined, signal).then(jobFromApi),
  lessonJob: (projectId: string, nodeId: string, signal: AbortSignal, pages: number) =>
    request<ApiLessonJob>(`/projects/${projectId}/nodes/${nodeId}/lesson-job?after_pages=${pages}`, { signal }).then(jobFromApi),
  requestExperiment: (projectId: string, nodeId: string, retry: boolean) =>
    post<ApiLessonJob>(`/projects/${projectId}/nodes/${nodeId}/lesson-job?experiment=true&retry=${retry}`).then(jobFromApi),
  experimentJob: (projectId: string, nodeId: string, signal: AbortSignal) =>
    request<ApiLessonJob>(`/projects/${projectId}/nodes/${nodeId}/lesson-job?experiment=true`, { signal }).then(jobFromApi),
  requestPractice: (projectId: string, nodeId: string, retry: boolean, background = false) =>
    post<LessonJob>(`/projects/${projectId}/nodes/${nodeId}/practice-job?retry=${retry}&background=${background}`),
  practiceJob: (projectId: string, nodeId: string, signal: AbortSignal) =>
    request<LessonJob>(`/projects/${projectId}/nodes/${nodeId}/practice-job?wait=true`, { signal }),
  lessonReview: (projectId: string, nodeId: string) =>
    request<{ state: 'unseen' | 'learning' | 'review' | 'passed'; page: string | null; hint: string | null }>(
      `/projects/${projectId}/nodes/${nodeId}/lesson-review`,
    ),
  practice: (projectId: string, nodeId: string, set: number) =>
    request<PracticeSet>(`/projects/${projectId}/nodes/${nodeId}/practice/${set}`),
  submitPractice: (projectId: string, nodeId: string, set: number, options: number[], submission: SubmissionKey & { visited_pages: string[] }) =>
    post<{ result: PracticeFeedback[]; progress: NodeProgress }>(
      `/projects/${projectId}/nodes/${nodeId}/practice/${set}`, { options, ...submission },
    ),
  submissionHistory: (projectId: string, nodeId: string, signal: AbortSignal) =>
    request<{ submissions: SubmissionRecord[] }>(`/projects/${projectId}/nodes/${nodeId}/submission-history`, { signal }),
  status: () => request<ServiceStatus>('/status'),
  projects: () => request<ProjectSummary[]>('/projects'),
  project: (id: string, signal?: AbortSignal) => request<ApiProject>(`/projects/${id}`, { signal }).then(projectFromApi),
  deleteProject: (id: string) => request<{ deleted: boolean }>(`/projects/${id}`, { method: 'DELETE' }),
  createProjectStream: async (
    title: string,
    files: File[],
    onProgress: (event: ProjectStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<Project> => {
    const form = new FormData()
    if (title.trim()) form.append('title', title.trim())
    for (const file of files) {
      form.append('files', file)
    }
    const interrupted = () => new ApiError('创建连接中断，暂时无法确认是否已保存。', undefined, 'creation_unknown')
    let response: Response
    try {
      response = await accountRequest('/api/projects/stream', { method: 'POST', body: form, signal })
    } catch (error) {
      if (signal?.aborted) throw error
      throw interrupted()
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      if (response.status >= 500) throw interrupted()
      throw new ApiError(typeof data?.detail === 'string' ? data.detail : '创建请求未通过。', response.status)
    }
    if (!response.body) throw interrupted()
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let saving = false
    try {
      while (true) {
        const { done, value } = await reader.read()
        // Accept CRLF, split UTF-8 code points and a final event without a
        // trailing blank line. A complete done event is the server receipt.
        buffer += decoder.decode(value, { stream: !done })
        const chunks = buffer.split(/\r?\n\r?\n/)
        buffer = done ? '' : chunks.pop() ?? ''
        for (const chunk of chunks) {
          const data = chunk.split(/\r?\n/).filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trimStart()).join('\n')
          if (!data) continue
          const incoming = JSON.parse(data) as ApiProjectEvent
          if (incoming.stage === 'error') {
            throw new ApiError(incoming.detail, undefined, saving ? 'creation_unknown' : 'creation_failed')
          }
          if (incoming.stage === 'done') {
            const project = projectFromApi(incoming.project)
            onProgress({ ...incoming, project })
            return project
          }
          if (incoming.stage === 'saving') saving = true
          onProgress(incoming)
        }
        if (done) throw interrupted()
      }
    } catch (cause) {
      if (cause instanceof ApiError || signal?.aborted) throw cause
      throw interrupted()
    } finally {
      void reader.cancel().catch(() => {})
    }
  },
  material: (projectId: string, materialId: string) => (
    request<MaterialDetail>(`/projects/${projectId}/materials/${materialId}`)
  ),
  materialPage: (projectId: string, materialId: string, page: number, signal?: AbortSignal) => (
    request<Citation>(`/projects/${projectId}/materials/${materialId}/pages/${page}`, { signal })
  ),
  progress: (projectId: string, nodeId: string, ...args: ['open' | 'mark'] | ['answer', number, SubmissionKey]) => (
    post<ProgressResult>(`/projects/${projectId}/nodes/${nodeId}/progress`, { action: args[0], option: args[1], ...args[2] })
  ),
  sessions: (projectId: string) => request<ChatSessionSummary[]>(`/projects/${projectId}/sessions`),
  createSession: (projectId: string, title?: string) => (
    post<ChatSessionSummary>(`/projects/${projectId}/sessions`, title ? { title } : {})
  ),
  session: (projectId: string, sessionId: string) => (
    request<ChatSessionDetail>(`/projects/${projectId}/sessions/${sessionId}`)
  ),
  renameSession: (projectId: string, sessionId: string, title: string) => (
    request<ChatSessionSummary>(`/projects/${projectId}/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    })
  ),
  deleteSession: (projectId: string, sessionId: string) => (
    request<{ deleted: boolean }>(`/projects/${projectId}/sessions/${sessionId}`, { method: 'DELETE' })
  ),
  sendMessage: (projectId: string, sessionId: string, question: string, nodeId: string | null, pageId?: string | null) => (
    post<SendMessageResult>(`/projects/${projectId}/sessions/${sessionId}/messages`, {
      question,
      node_id: nodeId,
      ...(pageId ? { page_id: pageId } : {}),
    })
  ),
}

export const api: typeof httpApi = isStaticPreview ? staticApi : httpApi

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试。'
}

export function sourceLabel(format: MaterialFormat, page: number) {
  return format === 'pptx' ? `第 ${page} 张幻灯片` : `第 ${page} 页`
}
