import React, {useCallback,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {BookOpen,Check,ChevronLeft,ChevronRight,FlaskConical,Lightbulb,RotateCcw,Upload,X} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Dialog,DialogContent,DialogTitle} from '@/components/ui/dialog'
import {GlassButton} from './components/liquid-glass/glass-button'
import {GlassCard} from './components/liquid-glass/glass-card'
import {GlassTabs} from './components/liquid-glass/glass-tabs'
import {compileExperiment,exampleLabs,maxImportBytes} from './experiment-dsl'
import {restore,useExperimentState} from './experiment-state'
import {ExperimentView} from './experiment-views'

const lessonTabs=exampleLabs.map(l=>({value:l.id,label:l.title}))
const extra={value:'import',label:'新课件'}
const taskName=i=>i===0?'随堂判断':i===1?'迁移练习':'练习 '+(i+1)

function beforeAnswer(model){
  if(model.kind==='compare')return '读两段原文，找出描述同一件事的两处说法。关注限定词，选出有直接依据的一段。'
  if(model.kind==='relation')return '先找题目给的对象，再确认要找动作的发起方还是接收方。只沿原文走一步。'
  return model.observe==='increments'
    ? '每次向右移一格，记下三次读数。两段分别用后一个读数减前一个，再比较这两个差。'
    : '先在材料里找到题目的两个输入，再用后一个输出减去前一个。注意变化的方向。'
}

function Question({lab,task,answers,set,external,inspect}){
  const current=lab.tasks[task]
  if(!current)return <p>此实验仅供观察，没有随堂判断。</p>
  const answer=answers[task]
  const selected=current.options.find(o=>o.id===answer?.last)
  const solved=selected?.id===current.answer
  function choose(id){
    if(solved)return
    set(s=>({...s,answers:s.answers.map((v,i)=>i===task?{first:v?.first??id,last:id}:v)}))
  }
  function selectTask(i){set(s=>({...s,task:i,page:lab.blocks?i:s.page}))}
  return <div className="lab-question" data-task={current.id}>
    <div className="lab-row"><b>{taskName(task)}</b>
      {lab.tasks.length>1 && <Button variant="ghost" onClick={()=>selectTask((task+1)%lab.tasks.length)}>
        {task+1<lab.tasks.length?taskName(task+1):'回看原题'}<ChevronRight/></Button>}
    </div>
    <p>{current.question}</p>
    <div className="lab-choices">
      {current.options.map((o,i)=><Button key={o.id} variant="ghost" data-answer={o.id}
        aria-pressed={selected?.id===o.id} aria-disabled={solved} onClick={()=>choose(o.id)}>
        <span>{String.fromCharCode(65+i)}</span>{o.label}
      </Button>)}
    </div>
    <div role="status" className="lab-feedback" data-result={selected?(solved?'correct':'retry'):'waiting'}>
      {selected&&<>
        <b>{solved?<Check/>:<Lightbulb/>}
          {external?(solved?'符合文件给出的答案':'再对照文件中的线索'):
            solved?(answer.first===current.answer?'首次答对':'重试后答对'):'换个角度，再试一次'}</b>
        {solved?current.explanation:selected.hint||'回到材料，把给定条件和你选的说法逐项对照。'}
        {!solved&&selected.inspect&&<Button className="lab-inspect" variant="ghost" onClick={()=>inspect(selected.inspect)}>在图上验证<ChevronRight/></Button>}
      </>}
    </div>
  </div>
}

