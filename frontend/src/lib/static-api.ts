import type {
  ChapterOrchestrateStatus,
  ChapterOrchestration,
  ChatSessionDetail,
  ChatSessionSummary,
  Citation,
  CrossLink,
  KnowledgeAudit,
  KnowledgeNode,
  LessonJob,
  LessonPage,
  LessonQualityResponse,
  MaterialDetail,
  NodeLevel,
  NodeProgress,
  PracticeFeedback,
  Project,
  ProjectStreamEvent,
  ProjectSummary,
  ProgressResult,
  PublishLessonResponse,
  SendMessageResult,
  ServiceStatus,
  ReleaseHistory,
} from './api'

type ApiScope = string | { id: string; title: string; level: NodeLevel | 'region' }
type RawProject = Omit<Project, 'cross_links'> & {
  cross_links?: Array<Omit<CrossLink, 'source_scope' | 'target_scope'> & {
    source_scope: ApiScope
    target_scope: ApiScope
  }>
}

interface StoredQuestion {
  question: string
  options: string[]
  answer_index: number
  explanation: string
  review_page: string
  skill?: string | null
  evidence?: string | null
  feedback?: string[]
  option_basis?: string[]
}

interface ProjectBundle {
  project: RawProject
  materials: Record<string, MaterialDetail>
  practices: Record<string, StoredQuestion[][]>
  quizzes: Record<string, { answer_index: number; explanation: string }>
  reading_prerequisites?: Record<string, string[]>
  knowledge_audit: KnowledgeAudit | null
  lesson_quality: Record<string, LessonQualityResponse>
  chapter_status: Record<string, ChapterOrchestrateStatus>
}

interface StoredAttemptPair {
  first: PracticeFeedback[]
  latest: PracticeFeedback[]
}

interface StaticProjectState {
  progress: Record<string, NodeProgress>
  attempts: Record<string, Record<number, StoredAttemptPair>>
  published: Record<string, string>
  sessions: ChatSessionDetail[]
}

const STORAGE_KEY = 'knowterra-static-preview:v1'
const FOCUS_BY_SKILL: Record<string, string> = {
  概念辨析: '先说清对象的定义，再判断它是否满足题目条件。',
  基础运算: '先列出给定量，代入后再核对单位或编号起点。',
  过程预测: '把这一步之前和之后的状态分开写，只执行题目要求的操作。',
  错误诊断: '从第一步开始核对条件，找出第一次偏离规则的位置。',
  条件变化: '标出改变的条件，检查原来的规则是否仍适用。',
  情境迁移: '先把新场景中的对象逐一对应到原规则，再应用同一条件。',
}

function staticError(message: string, status?: number): Error {
  const error = new Error(message) as Error & { status?: number }
  error.status = status
  return error
}

function baseUrl(path: string): string {
  const prefix = import.meta.env.BASE_URL || '/'
  return `${prefix.endsWith('/') ? prefix : `${prefix}/`}static-preview/${path}`
}

async function fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(baseUrl(path), { signal })
  if (!response.ok) {
    throw staticError('静态预览资源加载失败，请刷新页面重试。', response.status)
  }
  return response.json() as Promise<T>
}

let statusCache: Promise<ServiceStatus> | null = null
let projectsCache: Promise<ProjectSummary[]> | null = null
const bundleCache = new Map<string, Promise<ProjectBundle>>()

function loadStatus(): Promise<ServiceStatus> {
  if (!statusCache) statusCache = fetchJson<ServiceStatus>('status.json')
  return statusCache
}

function loadProjectSummaries(): Promise<ProjectSummary[]> {
  if (!projectsCache) projectsCache = fetchJson<ProjectSummary[]>('projects.json')
  return projectsCache
}

function loadBundle(projectId: string, signal?: AbortSignal): Promise<ProjectBundle> {
  let cached = bundleCache.get(projectId)
  if (!cached) {
    cached = fetchJson<ProjectBundle>(`projects/${encodeURIComponent(projectId)}.json`, signal)
      .catch(error => {
        bundleCache.delete(projectId)
        throw error
      })
    bundleCache.set(projectId, cached)
  }
  return cached
}

function readAllState(): Record<string, StaticProjectState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, StaticProjectState> : {}
  } catch {
    return {}
  }
}

function writeAllState(state: Record<string, StaticProjectState>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore quota or storage restriction errors in private browsing.
  }
}

