import { useEffect, useReducer, useRef, useState } from 'react'
import { LessonText } from './LessonText'
import { KnowledgeAuditPanel } from './KnowledgeAuditPanel'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import { Card, CardContent } from '@/components/ui/card'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { needsSupplement, scoreLabel, teacherOverview } from '@/lib/teacher-quality'
import {
  api, errorText, type KnowledgeNode, type LessonQualityResponse, type NodeHeatmapItem, type Project,
  type ProjectAnalytics, type ReleaseHistory, type PublishLessonResponse, type QualityDimension,
} from '@/lib/api'

const levelLabels = { domain: '洲', chapter: '章', section: '节', leaf: '知识点' }
const dimensions = {
  restate: '复述', exemplify: '举例', distinguish: '辨析', predict: '预测', transfer: '迁移',
} satisfies Record<QualityDimension, string>

const rateChart = {
  explored: { label: '探索率', color: '#2563eb' },
  mastered: { label: '掌握率', color: '#10b981' },
}
const qualityChart = { score: { label: '得分', color: '#4f46e5' } }
const percent = (rate: number) => Math.round(rate * 100)

type View = 'heatmap' | 'signals' | 'quality' | 'audit'
type Action = { nodeId: string; pageId?: string }
type OpenLesson = (nodeId: string, pageId?: string | null) => void

interface WorkbenchProps {
  project: Project
  open: boolean
  onOpenChange: (open: boolean) => void
  modelConfigured: boolean
  onOpenLesson: OpenLesson
  onLessonUpdated: (project: Project, nodeId: string) => void
  onPublished: (projectId: string, result: PublishLessonResponse) => void
}

function Publication({ reviewed, pending }: { reviewed: boolean; pending?: boolean }) {
  return (
    <Badge
      variant="outline"
      className={reviewed
        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
        : 'border-amber-300 bg-amber-50 text-amber-800'}
    >
      {reviewed ? '已审核发布' : pending ? '已发布 · 新稿待审' : '待审核'}
    </Badge>
  )
}

function Rate({ label, rate }: { label: string; rate: number }) {
  const value = percent(rate)
  return <div className="flex min-w-0 items-center gap-2">
    <Progress value={value} aria-label={label} className="h-1.5 min-w-8 flex-1" />
    <span className="text-xs tabular-nums">{value}%</span>
  </div>
}

