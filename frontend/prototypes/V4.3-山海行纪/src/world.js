import * as T from 'three'
import {land,clamp,sin,cos,hypot,PI} from './land'
import {build} from './model'
export function world(canvas){
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(30,1,.4,720)
 camera.up.set(0,0,1)
 const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'})
 renderer.shadowMap.enabled=true
 renderer.shadowMap.type=T.PCFShadowMap
 renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true
 const light=new T.DirectionalLight(0xffddba,2.94)
 light.position.set(-86,-30,102)
 light.castShadow=true
 const mobile=matchMedia('(max-width:720px)').matches
 light.shadow.mapSize.setScalar(Math.min(renderer.capabilities.maxTextureSize,mobile?2048:3072))
 Object.assign(light.shadow.camera,{left:-78,right:78,top:78,bottom:-78,near:1,far:285})
 light.shadow.camera.updateProjectionMatrix()
 light.shadow.bias=-.00018;light.shadow.normalBias=.074;light.shadow.radius=1.4
 const sky=new T.HemisphereLight(0xdfeeff,0xa192ad,1.42);sky.position.set(0,0,1)
 scene.add(sky,light)
 scene.background=new T.Color(0x98b8c8)
 scene.fog=new T.Fog(0xa7bfd0,130,220)
 const clock=land(scene),animate=build(scene,clock)
 const home={x:0,y:-1.45,h:2.4,a:-.092,e:.757,z:1}
 const v={...home},goal={...v}
 let rail=0,w,h,dirty=true,last=-1,travel=null,pose=null,base,prevTime=performance.now()
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 const touches=new Map(),point=new T.Vector3()
 const units=(z)=>base/z
 function size(){
  w=canvas.clientWidth;h=canvas.clientHeight
  base=Math.min(105,Math.max(68,114*h/w))
  camera.aspect=w/h
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.65,Math.sqrt(3200000/w/h)))
  renderer.setSize(w,h,false)
  if(pose){Object.assign(goal,compose(pose));travel=null}
  dirty=true
 }
 window.addEventListener('resize',size);size()
 function compose({pos,angle,near}){
  const [x,y,height]=pos
  const vertical=w<720
  const frame=near? (vertical?42:29) :Math.max(42,27*h/w)
  const shift=near&&!vertical?Math.min(211,w*.205)*frame/h:0
  return {x:x+cos(angle)*shift,y:y+sin(angle)*shift,h:height-(near&&vertical?5.5:0),e:near?(height>10?.698:.577):.82,a:angle,z:base/frame}
 }
 function fly(target){
   const dist=hypot(v.x-target.x,v.y-target.y)
   Object.assign(goal,target)
   goal.a+=Math.round((v.a-goal.a)/(PI*2))*PI*2
   travel={start:performance.now(),from:{...v},span:clamp(635+dist*11+Math.abs(goal.a-v.a)*95,670,1640),lift:Math.min(60,dist*.69)}
 }
 function snap(){travel=pose=null;Object.assign(goal,v);dirty=true}
 function cameraTick(t){
  if(travel){
    const {start,span,from,lift}=travel
    const f=reduced.matches?1:clamp((t-start)/span),u=f*f*f*(10+f*(6*f-15)),arc=4*u*(1-u)
    for(const k in v)v[k]=from[k]+(goal[k]-from[k])*u
    v.z=base/(units(from.z)*(1-u)+units(goal.z)*u+lift*arc)
    v.e+=arc*Math.min(.24,lift*.007)
    if(f===1){travel=null;Object.assign(v,goal)}
    return true
  }
  let moving=false
  for(const k in v){
    const d=goal[k]-v[k]
    if(d!==0){moving=true;v[k]+=(reduced.matches||Math.abs(d)<.0001)?d:d*(1-Math.exp(-Math.min(38,t-last)/78))}
  }
  return moving
 }
 function project(){
   const frame=units(v.z),distance=frame/(2*Math.tan(PI/12))
   camera.position.set(v.x+distance*sin(v.a)*cos(v.e),v.y-distance*cos(v.a)*cos(v.e),v.h+distance*sin(v.e))
   camera.lookAt(v.x,v.y,v.h);camera.setViewOffset(w,h,-rail*.5,0,w,h);camera.updateMatrixWorld()
   scene.fog.near=distance+frame*.15
   scene.fog.far=distance+frame*1.42
   const targets=Array.from(document.querySelectorAll('[data-pos]'))
   const occupied=[]
   for(const el of targets){
     const [x,y,z]=el.dataset.pos.split(',').map(Number)
     const p=point.set(x,y,z).project(camera)
     const width=el.offsetWidth,height=el.offsetHeight
     const X=(1+p.x)*w*.5,Y=(1-p.y)*h*.5
     let top=Y
     for(const step of [0,1,-1,2,-2,3,-3]){
       top=Y+step*(height+5)
       if(!occupied.some(([u,v,W])=>Math.abs(X-u)<(width+W)*.5+4&&Math.abs(top-v)<height+4))break
     }
     occupied.push([X,top,width])
     el.style.transform='translate3d('+X+'px,'+top+'px,0) translate(-50%,-30%)'
     el.style.visibility=X<width*.38||X>w-width*.38||p.z>1||p.z< -1?'hidden':'visible'
   }
   const north=document.querySelector('#north');if(north)north.style.transform='rotate('+Math.atan2(sin(v.a),cos(v.a)*sin(v.e))+'rad)'
 }
 function draw(t){
   requestAnimationFrame(draw)
   if(document.hidden)return
   const moving=cameraTick(t)
   if(!moving&&!dirty&&(reduced.matches||t-last<40))return
   if(!reduced.matches)clock.value+=clamp((t-prevTime)*.001,0,.08)
   prevTime=last=t
   if(moving||dirty){project();dirty=false}
   animate(clock.value)
   renderer.render(scene,camera)
 }
 const clampPos=q=>{q.x=clamp(q.x,-74,74);q.y=clamp(q.y,-57,57)}
 // Intersect the cursor ray with the current horizontal teaching plane.
 function ground(x,y,q){
  const r=units(q.z),d=r/(2*Math.tan(PI/12)),dx=(x-(w+rail)*.5)*r/h,dy=(h*.5-y)*r/h
  const f=sin(q.e)/(sin(q.e)-cos(q.e)*dy/d)
  const u=dx*f,b=dy*f/sin(q.e)
  return [cos(q.a)*u-sin(q.a)*b,sin(q.a)*u+cos(q.a)*b]
 }
 function shift(q,p,r){q.x+=p[0]-r[0];q.y+=p[1]-r[1];clampPos(q)}
 function zoom(k,x=(w+rail)/2,y=h/2,q=goal){
   if(travel)snap()
   pose=null
   const p=ground(x,y,q)
   q.z=clamp(q.z*k,base/Math.min(160,Math.max(95,base*1.45)),base/23)
   shift(q,p,ground(x,y,q))
 }
 canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:1),-160,160)*.00186),e.clientX,e.clientY)}
 canvas.oncontextmenu=e=>e.preventDefault()
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);touches.set(e.pointerId,e);snap()}
 canvas.onlostpointercapture=e=>touches.delete(e.pointerId)
 canvas.onpointermove=e=>{
  const p=touches.get(e.pointerId);if(!p)return
  const dx=e.clientX-p.clientX,dy=e.clientY-p.clientY
  if(touches.size===2){
   const o=[...touches.values()].find(i=>i!==p),len=i=>hypot(i.clientX-o.clientX,i.clientY-o.clientY)
   const mid=i=>[(o.clientX+i.clientX)/2,(o.clientY+i.clientY)/2]
   const start=ground(...mid(p),v)
   v.z=clamp(v.z*len(e)/Math.max(1,len(p)),base/160,base/23)
   shift(v,start,ground(...mid(e),v))
  }else if(e.buttons===2||e.shiftKey){
    v.a+=dx*.005;v.e=clamp(v.e+dy*.004,.49,1.29)
  }else shift(v,ground(p.clientX,p.clientY,v),ground(e.clientX,e.clientY,v))
  touches.set(e.pointerId,e);snap()
 }
 requestAnimationFrame(draw)
 return {
  focus(pos,angle,near=false){pose={pos,angle,near};fly(compose(pose))},
  reset(){pose=null;fly(home)},
  restore(s){pose=s.pose;fly(pose?compose(pose):s.view)},
  save:()=>({view:{...(travel?goal:v)},pose}),
  zoom,refresh(visible){
    rail=visible?Math.min(178,w*.131):0
    dirty=true
  },
  getStats:()=>({...renderer.info.render,...v,flying:!!travel,time:clock.value})
 }
}




