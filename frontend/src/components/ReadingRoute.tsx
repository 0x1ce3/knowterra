import { Check, ChevronDown } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { KnowledgeNode, LessonPage } from '@/lib/api'
import { readingRole, type ReadingScreen } from '@/lib/reading-layout'
import { cn } from '@/lib/utils'
import { LessonText } from './LessonText'

function Crystal({ mastered }: { mastered: boolean }) {
  return <svg viewBox="0 0 64 72" aria-hidden="true" data-reader-crystal="" className={cn(
    'size-9 shrink-0 @3xl/reader:size-14', mastered ? 'text-emerald-600' : 'text-[var(--bookmark,#4f46e5)]',
  )}>
    <ellipse cx="32" cy="61" rx="19" ry="4" fill="currentColor" opacity=".1" />
    <path fill="currentColor" d="M32 3 51 23 47 44 32 61 15 44 12 23Z" />
    <path fill="#fff" opacity=".68" d="M32 3 21 25 12 23Z" />
    <path fill="#fff" opacity=".4" d="M32 3 40 25 21 25Z" />
    <path fill="#fff" opacity=".2" d="M32 3 51 23 40 25Z M21 25 32 61 15 44Z" />
    <path fill="#071849" opacity=".42" d="M51 23 47 44 32 61 40 25Z" />
    <path fill="#fff" opacity=".25" d="M21 25 40 25 32 61Z" />
    <path fill="none" stroke="#fff" opacity=".7" strokeWidth="1" d="m12 23 9 2 11 36 8-36 11-2m-30 2L32 3l8 22Z"/>
    <ellipse cx="32" cy="36" rx="30" ry="9" transform="rotate(-19 32 36)" stroke="currentColor" fill="none" opacity=".44" />
  </svg>
}

export function ReadingRoute({ pages, screens, node, goal, status, index, visited, onSelect, visible }: {
  pages: LessonPage[]; node: KnowledgeNode; goal?: string | null; status?: string
  screens: ReadingScreen[]
  index: number; visited: ReadonlySet<string>; onSelect: (index: number) => void; visible: boolean
}) {
  const track = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const list = track.current
    const button = active.current
    if (!visible || !list || !button) return
    const reveal = () => {
      const bounds = list.getBoundingClientRect()
      const step = button.getBoundingClientRect()
      list.scrollBy({
        left: Math.min(0, step.left - bounds.left) || Math.max(0, step.right - bounds.right),
        top: Math.min(0, step.top - bounds.top) || Math.max(0, step.bottom - bounds.bottom),
      })
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    reveal()
    return () => observer.disconnect()
  }, [index, pages.length, visible])

  return <nav aria-label="讲解目录"
    className="min-w-0 space-y-2 border-b @3xl/reader:space-y-4 bg-muted/60 px-3 py-3 @3xl/reader:sticky @3xl/reader:top-0 @3xl/reader:h-[100cqh] @3xl/reader:self-start @3xl/reader:overflow-y-auto @3xl/reader:overscroll-contain @3xl/reader:border-r @3xl/reader:border-b-0 @3xl/reader:p-5">
    <div className="flex items-center gap-2">
      <Crystal mastered={status === '已掌握'} />
      <div className="min-w-0 flex-1">
        <h2 className="text-base leading-snug font-semibold @3xl/reader:text-lg">{node.title}</h2>
        {status && <span className="text-xs text-muted-foreground">{status}</span>}
      </div>
    </div>
    {goal && <Collapsible>
      <CollapsibleTrigger asChild>
        <Button size="sm" variant="ghost" className="group w-full justify-between rounded-none border-y border-border px-1 text-muted-foreground">
          学习目标<ChevronDown className="group-data-[state=open]:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent><LessonText text={goal} className="pt-2 text-sm leading-6" /></CollapsibleContent>
    </Collapsible>}
    <div className="hidden items-center justify-between px-1 pt-1 text-xs font-semibold text-muted-foreground @3xl/reader:flex">
      学习路线<span className="font-mono tabular-nums">{index + 1} / {pages.length}</span>
    </div>
    <div ref={track} data-lesson-stepper className="flex gap-1 overflow-x-auto overscroll-x-contain p-1 @3xl/reader:max-h-[max(10rem,calc(100cqh-13rem))] @3xl/reader:flex-col @3xl/reader:overflow-y-auto">
      {pages.map((page, i) => {
        const { label: title, count, position } = screens[i]
        const role = readingRole(page)
        const part = count > 1 ? `，本环节第 ${position} 屏，共 ${count} 屏` : ''
        const current = index === i
        const seen = visited.has(page.id) && !current
        return <Button key={page.id} ref={current ? active : undefined} variant="ghost"
          aria-current={current ? 'page' : undefined} aria-label={`${i + 1}. ${title}，${role}${part}${seen ? '，已读' : ''}`}
          title={title} onClick={() => onSelect(i)}
          className={cn('h-auto min-h-9 max-w-52 justify-start gap-2 px-2 py-1.5 text-start text-sm @3xl/reader:min-h-11 @3xl/reader:max-w-none @3xl/reader:py-2 @3xl/reader:whitespace-normal',
            position > 1 && '@3xl/reader:ml-3',
            current ? 'bg-card font-semibold text-primary shadow-xs ring-1 ring-border hover:bg-card hover:text-primary' : 'text-muted-foreground')}>
          <span aria-hidden="true" className={cn('grid size-6 shrink-0 place-items-center rounded-full font-mono text-xs',
            current ? 'bg-primary text-primary-foreground' : seen ? 'bg-primary/10 text-primary' : 'border border-border')}>
            {seen ? <Check className="size-3.5" /> : String(i + 1).padStart(2, '0')}
          </span>
          <span className="min-w-0 truncate @3xl/reader:overflow-visible @3xl/reader:whitespace-normal @3xl/reader:wrap-anywhere">
            {role !== '必学' && <span className="mr-1.5 text-xs text-primary">{role}</span>}
            {title}
          </span>
        </Button>
      })}
    </div>
  </nav>
}
