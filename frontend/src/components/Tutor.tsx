import { canConfigure } from '@/lib/identity'
import {
  AlertCircle, BookOpen, ChevronsUpDown, FileText, LoaderCircle,
  MessageSquare, Plus, Send, Trash2, Volume2, VolumeX, X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel,
  SelectSeparator, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import {
  api, errorText, isStaticPreview, sourceLabel,
  type ChatMessage, type ChatSessionSummary, type Project, type ReadingPageContext,
} from '@/lib/api'
import { cn } from '@/lib/utils'

interface TutorProps {
  project: Project
  selectedNodeId: string | null
  following: boolean
  onReturn: (node: string, page: string) => void
  selectedPage?: ReadingPageContext | null
  draftRequest?: { text: string } | null
  onSelectNodeId: (nodeId: string | null) => void
  canChat: boolean
  onConfig: () => void
  onSource: (materialId: string, page: number) => void
  onClose?: () => void
}

const SOUND_PREFERENCE = 'knowterra-tutor-sound'

function AssistantReply({ text }: { text: string }) {
  const [visible, setVisible] = useState('')
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisible(text)
      return
    }
    const characters = Array.from(text)
    const duration = Math.max(230, Math.min(1100, characters.length * 18))
    const start = performance.now()
    let frame: number
    function reveal(now: number) {
      const fraction = Math.min(1, Math.max(0, (now - start) / duration))
      setVisible(characters.slice(0, Math.ceil(fraction * characters.length)).join(''))
      if (fraction < 1) frame = requestAnimationFrame(reveal)
    }
    frame = requestAnimationFrame(reveal)
    return () => cancelAnimationFrame(frame)
  }, [text])
  return <>
    <span className="sr-only">{text}</span>
    <span aria-hidden="true">{visible}</span>
  </>
}

const NO_CARD_VALUE = '__none__'

