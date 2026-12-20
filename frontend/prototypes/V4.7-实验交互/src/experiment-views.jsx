import React, {useMemo} from 'react'
import {Slider} from '@/components/ui/slider'
import {getGlassRuntime} from './components/liquid-glass/controls/glass/runtime'
import {ArrowLeft,ArrowRight} from 'lucide-react'
import {GlassButton} from './components/liquid-glass/glass-button'
import {GlassTabs} from './components/liquid-glass/glass-tabs'
import {RangeSlider} from './components/liquid-glass/controls/RangeSlider'
import {inspectEvidence,observeRange} from '@/lib/interaction'
import {controlDefs} from './experiment-dsl'
import {orders,traceTree,triangle,partialSum,waveAt,probability,readingScale} from './experiment-runtime'

const fmt=(v,decimals=3)=>String(+v.toFixed(decimals))
const modeOptions=orders.map((label,i)=>({label,value:String(i)}))

// Each optical control owns a canvas. Invalidate only the one whose
// value changed. Keep the other springs, layout and GPU state untouched.
function Dial({model,values,change,dark,name,label}) {
  return <BoundDial model={model} value={values[name]} change={change} dark={dark} name={name} label={label}/>
}
const BoundDial=React.memo(function BoundDial({model,value,change,dark,name,label}) {
  const [min,max,step]=controlDefs(model)[name]
  const [fallback,setFallback]=React.useState(false)
  React.useEffect(()=>{
    let alive=true
    getGlassRuntime().catch(()=>{if(alive)setFallback(true)})
    return ()=>{alive=false}
  },[])
  if(fallback)return <div className="lab-dial plain" data-control={name}>
    <div>{label}　{value}</div>
    <Slider aria-label={label} min={min} max={max} step={step} value={[value]}
      onValueChange={([v])=>change({[name]:v})}/>
  </div>
  return <div className="lab-dial" data-control={name}>
    <RangeSlider size="md" theme={dark?'dark':'light'} name={name} label={label}
      color={dark?'#79dcd0':'#137a72'} min={min} max={max} step={step}
      value={value} onChange={value=>change({[name]:value})}/>
  </div>
})

function TreeView({model,values,change}) {
  const {cursor,order}=values
  const {points,events,byId}=useMemo(()=>traceTree(model,order),[model,order])
  const event=events[cursor], written=new Set(event.output)
  const widest=Math.max(...points.map(p=>Array.from(p.label).length))
  const spacing=Math.max(55,widest*16+28)
  const width=Math.max(530,points.length*spacing+20), height=Math.max(...points.map(p=>p.depth))*72+78
  const coordinates = new Map(points.map(p=>[p.id,{
    x:width/2+(p.index-(points.length-1)/2)*spacing,y:p.depth*72+39
  }]))
  const active = new Set([event.id])
  for(let p=points.find(v=>v.id===event.id);p?.parent;p=points.find(v=>v.id===p.parent))active.add(p.parent)
  const box=React.useRef()
  React.useLayoutEffect(()=>{
    const target=box.current.querySelector('[data-current]')
    const bounds=box.current.getBoundingClientRect(), mark=target?.getBoundingClientRect()
    if(!mark)return
    if(mark.left<bounds.left||mark.right>bounds.right)box.current.scrollLeft+=mark.left-bounds.left-(bounds.width-mark.width)/2
    if(mark.top<bounds.top||mark.bottom>bounds.bottom)box.current.scrollTop+=mark.top-bounds.top-(bounds.height-mark.height)/2
  },[event])
  const sequence=event.output.map(id=>byId.get(id).label).join('  ')
  return <>
    <div className="lab-legend">
      <GlassTabs aria-label="遍历顺序" className="filters" options={modeOptions} value={String(order)}
        onValueChange={v=>change({order:Number(v)})}/>
      <span className="lab-key amber">当前位置</span><span className="lab-key solid">已输出</span>
    </div>
    <div className="lab-tree-wrap" ref={box}>
      <svg role="img" className="lab-tree" viewBox={'0 0 '+width+' '+height} style={{minWidth:width*.58,minHeight:height*.58}}
        aria-label={orders[order]+'遍历，'+event.text+' 已输出 '+sequence}>
        {points.filter(p=>p.parent).map(p=>{
          const a=coordinates.get(p.parent),b=coordinates.get(p.id)
          return <path key={p.id} d={'M'+a.x+','+a.y+' L'+b.x+','+b.y} className={active.has(p.id)?'active-branch':'branch'}/>
        })}
        {points.map(p=>{
          const {x,y}=coordinates.get(p.id)
          const w=Math.max(42,Array.from(p.label).length*16+16)
          return <g key={p.id} transform={'translate('+x+' '+y+')'} data-written={written.has(p.id)} data-current={event.id===p.id||undefined}>
            {event.id===p.id&&<rect x={-w/2-5} y="-26" width={w+10} height="52" rx="26" className="lab-pointer"/>}
            <rect x={-w/2} y="-21" width={w} height="42" rx="21" className="lab-node"/>
            <text y="6" textAnchor="middle">{p.label}</text>
          </g>
        })}
      </svg>
    </div>
    <div className="lab-output"><span>输出序列</span><strong>{sequence||'尚未写入'}</strong></div>
    <div className="lab-step" aria-live="polite">{event.text}</div>
    <div className="lab-trace">
      <GlassButton material="tinted" disabled={!cursor} onClick={()=>change({cursor:cursor-1})} icon={<ArrowLeft/>} iconPosition="start">上一步</GlassButton>
      <span>{cursor+1} / {events.length}</span>
      <GlassButton className="primary" material="clear" tint={.97} onClick={()=>change({cursor:(cursor+1)%events.length})} icon={<ArrowRight/>}>{cursor===events.length-1?'重走':'下一步'}</GlassButton>
    </div>
  </>
}

