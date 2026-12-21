import * as T from 'three'
import {prepareVisibility} from './visibility'
import {land,terrainFor,clamp,sin,cos,hypot,PI} from './land'
import {build} from './model'
import {placeSites} from './marker-layout'
import {getGlassEngine,setGlassSceneStamp} from './components/liquid-glass/engine'
export { terrainFor } from './land'
export { expand } from './capacity.js'
export function world(canvas,night=false,onNavigate,terrain=terrainFor()){
 const {scale,turn=0,radius}=terrain
 const reach=Math.max(160,scale*(radius||74)*(matchMedia('(max-width:720px)').matches?5.8:2.45))
 const range=scale*(radius||76)
 const scope=canvas.closest('[data-atlas-root]')??document
 setGlassSceneStamp(0)
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(30,1,.4,Math.max(720,reach*3.8))
 camera.up.set(0,0,1)
 const renderer=new T.WebGLRenderer({canvas,preserveDrawingBuffer:true,antialias:true,powerPreference:'high-performance'})
 renderer.shadowMap.enabled=true
 renderer.shadowMap.type=T.PCFShadowMap
 renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true
 const light=new T.DirectionalLight(0xffddba,2.94)
 light.position.set(-86,-30,102).multiplyScalar(scale)
 light.castShadow=true
 const mobile=matchMedia('(max-width:720px)').matches
 light.shadow.mapSize.setScalar(Math.min(renderer.capabilities.maxTextureSize,mobile?2048:3072))
 Object.assign(light.shadow.camera,{left:-78*scale,right:78*scale,top:78*scale,bottom:-78*scale,near:1,far:285*scale})
 light.shadow.camera.updateProjectionMatrix()
 light.shadow.bias=-.00018;light.shadow.normalBias=.074;light.shadow.radius=1.4
 const sky=new T.HemisphereLight(0xdfeeff,0xa192ad,1.42);sky.position.set(0,0,1)
 scene.add(sky,light)
 scene.background=new T.Color(0x98b8c8)
 scene.fog=new T.Fog(0xa7bfd0,130,220)
 // Keep the same sun direction and static shadow map. Vary incident light
 // and material uniforms without rebuilding geometry or compiling a variant.
 const dusk={value:night?1:0}
 const ownedTextures=new Set()
 const atlas=new T.Group()
 atlas.scale.set(scale,scale,Math.sqrt(scale))
 atlas.rotation.z=turn
 scene.add(atlas)
 const clock=land(atlas,dusk,ownedTextures,terrain),animate=build(atlas,clock,dusk,terrain)
 const daylight=light.color.clone(),moon=new T.Color(0xa5caff)
 const skyDay=sky.color.clone(),skyNight=new T.Color(0x8eaef3)
 const bounceDay=sky.groundColor.clone(),bounceNight=new T.Color(0x805973)
 const air=scene.fog.color.clone(),horizon=scene.background.clone(),nightFog=new T.Color(0x263e61)
 function illuminate(n){
   dusk.value=n
   light.intensity=2.94+(1.13-2.94)*n
   light.color.lerpColors(daylight,moon,n)
   sky.intensity=1.42+(.51-1.42)*n
   sky.color.lerpColors(skyDay,skyNight,n)
   sky.groundColor.lerpColors(bounceDay,bounceNight,n)
   scene.fog.color.lerpColors(air,nightFog,n)
   scene.background.lerpColors(horizon,nightFog,n)
 }
 let evening=night?1:0
 let target=evening
 illuminate(evening)
 // Spatial batches share their vertex buffers, normals and wind attributes.
 // Frustum cull individual tiles in the close view without changing LOD.
 // Put the opaque foreground ahead of procedural terrain and water. Early
 // depth rejection saves the hidden fragment work; retain all PCF samples.
 for(const m of atlas.children){
   if(m.isMesh && m.castShadow && m.material.side===T.DoubleSide)m.renderOrder=-1
 }
 const updateVisibility=prepareVisibility(atlas)
 const home={x:0,y:-1.45,h:2.4,a:-.092,e:.757,z:1}
 const v={...home},goal={...v},rendered={...v}
 let rail=0,railGoal=0,withIndex=false,w,h,dirty=true,last=-1,travel=null,pose=null,base,prevTime=performance.now()
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 let paused=false, pending=0
 function schedule(){if(!pending&&!document.hidden) pending=requestAnimationFrame(draw)}
 const touches=new Map(),point=new T.Vector3()
 const units=(z)=>base/z
 function size(){
  w=canvas.clientWidth;h=canvas.clientHeight
  invalidateLayout()
  railGoal=withIndex?Math.min(214,w*.16):0
  base=Math.min(105,Math.max(68,114*h/w))
  camera.aspect=w/h
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.65,Math.sqrt(3200000/w/h)))
  renderer.setSize(w,h,false)
  if(paused)schedule()
  if(pose){Object.assign(goal,compose(pose));travel=null}
  dirty=true
 }
 window.addEventListener('resize',size)
 function visibilityChanged(){
   if(!document.hidden){dirty=true;prevTime=performance.now();schedule()}
 }
 document.addEventListener('visibilitychange',visibilityChanged)
 function compose({pos,angle,near}){
  const [x,y,height]=pos
  const vertical=w<720
  const frame=near? (vertical?42:29) :Math.max(42,27*h/w)
  const shift=near&&!vertical&&!onNavigate?Math.min(226,w*.216)*frame/h:0
  return {x:x+cos(angle)*shift,y:y+sin(angle)*shift,h:height-(near&&vertical?5.5:0),e:near?(height>10?.698:.577):.82,a:angle,z:base/frame}
 }
 function fly(target){
   const dist=hypot(v.x-target.x,v.y-target.y)
   Object.assign(goal,target)
   goal.a+=Math.round((v.a-goal.a)/(PI*2))*PI*2
    // Keep a little air under a long flight. The duration is based on both
    // ground distance and heading change, so a nearby turn never snaps.
    // A wide departure already shows its neighbours. Subtract the existing
    // framing from the climb; keep a long flight at survey altitude until
    // its approach. Do not multiply the draw load with the world radius.
    const framing=Math.min(units(v.z),units(goal.z))
    const lift=clamp(dist*.52-Math.max(0,framing-38)*.59,Math.min(8,dist*.22),76)
    travel={start:performance.now(),elapsed:0,from:{...v},span:clamp(880+dist*11.4+Math.abs(goal.a-v.a)*105,880,1830),lift}
 }
 function snap(){travel=pose=null;Object.assign(goal,v);dirty=true}
 function cameraTick(t){
  if(travel){
    const {span,from,lift}=travel
    // A shader compile or tab switch must not vault across the middle of a
    // flight. Retain the quintic trajectory and final pose, absorb long gaps.
    const dt=Math.max(0,t-travel.start)
    travel.start=t
    travel.elapsed+=Math.min(dt,50)
    const f=reduced.matches?1:clamp(travel.elapsed/span)
    // Quintic smoothstep gives zero velocity and zero acceleration at both
    // ends. A short parabolic lift makes the camera travel over, rather than
    // through, the terrain between districts.
    const u=f*f*f*(10+f*(6*f-15)),arc=4*u*(1-u)
    for(const k in v)v[k]=from[k]+(goal[k]-from[k])*u
    // A restrained banking gesture makes a turn feel like a camera flight.
    // It vanishes at both ends, so the destination never lands off-angle.
    const turn=goal.a-from.a
    const dx=goal.x-from.x,dy=goal.y-from.y
    const bend=arc*Math.sin(turn)*.063
    v.a+=arc*Math.sin(turn)*.08
    v.x-=dy*bend
    v.y+=dx*bend
    v.h+=arc*Math.min(3.2,lift*.045)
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
 let obstacles=[],directory=null,layoutDirty=false,markers=null,north=null
 function invalidateLayout(){markers=null;layoutDirty=true}
 // Label geometry changes with the directory and fonts, not with every
 // camera pose. Read it once per layout to avoid synchronous style flushes.
 const markerSizes=new ResizeObserver(invalidateLayout)
 document.fonts?.addEventListener('loadingdone',invalidateLayout)
 // Filtering can resize the index without a camera change. Recheck
 // occlusion against the new bounds on the next frame.
 const watchIndex=new ResizeObserver(()=>{layoutDirty=true})
 size()
 function project(){
   const frame=units(v.z),distance=frame/(2*Math.tan(PI/12))
   camera.position.set(v.x+distance*sin(v.a)*cos(v.e),v.y-distance*cos(v.a)*cos(v.e),v.h+distance*sin(v.e))
   // Clip only geometry hidden behind fully opaque fog. This tightens the
   // per-cell CPU frustum too; distant districts cost nothing from street level.
   camera.far=distance+frame*1.42+1
   camera.lookAt(v.x,v.y,v.h);camera.setViewOffset(w,h,-rail*.5,0,w,h);camera.updateMatrixWorld()
   scene.fog.near=distance+frame*.15
   scene.fog.far=distance+frame*1.42
   if(!markers){
     markers=Array.from(scope.querySelectorAll('[data-pos]'),el=>{
       markerSizes.observe(el)
       return {el,width:el.offsetWidth,height:el.offsetHeight,pos:el.dataset.pos.split(',').map(Number)}
     })
     markers.sort((a,b)=>Number(b.el.hasAttribute('data-selected'))-Number(a.el.hasAttribute('data-selected')))
     north=scope.querySelector('#north')
   }
   const occupied=[]
   // Keep stops outside clickable overlays. Only read bounds when layout
   // changes, before writing any marker positions.
   if(layoutDirty){
     const el=scope.querySelector('.directory')
     if(el!==directory){
       watchIndex.disconnect();directory=el
       if(el)watchIndex.observe(el)
     }
     obstacles=Array.from(scope.querySelectorAll('.directory,header,nav,.strip-card,#show,[data-map-obstacle]'))
       .filter(el=>el.offsetWidth>0).map(el=>el.getBoundingClientRect())
     const tutor=document.querySelector('.terra-tutor-trigger')
     if(onNavigate && tutor?.offsetWidth)obstacles.push(tutor.getBoundingClientRect())
     layoutDirty=false
   }
   if(onNavigate){
     const sites=markers.map(({el,width,height,pos})=>{
       const p=point.set(...pos).project(camera)
       return {el,width,height,x:(1+p.x)*w*.5,y:Math.abs(p.z)<=1?(1-p.y)*h*.5:-1000,
         priority:Number(el.dataset.priority),wasFull:el.style.visibility==='visible'&&!el.hasAttribute('data-compact')}
     })
     for(const {el,span,width,height,x,y} of placeSites(sites,w,h,obstacles)){
       if(span){
         el.toggleAttribute('data-compact',span===height)
         const narrow=span<width && span>height ? span+'px' : ''
         if(el.style.getPropertyValue('--label')!==narrow)el.style.setProperty('--label',narrow)
       }
       el.style.transform=span?'translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%)':'translate3d(-2000px,-2000px,0)'
       el.style.visibility=span?'visible':'hidden'
     }
     return
   }
   for(const {el,width,height,pos:[x,y,z]} of markers){
     const p=point.set(x,y,z).project(camera)
     const rawX=(1+p.x)*w*.5,Y=(1-p.y)*h*.5
     let X=rawX,top=Y,visible=false
     for(const step of [0,1,-1,2,-2,3,-3]){
       top=Y+step*(height+6)
       X=rawX
       if(top<height*.3+5||top>h-height*.7-5)continue
       for(const box of obstacles){
         if(top+height*.7<box.top-9||top-height*.3>box.bottom+9||X+width*.5<box.left-9||X-width*.5>box.right+9)continue
         if(box.left<w*.1&&box.width<w*.62)X=box.right+width*.5+11
         else if(box.width>w*.5)top=box.top-height*.7-11
         else X=box.left-width*.5-11
       }
       if(Math.abs(X-rawX)>230||Math.abs(top-Y)>145||X<width*.5+2||X>w-width*.5-2||top<height*.3+5)continue
       if(obstacles.some(b=>X+width*.5>b.left-6&&X-width*.5<b.right+6&&top+height*.7>b.top-6&&top-height*.3<b.bottom+6))continue
       if(!occupied.some(([u,v,W])=>Math.abs(X-u)<(width+W)*.5+7&&Math.abs(top-v)<height+6)){visible=true;break}
     }
     visible=visible&&rawX>0&&rawX<w&&Y>0&&Y<h&&p.z<=1&&p.z>=-1
     if(visible)occupied.push([X,top,width])
     // Keep the marker measurable, but outside IntersectionObserver's
     // viewport when occluded. Hidden buttons must not melt into neighbours.
     el.style.transform=visible?'translate3d('+X+'px,'+top+'px,0) translate(-50%,-30%)':'translate3d(-2000px,-2000px,0)'
     el.style.visibility=visible?'visible':'hidden'
     if(visible&&(X!==rawX||top!==Y)){
       el.style.setProperty('--line',hypot(rawX-X,Y-top)+'px')
       el.style.setProperty('--angle',Math.atan2(Y-top,rawX-X)+'rad')
     }else if(el.style.getPropertyValue('--line'))el.style.removeProperty('--line')
   }
   if(north)north.style.transform='rotate('+Math.atan2(sin(v.a),cos(v.a)*sin(v.e))+'rad)'
 }
 // Own the animation clock while navigating. Queue the world first so a
 // spring already in flight can be folded into this same presentation.
 function present(t,changed){
   renderer.render(scene,camera)
   Object.assign(rendered,v)
   if(changed){
     setGlassSceneStamp(renderer.info.render.frame)
     getGlassEngine()?.presentAtlas(t)
   }
 }
 // Under load Edge sometimes hands out several overdue callbacks
 // 1–4 ms apart after a long wait. Avoid reloading every glass texture in
 // that burst. Never defer twice, never defer release or a layout change.
 // Outside the short recovery window there is no frame-rate limit.
 let lastStart=-Infinity,lateAt=-Infinity,deferred=false
 function draw(t,urgent=false){
   pending=0
   if(document.hidden)return
   // A direct link or resize needs a single backing frame. Do not advance
   // the camera or the environment clock under a modal experiment.
   if(paused){
     if(dirty||!renderer.info.render.frame){
       project()
       if(renderer.info.render.frame>0)updateVisibility(camera,units(v.z))
       present(t,true)
       dirty=false
     }
     return
   }
   schedule()
   const now=performance.now()
   if(now-t>13)lateAt=now
   if(!urgent&&!layoutDirty&&!reduced.matches&&!deferred&&now-lateAt<320&&now-lastStart<10){
     // Leave the camera, accumulated input, travel and clock untouched.
     deferred=true
     return
   }
   deferred=false
   const framing=rail!==railGoal
   if(framing){
     rail=reduced.matches||Math.abs(railGoal-rail)<.3?railGoal:
       rail+(railGoal-rail)*(1-Math.exp(-Math.min(35,t-last)/75))
   }
   const moving=cameraTick(t)||framing
   const changing=evening!==target
   if(changing){
     const step=reduced.matches?1:clamp((t-prevTime)/410,0,.125)
     evening=target?Math.min(1,evening+step):Math.max(0,evening-step)
     illuminate(evening*evening*(3-2*evening))
   }
   const changed=moving||dirty||layoutDirty||changing
   if(!changed&&(reduced.matches||t-last<40))return
   lastStart=now
   if(!reduced.matches)clock.value+=clamp((t-prevTime)*.001,0,.08)
   prevTime=last=t
   if(moving||dirty||layoutDirty){
     project()
     if(renderer.info.render.frame>0)updateVisibility(camera,units(v.z))
     dirty=false
   }
   animate(clock.value)
   present(t,changed)
 }
 const clampPos=q=>{q.x=clamp(q.x,-range,range);q.y=clamp(q.y,-range,range)}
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
   q.z=clamp(q.z*k,base/(onNavigate?reach:Math.min(160,Math.max(95,base*1.45))),base/23)
   shift(q,p,ground(x,y,q))
   onNavigate?.(units(q.z),q.x,q.y,true)
 }
 canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:1),-160,160)*.00186),e.clientX,e.clientY)}
 canvas.oncontextmenu=e=>e.preventDefault()
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);touches.set(e.pointerId,e);snap()}
 canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
   if(!touches.delete(e.pointerId)||touches.size||!dirty||paused||document.hidden)return
   // Commit any last coalesced move before another action can snapshot
   // the camera. Do not create a second animation loop or a duplicate frame.
   if(pending)cancelAnimationFrame(pending)
   draw(performance.now(),true)
 }
 canvas.onpointermove=e=>{
  const p=touches.get(e.pointerId);if(!p)return
  const dx=e.clientX-p.clientX,dy=e.clientY-p.clientY
  if(touches.size===2){
   const o=[...touches.values()].find(i=>i!==p),len=i=>hypot(i.clientX-o.clientX,i.clientY-o.clientY)
   const mid=i=>[(o.clientX+i.clientX)/2,(o.clientY+i.clientY)/2]
   const start=ground(...mid(p),v)
   v.z=clamp(v.z*len(e)/Math.max(1,len(p)),base/reach,base/23)
   shift(v,start,ground(...mid(e),v))
  }else if(e.buttons===2||e.shiftKey){
    v.a+=dx*.005;v.e=clamp(v.e+dy*.004,.49,1.29)
  }else shift(v,ground(p.clientX,p.clientY,v),ground(e.clientX,e.clientY,v))
  touches.set(e.pointerId,e);snap()
  onNavigate?.(units(v.z),v.x,v.y,touches.size===2)
 }
 schedule()
 return {
  dispose(){
    cancelAnimationFrame(pending)
    window.removeEventListener('resize',size)
    document.removeEventListener('visibilitychange',visibilityChanged)
    document.fonts?.removeEventListener('loadingdone',invalidateLayout)
    markerSizes.disconnect();watchIndex.disconnect()
    canvas.onwheel=canvas.oncontextmenu=canvas.onpointerdown=canvas.onpointermove=null
    canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=null
    const resources=new Set(ownedTextures)
    scene.traverse(obj=>{
      if(obj.geometry)resources.add(obj.geometry)
      if(obj.isInstancedMesh)resources.add(obj)
      if(obj.material)for(const m of [obj.material].flat()){
        resources.add(m)
        for(const value of Object.values(m))if(value?.isTexture)resources.add(value)
      }
    })
    for(const resource of resources)resource.dispose()
    light.shadow.dispose()
    renderer.dispose()
    if(!renderer.getContext().isContextLost())renderer.forceContextLoss()
  },
  setPaused(on){
    if(on===paused)return
    paused=on
    touches.clear()
    if(!on){
      prevTime=performance.now()
      if(travel)travel.start=prevTime
      dirty=true
      schedule()
    }
  },
  height:clock.height,
  setExploration(stops,segments){
    if(!clock.explore(stops,segments))return
    dirty=true
    if(!paused)schedule()
  },
  setNight(on){target=on?1:0},
  focus(pos,angle,near=false){pose={pos,angle,near};fly(compose(pose))},
  frame(center,span){
   const x=Number(center[0])||0,y=Number(center[1])||0
   const extent=clamp(Number(span)||54,54,reach)
   pose=null
   fly({x,y,h:4,a:-.092,e:.82,z:base/extent})
  },
  reset(){pose=null;fly(home)},
  restore(s){pose=s.pose;fly(pose?compose(pose):s.view)},
  save:()=>({view:{...(travel?goal:v)},pose}),
  zoom,refresh(visible){
    invalidateLayout();markerSizes.disconnect()
    withIndex=visible
    railGoal=visible?Math.min(214,w*.16):0
    if(last<0)rail=railGoal
    dirty=true
  },
  getStats:()=>({...renderer.info.render,rail,dusk:dusk.value,programs:renderer.info.programs?.length,memory:{...renderer.info.memory},...rendered,flying:!!travel||rail!==railGoal,time:clock.value})
 }
}
