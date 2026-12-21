import {
  AlertCircle, CheckCircle2, FileText, FolderPlus, LoaderCircle, Search, Upload, X,
} from 'lucide-react'
import { projectPreference } from '@/lib/identity'
import { StudyButton } from './StudyGlass'
import { useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  ApiError, api, errorText, isStaticPreview, sourceLabel,
  type ProjectSummary, type Citation, type MaterialDetail, type Project, type ProjectStreamEvent,
} from '@/lib/api'
import { cn } from '@/lib/utils'

const MAX_FILES = 15 // 16 regions including the course overview
const MAX_FILE_BYTES = 12 * 1024 * 1024

function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface CreateProjectDialogProps {
  configured: boolean
  onCreated: (project: Project) => void
  onConfig: () => void
}

export function CreateProjectDialog({ configured, onCreated, onConfig }: CreateProjectDialogProps) {
  const [title, setTitle] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [step, setStep] = useState<'form' | 'progress'>('form')
  // Persist only the prior ids, never the files or course text. Reloading an
  // interrupted tab must not silently submit a second chargeable request.
  const key = projectPreference() + ':creating'
  const [uncertain, setUncertain] = useState<string[] | null>(() => {
    try {
      const ids = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      return Array.isArray(ids) && ids.every(id => typeof id === 'string') ? ids : null
    } catch { return null }
  })
  const [matches, setMatches] = useState<ProjectSummary[] | null>(null)
  const [checking, setChecking] = useState(false)
  function remember(ids: string[] | null) {
    setUncertain(ids)
    try {
      if (ids) sessionStorage.setItem(key, JSON.stringify(ids))
      else sessionStorage.removeItem(key)
    } catch { /* Still protected within the current dialog. */ }
  }
  async function verifyResult(id?: string) {
    if (!uncertain || inFlight.current) return
    inFlight.current = true
    setChecking(true)
    setError('')
    try {
      if (id) {
        const existing = await api.project(id)
        remember(null)
        onCreated(existing)
      } else {
        const recent = await api.projects()
        setMatches(recent.filter(p => p.format === 'custom' && !uncertain.includes(p.id)))
      }
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      inFlight.current = false
      setChecking(false)
    }
  }
  const [stageEvent, setStageEvent] = useState<ProjectStreamEvent | null>(null)
  const [error, setError] = useState('')
  const [isDropping, setIsDropping] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)
  const stream = useRef<AbortController | null>(null)

  function addFiles(incoming: FileList | null) {
    if (!incoming || inFlight.current) return
    setError('')
    const next = [...files]
    for (const file of Array.from(incoming)) {
      if (!/\.(pdf|pptx)$/i.test(file.name)) {
        setError(/\.ppt$/i.test(file.name)
          ? `「${file.name}」为旧版 PPT，请另存为 PPTX 或 PDF 后再添加`
          : `「${file.name}」不受支持，仅支持 PDF / PPTX`)
        continue
      }
      if (file.size > MAX_FILE_BYTES) {
        setError(`「${file.name}」超过 12 MB`)
        continue
      }
      if (!file.size) {
        setError(`「${file.name}」文件为空`)
        continue
      }
      const duplicate = next.some(item => item.name === file.name && item.size === file.size)
      if (!duplicate) {
        if (next.length >= MAX_FILES) {
          setError(`单个工程最多导入 ${MAX_FILES} 份资料`)
          break
        }
        next.push(file)
      }
    }
    setFiles(next)
  }

  function removeFile(index: number) {
    if (inFlight.current) return
    setFiles(current => current.filter((_, idx) => idx !== index))
    setError('')
  }

  function drop(event: DragEvent) {
    event.preventDefault()
    setIsDropping(false)
    addFiles(event.dataTransfer.files)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!files.length || inFlight.current || !configured || uncertain) return
    inFlight.current = true
    setError('')
    setStep('progress')
    setStageEvent(null)
    setMatches(null)
    let submitted = false
    try {
      const existing = await api.projects()
      remember(existing.map(p => p.id))
      submitted = true
      const controller = new AbortController()
      stream.current = controller
      const created = await api.createProjectStream(title, files, setStageEvent, controller.signal)
      remember(null)
      onCreated(created)
    } catch (cause) {
      if (!submitted || (cause instanceof ApiError && cause.code !== 'creation_unknown')) remember(null)
      setError(stream.current?.signal.aborted ? '已停止等待，服务端可能仍在创建工程。' : errorText(cause))
      setStep('form')
    } finally {
      stream.current = null
      inFlight.current = false
    }
  }

  const busy = step === 'progress'
  const currentStage = stageEvent?.stage
  const percent = stageEvent && 'percent' in stageEvent ? stageEvent.percent : null
  const stages = [
    {
      key: 'extracting',
      label: stageEvent?.stage === 'extracting'
        ? `解析资料 (${stageEvent.current}/${stageEvent.total})：${stageEvent.filename}`
        : '解析上传资料',
      done: currentStage === 'generating' || currentStage === 'saving' || currentStage === 'done',
      active: currentStage === 'extracting',
    },
    {
      key: 'generating',
      label: '组织知识点、章节与学习路径',
      done: currentStage === 'saving' || currentStage === 'done',
      active: currentStage === 'generating',
    },
    {
      key: 'saving',
      label: '保存工程并初始化学习环境',
      done: currentStage === 'done',
      active: currentStage === 'saving',
    },
  ]

  return (
    <DialogContent
      className="terra-sanctum max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      onInteractOutside={event => { if (busy) event.preventDefault() }}
      onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
      showCloseButton={!busy}
    >
      <DialogHeader>
        <div className="flex items-center justify-between gap-2">
          <DialogTitle>新建工程</DialogTitle>
          <Badge variant="outline" className="text-xs font-normal">
            {busy ? '步骤 2 / 2' : '步骤 1 / 2'}
          </Badge>
        </div>
      </DialogHeader>

      {step === 'form' ? (
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="project-title" className="text-xs">工程名称（可选）</Label>
            <Input
              id="project-title"
              value={title}
              maxLength={80}
              placeholder="留空则由 AI 自动命名"
              onChange={event => setTitle(event.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-xs">上传资料（支持多份 PDF / PPTX）</Label>
            <Card
              className={cn(
                'border-dashed py-5 shadow-none transition-colors',
                isDropping ? 'border-primary bg-accent' : 'bg-muted/30'
              )}
              onDragOver={event => { event.preventDefault(); setIsDropping(true) }}
              onDragLeave={() => setIsDropping(false)}
              onDrop={drop}
            >
              <CardContent className="flex flex-col items-center justify-center gap-2.5 px-4 text-center">
                <Upload className="size-5 text-muted-foreground" />
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="选择资料文件"
                  accept=".pdf,.pptx"
                  onChange={event => { addFiles(event.target.files); event.target.value = '' }}
                />
                <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                  添加资料文件
                </Button>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <Badge variant="outline">PDF</Badge>
                  <Badge variant="outline">PPTX</Badge>
                  <Badge variant="outline">单文件 ≤ 12 MB</Badge>
                  <Badge variant="outline">最多 {MAX_FILES} 份</Badge>
                </div>
              </CardContent>
            </Card>
          </div>

          {!!files.length && (
            <ScrollArea className="min-w-0 rounded-md border p-2 [&>[data-slot=scroll-area-viewport]]:max-h-40 [&>[data-slot=scroll-area-viewport]>div]:!block">
              <div className="space-y-1.5">
                {files.map((file, index) => (
                  <div
                    key={`${file.name}-${file.size}`}
                    className="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-sm"
                  >
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">{file.name}</span>
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {formatFileSize(file.size)}
                    </Badge>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`移除 ${file.name}`}
                      onClick={() => removeFile(index)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}

          {!configured && (
            <Alert>
              <AlertCircle className="size-4" />
              <AlertTitle className="flex items-center justify-between gap-2">
                <span>{isStaticPreview ? '静态预览模式不支持上传生成' : '未配置模型'}</span>
                <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onConfig}>
                  {isStaticPreview ? '说明' : '配置'}
                </Button>
              </AlertTitle>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {uncertain && <Alert>
            <AlertTitle>上次创建结果待核对</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>服务可能仍在处理。先查看新增工程，重复提交可能再次产生费用。</p>
              <Button type="button" size="sm" disabled={checking} onClick={() => void verifyResult()}>核对新增工程</Button>
              {matches?.map(p => <Button key={p.id} type="button" variant="outline" disabled={checking}
                className="h-auto w-full min-w-0 justify-start whitespace-normal text-left wrap-anywhere"
                onClick={() => void verifyResult(p.id)}>打开 {p.title} · {p.material_count} 份资料</Button>)}
              {matches?.length === 0 && <p role="status">暂未发现新增工程，可稍后再次核对。</p>}
              {matches && <Button type="button" size="sm" variant="link" disabled={checking}
                onClick={() => { remember(null); setError(''); setMatches(null) }}>已核对，允许重新提交</Button>}
            </AlertDescription>
          </Alert>}
          <DialogFooter>
            <StudyButton type="submit" disabled={!configured || !files.length || Boolean(uncertain)}>
              <FolderPlus className="size-4" />
              创建并生成 ({files.length})
            </StudyButton>
          </DialogFooter>
        </form>
      ) : (
        <div className="space-y-5 py-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">
                {title.trim() || '正在生成知识工程'}
              </span>
              <span role="status" className="tabular-nums text-muted-foreground">
                {percent === null ? '等待服务确认' : percent + '%'}
              </span>
            </div>
            {percent !== null && <Progress aria-label="工程创建进度" value={percent} className="h-2" />}
            <p className="text-sm text-muted-foreground">地图就绪后即可探索。打开知识点会优先生成这一节，其余微课在后台继续。</p>
          </div>

          <div aria-live="polite" className="space-y-2.5">
            {stages.map(item => (
              <div
                key={item.key}
                className={cn(
                  'flex items-center gap-2.5 rounded-md border px-3 py-2.5 text-xs transition-colors',
                  item.active ? 'border-primary/50 bg-accent/40 text-foreground' : 'text-muted-foreground'
                )}
              >
                {item.done ? (
                  <CheckCircle2 className="size-4 shrink-0 text-primary" />
                ) : item.active ? (
                  <LoaderCircle className="size-4 shrink-0 animate-spin text-primary" />
                ) : (
                  <span className="size-4 shrink-0 rounded-full border border-muted-foreground/40" />
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
              </div>
            ))}
          </div>
          {uncertain && <Button type="button" variant="outline" size="sm"
            onClick={() => stream.current?.abort()}>停止等待并核对结果</Button>}
        </div>
      )}
    </DialogContent>
  )
}

export function SettingsDialog({ configured }: { configured: boolean }) {
  return (
    <DialogContent className="terra-sanctum max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{isStaticPreview ? '静态预览说明' : '模型配置'}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        {isStaticPreview ? (
          <Alert>
            <AlertCircle className="size-4" />
            <AlertTitle>纯静态网站预览（无数据库 / 无大模型后端）</AlertTitle>
            <AlertDescription>
              当前站点仅用于在线预览内置示范课程、三维群岛探索、微课实验、本地测验与教师工作台；学习进度缓存在当前浏览器本地。如需上传课件或使用 AI 助教，请在本地或服务器部署完整后端并配置以下环境变量。
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="overflow-hidden rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[190px]">环境变量</TableHead>
                <TableHead>用途</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-mono text-xs">KNOWTERRA_MODEL_URL</TableCell>
                <TableCell className="text-xs text-muted-foreground">OpenAI Compatible URL</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono text-xs">KNOWTERRA_MODEL_NAME</TableCell>
                <TableCell className="text-xs text-muted-foreground">Model Name</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono text-xs">KNOWTERRA_API_KEY</TableCell>
                <TableCell className="text-xs text-muted-foreground">API Key</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
        {!isStaticPreview && (
          <Alert>
            {configured ? <CheckCircle2 className="size-4" /> : <AlertCircle className="size-4" />}
            <AlertTitle>{configured ? '已配置' : '未配置'}</AlertTitle>
          </Alert>
        )}
      </div>
    </DialogContent>
  )
}

interface SourceDialogProps {
  page: Citation | null
  error: string
}

export function SourceDialog({ page, error }: SourceDialogProps) {
  return (
    <DialogContent className="sm:max-w-xl">
      <DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <DialogTitle className="truncate">
            {page ? `${page.filename} · ${sourceLabel(page.format, page.number)}` : '来源'}
          </DialogTitle>
          {page && (
            <Badge variant="secondary">
              {page.format === 'example' ? '示例' : page.format.toUpperCase()}
            </Badge>
          )}
        </div>
      </DialogHeader>
      {page ? (
        <ScrollArea className="max-h-[55dvh] rounded-md border bg-muted/30 p-4">
          {page.image_url && (
            <a href={page.image_url} target="_blank" rel="noreferrer" aria-label={`放大课件第 ${page.number} 页`}>
              <img src={page.image_url} alt={`课件第 ${page.number} 页原图`} className="mb-3 w-full rounded border" />
            </a>
          )}
          <p className="whitespace-pre-wrap text-sm leading-7 text-foreground">{page.text}</p>
        </ScrollArea>
      ) : error ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : (
        <div className="flex items-center justify-center py-6 text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
        </div>
      )}
    </DialogContent>
  )
}

interface MaterialDialogProps {
  material: MaterialDetail | null
  error: string
}

export function MaterialDialog({ material, error }: MaterialDialogProps) {
  const [query, setQuery] = useState('')
  const filteredPages = useMemo(() => {
    if (!material) return []
    const needle = query.trim().toLowerCase()
    if (!needle) return material.pages
    return material.pages.filter(page => (
      String(page.number) === needle || page.text.toLowerCase().includes(needle)
    ))
  }, [material, query])

  return (
    <DialogContent className="sm:max-w-2xl">
      <DialogHeader>
        <div className="flex flex-wrap items-center gap-2 pr-6">
          <DialogTitle className="truncate">{material ? material.filename : '资料详情'}</DialogTitle>
          {material && (
            <>
              <Badge variant="secondary">
                {material.format === 'example' ? '示例' : material.format.toUpperCase()}
              </Badge>
              <Badge variant="outline">{material.page_count} 页</Badge>
            </>
          )}
        </div>
      </DialogHeader>

      {material ? (
        <div className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索页码或关键词..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          <ScrollArea className="h-[58dvh] pr-3">
            <div className="space-y-3">
              {filteredPages.map(page => (
                <Card key={page.number} className="gap-2 bg-muted/20 py-3 shadow-none">
                  <CardContent className="space-y-1.5 px-4">
                    <Badge variant="outline" className="text-[11px]">
                      {sourceLabel(material.format, page.number)}
                    </Badge>
                    <p className="whitespace-pre-wrap text-sm leading-6 text-foreground">{page.text}</p>
                  </CardContent>
                </Card>
              ))}
              {!filteredPages.length && (
                <div className="py-8 text-center text-xs text-muted-foreground">无匹配内容</div>
              )}
            </div>
          </ScrollArea>
        </div>
      ) : error ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : (
        <div className="flex items-center justify-center py-8 text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
        </div>
      )}
    </DialogContent>
  )
}