function readProjectState(projectId: string): StaticProjectState {
  const all = readAllState()
  const existing = all[projectId]
  return {
    progress: existing?.progress ?? {},
    attempts: existing?.attempts ?? {},
    published: existing?.published ?? {},
    sessions: existing?.sessions ?? [],
  }
}

function updateProjectState(
  projectId: string,
  updater: (state: StaticProjectState) => StaticProjectState,
): StaticProjectState {
  const all = readAllState()
  const next = updater(readProjectState(projectId))
  all[projectId] = next
  writeAllState(all)
  return next
}

function scopeTitle(scope: ApiScope): string {
  return typeof scope === 'string' ? scope : scope.title
}

function isTeachable(node: KnowledgeNode): boolean {
  return !node.teaching_role || node.teaching_role === 'lesson'
}

function allNodesOf(project: { regions: Array<{ nodes: KnowledgeNode[] }> }): KnowledgeNode[] {
  return project.regions.flatMap(region => region.nodes)
}

function findNode(bundle: ProjectBundle, nodeId: string): KnowledgeNode {
  const node = allNodesOf(bundle.project).find(item => item.id === nodeId)
  if (!node) throw staticError('找不到这个知识卡片。', 404)
  return node
}

function practicePageContent(page: LessonPage): string {
  const parts: string[] = [page.introduction]
  if (page.claim && !page.introduction.includes(page.claim)) parts.push(page.claim)
  for (const block of page.blocks) {
    if (block.type === 'prediction') continue
    parts.push(block.title)
    if ('text' in block && typeof block.text === 'string') parts.push(block.text)
    if ('latex' in block && typeof block.latex === 'string') parts.push(block.latex)
    if ('steps' in block && Array.isArray(block.steps)) parts.push(...block.steps.map(item => item.text))
    if ('items' in block && Array.isArray(block.items)) parts.push(...block.items.map(item => item.text))
  }
  if (page.code) parts.push(...page.code.notes.map(note => note.detail))
  return parts.filter(Boolean).join(' ')
}

function computeAssessment(
  groups: StoredQuestion[][],
  attemptsBySet: Record<number, StoredAttemptPair> | undefined,
): { assessment: NonNullable<NodeProgress['assessment']>; wrong: PracticeFeedback | null } {
  let passed = 0
  let firstPasses = 0
  let corrected = 0
  const transfer: Array<boolean | null> = []
  const initialTransfer: Array<boolean | null> = []
  const groupStates: Array<'passed' | 'review' | 'unseen'> = []
  let wrong: PracticeFeedback | null = null
  let attempted = 0

  for (let index = 0; index < groups.length; index++) {
    const questions = groups[index]
    const pair = attemptsBySet?.[index]
    const first = pair?.first ?? []
    const latest = pair?.latest ?? []
    if (latest.length > 0) attempted += 1
    const latestPassed = latest.length > 0 && latest.every(item => item.correct)
    const firstPassed = first.length > 0 && first.every(item => item.correct)
    groupStates.push(!latest.length ? 'unseen' : latestPassed ? 'passed' : 'review')
    if (latestPassed) passed += 1
    if (firstPassed) firstPasses += 1
    for (let i = 0; i < Math.min(first.length, latest.length); i++) {
      if (!first[i].correct && latest[i].correct) corrected += 1
    }
    for (let i = 0; i < questions.length; i++) {
      const question = questions[i]
      if (question.skill === '情境迁移') {
        transfer.push(latest[i] ? latest[i].correct : null)
        initialTransfer.push(first[i] ? first[i].correct : null)
      }
      if (latest[i] && !latest[i].correct && wrong === null) {
        wrong = latest[i]
      }
    }
  }

  const outcome = (values: Array<boolean | null>): boolean | null => {
    if (values.includes(false)) return false
    if (!values.length || values.includes(null)) return null
    return true
  }

  return {
    assessment: {
      groups: groups.length,
      attempted,
      passed,
      first_passes: firstPasses,
      group_states: groupStates,
      has_transfer: transfer.length > 0,
      corrected,
      transfer: outcome(transfer),
      first_transfer: outcome(initialTransfer),
      review_page: wrong?.review_page ?? null,
      review_hint: wrong ? (wrong.hint ?? wrong.explanation) : null,
      mastered: passed === groups.length,
    },
    wrong,
  }
}

function tracksTransfer(groups: StoredQuestion[][] | undefined): boolean {
  return Boolean(groups && groups.length > 1)
}