const xs=t=>48+504*t
const pathOf=(count,fn)=>Array.from({length:count+1},(_,i)=>{
  const [x,y]=fn(i/count)
  return (i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2)
}).join('')
function Grid({ticks,rows,top=26,bottom=242}){
  return <g className="lab-grid">
    {ticks.map(([r,t])=><g key={r}><line x1={xs(r)} x2={xs(r)} y1={top} y2={bottom}/>
      <text x={xs(r)} y={bottom+22} textAnchor="middle">{t}</text></g>)}
    {rows.map(([y,t])=><g key={y}><line x1="48" x2="552" y1={y} y2={y}/>
      <text x="39" y={y+5} textAnchor="end">{t}</text></g>)}
  </g>
}
function SeriesView(props){
  const {model,values}=props, {terms,halfPeriod:L}=values
  const {offset,amplitude}=model
  const sum=x=>partialSum(x,model,L,terms)
  const y=v=>222-(v-offset)/amplitude*172
  // The same 16 partial sums are often revisited during a single drag.
  // A new period discards the old table rather than growing a global cache.
  const curves=useMemo(()=>{
    const paths=new Map()
    return count=>{
      if(!paths.has(count)){
        paths.set(count,pathOf(800,t=>[xs(t),222-172*(partialSum(t*8-4,model,L,count)-model.offset)/model.amplitude]))
      }
      return paths.get(count)
    }
  },[model,L])
  const curve=curves(terms)
  const knots=[-4,...Array.from({length:9},(_,i)=>(i-4)*L).filter(x=>Math.abs(x)<4),4]
  const reference=knots.map((x,i)=>(i?'L':'M')+xs((x+4)/8)+' '+y(triangle(x,model,L))).join('')
  const center=sum(0)
  return <>
    <div className="lab-legend">
      <span className="lab-key solid">前 {terms} 个非零余弦项与常数之和</span>
      <span className="lab-key dashed">周期延拓</span>
    </div>
    <svg className="lab-plot" viewBox="0 0 586 276" role="img" aria-label={'周期 '+2*L+'，部分和在零点的值 '+fmt(center,4)}>
      <Grid ticks={[-4,-2,0,2,4].map(x=>[(x+4)/8,x])} rows={[0,.25,.5,.75,1].map(k=>[y(offset+k*amplitude),fmt(offset+k*amplitude,4)])}/>
      <text x="47" y="18">f(x)</text><text x="569" y="264">x</text>
      <path className="lab-line" d={curve}/>
      <path className="lab-reference" d={reference}/>
      <circle cx="300" cy={y(center)} r="5.5" className="lab-sample"/>
    </svg>
    <div className="lab-readouts">
      <span>周期 2L<b>{L*2}</b></span><span>最高谐波<b>{terms*2-1} 次</b></span>
      <span>部分和 S(0)<b>{fmt(center,4)}</b></span>
    </div>
    <div className="lab-knobs"><Dial {...props} name="terms" label="非零余弦项数 N"/>
      <Dial {...props} name="halfPeriod" label="半周期 L"/></div>
    <div className="lab-step">x = 0 处的原函数值为 {offset}，当前部分和高出 {fmt(center-offset,5)}。{L===model.halfPeriod?'试着增加非零项。':'横轴固定，留意峰与峰的距离。'}</div>
  </>
}

