import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Button} from '@/components/ui/button'
import {Layers,Compass,Minus,Plus,Scan,ArrowLeft,X,Check,MapPin,EyeOff,ArrowRight,PanelLeft,ChevronRight,ChevronLeft} from 'lucide-react'
import {Lens} from './lens'
import {world} from './world'
import {course,notes} from './course'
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
 return <g key={k}><circle r="19" cx={x} cy={y} fill={pick?'#164e60':step>=[0,1,5,2,4][k]?'#c8ded7':'#f3f7f7'} stroke="#8faeb2"/><text textAnchor="middle" fill={pick?'white':'#1e3944'} x={x} y={y+5}>{c}</text></g>})}</svg>
 <strong>先序输出　{['A','A B','A B D','A B D','A B D E','A B D E C'][step]}</strong>
 <p>{['先访问根 A，输出 A。接下来进入左子树。','第一次到达 B，先输出 B，再去它的左子树。','D 是叶子。输出 D，左右子树都为空，返回 B。','B 在第一次到达时已经输出过。现在从左子树返回，只需要检查右子树，序列仍为 A B D。','现在第一次到达右孩子 E，把 E 加入输出序列。','左子树已经处理完。经 B 回到 A，再进入 A 的右子树，首次访问 C，输出 C。'][step]}</p>
 <section><Button disabled={!step} onClick={()=>set(step-1)}>上一步</Button><small>{step+1} / 6</small><Button onClick={()=>set((step+1)%6)}>{step===5?'再来一次':'下一步'}<ArrowRight/></Button></section></>
}
function App(){
 const canvas=useRef(),view=useRef(),wide=useRef(),district=useRef()
 const [area,setArea]=useState(null),[note,setNote]=useState(null),[hidden,hide]=useState(false),[desktop,setDesktop]=useState(()=>innerWidth>=960),[list,toggle]=useState(()=>innerWidth>=960),[step,set]=useState(0)
 const [done,mark]=useState(()=>{try{return JSON.parse(localStorage.ktV4||'[]')}catch{return []}})
 const active=areas[area],reading=note!==null
 const name=active?course[active[0]][0]:null
 const ix=path.findIndex(s=>s.i===area&&s.j===note)
 const id=reading?course.slice(0,active[0]).reduce((n,c)=>n+c[3].length,0)+note:null
 function closeDrawer(){if(!desktop)toggle(false)}
 function reset(){setArea(null);setNote(null);closeDrawer();view.current.reset()}
 function go(i,j=null){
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
   else if(list&&!desktop)toggle(false)
   else if(reading){
     if(district.current){setNote(null);view.current.restore(district.current)}
     else go(area)
   }else if(active){setArea(null);view.current.restore(wide.current)}
   else reset()
 }
 useEffect(()=>{view.current=world(canvas.current);window.mapStats=view.current.getStats
   const width=matchMedia("(min-width:960px)")
   const adjust=e=>{setDesktop(e.matches);toggle(e.matches)}
   width.addEventListener("change",adjust);return()=>width.removeEventListener("change",adjust)},[])
 useEffect(()=>{
  view.current.refresh(desktop&&list&&!hidden)
  if(!hidden&&list&&desktop&&ix>=0){
    const row=document.querySelector('.index [aria-current="step"]')
    if(document.activeElement?.matches('.index button')&&document.activeElement!==row)row?.focus({preventScroll:true})
    row?.scrollIntoView({block:"nearest",behavior:"instant"})
  }
  function key(e){
    if(e.key==='Escape')back()
    if(e.key.toLowerCase()==='h'){hide(h=>!h);closeDrawer()}
    if(reading&&(desktop||!list)&&!hidden){
      if(e.key==='ArrowLeft')jump(ix-1)
      if(e.key==='ArrowRight')jump(ix+1)
    }
  }
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)
 },[hidden,note,area,done,list,desktop])
 function read(){
   const next=Array.from(new Set([...done,path[ix].name]))
   mark(next);try{localStorage.ktV4=JSON.stringify(next)}catch{}
 }
 return <><canvas ref={canvas} onPointerDown={closeDrawer} aria-label="数据结构三维地图"/>
 {!hidden&&<>
 <header><Button title={reading?'回到本章':active?'返回上次位置':'复位'} onClick={back}>{active?<ArrowLeft/>:<Layers/>}知洲</Button>
 <Button onClick={reset}>数据结构</Button>{active&&<Button onClick={()=>go(area)}>{name}</Button>}
 <Button title="知识目录" onClick={()=>toggle(!list)} aria-expanded={list}><PanelLeft/></Button></header>
 <aside id="north"><i/>N</aside>
 {list&&<aside className="index" aria-label="知识点导航">
   <Lens/>
   <section className="index-head"><b>知识目录</b><small>{path.filter(s=>done.includes(s.name)).length} / {path.length} 已读</small></section>
   <div className="chapters">
   {order.map((c,k)=>{
     const i=areas.findIndex(a=>a[0]===c)
     return <div className="group" key={c} data-area={c}>
       <Button className="group-name" aria-current={area===i&&!reading?'location':undefined} onClick={()=>go(i)}><span>{String(k+1).padStart(2,'0')}</span>{course[c][0]}<ChevronRight/></Button>
       {course[c][3].map(([title],j)=><Button key={title} className="topic" aria-current={area===i&&j===note?'step':undefined} onClick={()=>go(i,j)}>
         <i/>{title}{done.includes(title)&&<Check aria-label="已读"/>}
       </Button>)}
     </div>
   })}
   </div>
 </aside>}
 {!active?areas.map(([i,,,p],j)=><Button key={'a'+j} className="pin" data-pos={p} onClick={()=>go(j)}>{course[i][3].every(([n])=>done.includes(n))?<Check/>:<i/>}{course[i][0]}</Button>):
 !reading&&course[active[0]][3].map(([n],j)=><Button key={area+'-'+j} data-pos={active[4][j].slice(0,3)} className="pin" onClick={()=>go(area,j)}>{done.includes(n)?<Check/>:<MapPin/>}{n}</Button>)}
 {!active&&!list&&<div className="strip">{areas.map(([c],i)=><Button key={c} onClick={()=>go(i)}>{course[c][0]}</Button>)}</div>}
 <nav>
 <Button title="缩小" onClick={()=>view.current.zoom(.8)}><Minus/></Button>
 <Button title="回到全景" onClick={reset}><Scan/></Button>
 <Button title="放大" onClick={()=>view.current.zoom(1.25)}><Plus/></Button>
 <Button title="隐藏界面 · H" onClick={()=>hide(true)}><EyeOff/></Button>
 </nav>
 <footer>{reading?'←  →　切换知识点　·　Esc 返回':'拖动平移　·　右键环顾　·　滚轮缩放　·　H 纯景'}</footer>
 {reading&&<article key={id}>
 <section><small>{name}　 /　学习札记</small><Button title="关闭知识点" onClick={back}><X/></Button></section>
 <h1>{path[ix].name}</h1><h3>{notes[id][0]}</h3>{notes[id][1]?<p>{notes[id][1]}</p>:<Traversal step={step} set={set}/>}
 <section className="actions"><Button disabled={done.includes(path[ix].name)} onClick={read}><Check/>{done.includes(path[ix].name)?'已读':'标记已读'}</Button><span/>
 <Button disabled={!ix} title="上一知识点" onClick={()=>jump(ix-1)}><ChevronLeft/></Button>
 <Button title="下一知识点" disabled={!path[ix+1]} onClick={()=>jump(ix+1)}>{path[ix+1]?.name||'终点'}<ChevronRight/></Button></section></article>}
 </>}
 {hidden&&<Button id="show" title="显示地图控件" onClick={()=>hide(false)}><Compass/></Button>}
 </>
}
createRoot(document.getElementById('root')).render(<App/>)






