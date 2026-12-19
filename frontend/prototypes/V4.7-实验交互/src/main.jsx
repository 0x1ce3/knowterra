import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Button} from '@/components/ui/button'
import {Lens} from './lens'
import {Search,Sailboat,Trees,MountainSnow,Network,Landmark,Flame,BookOpen,Compass,Minus,Plus,Scan,ArrowLeft,X,Check,MapPin,EyeOff,Moon,Sun,ArrowRight,PanelLeft,ChevronRight,ChevronLeft,FlaskConical} from 'lucide-react'
import {GlassTabs} from './components/liquid-glass/glass-tabs'
import {getGlassEngine} from './components/liquid-glass/engine'
import {GlassCard} from './components/liquid-glass/glass-card'
import {GlassButton} from './components/liquid-glass/glass-button'
import {GlassButtonGroup,GlassButtonGroupItem as Tool,GlassButtonGroupSeparator as Divider} from './components/liquid-glass/glass-button-group'
import {world} from './world'
import {course,notes} from './course'
import {initialLab} from './experiment-dsl'
import {ExperimentLab} from './experiment-renderers'

const presets=['original','adapted']
const storageKey='knowterra.appearance'
function initialStyle(){
 const query=new URLSearchParams(location.search)
 const mode=query.get('theme')
 if(mode==='dark'||mode==='light')return mode==='dark'?'adapted':'original'
 if(presets.includes(query.get('style')))return query.get('style')
 try{if(localStorage.getItem(storageKey)==='dark')return 'adapted'}catch{}
 return 'original'
}
const filters=[{value:'all',label:'全部'},{value:'new',label:'未读'},{value:'done',label:'已读'}]
// Keep the upstream radial optics, zero dispersion and spring tuning.
// Only the adapted atlas uses a muted neutral tint over the panorama.
const smoke={tintColor:'#202733',saturation:1.24,dark:{borderAlpha:.26,outlineAlpha:.1}}
const nightPaper={...smoke,tintColor:'#141e2d',saturation:1.08}
const emblems=[Sailboat,Trees,Network,Flame,MountainSnow,Landmark]