function WaveView(props) {
  const {width:a,mode:n,endpointPercent:p}=props.values
  const b=a*p/100, k=Math.sqrt(2/a)
  const right=props.model.side==='right', edge=right?'左边界':'右边界'
  const probabilityInWindow=right?1-probability(n,p):probability(n,p)
  // The two panes have independent zero lines and labelled units.
  // Keep vertical scales fixed when width changes, both covering a=1.
  const y1=v=>80-39*v, y2=v=>256-51*v
  const curves=useMemo(()=>({
    psi:pathOf(360,t=>[xs(t),y1(waveAt(t*a,a,n).psi)]),
    rho:pathOf(360,t=>[xs(t),y2(waveAt(t*a,a,n).density)])
  }),[a,n])
  const start=right?p/100:0, end=right?1:p/100
  const shade=pathOf(220,t=>{
    const r=start+(end-start)*t
    return [xs(r),y2(waveAt(r*a,a,n).density)]
  })+' L'+xs(end)+' 256 L'+xs(start)+' 256Z'
  return <>
    <div className="lab-legend"><span className="lab-key violet">波函数 ψ(x)</span>
      <span className="lab-key solid">密度 |ψ(x)|²</span><span className="lab-key filled">区间概率</span></div>
    <svg className="lab-plot" viewBox="0 0 586 290" role="img" aria-label={edge+' '+fmt(b)+(props.predict?'，估计阴影面积':'，区间概率 '+fmt(probabilityInWindow,5))}>
      <Grid ticks={[0,.25,.5,.75,1].map(t=>[t,fmt(a*t,4)])} rows={[[y1(1),1],[80,0],[y1(-1),'−1'],[y2(2),2],[y2(1),1],[256,0]]} top={18} bottom={256}/>
      <path className="lab-axis" d="M48 80H552 M48 256H552"/>
      <text x="12" y="24">ψ</text><text x="5" y="146">|ψ|²</text><text x="568" y="278">x</text>
      <path className="lab-shading" d={shade}/>
      <path className="lab-line wave" d={curves.psi}/><path className="lab-line" d={curves.rho}/>
      <path className="lab-reference" d={'M'+xs(p/100)+' 15V256'}/>
      <circle cx={xs(p/100)} cy={y2(waveAt(b,a,n).density)} r="5" className="lab-sample"/>
    </svg>
    <div className="lab-readouts">
      <span>归一化系数 A<b>{fmt(k,4)}</b></span>
      <span>{edge} b<b>{fmt(b,4)}</b></span>
      <span>概率 {right?'P(b ≤ x ≤ a)':'P(0 ≤ x ≤ b)'}<b>{props.predict?'先预测':fmt(probabilityInWindow*100,3)+'%'}</b></span>
    </div>
    <div className="lab-knobs"><Dial {...props} name="endpointPercent" label={edge+' b/a (%)'}/>
      <Dial {...props} name="mode" label="正弦阶数 n"/>
      <Dial {...props} name="width" label="区间宽度 a"/></div>
    <div className="lab-step">{right?'从 b 积到 a':n===1?'正弦态':'拓展'}　ψ(x) = √(2/a) sin({n===1?'':n}πx/a)　·　上图取实振幅，积分看下图阴影。</div>
  </>
}

