import React,{useEffect,useRef,useState} from 'react'
import {GlassLayer} from './components/liquid-glass/glass-layer'

// One optical lens on the existing scene. No second world render or raycast.
const face={bendMode:'bezel',bendDepth:.35,refraction:1.42,dispersion:.29,zoom:1.42,rimShine:.94,
 saturation:1.05,tintColor:'#f5ffff',cursorLight:true,light:.29,shadow:0,borderColor:'#fff',borderAlpha:.23}
const grabFace={...face,zoom:1.56,light:.42}
export function Lens(){
 const ref=useRef(null),offset=useRef(null)
 const [held,hold]=useState(false)
 function move(x,y){
   const el=ref.current,r=el.offsetWidth/2+4
   el.style.left=Math.max(r,Math.min(innerWidth-r,x))+'px'
   el.style.top=Math.max(r,Math.min(innerHeight-r,y))+'px'
   el.dispatchEvent(new Event('glass-backdrop'))
 }
 useEffect(()=>{
   const el=ref.current
   const fit=()=>move(el.offsetLeft,el.offsetTop)
   fit()
   el.focus({preventScroll:true})
   window.addEventListener('resize',fit)
   // Only the open lens follows slow-moving sails and wildlife while idle.
   const media=matchMedia('(prefers-reduced-motion: reduce)')
   const timer=setInterval(()=>{
     if(!media.matches&&!document.hidden&&!offset.current)el.dispatchEvent(new Event('glass-backdrop'))
   },160)
   return()=>{clearInterval(timer);window.removeEventListener('resize',fit)}
 },[])
 return <div className="inspector" data-glass-skip="" data-glass-host="" tabIndex={0} role="img"
   ref={ref} aria-label="地图放大镜，可拖动或用方向键移动，Esc 收起"
   onPointerDown={e=>{
      const el=e.currentTarget
      el.setPointerCapture(e.pointerId)
      offset.current=[e.clientX-el.offsetLeft,e.clientY-el.offsetTop]
      hold(true)
   }}
   onPointerMove={e=>{
      if(!offset.current||!e.currentTarget.hasPointerCapture(e.pointerId))return
      move(e.clientX-offset.current[0],e.clientY-offset.current[1])
   }}
   onLostPointerCapture={()=>{hold(false);offset.current=null}}
   onKeyDown={e=>{
      const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key]
      if(!delta)return
      e.preventDefault();e.stopPropagation()
      const step=e.shiftKey?50:18
      move(ref.current.offsetLeft+step*delta[0],ref.current.offsetTop+step*delta[1])
   }}>
   <GlassLayer material="clear" tint={.024} blur={0} swell={false} optics={held?grabFace:face}/>
 </div>
}