/// <reference types="vite/client" />
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Aperture,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Compass,
  Diamond,
  Focus,
  History,
  LockKeyhole,
  LockKeyholeOpen,
  Minus,
  ScanLine,
  Orbit,
  Pause,
  Plus,
  Shuffle,
  Telescope,
  Wind,
  LibraryBig,
  Castle,
  Trees,
  DoorOpen,
  Landmark,
  TowerControl,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import {
  initial,
  landmarks,
  slots,
  climates,
  bridge,
  grounds,
  unlocked,
  loadRecipe,
  shapes,
  shuffle,
  storageKey,
  type Mode,
  type Recipe,
  type ShapeId,
} from './recipe'
import { coasts } from './coasts'
import { families, states, trace, type Crystal } from './gems'
import { wonders, type Wonder } from '../lib/island-plan'
import { startStudio } from './studio'
import '../styles.css'

const emblems = {
  D01: Wind,
  D02: Telescope,
  D03: LibraryBig,
  D04: Landmark,
  D05: TowerControl,
  D06: Trees,
  D07: DoorOpen,
  D08: Castle,
}
function Emblem({ id }: { id: Recipe['landmark'] }) {
  const Icon = emblems[id]
  return <Icon className={iconClass} />
}
const modes: Record<Mode, string> = {
  group: '群岛',
  climates: '生态',
  world: '组合',
  shape: '地形',
  landmark: '地标',
  crystal: '星晶',
}
const iconClass = 'size-8 stroke-[1.25]'
function Outline({ id }: { id: ShapeId }) {
  const d = coasts[id].islands
    .flatMap((island) =>
      island.rings.map(
        (ring) =>
          ring
            .map(([x, z], i) => (i ? 'L' : 'M') + (24 + x * 4.8).toFixed(1) + ' ' + (16 + z * 4.3).toFixed(1))
            .join('') + 'Z',
      ),
    )
    .join('')
  return (
    <svg className="size-8 !w-11" viewBox="0 0 48 38" fill="none" aria-hidden="true">
      <path d={d} stroke="currentColor" transform="translate(0 4)" opacity=".5" />
      <path
        d={d}
        stroke="currentColor"
        fill="currentColor"
        fillRule="evenodd"
        fillOpacity=".12"
        strokeWidth="1.5"
      />
    </svg>
  )
}

function Dial() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 800 800"
      className="pointer-events-none absolute top-1/2 left-1/2 h-[93%] w-[93%] -translate-1/2 text-[#afdad0]"
      fill="none"
      stroke="currentColor"
    >
      <circle cx="400" cy="400" r="374" opacity=".16" />
      <circle cx="400" cy="400" r="355" opacity=".085" />
      <circle cx="400" cy="400" r="315" opacity=".13" strokeDasharray="2 10" />
      {Array.from({ length: 144 }, (_, i) => (
        <path
          key={i}
          d={i % 6 ? 'M400 27v5' : 'M400 22v18'}
          opacity={i % 6 ? 0.22 : 0.48}
          transform={`rotate(${i * 2.5} 400 400)`}
        />
      ))}
      {[0, 90, 180, 270].map((a) => (
        <path
          key={a}
          d="M400 17l4 9 -4 9 -4 -9Z"
          fill="#f1cb8a"
          stroke="none"
          transform={`rotate(${a} 400 400)`}
        />
      ))}
    </svg>
  )
}

