import { AskExperiment, StudyButton, StudyLens } from '@/components/StudyGlass'
import { useMemo } from 'react'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ChartContainer } from '@/components/ui/chart'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { partialSum, probability, triangle, waveAt } from '../../../prototypes/V4.7-实验交互/src/experiment-runtime'
import { controlDefs, exampleLabs, type Series, type Wave } from '../../../prototypes/V4.7-实验交互/src/experiment-dsl'
import { sessionKey } from '@/lib/interaction-guidance'
import { ReadingPart, useReadingNumber, useReadingParameters } from '../ReadingMemory'
import { LabSlider } from './LabSlider'

type Example = typeof exampleLabs[number]
type Model = Series | Wave
type Params = Record<string, number>
type Inspect = Example['steps'][number]['inspect']
const format = (n: number, digits = 4) => String(+n.toFixed(digits))
const ink = 'light-dark(#126b62, #65d9c6)'
const violet = 'light-dark(#7058b5, #bda7ff)'
const chart = {
  sum: { label: '部分和', color: ink }, reference: { label: '周期延拓', color: violet },
  density: { label: '概率密度', color: ink }, psi: { label: '波函数', color: violet },
}

function SeriesPlot({ model, values, predict }: { model: Series; values: Params; predict: boolean }) {
  const { terms, halfPeriod: L } = values
  // 0.01 spacing includes every corner for all allowed quarter-unit L.
  const data = useMemo(() => Array.from({ length: 801 }, (_, i) => {
    const x = (i - 400) / 100
    return { x, reference: triangle(x, model, L), sum: partialSum(x, model, L, terms) }
  }), [model, L, terms])
  return <>
    <p className="text-sm"><span style={{ color: ink }}>实线 · 部分和</span>　<span style={{ color: violet }}>虚线 · 周期延拓</span></p>
    <ChartContainer config={chart} className="aspect-auto h-64 w-full" aria-label="三角波与 Fourier 部分和">
      <ComposedChart data={data} margin={{ left: 0, right: 14, top: 8 }}>
        <CartesianGrid vertical={false} />
        <XAxis type="number" dataKey="x" domain={[-4,4]} ticks={[-4,-2,0,2,4]} />
        <YAxis width={38} domain={[model.offset, model.offset + model.amplitude]} />
        <ReferenceLine x={0} stroke="currentColor" strokeOpacity={.24}/>
        <Line dataKey="sum" stroke="var(--color-sum)" dot={false} strokeWidth={2.5} isAnimationActive={false}/>
        <Line dataKey="reference" stroke="var(--color-reference)" dot={false} strokeWidth={2} strokeDasharray="5 4" isAnimationActive={false}/>
      </ComposedChart>
    </ChartContainer>
    <p className="text-sm font-medium tabular-nums" aria-live="polite">
      周期 {2 * L}　S(0) = {format(data[400].sum)}　尖角处误差 {format(data[400].sum - model.offset, 5)}
      {!predict && <>　最高谐波 {2 * terms - 1} 次</>}
    </p>
  </>
}