const ReadingPlot=React.memo(function ReadingPlot({values,scale}){
  const {points,min,max}=scale
  const last=points.length-1
  const size=Math.max(1.4,Math.min(5,165/last))
  // Cache one path for every discrete sample, without implying interpolation.
  const dots=points.map((v,i)=>'M'+xs(i/last).toFixed(2)+' '+(144-v*116).toFixed(2)+'h.01').join('')
  const label=(s,fallback)=>s.length<9?s:fallback
  return <>
    <g className="lab-grid">
      <line x1="48" y1="28" x2="552" y2="28"/>
      <line x1="48" y1="144" x2="552" y2="144"/>
      <text x="48" y="18">{label(max,'最高')}</text>
      <text x="48" y="167">{label(min,'最低')}</text>
      <text x="48" y="195">{label(values[0][0],'起点')}</text>
      <text x="552" y="195" textAnchor="end">{label(values[last][0],'终点')}</text>
    </g>
    <path d={dots} className="lab-dots" strokeWidth={size*2}/>
  </>
})

function ReadingView(props){
  const {model,values:{index},answer,block}=props
  const result=observeRange(model,index)
  const scale=useMemo(()=>readingScale(model.values),[model.values])
  const {points,min,max}=scale
  const x=xs(index/(points.length-1)),y=144-points[index]*116
  const solved=answer?.last===block.checkpoint.correct_id
  const unit=model.output_unit
  return <>
    <div className="lab-legend"><span className="lab-key solid">{model.output_label}　{min} 至 {max} {unit}</span>
      <span className="lab-key amber">{model.input_label}　{result.current}</span></div>
    <svg className="lab-plot" viewBox="0 0 600 204" role="img"
      aria-label={model.input_label+' '+result.current+'，'+model.output_label+' '+model.values[index][1]+' '+unit}>
      <ReadingPlot values={model.values} scale={scale}/>
      <path className="lab-reference" d={'M'+x+' 28V148'}/>
      <circle cx={x} cy={y} r="7" className="lab-sample"/>
      <text x="300" y="195" textAnchor="middle">{model.input_label.length<=10?model.input_label:'输入'}{model.input_unit.length<=6?' '+model.input_unit:''}</text>
    </svg>
    <div className="lab-readouts">
      <span>{model.input_label}<b>{result.current}</b></span>
      <span>{model.output_label}<b>{model.values[index][1]} {unit}</b></span>
    </div>
    <div className="lab-knobs"><Dial {...props} name="index" label="读数序号（从 0 开始）"/></div>
    <div className="lab-step">{result.total}
      {result.steps.map(s=><div key={s.label}>{s.label}　{s.calculation}</div>)}
      {solved?result.observation:result.steps.length===2?'比较这两个差，注意正负号和单位。':'移动到相邻的刻度，比较前后两次读数。'}
    </div>
    {block.sources.map(source=><div className="lab-evidence" key={source.id}>
      <b>原始材料 · 第 {source.page} 页</b><p>{source.quote}</p>
    </div>)}
  </>
}

function EvidenceView({block,answer}) {
  const current=inspectEvidence(block,answer?.last,!!answer&&(
    block.activity.kind==='compare'||answer.last===block.checkpoint.correct_id))
  return <>
    {block.sources.map((s,i)=>{
      const cue=s.id===answer?.last?current?.quote:null
      const at=cue?s.quote.indexOf(cue):-1
      return <div key={s.id} className="lab-evidence">
        <b>{block.activity.kind==='compare'?(i?'材料乙':'材料甲'):s.material_id} · 第 {s.page} 页</b>
        <p>{at<0?s.quote:<>{s.quote.slice(0,at)}<mark>{cue}</mark>{s.quote.slice(at+cue.length)}</>}</p>
      </div>
    })}
    {current?.from && <div className="lab-output">{answer&&answer.last!==block.checkpoint.correct_id?'你的假设（待修正）　':''}{current.from} → {current.verb} → {current.to}</div>}
    {current && <p>{current.note}</p>}
  </>
}
const views={binary:TreeView,'triangle-series':SeriesView,'sine-state':WaveView,range:ReadingView,compare:EvidenceView,relation:EvidenceView}
export const ExperimentView=React.memo(function ExperimentView(props){
  const View=views[props.model.kind]
  return <View {...props}/>
})