// A gesture which pulls a button should not also navigate when released.
// Keep the engine's window-level pointer stream intact for the spring.
function bindPullGuard(){
 let press,block
 function down(e){
   block=null
   const host=e.target.closest?.('button[data-glass-host],[role=toolbar][data-glass-host]')
   press=host&&e.button===0?{host,id:e.pointerId,x:e.clientX,y:e.clientY}:null
 }
 function move(e){
   if(press?.id===e.pointerId&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>8)block=press.host
 }
 function up(e){if(press?.id===e.pointerId){move(e);press=null}}
 function cancel(e){if(press?.id===e.pointerId)press=block=null}
 function click(e){
   if(block&&e.detail&&block.contains(e.target)){e.preventDefault();e.stopImmediatePropagation()}
   block=null
 }
 const handlers={pointerdown:down,pointermove:move,pointerup:up,pointercancel:cancel,click}
 for(const [type,fn] of Object.entries(handlers))window.addEventListener(type,fn,true)
 return ()=>{for(const [type,fn] of Object.entries(handlers))window.removeEventListener(type,fn,true)}
}
// District, focal point, landing yaw, label position, individual stops (x,y,height,yaw).
const areas=[
 [4,[-32,13,7],-.23,[-32,7,5],[[-36,14,8,-.47],[-28,11,10.0,.41]]],
 [1,[0,28,8],.16,[0,22,4],[[-9,23,8,-.47],[0,29,10,.18],[10,23,7,.54]]],
 [3,[35,9,6],.26,[35,-2,2],[[28,3,5,-.42],[39,15,10.9,.32],[35,3,5,.63]]],
 [2,[0,0,2],-.16,[0,-7,1],[[-8,-6,2,-.45],[0,0,5,.16],[8,5,3,.62]]],
 [5,[-32,-22,5],-.15,[-31,-29,4],[[-42,-19,4,-.56],[-30,-22,6,.25]]],
 [0,[26,-23,2],.28,[24,-29,1],[[20,-21,3,-.55],[24,-23,3.4,.29],[34,-26,2,.68]]]
]
const order=[4,0,1,2,5,3]
const path=order.flatMap(c=>course[c][3].map(([name],j)=>({i:areas.findIndex(a=>a[0]===c),j,name})))
function Traversal({step,set}){
 const current='ABDBEC'[step]
 return <><svg className="tree" viewBox="0 0 320 176"><path d="M40 149L101 89L152 25L226 89 M101 89L164 149" stroke="#8b9c9a" fill="none" strokeWidth="1.6"/>{[[152,25],[101,89],[226,89],[40,149],[164,149]].map(([x,y],k)=>{
 const c='ABCDE'[k],pick=c===current
 return <g key={k} data-phase={pick?'current':step>=[0,1,5,2,4][k]?'seen':'new'}><circle r="19" cx={x} cy={y} fill={pick?'#164e60':step>=[0,1,5,2,4][k]?'#c8ded7':'#f3f7f7'} stroke="#8faeb2"/><text textAnchor="middle" fill={pick?'white':'#1e3944'} x={x} y={y+5}>{c}</text></g>})}</svg>
 <strong>先序输出　{['A','A B','A B D','A B D','A B D E','A B D E C'][step]}</strong>
 <p>{['先访问根 A，输出 A。接下来进入左子树。','第一次到达 B，先输出 B，再去它的左子树。','D 是叶子。输出 D，左右子树都为空，返回 B。','B 在第一次到达时已经输出过。现在从左子树返回，只需要检查右子树，序列仍为 A B D。','现在第一次到达右孩子 E，把 E 加入输出序列。','左子树已经处理完。经 B 回到 A，再进入 A 的右子树，首次访问 C，输出 C。'][step]}</p>
 <section><GlassButton material="tinted" disabled={!step} onClick={()=>set(step-1)}>上一步</GlassButton><small>{step+1} / 6</small><GlassButton material="tinted" onClick={()=>set((step+1)%6)}>{step===5?'再来一次':'下一步'}<ArrowRight/></GlassButton></section></>
}
// Both examples use the same input. Switching between chapters retains the
// student's last operation for each structure, including the item just removed.
function BufferStudy({stack,amount,set}){
 const items=['A','B','C']
 const incoming=amount<items.length
 const taken=amount>3?(stack?items[6-amount]:items[amount-4]):null
 const left=stack?0:Math.max(0,amount-3)
 const right=incoming?amount:stack?6-amount:3
 const next=right>left?items[stack?right-1:left]:null
 const verb=stack?'栈':'队'
 return <div className="experiment buffer">
   <div className="slots" role="img" aria-label={'从左到右，'+(items.slice(left,right).join('、')||'空')}>
   {items.map((v,k)=><span key={v} data-next={next===v||undefined} data-on={k>=left&&k<right||undefined}>{v}</span>)}
   </div>
   <p aria-live="polite">{taken?'刚刚取出了 '+taken+'。':incoming?'按 A、B、C 的顺序放入。':'A、B、C 都放好了。'}
    {incoming?'试试放入 '+items[amount]+'。':next?(stack?'最后放入的 ':'最早放入的 ')+next+' 会先出来。':'已经全部取出，顺序是 '+(stack?'C、B、A。':'A、B、C。')}</p>
   <section><GlassButton material="tinted" disabled={!amount} onClick={()=>set(amount-1)}>上一步</GlassButton><small>{amount} / 6</small>
   <GlassButton material="tinted" onClick={()=>set((amount+1)%7)}>{incoming?'入'+verb+' '+items[amount]:next?'出'+verb:'再来一次'}<ArrowRight/></GlassButton></section>
 </div>
}
function App(){
 const [demo,updateDemo]=useState({1:0,2:0})
 const [optical,setOptical]=useState(false)
 const [lens,showLens]=useState(false)
 const [style,setStyle]=useState(initialStyle),[filter,filterBy]=useState('all')
 const original=style==='original'
 const directoryGlass=original?{}:{tint:.59,optics:smoke}
 const readerGlass=original?{}:{tint:.76,optics:nightPaper}
 const canvas=useRef(),view=useRef(),wide=useRef(),district=useRef()
 function toggleTheme(){
   const theme=original?'dark':'light'
   setStyle(original?'adapted':'original')
   try{localStorage.setItem(storageKey,theme)}catch{}
   const url=new URL(location.href)
   if(url.searchParams.has('theme')||url.searchParams.has('style')){
     url.searchParams.delete('style')
     url.searchParams.set('theme',theme)
     try{history.replaceState(history.state,'',url)}catch{}
   }
 }
 useLayoutEffect(()=>{
   const root=document.documentElement
   root.dataset.glass=style
   root.dataset.theme=original?'light':'dark'
   root.classList.toggle('dark',!original)
   view.current?.setNight(!original)
   document.title='知洲 · 山海行纪 V4.7 · '+(original?'浅色':'深色')
   document.querySelectorAll('[data-glass-host]').forEach(el=>el.dispatchEvent(new Event('glass-measure')))
 },[style])
 useEffect(()=>{
   function receive(e){
     if(e.source===window.parent&&e.data?.type==='kt-glass'&&presets.includes(e.data.style))setStyle(e.data.style)
   }
   window.addEventListener('message',receive)
   const unbind=bindPullGuard()
   if(window.parent!==window)window.parent.postMessage({type:'kt-glass-ready'},'*')
   return ()=>{unbind();window.removeEventListener('message',receive)}
 },[])
 const [area,setArea]=useState(null),[note,setNote]=useState(null),[hidden,hide]=useState(false),[desktop,setDesktop]=useState(()=>innerWidth>=960),[list,toggle]=useState(()=>innerWidth>=960),[step,set]=useState(0),[lab,setLab]=useState(initialLab)
 const [done,mark]=useState(()=>{try{return JSON.parse(localStorage.ktV4||'[]')}catch{return []}})
 const active=areas[area],reading=note!==null
 const name=active?course[active[0]][0]:null
 const ix=path.findIndex(s=>s.i===area&&s.j===note)
 const id=reading?course.slice(0,active[0]).reduce((n,c)=>n+c[3].length,0)+note:null
 function closeDrawer(){if(!desktop)toggle(false)}
 function reset(){showLens(false);setArea(null);setNote(null);closeDrawer();view.current.reset()}
 function go(i,j=null){
   showLens(false)
   const engine=view.current,a=areas[i]
   if(!active)wide.current=engine.save()
   if(area!==i)district.current=null
   else if(!reading&&j!==null)district.current=engine.save()
   closeDrawer();setArea(i);setNote(j)
   if(j===null)engine.focus(a[1],a[2])
   else engine.focus(a[4][j].slice(0,3),a[4][j][3],true)
 }
 function jump(k){if(path[k])go(path[k].i,path[k].j)}
 function back(){
   if(hidden)hide(false)
   else if(lens)showLens(false)
   else if(list&&!desktop)toggle(false)
   else leave()
 }
 function leave(){
   showLens(false);closeDrawer()
   if(reading){
     if(district.current){setNote(null);view.current.restore(district.current)}
     else go(area)
   }else if(active){setArea(null);view.current.restore(wide.current)}
   else reset()
 }
 useEffect(()=>{view.current=world(canvas.current,document.documentElement.dataset.theme==='dark');window.mapStats=view.current.getStats
   setOptical(!!getGlassEngine())
   const width=matchMedia("(min-width:960px)")
   const adjust=e=>{setDesktop(e.matches);toggle(e.matches)}
   width.addEventListener("change",adjust);return()=>width.removeEventListener("change",adjust)},[])
 useEffect(()=>{
  view.current.refresh(desktop&&list&&!hidden)
 },[desktop,list,hidden,area,reading])
 useEffect(()=>{
  if(!hidden&&list&&desktop&&ix>=0){
    const row=document.querySelector('.index [aria-current="step"]')
    if(document.activeElement?.matches('.chapters button')&&document.activeElement!==row)row?.focus({preventScroll:true})
    row?.scrollIntoView({block:"nearest",behavior:"instant"})
  }
  function key(e){
    if(lab)return
    if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.altKey||e.metaKey)return
    if(e.repeat&&/^[hl]$/i.test(e.key))return
    if(optical&&e.key.toLowerCase()==='l'&&!hidden){showLens(l=>!l);closeDrawer()}
    if(e.key==='Escape')back()
    if(e.key.toLowerCase()==='h'){hide(h=>!h);closeDrawer()}
    if(reading&&(desktop||!list)&&!hidden&&!e.target.closest('[role=toolbar],[role=radiogroup]')){
      if(e.key==='ArrowLeft')jump(ix-1)
      if(e.key==='ArrowRight')jump(ix+1)
    }
  }
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)
 },[hidden,note,area,list,desktop,lens,optical,filter,lab])
 useEffect(()=>{view.current.setPaused(Boolean(lab))},[lab])
 function read(){
   const next=Array.from(new Set([...done,path[ix].name]))
   mark(next);try{localStorage.ktV4=JSON.stringify(next)}catch{}
 }
 const readCount=path.filter(s=>done.includes(s.name)).length
 const finished=reading&&done.includes(path[ix].name)
 return <><canvas className="map-canvas" data-atlas-source="" ref={canvas} onPointerDown={closeDrawer} aria-label="数据结构三维地图"/>
 {!hidden&&<>
 <header data-glass-skip="" data-map-controls="">
   <GlassButtonGroup className="head-tools" aria-label="地图导航" material="clear" tint={original?undefined:.49}>
     <Tool title={reading?'回到本章':active?'返回上次位置':'复位'} onClick={leave} className="brand">{active?<ArrowLeft/>:<Compass/>}知洲</Tool>
     <Divider/><Tool onClick={reset}>数据结构</Tool>
     {active&&<Tool className="crumb" onClick={()=>go(area)}><ChevronRight/>{name}</Tool>}
     <Tool title="知识目录" aria-label="知识目录" onClick={()=>{showLens(false);toggle(!list)}} aria-expanded={list}><PanelLeft/></Tool>
   </GlassButtonGroup>
 </header>
 <aside id="north" data-glass-skip=""><i/>N</aside>
 {list&&<aside className="index" aria-label="知识点导航" data-glass-skip="">
   <GlassCard className="directory" {...directoryGlass}>
   <div className="index-head">
     <div><b>知识目录</b><small>{readCount} / {path.length} 已读</small></div>
     <div className="meter"><i style={{width:readCount/path.length*100+'%'}}/></div>
   </div>
   <GlassTabs aria-label="筛选知识点" size="sm" className="filters" value={filter} onValueChange={filterBy} options={filters}/>
   <div className="chapters" key={filter}>
   {filter==='done'&&!readCount&&<p className="filter-empty">读完一节，点「标记已读」即可在这里回顾。</p>}
   {filter==='new'&&readCount===path.length&&<p className="filter-empty">全部读完了，可切回「全部」复习。</p>}
   {order.map(c=>{
     const includes=([title])=>filter==='all'||done.includes(title)===(filter==='done')
     if(!course[c][3].some(includes))return null
     const i=areas.findIndex(a=>a[0]===c),Icon=emblems[c]
     return <div className="district" key={c} data-area={c}>
       <Button className="group-name" aria-current={area===i&&!reading?'location':undefined} data-glass-pick="" onClick={()=>go(i)}><Icon/>{course[c][0]}<ChevronRight/></Button>
       {course[c][3].map(([title],j)=>includes([title])&&<Button key={title} className="topic" aria-current={area===i&&j===note?'step':undefined} data-glass-pick="" onClick={()=>go(i,j)}>
         <i/>{title}{done.includes(title)&&<Check aria-label="已读"/>}
       </Button>)}
     </div>
   })}
   </div>
   </GlassCard>
 </aside>}
 {!active?areas.map(([i,,,p],j)=>{
   const Icon=emblems[i]
   const visited=course[i][3].filter(([n])=>done.includes(n)).length
   const count=course[i][3].length
   return <div key={'a'+j} className="waypoint" data-area={i} data-glass-skip="" data-pos={p}>
     <GlassButton className="pin" icon={visited===count?<Check/>:<Icon/>} iconPosition="start" tint={original?undefined:.48}
       aria-label={course[i][0]+'，已读 '+visited+' / '+count} onClick={()=>go(j)}>{course[i][0]}</GlassButton>
   </div>}):
 !reading&&course[active[0]][3].map(([n],j)=><div key={area+'-'+j} className="waypoint" data-glass-skip="" data-pos={active[4][j].slice(0,3)}>
   <GlassButton className="pin" icon={done.includes(n)?<Check/>:<MapPin/>} iconPosition="start" tint={original?undefined:.48} onClick={()=>go(area,j)}>{n}</GlassButton>
 </div>)}
 {!active&&!list&&<div className="strip" data-glass-skip=""><GlassCard className="strip-card" {...directoryGlass}>{order.map(c=><Button data-glass-pick="" key={c} onClick={()=>go(areas.findIndex(a=>a[0]===c))}>{course[c][0]}</Button>)}</GlassCard></div>}
 {lens&&<Lens/>}
 <nav data-map-controls="" data-glass-skip="">
   <GlassButtonGroup aria-label="视角工具" className="map-tools" material="clear" tint={original?undefined:.49} size="lg">
   <Tool title="缩小" aria-label="缩小" onClick={()=>view.current.zoom(.8)}><Minus/></Tool>
   <Tool title="回到全景" aria-label="回到全景" onClick={reset}><Scan/></Tool>
   <Tool title="放大" aria-label="放大" onClick={()=>view.current.zoom(1.25)}><Plus/></Tool><Divider/>
   {optical&&<Tool title="地图放大镜 · L" aria-label="地图放大镜" aria-pressed={lens} onClick={()=>{showLens(l=>!l);closeDrawer()}}><Search/></Tool>}
   <Tool title="打开通用实验台" aria-label="打开通用实验台" aria-pressed={!!lab} onClick={()=>{showLens(false);setLab("resume")}}><FlaskConical/></Tool>
   <Tool className="theme-toggle" title={original?'切换到深色模式':'切换到浅色模式'} aria-label={original?'切换到深色模式':'切换到浅色模式'} aria-pressed={!original} onClick={toggleTheme}>
     {original?<Moon/>:<Sun/>}
   </Tool>
   <Tool title="隐藏界面 · H" aria-label="隐藏界面" onClick={()=>hide(true)}><EyeOff/></Tool>
   </GlassButtonGroup>
 </nav>
 <footer data-glass-skip="">{lens?'拖动放大镜　·　按住细看　·　Esc 收起':reading?'←  →　切换知识点　·　Esc 返回':'拖动平移　·　右键环顾　·　滚轮缩放　·　H 纯景'}</footer>
 {reading&&<article data-glass-skip="" aria-label="阅读舱">
   <GlassCard className="reader" {...readerGlass}>
   <section className="note-head"><small><BookOpen/>{name}</small><span>{ix+1} / {path.length}</span>
   <GlassButton className="close" material="tinted" title="关闭知识点" aria-label="关闭知识点" onClick={leave}><X/></GlassButton></section>
   <div className="note-body" key={id}>
   <h1>{path[ix].name}</h1><h3>{notes[id][0]}</h3>
   {notes[id][1]?<p>{notes[id][1]}</p>:<div className="experiment"><Traversal step={step} set={set}/><Button className="lab-launch" onClick={()=>setLab('tree')}><FlaskConical/>打开课件九结点实验</Button></div>}
   {(id===1||id===2)&&<BufferStudy stack={id===1} amount={demo[id]} set={value=>updateDemo(old=>({...old,[id]:value}))}/>}
   </div>
   <section className="actions">
   <GlassButton className="save" material="tinted" disabled={finished} icon={<Check/>} iconPosition="start" onClick={read}>{finished?'已读':'标记已读'}</GlassButton>
   <span/>
   <GlassButton material="tinted" className="prev" disabled={!ix} title="上一知识点" aria-label="上一知识点" onClick={()=>jump(ix-1)}><ChevronLeft/></GlassButton>
   <GlassButton material="tinted" className="next" title="下一知识点" disabled={!path[ix+1]} onClick={()=>jump(ix+1)}>{path[ix+1]?.name||'终点'}<ChevronRight/></GlassButton>
   </section>
   </GlassCard>
 </article>}
 </>}
 {hidden&&<div id="show" data-glass-skip="" data-map-controls=""><GlassButton title="显示地图控件" aria-label="显示地图控件" onClick={()=>hide(false)}><Compass/></GlassButton></div>}
 <ExperimentLab request={lab} dark={!original} onClose={()=>setLab(null)}/>
 </>
}
createRoot(document.getElementById('root')).render(<App/>)