function WavePlot({ model, values, predict }: { model: Wave; values: Params; predict: boolean }) {
  const { width: a, mode: n, endpointPercent: p } = values
  const right = model.side === 'right'
  const b = p * a / 100
  const data = useMemo(() => Array.from({ length: 401 }, (_, i) => {
    const x = i * a / 400
    const { psi, density } = waveAt(x, a, n)
    return { x, psi, density, area: (right ? i >= p * 4 : i <= p * 4) ? density : null }
  }), [a, n, p, right])
  const mass = right ? 1 - probability(n, p) : probability(n, p)
  return <>
    {(['psi', 'density'] as const).map(field => <div key={field} className="space-y-1">
      <p className="text-sm">{field === 'psi' ? '波函数 ψ(x)' : '概率密度 |ψ(x)|²　阴影为所选区间'}</p>
      <ChartContainer config={chart} className="aspect-auto h-32 w-full" aria-label={chart[field].label}>
        <ComposedChart data={data} margin={{ left: 0, right: 16, top: 6 }}>
          <CartesianGrid vertical={false} />
          <XAxis type="number" dataKey="x" domain={[0, a]} ticks={[0, a/4, a/2, a*3/4, a]} />
          <YAxis width={32} domain={field === 'psi' ? [-1.5,1.5] : [0,2]} />
          <ReferenceLine y={0} stroke="currentColor" strokeOpacity={.4} />
          <ReferenceLine x={b} stroke="currentColor" strokeDasharray="4 4"/>
          {field === 'density' && <Area dataKey="area" stroke="none" fill="var(--color-density)" fillOpacity={.23} isAnimationActive={false}/>}
          <Line dataKey={field} stroke={'var(--color-' + field + ')'} strokeWidth={2.5} dot={false} isAnimationActive={false}/>
        </ComposedChart>
      </ChartContainer>
    </div>)}
    <p className="text-sm font-medium tabular-nums" aria-live="polite">b = {format(b)}　{right ? 'P(b ≤ x ≤ a)' : 'P(0 ≤ x ≤ b)'} = {predict ? '？' : format(mass * 100, 3) + '%'}</p>
  </>
}

function labels(model: Model): Record<string, string> {
  return model.kind === 'triangle-series'
    ? { terms: '非零余弦项数 N', halfPeriod: '半周期 L' }
    : { mode: '正弦阶数 n', width: '区间宽度 a', endpointPercent: (model.side === 'right' ? '左' : '右') + '边界 b/a (%)' }
}