export function ExperimentSurface({lab,dark,scope}) {
  const workspace=useRef()
  const [state,set,temporary]=useExperimentState(lab,scope)
  const index=lab.taskModels[state.task]??0
  const model=lab.models[index],source=lab.sources[lab.blocks?index:0]
  const refs=lab.blocks?.[index].sources
  const citation=refs?[...new Set(refs.map(s=>s.material_id))].map((id,i,ids)=>{
    const pages=[...new Set(refs.filter(s=>s.material_id===id).map(s=>s.page))]
    const name=/^source-[a-f0-9]{16}$/.test(id)?'导入课件'+(ids.length>1?i+1:''):id
    return name+' · 第 '+pages.join('、')+' 页'
  }).join('　'):source.material+' · 第 '+source.pages.join('、')+' 页'
  const change=useCallback(patch=>set(s=>{
    if(Object.entries(patch).every(([k,v])=>s.controls[index][k]===v))return s
    return {...s,controls:s.controls.map((c,i)=>i===index?{...c,...patch}:c)}
  }),[index])
  function inspect(values){
    change(Object.fromEntries(values.map(({name,value})=>[name,value])))
    workspace.current.scrollIntoView({block:'nearest',behavior:'instant'})
  }
  const variant=lab.tasks[state.task]?.model
  const predict=!!variant && !state.answers[state.task]
    && model.kind==='sine-state' && state.controls[index].endpointPercent===model.endpointPercent
  const turn=delta=>set(s=>({...s,page:s.page+delta,task:lab.blocks?s.page+delta:s.task}))
  const step=lab.steps[state.page]
  // Backend coaching may name the correct material, path or numerical result.
  // Keep it available after resolution, including when the student returns.
  const resolved=state.answers[state.task]?.last===lab.tasks[state.task]?.answer
  const beforeCheck=lab.blocks && !resolved && state.task===0
  const study=useMemo(()=><div className="lab-study">
      {variant?<p className="lab-variant">先独立判断，再动手验证。回看原题时会恢复上次的实验进度。</p>:<>
        <div className="lab-row">
          <span className="lab-page">讲解　{state.page+1} / {lab.steps.length}</span>
          <div className="lab-turn">
            <Button variant="ghost" aria-label="上一页讲解" disabled={!state.page} onClick={()=>turn(-1)}><ChevronLeft/></Button>
            <Button variant="ghost" aria-label="下一页讲解" disabled={state.page===lab.steps.length-1} onClick={()=>turn(1)}><ChevronRight/></Button>
          </div>
        </div>
        <div className="lab-explain" aria-live="polite"><h3>{step.heading}</h3><p>{beforeCheck?beforeAnswer(model):step.body}</p>
          {step.inspect&&<Button variant="ghost" className="lab-inspect" onClick={()=>inspect(step.inspect)}>在图上看这一步<ChevronRight/></Button>}
        </div></>}
      <Question inspect={inspect} lab={lab} task={state.task} answers={state.answers} set={set} external={scope.origin==='file'}/>
    </div>,[lab,scope.origin,state.page,state.task,state.answers,change,beforeCheck,model])
  return <div className="lab-scroll" data-lab={lab.id}>
    <div className="lab-intro">
      <div className="lab-source"><BookOpen/>{citation}</div>
      <h2>{lab.blocks?.[index].goal||lab.goal}</h2>
      {scope.origin==='file'&&<small>本地文件 · 来源和解答未经教师核对，仅供试验，不计入成绩。</small>}
      {temporary&&<small>当前浏览器无法保存，此次操作仅保留在窗口内。</small>}
    </div>
    <div className="lab-grid-layout">
      <div className="lab-work" ref={workspace}>
        <div className="lab-row lab-tools"><b>{lab.blocks?.[index].title||lab.title}{variant?' · 换个条件':''}</b>
          <Button variant="ghost" onClick={()=>change(restore(lab).controls[index])}><RotateCcw/>重置参数</Button>
        </div>
        <ExperimentView key={index} predict={predict} block={lab.blocks?.[index]} model={model} values={state.controls[index]}
          change={change} dark={dark} answer={lab.blocks?state.answers[state.task]:null}/>
      </div>
      {study}
    </div>
  </div>
}

function Workspace({lab,dark,external}) {
  const scope=useMemo(()=>({project:'shanhai',learner:'local',node:lab.id,origin:external?'file':'example'}),[lab,external])
  return <ExperimentSurface lab={lab} scope={scope} dark={dark}/>
}

export function ExperimentLab({request,onClose,dark}) {
  const previous=useRef(),file=useRef(),latest=useRef(0)
  const [active,select]=useState('tree')
  const [imported,load]=useState(null)
  const [error,report]=useState('')
  const [revision,bump]=useState(0)
  const open=!!request
  useLayoutEffect(()=>{
    if(!open)return
    if(request!=='resume')select(request)
    return ()=>{latest.current++}
  },[open,request])
  async function importLab(event){
    const selected=event.target.files?.[0]
    event.target.value=''
    if(!selected)return
    const token=++latest.current
    try{
      if(selected.size>maxImportBytes)throw Error('实验包超过 512 KiB，请按实验拆分后导入。')
      const parsed=compileExperiment(JSON.parse(await selected.text()))
      if(token!==latest.current)return
      load(parsed);bump(n=>n+1);select('import');report('')
    }catch(err){if(token===latest.current)report(err instanceof SyntaxError?'文件不是有效的 JSON，已保留当前实验。':err.message)}
  }
  if(!open)return null
  const external=active==='import'
  const lab=external?imported:exampleLabs.find(l=>l.id===active)
  return <Dialog open onOpenChange={value=>{if(!value)onClose()}}>
    <DialogContent className="lab-overlay" data-glass-skip="" showCloseButton={false} aria-describedby={undefined}
      onOpenAutoFocus={e=>{e.preventDefault();previous.current=document.activeElement;e.target.focus({preventScroll:true})}}
      onCloseAutoFocus={e=>{e.preventDefault();previous.current?.focus?.({preventScroll:true})}}
      onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
    <GlassCard className="lab-panel" tint={dark ? .88 : .9} blur={10}>
      <div className="lab-top">
        <DialogTitle className="lab-logo"><FlaskConical/>知识实验台</DialogTitle>
        <GlassTabs aria-label="选择实验" className="filters lab-tabs" value={active}
          options={imported?[...lessonTabs,extra]:lessonTabs} onValueChange={id=>{select(id);report('')}}/>
        <Input hidden type="file" accept=".json,application/json" ref={file} onChange={importLab} aria-label="实验 JSON 文件"/>
        <Button variant="ghost" className="lab-upload" aria-label="导入实验 JSON" title="导入实验 JSON" onClick={()=>file.current.click()}>
          <Upload/><span>导入实验</span>
        </Button>
        <GlassButton className="lab-close" material="tinted" aria-label="关闭实验台" onClick={onClose}><X/></GlassButton>
      </div>
      {error&&<div role="alert">{error}<Button variant="ghost" onClick={()=>report('')} aria-label="关闭错误"><X/></Button></div>}
      <Workspace key={external?'file'+revision:active} external={external} lab={lab} dark={dark}/>
    </GlassCard>
    </DialogContent>
  </Dialog>
}
