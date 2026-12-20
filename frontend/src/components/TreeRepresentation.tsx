import { useReadingNumber, useReadingState } from '@/components/ReadingMemory'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export function TreeRepresentation({ root, children, challengeNode }: {
  root: string; children: Record<string, string[]>; challengeNode?: string | null
}) {
  const labels = Object.keys(children)
  const [selected, setSelected] = useReadingNumber('TreeRepresentation.selected', labels.indexOf(challengeNode ?? root), 0, labels.length - 1)
  const [guesses, setGuesses] = useReadingState<string[]>('TreeRepresentation.guesses', [])
  const [failed, setFailed] = useReadingState('TreeRepresentation.failed', false)
  const [revealed, setRevealed] = useReadingNumber('TreeRepresentation.revealed', challengeNode ? 0 : 1, 0, 1)
  const [pointers, setPointers] = useReadingNumber('TreeRepresentation.view', 0, 0, 1)
  const view = pointers ? 'pointers' : 'original'
  const node = labels[selected]
  const parent = labels.find(label => children[label].includes(node))
  const siblings = parent === undefined ? [] : children[parent]
  const nextSibling = siblings[siblings.indexOf(node) + 1]
  const firstChild = children[node][0]

  return (
    <div className="space-y-4 rounded-lg border p-4">
      {!revealed && challengeNode && (
        <div className="space-y-3">
          <p className="text-sm font-medium">按顺序选择 {challengeNode} 的直接孩子。</p>
          <div className="flex flex-wrap gap-2">
            {labels.filter(label => label !== challengeNode).map(label => (
              <Button key={label} variant={guesses.includes(label) ? 'secondary' : 'outline'} size="sm"
                aria-pressed={guesses.includes(label)} onClick={() => {
                  setFailed(false)
                  setGuesses(previous => previous.includes(label) ? previous.filter(value => value !== label) : [...previous, label])
                }}>{label}</Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground" aria-live="polite">你的顺序 {guesses.join(' → ') || '空'}</p>
          {failed && <p role="status" className="text-sm">先沿第一个孩子的指针进入下一层，再沿兄弟链读到空。</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => {
              const expected = children[challengeNode]
              if (expected.length === guesses.length && expected.every((child, index) => guesses[index] === child)) {
                setFailed(false)
                setRevealed(1)
              } else setFailed(true)
            }}>验证顺序</Button>
            <Button variant="outline" size="sm" onClick={() => setRevealed(1)}>看指针演示</Button>
          </div>
        </div>
      )}
      {Boolean(revealed) && <>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={node} onValueChange={label => setSelected(labels.indexOf(label))}>
            <SelectTrigger aria-label="选择树结点">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {labels.map(label => <SelectItem key={label} value={label}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
          {challengeNode && <Button variant="outline" size="sm" onClick={() => {
            setRevealed(0)
            setGuesses([])
            setFailed(false)
          }}>重新预测</Button>}
          <ToggleGroup type="single" value={view} variant="outline"
            onValueChange={value => { if (value === 'original' || value === 'pointers') setPointers(value === 'pointers' ? 1 : 0) }}>
            <ToggleGroupItem value="original">原树关系</ToggleGroupItem>
            <ToggleGroupItem value="pointers">儿子–兄弟指针</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div aria-live="polite" className="space-y-3 text-sm">
          {view === 'original' ? (
            <>
              <p>{node} 的父结点 <strong>{parent ?? '空'}</strong></p>
              <div className="flex flex-wrap items-center gap-2">
                <span>{node} 的直接孩子</span>
                {children[node].map(child => <Badge variant="outline" key={child}>{child}</Badge>)}
                {!firstChild && <Badge variant="secondary">空</Badge>}
              </div>
            </>
          ) : (
            <>
              <p>{node}.FirstChild（Left） <strong>{firstChild ?? '空'}</strong></p>
              <p>{node}.NextSibling（Right） <strong>{nextSibling ?? '空'}</strong></p>
              <div className="flex flex-wrap items-center gap-2">
                <span>从首个孩子沿兄弟指针</span>
                {children[node].map((child, index) => (
                  <span className="inline-flex items-center gap-2" key={child}>
                    {index > 0 && <ArrowRight className="size-3 text-muted-foreground" aria-hidden />}
                    <Badge variant="outline">{child}</Badge>
                  </span>
                ))}
                {firstChild && <ArrowRight className="size-3 text-muted-foreground" aria-hidden />}
                <Badge variant="secondary">空</Badge>
              </div>
            </>
          )}
        </div>
      </>}
    </div>
  )
}