function Heatmap({ rows, generated, withheld, busy, onInspect, onPublish, onOpen }: {
  rows: NodeHeatmapItem[]
  generated: Set<string>
  withheld: Set<string>
  busy: boolean
  onInspect: (nodeId: string) => void
  onPublish: (nodeId: string) => void
  onOpen: OpenLesson
}) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">暂无知识节点。</p>
  const comparison = rows.slice(0, 12).map(row => ({
    title: row.title, explored: percent(row.explored_rate), mastered: percent(row.mastered_rate),
  }))
  return <div className="min-w-0 space-y-4">
    <Card className="min-w-0 border-slate-200/80 bg-white py-4 shadow-xs">
      <CardContent className="space-y-3 px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">知识点探索率与掌握率对比</h3>
            {rows.length > 12 && <p className="text-xs text-muted-foreground">图中展示前 12 个节点，全部节点见下表。</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline" className="border-blue-300 bg-blue-50 text-blue-800">探索率</Badge>
            <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800">掌握率</Badge>
          </div>
        </div>
        <ChartContainer config={rateChart} className="h-48 w-full min-w-0 sm:h-56" aria-label="节点探索率与掌握率对比">
          <BarChart data={comparison} margin={{ left: 0, right: 8 }} accessibilityLayer>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="title" minTickGap={12} tickFormatter={title => String(title).slice(0, 6)} />
            <YAxis domain={[0, 100]} width={43} tickFormatter={value => value + '%'} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="explored" fill="var(--color-explored)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="mastered" fill="var(--color-mastered)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
    <Card className="min-w-0 overflow-hidden border-slate-200/80 bg-white py-0 shadow-xs">
      <Table aria-label="班级节点热力图" className="block sm:table">
      <TableHeader className="sr-only sm:not-sr-only sm:table-header-group">
        <TableRow>
          {['节点', '探索率', '掌握率', '错题', '质量', '审核', '操作'].map(title =>
            <TableHead scope="col" key={title}>{title}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody className="block sm:table-row-group">
        {rows.map(row => {
          const available = generated.has(row.node_id) && row.content_status !== 'missing'
          return <TableRow key={row.node_id} className="grid grid-cols-2 gap-x-2 py-1 sm:table-row">
            <TableCell className="col-span-2 min-w-0 whitespace-normal">
              <div className="font-medium wrap-anywhere">{row.title}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                <Badge variant="outline">{levelLabels[row.level]}</Badge>
                {row.content_status === 'partial' && <Badge variant="outline" className="text-amber-800">{row.practice_only ? '仅补测验' : '正文待补'}</Badge>}
                {row.practice_pending && <Badge variant="secondary">待组题</Badge>}
              </div>
            </TableCell>
            <TableCell className="min-w-0"><span className="text-xs text-muted-foreground sm:hidden">探索率</span>
              <Rate label={row.title + '探索率'} rate={row.explored_rate} /></TableCell>
            <TableCell className="min-w-0"><span className="text-xs text-muted-foreground sm:hidden">掌握率</span>
              <Rate label={row.title + '掌握率'} rate={row.mastered_rate} />
              {row.transfer_count !== undefined && <div className="mt-1 text-xs text-muted-foreground">
                全组首答通过 {row.first_pass_count} 人 · 订正 {row.corrected_count} 人<br />
                迁移通过 {row.transfer_count}/{row.transfer_attempted} 人 · 首答通过 {row.first_transfer_count} 人
              </div>}
            </TableCell>
            <TableCell><span className="text-xs text-muted-foreground sm:hidden">错题 </span>{row.wrong_count}</TableCell>
            <TableCell><span className="text-xs text-muted-foreground sm:hidden">质量 </span>
              {scoreLabel(row.quality_status, row.quality_total)}</TableCell>
            <TableCell>{available ? <Publication reviewed={row.reviewed_by_teacher} pending={row.has_published_version} /> :
              <Badge variant="outline">{row.content_status === 'missing' ? '待生成' : '—'}</Badge>}</TableCell>
            <TableCell className="col-span-2 whitespace-normal">
              <div className="flex flex-wrap gap-1">
                <Button variant="ghost" size="sm" disabled={!available} onClick={() => onInspect(row.node_id)}>质检</Button>
                <Button variant="ghost" size="sm" disabled={!available || row.content_status !== 'ready' || withheld.has(row.node_id) || row.reviewed_by_teacher || busy}
                  onClick={() => onPublish(row.node_id)}>核对发布</Button>
                <Button variant="outline" size="sm" disabled={!available} onClick={() => onOpen(row.node_id)}>查看微课</Button>
              </div>
            </TableCell>
          </TableRow>
        })}
      </TableBody>
    </Table>
    </Card>
  </div>
}

function Signals({ data, overview, onInspect, onOpen, generated, firstPending }: {
  data: ProjectAnalytics
  overview: ReturnType<typeof teacherOverview>
  firstPending: Map<string, string | undefined>
  onInspect: (nodeId: string, pageId?: string) => void
  onOpen: OpenLesson
  generated: Set<string>
}) {
  const { lessonAlerts, pageAlerts, partial, missing, rows, counts } = overview
  const statusByNode = new Map(rows.map(row => [row.node_id, row.quality_status]))
  return <div className="grid min-w-0 gap-3 md:grid-cols-2">
    <Card className="min-w-0 py-4"><CardContent className="space-y-3 px-4">
      <h3 className="font-semibold">{overview.pendingLabel}</h3>
      {[...partial, ...missing].map(row => <div key={row.node_id}
        className="flex flex-wrap items-center gap-2 border-t pt-2 text-sm">
        <span className="min-w-0 flex-1 wrap-anywhere">{row.title}</span>
        {row.content_status === 'partial' && generated.has(row.node_id)
          ? <Button variant="outline" size="sm" onClick={() => onOpen(row.node_id, firstPending.get(row.node_id))}>{row.practice_only ? '查看待补测验' : '查看待补内容'}</Button>
          : <Badge variant="outline">{row.content_status === 'partial' ? '正文待补' : '待生成'}</Badge>}
      </div>)}
      <h3 className="font-semibold">五维评分预警</h3>
      {!pageAlerts.length && !lessonAlerts.length && <p className="text-sm text-muted-foreground">
        {counts.scored ? '已评分部分暂无预警。' : '暂无完整评分。'}
      </p>}
      {lessonAlerts.map(item => <article key={item.node_id} className="space-y-1 border-t pt-2 text-sm wrap-anywhere">
        <div className="flex flex-wrap items-center gap-2"><strong>{item.node_title}</strong>
          <Badge variant="outline">{scoreLabel(statusByNode.get(item.node_id), item.quality_total)}</Badge></div>
        <p className="text-xs text-muted-foreground">整节低分 · 未定位到具体页</p>
        <p>{item.reason}</p>
        <Button variant="outline" size="sm" disabled={!generated.has(item.node_id)}
          onClick={() => onInspect(item.node_id)}>查看整节质检</Button>
      </article>)}
      {pageAlerts.map(item => <article key={item.node_id + ':' + item.page_id}
        className="space-y-1 border-t pt-2 text-sm wrap-anywhere">
        <div className="flex flex-wrap items-center gap-2"><strong>{item.node_title}</strong>
          <Badge variant="outline">{scoreLabel(statusByNode.get(item.node_id), item.quality_total)}</Badge></div>
        <p className="text-xs text-muted-foreground">薄弱页 {item.page_id}</p>
        <p>{item.reason}</p>
        <Button variant="outline" size="sm" disabled={!generated.has(item.node_id)}
          onClick={() => onInspect(item.node_id, item.page_id)}>定位薄弱页</Button>
      </article>)}
    </CardContent></Card>
    <Card className="min-w-0 py-4"><CardContent className="space-y-3 px-4">
      <h3 className="font-semibold">全班高频错因 Top 5</h3>
      {!data.top_misconceptions.length && <p className="text-sm text-muted-foreground">暂无错因记录。</p>}
      {[...data.top_misconceptions].sort((a, b) => b.count - a.count).slice(0, 5).map(item =>
        <article key={JSON.stringify([item.node_id, item.review_page, item.hint])}
          className="space-y-1 border-t pt-2 text-sm wrap-anywhere">
          <div className="flex flex-wrap items-center gap-2"><strong>{item.node_title}</strong>
            <Badge variant="secondary">{item.count} 次答错</Badge></div>
          <p>{item.hint}</p>
          {item.review_page && <p className="text-xs text-muted-foreground">回跳页 {item.review_page}</p>}
          <Button variant="outline" size="sm" disabled={!generated.has(item.node_id)}
            onClick={() => onOpen(item.node_id, item.review_page)}>查看对应讲解</Button>
        </article>)}
    </CardContent></Card>
  </div>
}

type Restore = (version: number, expected: string) => void

function VersionPanel({ projectId, node, onRestore, onPublish, busy, blocked, onReload }: {
  projectId: string; node: KnowledgeNode; onRestore: Restore; onPublish: (id: string) => void
  busy: boolean; blocked: boolean; onReload: () => void
}) {
  const [report, setReport] = useState<ReleaseHistory>()
  const [confirm, setConfirm] = useState<number>()
  const [error, setError] = useState('')
  const [attempt, retry] = useReducer(n => n + 1, 0)
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    void api.lessonVersions(projectId, node.id, controller.signal)
      .then(value => { if (!controller.signal.aborted) setReport(value) })
      .catch(cause => { if (!controller.signal.aborted) setError(errorText(cause)) })
    return () => controller.abort()
  }, [projectId, node.id, attempt])
  if (error) return <Alert><AlertDescription>{error}<Button size="sm" onClick={retry}>重试</Button></AlertDescription></Alert>
  if (!report) return <span role="status" className="text-sm">核对发布版本…</span>
  const latest = report.versions[0]
  const released = node.lesson?.reviewed_by_teacher
  const stale = node.lesson?.delivery_key !== report.revision
  return <Card><CardContent className="space-y-2 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="outline">{latest ? '学生版 v' + latest.version : '尚未发布'}</Badge>
      {latest && <span>{latest.page_count} 页 · {latest.question_count ? latest.question_count + ' 题' : '仅正文'}</span>}
      {stale ? <Button size="sm" variant="outline" onClick={onReload}>内容有更新，载入最新稿</Button>
        : !released && <Button size="sm" disabled={blocked || busy} onClick={() => onPublish(node.id)}>
          {report.scope === 'body' ? '仅发布正文' : '发布正文与 ' + report.question_count + ' 题'}
        </Button>}
    </div>
    {!released && latest && <div className="flex flex-wrap items-center gap-1.5">
      <span>待审修改</span>
      {report.goal_changed && <Badge variant="secondary">目标调整</Badge>}
      {report.order_changed && <Badge variant="secondary">页面顺序</Badge>}
      {report.pages.map(p => <Collapsible key={p.page_id} className="w-full">
        <CollapsibleTrigger asChild>
          <Button size="sm" variant="link" className="h-auto max-w-full whitespace-normal px-0 text-left">
            {({ added: '新增', removed: '移除', changed: '改写' })[p.change]} · {p.title} · 对照正文
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="grid max-h-72 gap-3 overflow-y-auto sm:grid-cols-2">
          {[p.before, p.after].map((text, i) => <div key={i} className="min-w-0">
            <strong>{i ? '待审稿' : '学生版'}</strong>
            <LessonText className="mt-1 wrap-anywhere text-muted-foreground" text={text ?? '此版无本页'} />
          </div>)}
        </CollapsibleContent>
      </Collapsible>)}
      {report.questions_changed && <Badge variant="secondary">练习变更</Badge>}
    </div>}
    {!!report.question_count && <Collapsible>
      <CollapsibleTrigger asChild><Button variant="link" size="sm" className="px-0">核对题目与反馈 · {report.question_count} 题</Button></CollapsibleTrigger>
      <CollapsibleContent className="max-h-64 space-y-2 overflow-y-auto">
        {report.practice.map((group, i) => group.map((q, j) => <div key={i + '-' + j} className="space-y-1 text-sm">
          <strong>{i + 1}.{j + 1} {q.question}</strong>
          {q.options.map((o, k) => <p key={k}>{k === q.answer_index ? '✓ ' : '· '}{o}
            {q.feedback?.[k] && <span className="text-muted-foreground"> · {q.feedback[k]}</span>}</p>)}
          <p>{q.explanation}</p>
        </div>))}
      </CollapsibleContent>
    </Collapsible>}
    {latest && <Collapsible>
      <CollapsibleTrigger asChild><Button variant="outline" size="sm">发布记录 · {report.versions.length}</Button></CollapsibleTrigger>
      <CollapsibleContent className="mt-2 max-h-56 space-y-2 overflow-y-auto">
        {report.versions.map((v, i) => <div key={v.version} className="flex flex-wrap items-center gap-2">
          <span>v{v.version} · {v.page_count} 页 · {v.question_count} 题 · {v.actor}
            {v.published_at && ' · ' + new Date(v.published_at).toLocaleString('zh-CN')}
            {v.restored_from && ' · 恢复自 v' + v.restored_from}</span>
          {i > 0 && released && !stale && (confirm === v.version ? <>
            <Button size="sm" disabled={busy} onClick={() => onRestore(v.version, report.revision)}>确认恢复并发布新版</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(undefined)}>取消</Button>
          </> : <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(v.version)}>恢复此版</Button>)}
        </div>)}
      </CollapsibleContent>
    </Collapsible>}
  </CardContent></Card>
}