function Activity({ lab, model, mode }: { lab: Example; model: Model; mode: number }) {
  const task = lab.tasks[mode - 1]
  const [step, select] = useReadingNumber('step', 0, 0, lab.steps.length - 1)
  const [first, mark] = useReadingNumber('first', -1, -1, (task?.options.length ?? 0) - 1)
  const [chosen, choose] = useReadingNumber('choice', -1, -1, (task?.options.length ?? 0) - 1)
  const [revealed, reveal] = useReadingNumber('reveal', 0, 0, 1)
  const option = task?.options[chosen]
  const correct = !!option && option.id === task.answer
  const resolved = correct || (Boolean(option) && Boolean(revealed))
  const guide = lab.steps[step]
  const defs = useMemo(() => controlDefs(model), [model])
  const { values, set, defaults } = useReadingParameters(defs)
  const changed = Object.keys(defs).some(key => values[key] !== defaults[key])
  function apply(inspect?: Inspect) {
    set({ ...defaults, ...Object.fromEntries((inspect ?? []).map(o => [o.name, o.value])) })
  }
  return <div className="grid min-w-0 items-start gap-5 @[55rem]/reader:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
    <Card className="min-w-0 gap-3 p-4 shadow-none sm:p-5">
      {model.kind === 'triangle-series'
        ? <SeriesPlot model={model} values={values} predict={!!task && !resolved} />
        : <WavePlot model={model} values={values} predict={!!task && !resolved} />}
      <div className="grid gap-x-6 gap-y-2 @[48rem]/reader:grid-cols-2">
        {Object.keys(defs).map(name => {
          const [min, max, step] = defs[name]
          const label = labels(model)[name]
          return <div key={name} className="min-w-0">
            <p className="flex justify-between gap-1 text-sm">{label}<b className="tabular-nums">{values[name]}</b></p>
            <LabSlider label={label} value={values[name]} min={min} max={max} step={step} onChange={value => set(prior => ({ ...prior, [name]: value }))} />
          </div>
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <AskExperiment describe={() => [
          '独立示例（不属于当前课件）', lab.title,
          task?.question ?? guide.heading, ...Object.keys(defs).map(name => labels(model)[name] + ' = ' + values[name]),
          ...(option ? ['我选了「' + option.label + '」'] : []),
        ].join('，')} />
        <StudyButton variant="outline" size="sm" className="self-start" disabled={!changed} onClick={() => apply()}>
          {task ? '恢复题设' : '恢复初始参数'}
        </StudyButton>
      </div>
    </Card>
    {!task ? <aside className="space-y-4">
      <p className="font-semibold">{lab.goal}</p>
      <nav className="flex flex-wrap gap-2" aria-label="示例推导">
        {lab.steps.map((s, i) => <StudyButton key={i} size="sm" variant={i === step ? 'default' : 'outline'}
          className="h-auto min-h-8 whitespace-normal py-1.5" aria-current={step === i ? 'step' : undefined}
          onClick={() => { select(i); apply(s.inspect) }}>{i + 1} · {s.heading}</StudyButton>)}
      </nav>
      <p className="text-base leading-8">{guide.body}</p>
      <StudyButton size="sm" variant="secondary" onClick={() => apply(guide.inspect)}>重现这一步</StudyButton>
    </aside> : <aside className="space-y-4">
      <p className="font-semibold leading-7">{task.question}</p>
      {changed && !resolved && <p className="text-sm text-muted-foreground" role="status">当前图像已改动。请恢复题设后作答。</p>}
      <div className="grid gap-2" role="group" aria-label="示例选项">
        {task.options.map((o, i) => <Button key={o.id} variant={chosen === i ? 'secondary' : 'outline'}
          disabled={resolved || changed} aria-pressed={chosen === i}
          className="h-auto justify-start whitespace-normal py-3 text-left disabled:opacity-80"
          onClick={() => { if (first < 0) mark(i); choose(i) }}>
          {String.fromCharCode(65+i)}　{o.label}
        </Button>)}
      </div>
      {first >= 0 && <p className="text-xs text-muted-foreground">首次选择 · {String.fromCharCode(65+first)}</p>}
      {option && <Card className="gap-3 p-4 text-sm leading-7 shadow-none" role="status">
        <strong>{resolved ? correct ? first === chosen ? '预测正确' : '订正正确' : '核对答案' : '再看一个线索'}</strong>
        {resolved ? task.explanation : option.hint}
        <div className="flex flex-wrap gap-2">
          {!resolved && option.inspect && <Button size="sm" variant="outline" onClick={() => apply(option.inspect)}>对照提示调参</Button>}
          <Button size="sm" variant="secondary" onClick={() => { choose(-1); reveal(0); apply() }}>再试一次</Button>
          {!resolved && <Button size="sm" variant="ghost" onClick={() => { apply(); reveal(1) }}>查看完整解析</Button>}
        </div>
      </Card>}
    </aside>}
  </div>
}

export default function ReferenceLab({ id }: { id: 'fourier' | 'wavefunction' }) {
  const lab = exampleLabs.find(sample => sample.id === id)!
  const fingerprint = useMemo(() => sessionKey('reference', JSON.stringify(lab))!, [lab])
  return <ReadingPart id={fingerprint}><Sample lab={lab} /></ReadingPart>
}

function Sample({ lab }: { lab: Example }) {
  const [mode, setMode] = useReadingNumber('mode', 0, 0, lab.tasks.length)
  const model = lab.models[lab.taskModels[mode - 1] ?? 0]
  if (!model || model.kind === 'binary') return <p role="status">示例参数待核。</p>
  return <section className="mx-auto max-w-6xl space-y-4" aria-label={lab.title + '独立示例'}>
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="secondary">独立示例 · 不计成绩</Badge>
      <span className="text-sm text-muted-foreground">取材《{lab.source.material}》第 {lab.source.pages.join('、')} 页 · 含拓展示例</span>
    </div>
    <Tabs value={String(mode)} onValueChange={val => setMode(Number(val))} className="min-w-0 gap-4">
      <TabsList className="terra-lesson-tabs" data-glass-host=""><StudyLens stationary tinted />{['观察与推导','原题预测','换例迁移'].map((label,i) =>
        <TabsTrigger key={label} value={String(i)}>{label}</TabsTrigger>)}</TabsList>
      <TabsContent value={String(mode)}>
        <ReadingPart id={'task-' + mode}>
          <Activity lab={lab} model={model} mode={mode} />
        </ReadingPart>
      </TabsContent>
    </Tabs>
  </section>
}