export function Tutor({
  project,
  selectedNodeId,
  selectedPage,
  following,
  onReturn,
  draftRequest,
  onSelectNodeId,
  canChat,
  onConfig,
  onSource,
  onClose,
}: TutorProps) {
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [animatedReplyId, setAnimatedReplyId] = useState<string | null>(null)
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem(SOUND_PREFERENCE) === 'on')
  const audioContext = useRef<AudioContext | null>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const followMessages = useRef(true)
  const inFlight = useRef(false)

  useEffect(() => {
    if (draftRequest) setDraft(draftRequest.text)
  }, [draftRequest])

  const nodeTitleMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const region of project.regions) {
      for (const node of region.nodes) {
        map.set(node.id, node.title)
      }
    }
    return map
  }, [project.regions])

  const activeSession = sessions.find(item => item.id === activeSessionId) ?? null

  const openSession = useCallback(async (sessionId: string) => {
    followMessages.current = true
    setAnimatedReplyId(null)
    setActiveSessionId(sessionId)
    setLoadingMessages(true)
    setError('')
    try {
      const detail = await api.session(project.id, sessionId)
      setMessages(detail.messages)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setLoadingMessages(false)
    }
  }, [project.id])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoadingSessions(true)
      setError('')
      try {
        const list = await api.sessions(project.id)
        if (cancelled) return
        setSessions(list)
        if (list.length > 0) {
          await openSession(list[0].id)
        } else {
          setActiveSessionId(null)
          setMessages([])
        }
      } catch (cause) {
        if (!cancelled) setError(errorText(cause))
      } finally {
        if (!cancelled) setLoadingSessions(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [project.id, openSession])

  useEffect(() => {
    const content = messagesRef.current
    const viewport = content?.closest<HTMLElement>('[data-slot=scroll-area-viewport]')
    if (!content || !viewport) return
    const recordPosition = () => {
      if (viewport.clientHeight) {
        followMessages.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 36
      }
    }
    const observer = new ResizeObserver(() => {
      if (followMessages.current && viewport.clientHeight) viewport.scrollTop = viewport.scrollHeight
    })
    observer.observe(content)
    observer.observe(viewport)
    viewport.addEventListener('scroll', recordPosition, { passive: true })
    return () => {
      observer.disconnect()
      viewport.removeEventListener('scroll', recordPosition)
    }
  }, [])

  useEffect(() => () => {
    void audioContext.current?.close().catch(() => {})
    audioContext.current = null
  }, [])

  function prepareSound() {
    if (typeof AudioContext === 'undefined') return
    try {
      const context = audioContext.current ?? new AudioContext()
      audioContext.current = context
      if (context.state === 'suspended') void context.resume().catch(() => {})
    } catch {
      // Chat continues if the browser cannot open an audio output.
    }
  }

  function toggleSound() {
    const enabled = !soundEnabled
    setSoundEnabled(enabled)
    localStorage.setItem(SOUND_PREFERENCE, enabled ? 'on' : 'off')
    if (enabled) prepareSound()
  }

  function playReplySound() {
    const context = audioContext.current
    if (context?.state !== 'running') return
    const time = context.currentTime
    const tone = context.createOscillator()
    const volume = context.createGain()
    tone.frequency.setValueAtTime(520, time)
    tone.frequency.setValueAtTime(660, time + .065)
    volume.gain.setValueAtTime(.001, time)
    volume.gain.linearRampToValueAtTime(.055, time + .025)
    volume.gain.exponentialRampToValueAtTime(.001, time + .15)
    tone.connect(volume)
    volume.connect(context.destination)
    tone.start(time)
    tone.stop(time + .16)
  }

  function startNewConversation() {
    if (busy) return
    setActiveSessionId(null)
    setMessages([])
    setError('')
  }

  async function removeSession(sessionId: string) {
    if (busy) return
    setError('')
    try {
      await api.deleteSession(project.id, sessionId)
      const remaining = sessions.filter(item => item.id !== sessionId)
      setSessions(remaining)
      if (activeSessionId === sessionId) {
        if (remaining.length > 0) {
          await openSession(remaining[0].id)
        } else {
          setActiveSessionId(null)
          setMessages([])
        }
      }
    } catch (cause) {
      setError(errorText(cause))
    }
  }

  const quickPrompts = [
    '给我一个生活类比',
    '这里最容易踩什么坑？',
    '帮我出个小问题检验一下',
  ]

  async function sendQuestion(rawQuestion: string) {
    const question = rawQuestion.trim()
    if (!question || !canChat || inFlight.current) return
    inFlight.current = true
    if (soundEnabled) prepareSound()
    followMessages.current = true
    setDraft('')
    setError('')
    setBusy(true)

    const optimisticUser: ChatMessage = {
      id: `pending-${Date.now()}`,
      role: 'user',
      text: question,
      node_id: selectedNodeId,
      citations: [],
      created_at: new Date().toISOString(),
    }
    const previousMessages = messages
    setMessages([...previousMessages, optimisticUser])

    try {
      let sessionId = activeSessionId
      if (!sessionId) {
        const created = await api.createSession(project.id)
        sessionId = created.id
        setActiveSessionId(sessionId)
        setSessions(current => [created, ...current])
      }
      const result = await api.sendMessage(project.id, sessionId, question, selectedNodeId, selectedPage?.id)
      setAnimatedReplyId(result.assistant_message.id)
      setMessages([...previousMessages, result.user_message, result.assistant_message])
      if (soundEnabled) playReplySound()
      setSessions(current => [
        result.session,
        ...current.filter(item => item.id !== result.session.id),
      ])
    } catch (cause) {
      setError(errorText(cause))
      setMessages(previousMessages)
      setDraft(question)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    await sendQuestion(draft)
  }

  const singleMaterial = project.materials.length <= 1

  return (
    <aside className="flex h-full min-h-0 flex-col" aria-label="AI 助教">
      <div className="flex items-center justify-between gap-2 border-b bg-white/85 px-3 py-2.5 backdrop-blur-sm">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 min-w-0 max-w-full justify-start gap-1.5 px-2 font-medium"
                disabled={loadingSessions || busy}
              >
                <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-xs sm:text-sm">
                  {activeSession ? activeSession.title : '新对话'}
                </span>
                <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuItem onClick={startNewConversation} className="gap-2">
                <Plus className="size-3.5" />
                <span>新建对话</span>
              </DropdownMenuItem>
              {sessions.length > 0 && <DropdownMenuSeparator />}
              {sessions.map(item => (
                <DropdownMenuItem
                  key={item.id}
                  onClick={() => { if (item.id !== activeSessionId) void openSession(item.id) }}
                  className="flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className={cn('truncate text-xs', item.id === activeSessionId && 'font-semibold')}>
                      {item.title}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{item.message_count} 条消息</div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`删除会话 ${item.title}`}
                    className="size-5 shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={event => {
                      event.stopPropagation()
                      void removeSession(item.id)
                    }}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {typeof AudioContext !== 'undefined' && (
            <Button type="button" variant="ghost" size="icon-sm" aria-label="回复提示音"
              aria-pressed={soundEnabled} disabled={busy} onClick={toggleSound}>
              {soundEnabled ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="新建对话"
            disabled={busy}
            onClick={startNewConversation}
          >
            <Plus className="size-4" />
          </Button>
          {onClose && (
            <Button variant="ghost" size="icon-sm" aria-label="关闭 AI 助教" onClick={onClose}>
              <X className="size-4" />
            </Button>
          )}
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1 px-4 py-4">
        <div ref={messagesRef} className="space-y-3" aria-live="polite">
          {!messages.length && !loadingMessages && (
            <div className="space-y-3 rounded-xl border border-indigo-200/70 bg-white/90 p-3.5 shadow-xs">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">苏格拉底式 AI 导师</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  结合已核对课件事实、当前页要点与近期错题，先给线索启发，再陪你一步步推通。
                </p>
              </div>
              {!canChat && canConfigure() && (
                <Button type="button" variant="outline" size="sm" onClick={onConfig}>
                  {isStaticPreview ? '静态预览说明' : '去配置模型'}
                </Button>
              )}
            </div>
          )}

          {loadingMessages && (
            <div className="flex items-center justify-center py-6 text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
            </div>
          )}

          {!loadingMessages && messages.map(message => {
            const cardTitle = message.node_id ? nodeTitleMap.get(message.node_id) : null
            return (
              <Card
                key={message.id}
                className={
                  message.role === 'user'
                    ? 'ml-6 gap-2 border-indigo-700 bg-indigo-700 py-2.5 text-white shadow-xs'
                    : 'mr-2 gap-2 border-slate-200/80 bg-white py-2.5 text-foreground shadow-xs'
                }
              >
                <CardContent className="space-y-2 px-3.5 text-sm">
                  {message.role === 'user' && cardTitle && (
                    <Badge variant="secondary" className="max-w-full gap-1 text-[10px]">
                      <BookOpen className="size-3 shrink-0" />
                      <span className="truncate">{cardTitle}</span>
                    </Badge>
                  )}
                  <p className="whitespace-pre-line break-words leading-relaxed">
                    {message.id === animatedReplyId ? <AssistantReply text={message.text} /> : message.text}
                  </p>
                  {!!message.citations?.length && (
                    <div className="flex flex-wrap gap-1.5">
                      {message.citations.map((cite, idx) => (
                        <div key={idx} className="max-w-full space-y-1">
                          {cite.quote && <p className="text-xs leading-relaxed text-muted-foreground wrap-anywhere">〔{idx + 1}〕{cite.quote}</p>}
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => onSource(cite.material_id, cite.page)}
                          >
                            <FileText className="size-3" />
                            <span className="max-w-[160px] truncate">
                              {singleMaterial
                                ? sourceLabel(cite.format, cite.page)
                                : `${cite.filename} · ${sourceLabel(cite.format, cite.page)}`}
                            </span>
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  {message.node_id && message.citations?.[0]?.lesson_page_id && (
                    <Button variant="secondary" size="xs"
                      onClick={() => onReturn(message.node_id!, message.citations[0].lesson_page_id!)}>回到讲解</Button>
                  )}
                </CardContent>
              </Card>
            )
          })}

          {busy && (
            <div className="flex items-center px-1 py-2 text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
            </div>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>
      </ScrollArea>

      <Separator />
      <form className="space-y-2 p-3" onSubmit={submit}>
        <div className="flex items-center gap-2">
          <Select
            value={selectedNodeId && nodeTitleMap.has(selectedNodeId) ? selectedNodeId : NO_CARD_VALUE}
            onValueChange={val => onSelectNodeId(val === NO_CARD_VALUE ? null : val)}
            disabled={busy}
          >
            <SelectTrigger size="sm" className="w-full text-xs" aria-label="关联知识卡片">
              <div className="flex min-w-0 items-center gap-1.5">
                <BookOpen className="size-3.5 shrink-0 text-muted-foreground" />
                <SelectValue />
              </div>
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-72">
              <SelectItem value={NO_CARD_VALUE} className="text-xs">
                不关联卡片（全工程范围）
              </SelectItem>
              <SelectSeparator />
              {project.regions.map(region => (
                <SelectGroup key={region.id}>
                  <SelectLabel>{region.title}</SelectLabel>
                  {region.nodes.map(node => (
                    <SelectItem key={node.id} value={node.id} className="text-xs">
                      {node.title}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>

        {selectedPage && (
          <div className="rounded-lg border border-indigo-200/80 border-l-4 border-l-indigo-600 bg-indigo-50/70 px-2.5 py-1.5 text-xs">
            <p className="font-semibold text-indigo-900">{following ? '跟随阅读' : '固定讲解页'} · {selectedPage.title}</p>
            <p className="line-clamp-2 text-slate-700 wrap-anywhere" title={selectedPage.claim ?? undefined}>
              {selectedPage.claim}
            </p>
          </div>
        )}
        {canChat && (
          <div className="flex flex-wrap gap-1.5" aria-label="快捷追问">
            {quickPrompts.map(prompt => (
              <Button
                key={prompt}
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                className="h-6 rounded-full border-slate-300/80 bg-white px-2.5 text-[11px] font-normal text-slate-700 hover:border-indigo-400 hover:bg-indigo-50/60 hover:text-indigo-900"
                onClick={() => void sendQuestion(prompt)}
              >
                {prompt}
              </Button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <Label className="sr-only" htmlFor="tutor-question">输入问题</Label>
          <Textarea
            id="tutor-question"
            rows={2}
            value={draft}
            maxLength={1500}
            disabled={!canChat || busy}
            placeholder="输入问题..."
            className="min-h-[56px] resize-none text-sm"
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
          />
          <Button type="submit" size="icon" aria-label="发送" disabled={!canChat || busy || !draft.trim()}>
            <Send className="size-4" />
          </Button>
        </div>
      </form>
    </aside>
  )
}