function resolvedProgressMap(
  bundle: ProjectBundle,
  state: StaticProjectState,
): Record<string, NodeProgress | undefined> {
  const result: Record<string, NodeProgress | undefined> = {}
  for (const [nodeId, raw] of Object.entries(state.progress)) {
    const groups = bundle.practices[nodeId]
    if (tracksTransfer(groups)) {
      const { assessment } = computeAssessment(groups, state.attempts[nodeId])
      result[nodeId] = {
        ...raw,
        historical_mastered: raw.mastered,
        mastered: assessment.mastered,
        assessment,
      }
    } else {
      result[nodeId] = raw
    }
  }
  return result
}

function wrongCountsOf(state: StaticProjectState): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const [nodeId, sets] of Object.entries(state.attempts)) {
    let total = 0
    for (const pair of Object.values(sets)) {
      total += pair.latest.filter(item => !item.correct).length
    }
    if (total > 0) counts[nodeId] = total
  }
  return counts
}

function materializeProject(bundle: ProjectBundle, state: StaticProjectState): Project {
  const progress = resolvedProgressMap(bundle, state)
  const wrongCounts = wrongCountsOf(state)
  const nodes = allNodesOf(bundle.project)
  const nodesById = new Map(nodes.map(node => [node.id, node]))

  const descendants = new Map<string, string[]>()
  for (const node of nodes) {
    if (!isTeachable(node)) continue
    let parentId = node.parent_id
    const seen = new Set<string>()
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId)
      const list = descendants.get(parentId) ?? []
      list.push(node.id)
      descendants.set(parentId, list)
      parentId = nodesById.get(parentId)?.parent_id
    }
  }

  const targets = nodes.filter(isTeachable).map(node => node.id)
  const rate = (ids: string[], key: 'explored' | 'mastered') => (
    ids.length ? ids.filter(id => Boolean(progress[id]?.[key])).length / ids.length : 0
  )

  const byNode: NonNullable<Project['exploration_summary']>['by_node'] = {}
  for (const [nodeId, ids] of descendants.entries()) {
    byNode[nodeId] = {
      explored_rate: rate(ids, 'explored'),
      mastered_rate: rate(ids, 'mastered'),
      weak_count: ids.reduce((sum, id) => sum + (wrongCounts[id] ?? 0), 0),
      descendant_count: ids.length,
    }
  }

  return {
    ...bundle.project,
    cross_links: bundle.project.cross_links?.map(link => ({
      ...link,
      source_scope: scopeTitle(link.source_scope),
      target_scope: scopeTitle(link.target_scope),
    })),
    regions: bundle.project.regions.map(region => ({
      ...region,
      nodes: region.nodes.map(node => {
        const publishedAt = state.published[node.id]
        const lesson = node.lesson
          ? {
              ...node.lesson,
              reviewed_by_teacher: Boolean(publishedAt) || Boolean(node.lesson.reviewed_by_teacher),
              published_at: publishedAt ?? node.lesson.published_at ?? null,
            }
          : node.lesson
        return {
          ...node,
          weak_count: wrongCounts[node.id] ?? 0,
          lesson,
        }
      }),
    })),
    exploration_summary: {
      overall_explored_rate: rate(targets, 'explored'),
      overall_mastered_rate: rate(targets, 'mastered'),
      by_node: byNode,
    },
    progress,
  }
}

function summarizeSession(session: ChatSessionDetail): ChatSessionSummary {
  return {
    id: session.id,
    project_id: session.project_id,
    title: session.title,
    created_at: session.created_at,
    updated_at: session.updated_at,
    message_count: session.messages.length,
  }
}