function LessonInspection({ project, node, targetPage, busy, modelConfigured, onRegenerate, onPublish, summary, refresh, onRestore, onReload }: {
  onRestore: Restore
  onReload: () => void
  project: Project
  node: KnowledgeNode & { lesson: NonNullable<KnowledgeNode['lesson']> }
  summary?: NodeHeatmapItem
  refresh: () => void
  targetPage?: string
  busy: Action | null
  modelConfigured: boolean
  onRegenerate: (nodeId: string, pageId: string) => void
  onPublish: (nodeId: string) => void
}) {
  const [response, setResponse] = useState<LessonQualityResponse | null>(null)
  const [polling, setPolling] = useState(true)
  const [error, setError] = useState('')
  const selectedPage = useRef<HTMLLIElement>(null)
  const { id: projectId } = project
  const { id: nodeId, lesson } = node

  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    let reads = 0
    async function fetchQuality() {
      try {
        const next = await api.lessonQuality(projectId, nodeId, controller.signal)
        if (controller.signal.aborted) return
        setResponse(next)
        reads += 1
        if (next.quality === null && next.source === 'scripted' && next.status === 'ready'
          && (!next.content_status || next.content_status === 'ready')
          && modelConfigured && reads < 10) timer = window.setTimeout(() => void fetchQuality(), 2500)
        else setPolling(false)
      } catch (cause) {
        if (controller.signal.aborted) return
        setError(errorText(cause))
        setPolling(false)
      }
    }
    void fetchQuality()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [projectId, nodeId, modelConfigured])

  // Opening a scripted lesson can complete an asynchronous score after analytics loaded.
  useEffect(() => {
    if (response?.quality_status && summary?.quality_status &&
      (response.quality_status !== summary.quality_status || (response.quality?.total ?? null) !== summary.quality_total)) {
      refresh()
    }
  }, [response, summary?.quality_status, summary?.quality_total, refresh])

  useEffect(() => {
    if (targetPage) selectedPage.current?.scrollIntoView({ block: 'nearest' })
  }, [targetPage])

  const quality = response?.quality_status === 'stale' ? null : response?.quality
  const partial = needsSupplement(lesson) || response?.content_status === 'partial'
  const flags = response?.review_flags ?? lesson.review_flags ?? []
  const withheld = lesson.generation_stats?.withheld_pages ?? 0
  const scoreData = quality ? (Object.keys(dimensions) as QualityDimension[]).map(key => ({
    dimension: dimensions[key], score: quality[key],
  })) : []

  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <Publication reviewed={Boolean(lesson.reviewed_by_teacher)} pending={summary?.has_published_version} />
      {lesson.published_at && lesson.reviewed_by_teacher && <time dateTime={lesson.published_at}
        className="text-xs text-muted-foreground">发布于 {new Date(lesson.published_at).toLocaleString('zh-CN')}</time>}
      {!withheld && partial && <Badge variant="outline">{lesson.practice_only ? '仅补测验' : '正文待补'}</Badge>}
      {withheld > 0 && <Badge variant="outline">{withheld} 页推理待核对</Badge>}
      {lesson.practice_pending && <Badge variant="secondary">待组题</Badge>}
    </div>
    <VersionPanel projectId={projectId} node={node} busy={Boolean(busy)} blocked={partial} onRestore={onRestore}
      onPublish={onPublish} onReload={onReload} />
    <section aria-label="五维质量评分" className="space-y-2">
      <h3 className="font-semibold">五维质量评分 {response && <Badge variant="outline">
        {scoreLabel(response.quality_status, quality?.total ?? null)}
      </Badge>}</h3>
      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
        : !quality ? <p role="status" className="text-sm text-muted-foreground">
            {polling ? '正在获取五维评分…' : lesson.practice_only ? '请先补全测验。' : partial ? '请先补全正文。' : '暂无可用的五维评分。'}
          </p> : <>
            <ChartContainer config={qualityChart} className="h-48 w-full min-w-0" aria-label="五维得分对比">
              <BarChart layout="vertical" data={scoreData} margin={{ right: 12 }} accessibilityLayer>
                <CartesianGrid horizontal={false} />
                <XAxis type="number" domain={[0, 5]} ticks={[0, 1, 2, 3, 4, 5]} />
                <YAxis type="category" dataKey="dimension" width={46} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="score" fill="var(--color-score)" radius={3} isAnimationActive={false} />
              </BarChart>
            </ChartContainer>
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {scoreData.map(item => <li key={item.dimension}>{item.dimension} {item.score ?? '—'} / 5</li>)}
            </ul>
            <p className="text-sm wrap-anywhere">{quality.reason}</p>
          </>}
    </section>
    {!!flags.length && <section aria-label="教师审计记录" className="space-y-1 text-sm wrap-anywhere">
      <h3 className="font-semibold">教师审计记录</h3>
      <ul className="list-disc space-y-1 pl-5">
        {flags.map((flag, index) => <li key={index}>{flag}</li>)}
      </ul>
    </section>}
    <section aria-label="讲解页" className="space-y-2">
      <h3 className="font-semibold">讲解页</h3>
      {project.format === 'example' && <p className="text-xs text-muted-foreground">内置示例不可重写。</p>}
      <ul className="space-y-2">
        {lesson.pages.map(page => <li key={page.id} ref={page.id === targetPage ? selectedPage : undefined}
          aria-current={page.id === targetPage ? 'true' : undefined}
          className={'flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 ' +
            (page.id === targetPage ? 'border-primary bg-muted' : '')}>
          <div className="min-w-0 space-y-1">
            <p className="font-medium wrap-anywhere">{page.title}</p>
            <p className="text-xs text-muted-foreground wrap-anywhere">{page.id}</p>
            {quality?.weak_pages.includes(page.id) && <Badge variant="outline">薄弱页</Badge>}
          </div>
          {page.placeholder || page.degraded ? <Badge variant="outline" className="text-amber-800">
            {page.placeholder ? '占位页待补' : '简化页待补'}
          </Badge> : <Button size="sm" variant="outline"
            disabled={project.format !== 'custom' || !modelConfigured || Boolean(busy)}
            onClick={() => onRegenerate(nodeId, page.id)}>
            {busy?.nodeId === nodeId && busy.pageId === page.id ? '重写中…' : '单页重写'}
          </Button>}
        </li>)}
      </ul>
      {project.format === 'custom' && !modelConfigured && <p className="text-xs text-muted-foreground">重写需要先配置模型。</p>}
    </section>
  </div>
}