const sample = {
  type: 'binary-traversal',
  title: '输出顺序',
  root: 'A',
  children: { A: ['B', 'C'], B: ['D', null], C: [null, null], D: [null, null] },
} as const
const samples = ['orders', 'queue'].map((mode) =>
  trace({
    ...sample,
    children: structuredClone({ ...sample.children }) as unknown as Record<
      string,
      [string | null, string | null]
    >,
    mode: mode as 'orders' | 'queue',
  }),
)
function Lab() {
  const [gem, setGem] = useState<Crystal>({ id: 'K01', status: 'explored' })
  const [queue, setQueue] = useState(false)
  const steps = samples[Number(queue)]
  const step = gem.step ?? 0

  const host = useRef<HTMLDivElement>(null)
  const studio = useRef<ReturnType<typeof startStudio> | null>(null)
  const [saved, setSaved] = useState(loadRecipe)
  const [recipe, setRecipe] = useState(saved ?? initial)
  const sample = new URLSearchParams(location.search).get('wonder')
  const [wonder, chooseWonder] = useState<Wonder | undefined>(
    sample && Object.hasOwn(wonders,sample) ? sample as Wonder : undefined)
  const [mode, setMode] = useState<Mode>(wonder ? 'landmark' : 'climates')
  const [locked, lock] = useState(unlocked)
  const [spinning, spin] = useState(false)
  const [notice, notify] = useState('')
  const [error, setError] = useState(false)
  const [sculpted, setSculpted] = useState(true)
  const [phase, setPhase] = useState<'loading' | 'error' | 'ready'>('loading')
  useEffect(() => {
    if (!host.current) return
    try {
      studio.current = startStudio(host.current)
    } catch {
      setError(true)
    }
    return () => {
      studio.current?.dispose()
      studio.current = null
    }
  }, [])
  useEffect(() => {
    let alive = true
    setPhase('loading')
    studio.current?.show(recipe, mode, sculpted, gem, wonder).then(
      () => {
        if (alive) setPhase('ready')
      },
      (err) => {
        if (alive) {
          console.error(err)
          setPhase('error')
        }
      },
    )
    return () => {
      alive = false
    }
  }, [recipe, mode, sculpted, gem, wonder])
  useEffect(() => {
    studio.current?.spin(spinning)
  }, [spinning])
  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(recipe))
      setSaved(recipe)
      notify('组合已保存到此浏览器')
    } catch {
      notify('当前浏览器无法保存')
    }
  }
  function change(r: Recipe, next: Mode) {
    if (r.landmark > 'D02' || r.flora !== 'E01' || r.ground !== 'C01' || r.wall !== 'B01') setSculpted(true)
    if (r.air !== recipe.air || r.feature !== recipe.feature) setSculpted(true)
    chooseWonder(undefined)
    setRecipe(r)
    setMode(next)
    notify('')
  }
  function toolbar(label: string, action: () => void, icon: ReactNode, pressed?: boolean) {
    return (
      <Button
        size="icon"
        variant="ghost"
        title={label}
        aria-label={label}
        aria-pressed={pressed}
        className="size-8 hover:bg-white/10 hover:text-white aria-pressed:text-[#8ddbc4] sm:size-9"
        onClick={action}
      >
        {icon}
      </Button>
    )
  }
  function slot(key: keyof Recipe, title: string) {
    const fixed = locked[key]
    const list = slots[key]
    return (
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-sm font-medium">{title}</span>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-1 text-xs text-[#97b4b8] hover:bg-white/5 hover:text-white aria-pressed:text-[#ecc685]"
            aria-pressed={fixed}
            aria-label={'锁定' + title}
            onClick={() => lock({ ...locked, [key]: !fixed })}
          >
            {fixed ? <LockKeyhole /> : <LockKeyholeOpen />}
            {fixed ? '已锁定' : '锁定'}
          </Button>
        </div>
        <div className={'grid grid-cols-4 gap-1'}>
          {Object.entries(list).map(([id, name]) => (
            <Button
              variant="ghost"
              key={id}
              aria-pressed={recipe[key] === id}
              disabled={
                (fixed && recipe[key] !== id) ||
                (key === 'feature' && bridge(id) && locked.shape && recipe.shape !== 'A02') ||
                (key === 'shape' && locked.feature && bridge(recipe.feature) && id !== 'A02')
              }
              onClick={() =>
                change(
                  {
                    ...recipe,
                    ...(key === 'feature' && bridge(id) ? { shape: 'A02' } : {}),
                    ...(key === 'shape' && id !== 'A02' && bridge(recipe.feature) ? { feature: 'F04' } : {}),
                    ...(key === 'ground'
                      ? {
                          ...(locked.wall ? {} : { wall: climates[id as Recipe['ground']][0] }),
                          ...(locked.flora ? {} : { flora: climates[id as Recipe['ground']][1] }),
                        }
                      : {}),
                    [key]: id,
                  },
                  (mode === 'climates' && key !== 'landmark' && key !== 'feature' && key !== 'air') ||
                    mode === 'group' ||
                    mode === key ||
                    (key !== 'shape' &&
                      key !== 'landmark' &&
                      key !== 'feature' &&
                      key !== 'air' &&
                      mode === 'shape')
                    ? mode
                    : 'world',
                )
              }
              className={
                (key !== 'shape' && key !== 'landmark' ? 'h-9 ' : 'h-[68px] ') +
                'relative flex-col gap-1 rounded-lg border border-white/10 bg-white/[.025] px-1 text-xs font-normal text-[#b1c6cd] hover:bg-white/5 hover:text-white aria-pressed:border-[#83d5bd] aria-pressed:bg-[#244841] aria-pressed:text-[#b4f3db]'
              }
            >
              {key === 'shape' ? (
                <Outline id={id as ShapeId} />
              ) : key !== 'landmark' ? null : (
                <Emblem id={id as Recipe['landmark']} />
              )}
              {name}
              {recipe[key] === id && <Check className="absolute top-1.5 right-1.5 size-3" />}
            </Button>
          ))}
        </div>
      </div>
    )
  }
  const title = wonder ? wonders[wonder] :
    mode === 'climates'
      ? shapes[recipe.shape] + ' · ' + grounds[recipe.ground]
      : mode === 'crystal'
        ? families[gem.id] + ' · ' + states[gem.status]
        : mode === 'shape'
          ? shapes[recipe.shape]
          : mode === 'landmark'
            ? landmarks[recipe.landmark]
            : shapes[recipe.shape] + ' · ' + landmarks[recipe.landmark]
  const code = wonder ? wonder.toUpperCase() :
    mode === 'climates'
      ? '四境对照　/　左上主洲'
      : mode === 'crystal'
        ? gem.id
        : mode === 'shape'
          ? recipe.shape
          : mode === 'landmark'
            ? recipe.landmark
            : recipe.shape + ' / ' + recipe.landmark
  return (
    <main className="dark min-h-dvh bg-[#0c1922] font-sans text-[#ecf3f2]">
      <header className="flex h-16 items-center justify-between border-b border-white/10 px-4 sm:px-7">
        <div className="flex items-center gap-3">
          <Compass className="size-7 stroke-[1.25] text-[#edca94]" />
          <strong className="text-lg tracking-widest">知洲</strong>
          <Separator orientation="vertical" className="mx-1 !h-4 bg-white/20" />
          <h1 className="text-sm tracking-wider text-[#c6d8dd]">三维资产预览台</h1>
        </div>
        <span className="font-mono text-[11px] tracking-[.18em] text-[#95b5bb]">
          <span className="hidden sm:inline">ASSET LAB　 /　 </span>UI-4.6
        </span>
      </header>
      <div className="grid min-h-[calc(100dvh-4rem)] lg:grid-cols-[minmax(0,1fr)_346px]">
        <section
          className="relative isolate min-h-[470px] lg:sticky lg:top-0 lg:h-[calc(100dvh-4rem)] overflow-hidden max-lg:h-[64dvh]"
          style={{
            background:
              'radial-gradient(ellipse at 45% 43%, #366067 0%, #1c3c49 40%, #102533 73%, #091723 100%)',
          }}
        >
          <Dial />
          <div ref={host} data-phase={phase} className="absolute inset-x-0 inset-y-12 sm:inset-y-6" />
          <div
            className="absolute top-4 right-3 flex gap-1 rounded-lg border border-white/10 bg-[#0c202b] p-1 sm:top-7 sm:right-7"
            role="group"
            aria-label="模型版本"
          >
            {(['原版', 'Blender'] as const).map((name, i) => (
              <Button
                key={name}
                size="xs"
                variant="ghost"
                className="text-[#b2cdd1] hover:bg-white/10 aria-pressed:bg-[#305153] aria-pressed:text-[#bbf4dc]"
                disabled={
                  i === 0 &&
                  (mode === 'crystal' ||
                    mode === 'climates' ||
                    recipe.landmark > 'D02' ||
                    recipe.ground !== 'C01' ||
                    recipe.flora !== 'E01' ||
                    recipe.wall !== 'B01')
                }
                onClick={() => { if (i === 0) chooseWonder(undefined); setSculpted(i === 1) }}
                aria-pressed={sculpted === (i === 1)}
              >
                {name}
              </Button>
            ))}
          </div>
          {!error && phase !== 'ready' && (
            <p
              role="status"
              className="absolute top-1/2 left-1/2 -translate-1/2 rounded-md bg-[#0c202b]/95 p-3 text-sm"
            >
              {phase === 'loading' ? '载入模型…' : '模型加载失败，可切换至原版重试'}
            </p>
          )}
          <div className="pointer-events-none absolute top-5 left-5 sm:top-8 sm:left-9">
            <p className="font-mono text-xs tracking-[.18em] text-[#f2cd93]">
              {mode === 'group' ? '群岛　/　主洲 ' + code : code}
            </p>
            <h2 className="mt-1 text-sm min-[420px]:text-lg font-medium tracking-wider sm:text-2xl">
              {title}
            </h2>
            {mode === 'group' && <p className="mt-2 text-xs text-[#a9c8cb]">点岛屿拉近 · 点空白处返回全景</p>}
          </div>
          {error && (
            <p role="alert" className="absolute top-1/2 w-full text-center">
              无法启动 WebGL，请检查硬件加速。
            </p>
          )}
          <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-white/15 bg-[#091923]/90 p-1 text-[#c9deda] sm:bottom-7 sm:gap-1">
            {toolbar('向左旋转', () => studio.current?.turn(-0.4), <ArrowLeft />)}
            {toolbar(
              spinning ? '暂停旋转' : '自动旋转',
              () => spin(!spinning),
              spinning ? <Pause /> : <Orbit />,
              spinning,
            )}
            {toolbar('向右旋转', () => studio.current?.turn(0.4), <ArrowRight />)}
            <Separator orientation="vertical" className="mx-1 !h-4 bg-white/15" />
            <Button
              size="sm"
              variant="ghost"
              aria-label="仰视底部"
              title="仰视底部"
              className="h-8 gap-1 px-1.5 text-xs text-[#bbe4d9] hover:bg-white/10 hover:text-white"
              onClick={() => {
                spin(false)
                studio.current?.underside()
              }}
            >
              <ScanLine />
              底部
            </Button>
            {toolbar('缩小', () => studio.current?.zoom(0.8), <Minus />)}
            {toolbar('放大', () => studio.current?.zoom(1.25), <Plus />)}
            {toolbar(
              '复位',
              () => {
                spin(false)
                studio.current?.reset()
              },
              <Focus />,
            )}
          </div>
        </section>
        <Card className="gap-3 rounded-none border-0 border-t border-white/10 bg-[#10202b] p-5 text-[#e2eeef] sm:px-6 lg:border-t-0 lg:border-l lg:py-7">
          <div className="flex items-center gap-2">
            <Aperture className="size-5 text-[#eac78c]" />
            <h2 className="font-medium tracking-wide">资产组合</h2>
          </div>
          <div className="grid grid-cols-6 rounded-lg bg-[#091720] p-1" role="group" aria-label="查看模式">
            {(Object.keys(modes) as Mode[]).map((k) => (
              <Button
                key={k}
                size="sm"
                variant="ghost"
                aria-pressed={mode === k}
                className="px-1 text-xs text-[#99b2bc] hover:bg-white/5 aria-pressed:bg-[#294454] aria-pressed:text-white"
                onClick={() => {
                  if (k === 'climates' || k === 'crystal') setSculpted(true)
                  chooseWonder(undefined)
                  setMode(k)
                }}
              >
                {modes[k]}
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(wonders) as Wonder[]).map(id =>
              <Button key={id} size="sm" variant={id===wonder?'secondary':'ghost'}
                onClick={() => { setSculpted(true); setMode('landmark'); chooseWonder(id) }}>{wonders[id]}</Button>)}
          </div>
          {mode === 'crystal' ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(families).map(([id, name]) => (
                  <Button
                    key={id}
                    variant={gem.id === id ? 'secondary' : 'ghost'}
                    onClick={() => setGem({ id: id as Crystal['id'], status: gem.status })}
                  >
                    <Diamond />
                    {name}
                  </Button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(states).map(([status, name]) => (
                  <Button
                    key={status}
                    variant={gem.status === status ? 'secondary' : 'ghost'}
                    onClick={() => setGem({ ...gem, status: status as Crystal['status'] })}
                  >
                    {name}
                  </Button>
                ))}
              </div>
              {gem.id === 'K03' && (
                <>
                  <Separator />
                  <pre className="mx-auto text-lg">{'    A\n   / \\\n  B   C\n /\nD'}</pre>
                  <div className="grid grid-cols-2 gap-2">
                    {['先序', '层序'].map((label, i) => (
                      <Button
                        key={label}
                        variant={queue === Boolean(i) ? 'secondary' : 'ghost'}
                        onClick={() => {
                          setQueue(Boolean(i))
                          setGem({ ...gem, step: 0 })
                        }}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <p aria-live="polite">{step ? steps[step - 1].action : '从根结点 A 开始'}</p>
                  <div>已输出　{steps[step - 1]?.output.join(' → ') ?? '—'}</div>
                  <Button
                    onClick={() =>
                      setGem({ ...gem, step: (step + 1) % (steps.length + 1), total: steps.length })
                    }
                  >
                    {step === steps.length ? '重置推演' : '下一次输出'}
                  </Button>
                </>
              )}
            </>
          ) : (
            <>
              {slot('shape', '大陆轮廓')}
              {slot('ground', '地表 · 联动未锁定的岩壁与植被')}
              {slot('flora', '植被')}
              {slot('wall', '下层岩壁')}
              {slot('landmark', '核心建筑')}
              {slot('feature', '景观 · 桥梁需双生岛')}
              {slot('air', '环境')}
              <Separator className="bg-white/10" />
              <div className="grid gap-3">
                <Button
                  disabled={Object.values(locked).every(Boolean)}
                  className="h-10 bg-[#a4e2cb] text-[#102d2d] hover:bg-[#bfefd9]"
                  onClick={() =>
                    change(shuffle(recipe, locked), mode === 'group' || mode === 'climates' ? mode : 'world')
                  }
                >
                  <Shuffle />
                  随机组合
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={save}>
                    <Bookmark />
                    保存组合
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!saved}
                    onClick={() => {
                      if (saved) {
                        change(saved, mode === 'group' || mode === 'climates' ? mode : 'world')
                        lock(unlocked)
                        notify('已恢复组合并解除锁定')
                      }
                    }}
                  >
                    <History />
                    恢复组合
                  </Button>
                </div>
                <span className="min-h-5 text-center text-xs text-[#a7bec7]" role="status">
                  {notice || (saved ? '已存　' + saved.shape + ' / ' + saved.landmark : '')}
                </span>
              </div>
            </>
          )}
        </Card>
      </div>
    </main>
  )
}

if (import.meta.env.DEV) createRoot(document.getElementById('root')!).render(<Lab />)