function buildFeedback(
  bundle: ProjectBundle,
  node: KnowledgeNode,
  questions: StoredQuestion[],
  options: number[],
  visitedPages: string[],
  progress: Record<string, NodeProgress | undefined>,
): PracticeFeedback[] {
  const pages = new Map((node.lesson?.pages ?? []).map(page => [page.id, page]))
  const visited = new Set(visitedPages)
  const nodesById = new Map(allNodesOf(bundle.project).map(item => [item.id, item]))
  const prerequisites = bundle.project.edges
    .filter(edge => edge.target === node.id && !progress[edge.source]?.mastered)
    .map(edge => nodesById.get(edge.source))
    .filter((item): item is KnowledgeNode => Boolean(item))
  const readingPrereqs = bundle.reading_prerequisites?.[node.id] ?? []

  return questions.map((question, index) => {
    const choice = options[index]
    const correct = choice === question.answer_index
    const page = pages.get(question.review_page)
    const hint = question.feedback?.[choice] ?? null
    const body = page ? practicePageContent(page) : ''
    const feedback: PracticeFeedback = {
      selected_option: choice,
      answer_index: question.answer_index,
      correct,
      explanation: question.explanation,
      review_page: page?.id ?? question.review_page,
      hint,
    }
    if (question.evidence && body.includes(question.evidence)) {
      feedback.evidence = question.evidence
    }
    if (question.option_basis && question.option_basis.length === question.options.length) {
      feedback.basis = question.option_basis[choice]
    }
    if (!correct) {
      const foundation = prerequisites.find(candidate => (
        (body + question.question).includes(candidate.title)
        || readingPrereqs.some(term => candidate.title.includes(term) && (body + question.question).includes(term))
      ))
      if (foundation) {
        feedback.supplement = `先回顾「${foundation.title}」。${foundation.summary}`
        feedback.prerequisite = foundation.id
      } else if (page && !visited.has(page.id)) {
        const detail = page.introduction
          .split(/[。；\n]/)
          .map(item => item.trim())
          .find(sentence => (
            sentence.length >= 6 && sentence.length <= 140
            && !(feedback.evidence ?? '').includes(sentence)
            && !question.explanation.includes(sentence)
          ))
        const focus = question.skill ? (FOCUS_BY_SKILL[question.skill] ?? '') : ''
        feedback.supplement = `先看「${page.title}」。${detail ? `${detail}。` : focus}`
      } else {
        let cause = feedback.basis
        if (!cause || cause === hint || cause === question.explanation || cause === feedback.evidence) {
          cause = (question.skill && FOCUS_BY_SKILL[question.skill]) || page?.claim || page?.introduction.slice(0, 180) || ''
        }
        feedback.supplement = `你选了「${question.options[choice]}」。${cause}`
      }
    }
    return feedback
  })
}

const PREVIEW_ONLY_MESSAGE = '静态预览模式不接入后端与大模型，请部署完整后端后使用此功能。'