export function TeacherWorkbench({ project, open, onOpenChange, modelConfigured, onOpenLesson, onLessonUpdated, onPublished }: WorkbenchProps) {
  const [tab, setTab] = useState<View>('heatmap')
  const [selection, setSelection] = useState<Action | null>(null)
  const [analytics, setAnalytics] = useState<ProjectAnalytics | null>(null)
  const [revision, setRevision] = useState(0)
  const [analysisRevision, refresh] = useReducer((version: number) => version + 1, 0)
  const [analyticsError, setAnalyticsError] = useState('')
  const [mutationError, setMutationError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState<Action | null>(null)
  const inFlight = useRef(false)
  const { id: projectId } = project

  const nodes = project.regions.flatMap(region => region.nodes)
  const lessons = nodes.filter(
    (node): node is KnowledgeNode & { lesson: NonNullable<KnowledgeNode['lesson']> } => Boolean(node.lesson),
  )
  const generated = new Set(lessons.map(node => node.id))
  const firstPending = new Map(lessons.map(node => [
    node.id, node.lesson.pages.find(page => page.placeholder || page.degraded)?.id,
  ]))
  const withheld = new Set(lessons.filter(node => needsSupplement(node.lesson)).map(node => node.id))
  const selected = lessons.find(node => node.id === selection?.nodeId) ?? lessons[0]

  useEffect(() => {
    if (!open) {
      setAnalytics(null)
      setAnalyticsError('')
      return
    }
    const controller = new AbortController()
    void api.projectAnalytics(projectId, controller.signal).then(next => {
      if (controller.signal.aborted) return
      setAnalytics(next)
      setAnalyticsError('')
    }).catch(cause => {
      if (!controller.signal.aborted) {
        setAnalytics(null)
        setAnalyticsError(errorText(cause))
      }
    })
    return () => controller.abort()
  }, [open, projectId, revision, analysisRevision])

  function inspect(nodeId: string, pageId?: string) {
    setSelection({ nodeId, pageId })
    setTab('quality')
  }

  async function mutate(nodeId: string, pageId?: string, restore?: {version: number; expected: string} | 'refresh') {
    if (inFlight.current) return
    inFlight.current = true
    setBusy({ nodeId, pageId })
    setMutationError('')
    setNotice('')
    try {
      if (restore) {
        const updated = restore === 'refresh' ? await api.project(projectId)
          : await api.restoreLesson(projectId, nodeId, restore.version, restore.expected)
        onLessonUpdated(updated, nodeId)
        setNotice(restore === 'refresh' ? '已载入最新稿。' : '已恢复并发布新版本，历史答卷已保留。')
      } else if (pageId) {
        const updated = await api.regenerateLessonPage(projectId, nodeId, pageId)
        onLessonUpdated(updated, nodeId)
        setNotice('本页已重写。')
      } else {
        const expected = lessons.find(n => n.id === nodeId)?.lesson.delivery_key
        if (!expected) throw new Error('请先载入最新稿。')
        const published = await api.publishLesson(projectId, nodeId, expected)
        onPublished(projectId, published)
        setAnalytics(current => current && {
          ...current,
          node_heatmap: current.node_heatmap.map(row => row.node_id === nodeId ? {
            ...row, reviewed_by_teacher: published.reviewed_by_teacher, published_at: published.published_at,
            has_published_version: undefined,
          } : row),
        })
        setNotice('微课已审核发布。')
      }
      setRevision(current => current + 1)
    } catch (cause) {
      setMutationError(errorText(cause))
      setRevision(current => current + 1)
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  const overview = analytics && teacherOverview(analytics, nodes)
  const rows = overview?.rows ?? []
  const releasedCount = rows.filter(row => row.reviewed_by_teacher || row.has_published_version).length
  const draftCount = rows.filter(row => row.has_published_version && !row.reviewed_by_teacher).length
  const avgExplored = rows.length ? rows.reduce((sum, row) => sum + row.explored_rate, 0) / rows.length : 0
  const avgMastered = rows.length ? rows.reduce((sum, row) => sum + row.mastered_rate, 0) / rows.length : 0

  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent aria-describedby={undefined} className="terra-sanctum w-full min-w-0 gap-0 overflow-hidden border-l border-slate-200/80 sm:max-w-4xl">
      <SheetHeader className="shrink-0 border-b bg-white/90 py-3.5 pr-12 backdrop-blur-sm">
        <SheetTitle className="flex min-w-0 flex-col items-start gap-1 text-slate-900 sm:flex-row sm:items-center sm:gap-2">
          <span className="shrink-0 whitespace-nowrap">教师教研工作台</span>
          <Badge variant="outline" className="min-w-0 max-w-full whitespace-normal wrap-anywhere border-indigo-200 bg-indigo-50 text-xs font-normal text-indigo-800">
            {project.title}
          </Badge>
        </SheetTitle>
      </SheetHeader>
      {open && <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3 sm:p-5">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {[
            { label: '班级参与人数', value: analytics?.learner_count, sub: analytics ? `已发布 ${releasedCount} 节 · 新稿待审 ${draftCount} 节` : '—', accent: 'border-l-indigo-600' },
            { label: '全班平均探索率', value: percent(avgExplored) + '%', sub: `共 ${rows.length} 个知识节点`, accent: 'border-l-blue-600' },
            { label: '全班平均掌握率', value: percent(avgMastered) + '%', sub: '含测验通过统计', accent: 'border-l-emerald-600' },
            { label: '五维已评分', value: overview && rows.length ? overview.counts.scored + '/' + rows.length : '—',
              sub: overview?.pendingLabel, accent: 'border-l-amber-500' },
          ].map(kpi => (
            <Card key={kpi.label} className={`min-w-0 gap-1 border-slate-200/80 border-l-4 bg-white px-3 py-2.5 shadow-xs ${kpi.accent}`}>
              <p className="text-xs font-medium text-muted-foreground wrap-anywhere">{kpi.label}</p>
              <p className="text-xl font-bold tracking-tight text-slate-900 tabular-nums">{analytics ? kpi.value : '—'}</p>
              <p className="text-[11px] text-muted-foreground">{analytics ? kpi.sub : analyticsError ? '数据不可用' : '加载中…'}</p>
            </Card>
          ))}
        </div>
        {overview && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>未评分 {overview.counts.unscored} 节 · 评分过期 {overview.counts.stale} 节 · 评分不完整 {overview.counts.incomplete} 节</span>
          <Button variant="outline" size="sm" className="sm:ml-auto" onClick={() => setTab('signals')}>
            整节预警 {overview.lessonAlerts.length} 节 · 薄弱页 {overview.pageAlerts.length} 页
          </Button>
        </div>}
        {analytics?.learner_count === 0 && <p className="text-xs text-muted-foreground">
          暂无班级数据，可导入演示班级数据或等待学生作答。
        </p>}
        {analyticsError && <Alert variant="destructive"><AlertDescription>
          {analyticsError} <Button size="sm" variant="outline" onClick={refresh}>刷新分析</Button>
        </AlertDescription></Alert>}
        {mutationError && <Alert variant="destructive"><AlertDescription>{mutationError}</AlertDescription></Alert>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        <Tabs value={tab} onValueChange={value => setTab(value as View)} className="min-w-0">
          <TabsList className={project.format==='custom'
            ? 'grid min-h-16 w-full grid-cols-2 gap-y-1 sm:min-h-9 sm:w-fit sm:grid-cols-4'
            : 'grid h-auto w-full grid-cols-3 sm:w-fit'} aria-label="教师工作台视图">
            <TabsTrigger value="heatmap" className="min-w-0 text-xs sm:text-sm">班级热力图</TabsTrigger>
            <TabsTrigger value="signals" className="min-w-0 text-xs sm:text-sm">预警与错因</TabsTrigger>
            <TabsTrigger value="quality" className="min-w-0 text-xs sm:text-sm">单节质检</TabsTrigger>
            {project.format==='custom' && <TabsTrigger value="audit" className="min-w-0 text-xs sm:text-sm">知识核对</TabsTrigger>}
          </TabsList>
          {tab==='audit' && project.format==='custom' && <TabsContent value="audit" className="min-w-0">
            <KnowledgeAuditPanel project={project}/>
          </TabsContent>}
          <TabsContent value="heatmap" className="min-w-0">
            {analytics ? <Heatmap rows={rows} generated={generated} withheld={withheld} busy={Boolean(busy)} onInspect={inspect}
              onPublish={inspect} onOpen={onOpenLesson} />
              : !analyticsError && <p role="status" className="text-sm text-muted-foreground">正在加载班级学情…</p>}
          </TabsContent>
          <TabsContent value="signals" className="min-w-0">
            {analytics && overview ? <Signals data={analytics} overview={overview} generated={generated} firstPending={firstPending} onInspect={inspect} onOpen={onOpenLesson} />
              : !analyticsError && <p role="status" className="text-sm text-muted-foreground">正在加载预警和错因…</p>}
          </TabsContent>
          <TabsContent value="quality" className="min-w-0 space-y-3">
            {selected ? <>
              <Select value={selected.id} onValueChange={nodeId => setSelection({ nodeId })}>
                <SelectTrigger className="w-full min-w-0 sm:max-w-lg" aria-label="选择质检微课"><SelectValue /></SelectTrigger>
                <SelectContent position="popper" className="max-w-[min(90vw,32rem)]">
                  {lessons.map(node => <SelectItem key={node.id} className="whitespace-normal wrap-anywhere"
                    value={node.id}>{node.title}</SelectItem>)}
                </SelectContent>
              </Select>
              <LessonInspection key={selected.id + ':' + revision} project={project} node={selected}
                summary={analytics?.node_heatmap.find(row => row.node_id === selected.id)} refresh={refresh}
                targetPage={selection?.nodeId === selected.id ? selection.pageId : undefined} busy={busy}
                modelConfigured={modelConfigured} onRegenerate={(nodeId, pageId) => void mutate(nodeId, pageId)}
                onRestore={(version, expected) => void mutate(selected.id, undefined, { version, expected })}
                onReload={() => void mutate(selected.id, undefined, 'refresh')}
                onPublish={nodeId => void mutate(nodeId)} />
            </> : <p className="text-sm text-muted-foreground">暂无可质检的微课。</p>}
          </TabsContent>
        </Tabs>
      </div>}
    </SheetContent>
  </Sheet>
}