export const staticApi = {
  status: async (): Promise<ServiceStatus> => loadStatus(),

  projects: async (): Promise<ProjectSummary[]> => {
    const summaries = await loadProjectSummaries()
    const allState = readAllState()
    return summaries.map(item => {
      const state = allState[item.id]
      if (!state) return item
      const explored = Object.values(state.progress).filter(entry => entry.explored || entry.mastered).length
      return { ...item, explored_count: Math.min(item.node_count, explored) }
    })
  },

  project: async (id: string, signal?: AbortSignal): Promise<Project> => {
    const bundle = await loadBundle(id, signal)
    return materializeProject(bundle, readProjectState(id))
  },

  deleteProject: async (_id: string): Promise<{ deleted: boolean }> => {
    throw staticError('静态预览模式不支持删除演示工程。', 422)
  },

  createProjectStream: async (
    _title: string,
    _files: File[],
    _onProgress: (event: ProjectStreamEvent) => void,
    _signal?: AbortSignal,
  ): Promise<Project> => {
    throw staticError(PREVIEW_ONLY_MESSAGE, 503)
  },

  material: async (projectId: string, materialId: string): Promise<MaterialDetail> => {
    const bundle = await loadBundle(projectId)
    const detail = bundle.materials[materialId]
    if (!detail) throw staticError('找不到这份工程资料。', 404)
    return detail
  },

  materialPage: async (
    projectId: string,
    materialId: string,
    page: number,
    signal?: AbortSignal,
  ): Promise<Citation> => {
    const bundle = await loadBundle(projectId, signal)
    const detail = bundle.materials[materialId]
    if (!detail) throw staticError('找不到这份工程资料。', 404)
    const hit = detail.pages.find(item => item.number === page)
    if (!hit) throw staticError('这个来源没有可阅读的文字。', 404)
    return {
      material_id: detail.id,
      number: hit.number,
      text: hit.text,
      filename: detail.filename,
      format: detail.format,
      image_url: null,
    }
  },

  progress: async (
    projectId: string,
    nodeId: string,
    ...args: ['open' | 'mark'] | ['answer', number, { draft_key: string; submission_id: string }]
  ): Promise<ProgressResult> => {
    const action = args[0]
    const option = action === 'answer' ? args[1] : undefined
    const bundle = await loadBundle(projectId)
    const node = findNode(bundle, nodeId)
    const groups = bundle.practices[nodeId]
    const hasPractice = node.lesson
      ? Boolean(groups?.length || node.lesson.practice_pending)
      : node.quiz !== null
    if (action === 'mark' && hasPractice) {
      throw staticError('完成这个卡片的测验后即可点亮。', 422)
    }
    if (action === 'mark' && !node.lesson && !node.blocks.length) {
      throw staticError('这一节的微课还在准备中。', 422)
    }

    if (action !== 'answer') {
      let updated: NodeProgress = {
        explored: true,
        mastered: action === 'mark',
        attempts: 0,
        selected_option: null,
      }
      const nextState = updateProjectState(projectId, current => {
        const previous = current.progress[nodeId]
        updated = {
          explored: true,
          mastered: Boolean(previous?.mastered) || action === 'mark',
          attempts: previous?.attempts ?? 0,
          selected_option: previous?.selected_option ?? null,
        }
        return { ...current, progress: { ...current.progress, [nodeId]: updated } }
      })
      if (tracksTransfer(groups)) {
        const { assessment } = computeAssessment(groups, nextState.attempts[nodeId])
        updated = {
          ...updated,
          historical_mastered: updated.mastered,
          mastered: assessment.mastered,
          assessment,
        }
      }
      return { progress: updated }
    }

    const quiz = bundle.quizzes[nodeId]
    if (!node.quiz || !quiz || option === undefined || option < 0 || option >= node.quiz.options.length) {
      throw staticError('请选择有效的测验选项。', 422)
    }
    const correct = option === quiz.answer_index
    let updated: NodeProgress = {
      explored: true,
      mastered: correct,
      attempts: 1,
      selected_option: option,
    }
    updateProjectState(projectId, current => {
      const previous = current.progress[nodeId]
      updated = {
        explored: true,
        mastered: Boolean(previous?.mastered) || correct,
        attempts: (previous?.attempts ?? 0) + 1,
        selected_option: option,
      }
      return { ...current, progress: { ...current.progress, [nodeId]: updated } }
    })
    return { progress: updated, correct, explanation: correct ? quiz.explanation : '' }
  },

  practice: async (projectId: string, nodeId: string, set: number) => {
    const bundle = await loadBundle(projectId)
    const groups = bundle.practices[nodeId]
    const questions = groups?.[set]
    if (!questions) throw staticError('找不到这组练习。', 404)
    const state = readProjectState(projectId)
    const latest = state.attempts[nodeId]?.[set]?.latest ?? null
    return {
      draft_key: `static:${projectId}:${nodeId}:${set}`,
      questions: questions.map(question => ({
        question: question.question,
        options: question.options,
        review_page: question.review_page,
        ...(question.skill ? { skill: question.skill } : {}),
      })),
      result: latest,
    }
  },

  submitPractice: async (
    projectId: string,
    nodeId: string,
    set: number,
    options: number[],
    submission: { draft_key: string; submission_id: string; visited_pages: string[] },
  ): Promise<{ result: PracticeFeedback[]; progress: NodeProgress }> => {
    const bundle = await loadBundle(projectId)
    const node = findNode(bundle, nodeId)
    const groups = bundle.practices[nodeId]
    const questions = groups?.[set]
    if (!questions) throw staticError('找不到这组练习。', 404)
    if (options.length !== questions.length || options.some((opt, i) => opt < 0 || opt >= questions[i].options.length)) {
      throw staticError('请完成这组练习的所有题目。', 422)
    }

    const currentState = readProjectState(projectId)
    const result = buildFeedback(bundle, node, questions, options, submission.visited_pages, resolvedProgressMap(bundle, currentState))
    const allCorrect = result.every(item => item.correct)

    let nextProgress: NodeProgress = {
      explored: true,
      mastered: allCorrect,
      attempts: 1,
      selected_option: null,
    }

    const saved = updateProjectState(projectId, state => {
      const nodeAttempts = { ...(state.attempts[nodeId] ?? {}) }
      const previousPair = nodeAttempts[set]
      nodeAttempts[set] = {
        first: previousPair?.first ?? result,
        latest: result,
      }
      const nextAttempts = { ...state.attempts, [nodeId]: nodeAttempts }
      const previousProgress = state.progress[nodeId]
      const { assessment } = computeAssessment(groups, nodeAttempts)
      const mastered = tracksTransfer(groups)
        ? assessment.mastered
        : Boolean(previousProgress?.mastered) || allCorrect
      nextProgress = {
        explored: true,
        mastered,
        attempts: (previousProgress?.attempts ?? 0) + 1,
        selected_option: null,
      }
      return {
        ...state,
        attempts: nextAttempts,
        progress: { ...state.progress, [nodeId]: nextProgress },
      }
    })

    if (tracksTransfer(groups)) {
      const { assessment } = computeAssessment(groups, saved.attempts[nodeId])
      nextProgress = {
        ...nextProgress,
        historical_mastered: nextProgress.mastered,
        mastered: assessment.mastered,
        assessment,
      }
    }

    return { result, progress: nextProgress }
  },

  submissionHistory: async (projectId: string, nodeId: string, _signal?: AbortSignal) => {
    const state = readProjectState(projectId)
    const submissions = Object.entries(state.attempts[nodeId] ?? {}).map(([set, pair]) => ({
      submission_id: `static-${projectId}-${nodeId}-${set}`,
      set_index: Number(set),
      draft_key: `static:${projectId}:${nodeId}:${set}`,
      submitted_at: null,
      published_at: null,
      questions: null,
      result: pair.latest.map(item => ({
        selected_option: item.selected_option,
        correct: item.correct,
        answer_index: item.answer_index,
        explanation: item.explanation,
        ...(item.hint ? { hint: item.hint } : {}),
      })),
    }))
    return { submissions }
  },

  lessonReview: async (
    projectId: string,
    nodeId: string,
  ): Promise<{ state: 'unseen' | 'learning' | 'review' | 'passed'; page: string | null; hint: string | null }> => {
    const bundle = await loadBundle(projectId)
    const groups = bundle.practices[nodeId]
    const state = readProjectState(projectId)
    if (tracksTransfer(groups)) {
      const { assessment, wrong } = computeAssessment(groups, state.attempts[nodeId])
      if (wrong) {
        return { state: 'review', page: wrong.review_page, hint: wrong.hint ?? wrong.explanation }
      }
      return {
        state: assessment.mastered ? 'passed' : assessment.attempted ? 'learning' : 'unseen',
        page: null,
        hint: null,
      }
    }
    const latest = state.attempts[nodeId]?.[0]?.latest ?? null
    const wrong = latest?.find(item => !item.correct) ?? null
    if (wrong) {
      return { state: 'review', page: wrong.review_page, hint: wrong.hint ?? wrong.explanation }
    }
    const progress = state.progress[nodeId]
    return {
      state: latest || progress?.explored ? 'passed' : progress ? 'learning' : 'unseen',
      page: null,
      hint: null,
    }
  },

  knowledgeAudit: async (projectId: string, signal?: AbortSignal): Promise<KnowledgeAudit> => {
    const bundle = await loadBundle(projectId, signal)
    return bundle.knowledge_audit ?? {
      pages: 0,
      referenced_pages: 0,
      items: [],
      conflicts: [],
      duplicate_candidates: [],
      decisions: [],
    }
  },

  projectAnalytics: async (projectId: string, signal?: AbortSignal) => {
    const bundle = await loadBundle(projectId, signal)
    const state = readProjectState(projectId)
    const progress = resolvedProgressMap(bundle, state)
    const wrongCounts = wrongCountsOf(state)
    const nodes = allNodesOf(bundle.project).filter(isTeachable)
    const hasActivity = Object.keys(state.progress).length > 0 || Object.keys(state.attempts).length > 0
    const learnerCount = hasActivity ? 1 : 0

    const heatmap = nodes.map(node => {
      const entry = progress[node.id]
      const explored = entry?.explored ? 1 : 0
      const mastered = entry?.mastered ? 1 : 0
      const groups = bundle.practices[node.id]
      const assessment = entry?.assessment
      const publishedAt = state.published[node.id] ?? node.lesson?.published_at ?? null
      const reviewed = Boolean(state.published[node.id]) || Boolean(node.lesson?.reviewed_by_teacher)
      const qualityTotal = bundle.lesson_quality[node.id]?.quality?.total ?? null

      return {
        ...(tracksTransfer(groups) ? {
          first_pass_count: assessment && assessment.first_passes === assessment.groups ? 1 : 0,
          corrected_count: assessment && assessment.corrected > 0 ? 1 : 0,
          transfer_count: assessment?.transfer === true ? 1 : 0,
          transfer_attempted: assessment && assessment.transfer !== null ? 1 : 0,
          first_transfer_count: assessment?.first_transfer === true ? 1 : 0,
        } : {}),
        node_id: node.id,
        title: node.title,
        level: node.level ?? 'leaf',
        explored_count: explored,
        mastered_count: mastered,
        explored_rate: learnerCount ? explored / learnerCount : 0,
        mastered_rate: learnerCount ? mastered / learnerCount : 0,
        avg_attempts: learnerCount ? (entry?.attempts ?? 0) / learnerCount : 0,
        wrong_count: wrongCounts[node.id] ?? 0,
        reviewed_by_teacher: reviewed,
        published_at: publishedAt,
        quality_total: qualityTotal,
      }
    })

    const misconceptionMap = new Map<string, {
      node_id: string; node_title: string; review_page: string | null; hint: string; count: number
    }>()
    for (const node of nodes) {
      const sets = state.attempts[node.id]
      if (!sets) continue
      for (const pair of Object.values(sets)) {
        for (const item of pair.latest) {
          if (item.correct) continue
          const hint = item.hint || item.explanation
          const key = `${node.id}|${item.review_page}|${hint}`
          const existing = misconceptionMap.get(key)
          if (existing) existing.count += 1
          else misconceptionMap.set(key, {
            node_id: node.id,
            node_title: node.title,
            review_page: item.review_page,
            hint,
            count: 1,
          })
        }
      }
    }

    return {
      project_id: projectId,
      learner_count: learnerCount,
      node_heatmap: heatmap,
      low_quality_pages: [],
      top_misconceptions: Array.from(misconceptionMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 5),
    }
  },

  lessonQuality: async (
    projectId: string,
    nodeId: string,
    signal?: AbortSignal,
  ): Promise<LessonQualityResponse> => {
    const bundle = await loadBundle(projectId, signal)
    const quality = bundle.lesson_quality[nodeId]
    if (quality) return quality
    const node = findNode(bundle, nodeId)
    if (!node.lesson) throw staticError('这个节点还没有生成讲解。', 404)
    return {
      status: node.lesson.status ?? 'ready',
      source: node.lesson.source ?? 'builtin',
      quality: null,
      review_flags: node.lesson.review_flags ?? [],
    }
  },

  lessonVersions: async (_projectId: string, _nodeId: string, _signal?: AbortSignal): Promise<ReleaseHistory> => ({
    revision: 'static-preview',
    scope: 'body',
    question_count: 0,
    questions_changed: false,
    goal_changed: false,
    order_changed: false,
    pages: [],
    practice: [],
    versions: [],
  }),

  restoreLesson: async (_projectId: string, _nodeId: string, _version: number, _expected: string): Promise<Project> => {
    throw staticError(PREVIEW_ONLY_MESSAGE, 503)
  },

  publishLesson: async (projectId: string, nodeId: string): Promise<PublishLessonResponse> => {
    const bundle = await loadBundle(projectId)
    const node = findNode(bundle, nodeId)
    if (!node.lesson) throw staticError('这个节点还没有生成讲解。', 404)
    const publishedAt = new Date().toISOString()
    updateProjectState(projectId, current => ({
      ...current,
      published: { ...current.published, [nodeId]: publishedAt },
    }))
    return {
      node_id: nodeId,
      reviewed_by_teacher: true,
      published_at: publishedAt,
      status: node.lesson.status ?? 'ready',
    }
  },

  regenerateLessonPage: async (_projectId: string, _nodeId: string, _pageId: string): Promise<Project> => {
    throw staticError(PREVIEW_ONLY_MESSAGE, 503)
  },

  orchestrateChapter: async (
    projectId: string,
    chapterId: string,
    signal?: AbortSignal,
  ): Promise<ChapterOrchestration> => {
    const status = await staticApi.chapterOrchestrateStatus(projectId, chapterId, signal)
    const pending = status.nodes.filter(item => item.state !== 'ready')
    if (pending.length) throw staticError(PREVIEW_ONLY_MESSAGE, 503)
    return {
      chapter_id: chapterId,
      ordered_nodes: status.nodes.map(item => item.node_id),
      skipped_ready: status.nodes.map(item => item.node_id),
      queued_nodes: [],
    }
  },

  chapterOrchestrateStatus: async (
    projectId: string,
    chapterId: string,
    signal?: AbortSignal,
  ): Promise<ChapterOrchestrateStatus> => {
    const bundle = await loadBundle(projectId, signal)
    const cached = bundle.chapter_status[chapterId]
    if (cached) return cached
    throw staticError('找不到这个章节或区域。', 404)
  },

  prefetchLessons: async (_projectId: string) => ({ accepted: false }),

  lessonPrefetchStatus: async (projectId: string, signal: AbortSignal) => {
    const bundle = await loadBundle(projectId, signal)
    const nodes = allNodesOf(bundle.project).filter(isTeachable)
    const ready = nodes.filter(node => Boolean(node.lesson || node.blocks.length)).length
    return { idle: nodes.length - ready, queued: 0, running: 0, ready, partial: 0, failed: 0 }
  },

  requestLesson: async (projectId: string, nodeId: string, _retry: boolean, signal?: AbortSignal): Promise<LessonJob> => {
    const bundle = await loadBundle(projectId, signal)
    const node = findNode(bundle, nodeId)
    if (node.lesson) return { state: 'ready', error: null }
    throw staticError(PREVIEW_ONLY_MESSAGE, 503)
  },

  lessonJob: async (projectId: string, nodeId: string, signal: AbortSignal, _pages: number): Promise<LessonJob> => {
    const bundle = await loadBundle(projectId, signal)
    const node = findNode(bundle, nodeId)
    if (node.lesson) {
      return { state: 'ready', error: null, project: materializeProject(bundle, readProjectState(projectId)) }
    }
    return { state: 'idle', error: null }
  },

  requestExperiment: async (_projectId: string, _nodeId: string, _retry: boolean): Promise<LessonJob> => {
    throw staticError(PREVIEW_ONLY_MESSAGE, 503)
  },

  experimentJob: async (_projectId: string, _nodeId: string, _signal: AbortSignal): Promise<LessonJob> => (
    { state: 'idle', error: null }
  ),

  requestPractice: async (projectId: string, nodeId: string): Promise<LessonJob> => {
    const bundle = await loadBundle(projectId)
    const groups = bundle.practices[nodeId]
    if (groups?.length) return { state: 'ready', error: null, count: groups.length }
    throw staticError(PREVIEW_ONLY_MESSAGE, 503)
  },

  practiceJob: async (projectId: string, nodeId: string, signal: AbortSignal): Promise<LessonJob> => {
    const bundle = await loadBundle(projectId, signal)
    const groups = bundle.practices[nodeId]
    if (groups?.length) return { state: 'ready', error: null, count: groups.length }
    return { state: 'idle', error: null }
  },

  sessions: async (projectId: string): Promise<ChatSessionSummary[]> => (
    readProjectState(projectId).sessions.map(summarizeSession)
  ),

  createSession: async (projectId: string, title?: string): Promise<ChatSessionSummary> => {
    const now = new Date().toISOString()
    const created: ChatSessionDetail = {
      id: `local-${Date.now().toString(36)}`,
      project_id: projectId,
      title: title?.trim() || '新对话',
      created_at: now,
      updated_at: now,
      messages: [],
    }
    updateProjectState(projectId, current => ({
      ...current,
      sessions: [created, ...current.sessions],
    }))
    return summarizeSession(created)
  },

  session: async (projectId: string, sessionId: string): Promise<ChatSessionDetail> => {
    const found = readProjectState(projectId).sessions.find(item => item.id === sessionId)
    if (!found) throw staticError('找不到这个对话会话。', 404)
    return found
  },

  renameSession: async (projectId: string, sessionId: string, title: string): Promise<ChatSessionSummary> => {
    let renamed: ChatSessionDetail | null = null
    updateProjectState(projectId, current => ({
      ...current,
      sessions: current.sessions.map(item => {
        if (item.id !== sessionId) return item
        renamed = { ...item, title: title.trim() || item.title, updated_at: new Date().toISOString() }
        return renamed
      }),
    }))
    if (!renamed) throw staticError('找不到这个对话会话。', 404)
    return summarizeSession(renamed)
  },

  deleteSession: async (projectId: string, sessionId: string): Promise<{ deleted: boolean }> => {
    updateProjectState(projectId, current => ({
      ...current,
      sessions: current.sessions.filter(item => item.id !== sessionId),
    }))
    return { deleted: true }
  },

  sendMessage: async (
    _projectId: string,
    _sessionId: string,
    _question: string,
    _nodeId: string | null,
    _pageId?: string | null,
  ): Promise<SendMessageResult> => {
    throw staticError(PREVIEW_ONLY_MESSAGE, 503)
  },
}
