import * as T from 'three'
import {inland,kinds,layoutOf} from './composition.js'
import {frontier} from './frontier.js'
import {capacity,surface,survey} from './capacity.js'
export const {sin,cos,atan2,hypot,abs,max,min,pow,floor,PI}=Math, tau=PI*2
export const clamp=(x,a=0,b=1)=>max(a,min(b,x))
let seed=7543
export const rnd=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
const v=Float32Array.from({length:65536},()=>rnd()*2-1)
const terrainSeed=seed
export function noise(x,y){
 const i=floor(x),j=floor(y),k=(i+256*j)&65535
 x-=i;y-=j;x*=x*(3-2*x);y*=y*(3-2*y)
 return (v[k]*(1-x)+v[k+1&65535]*x)*(1-y)+(v[k+256&65535]*(1-x)+v[k+257&65535]*x)*y
}
const ridge=(x,y)=> 1-abs(noise(x,y))
// Long tectonic ridges with lateral spurs, cut by downhill gullies.
function massif(x,y){
 // Broad tectonic folds. Each segment has its own cross section and an
 // asymmetric shoulder. Joining them smoothly keeps the cirques open.
 const a=x+1.02*noise(.15*x,.103*y)+.23*noise(.49*x,.25*y)
 const b=y+1.25*noise(.12*x+2,.145*y)+.32*noise(.32*x,.39*y)
 let z=0
 for(const [X,Y,U,V,H,K,W] of crags){
   const dx=U-X,dy=V-Y,t=clamp(((a-X)*dx+(b-Y)*dy)/(dx*dx+dy*dy))
   const u=a-X-t*dx,v=b-Y-t*dy
   const r=(Math.sqrt(u*u+v*v+.69)-.83)/(W+clamp((u*dy-v*dx)*.06)*1.95)
   if(r>1)continue
   const h=(H+(K-H)*t)*(1-r)*(1-r*r*.55)
   const join=max(0,1-abs(h-z)/2.2)
   z=max(z,h)+.55*join*join*clamp(min(z,h))
 }
 const flow=x+.35*y+1.34*noise(.17*x,.091*y)+.19*noise(x*.92,y*.42)
 const channel=pow(ridge(flow*.5,y*.123),4)
 const bedding=z*.49+x*.21-.13*y+.32*noise(x*.46,y*.28)
 const rib=sin(bedding*4.1)+.38*sin(8.2*bedding)
 const flank=clamp(z*.34)*clamp((16-z)*.28)
 // A broken summit and two opposing rock faces. Bias the erosion
 // down each face so long spurs fan out from the saddle.
 const fall=a+36+(b-32)*.41
 const shoulder=clamp((z-5)*.23)
 const joint=fall+.57*noise(.43*a,.2*b)
 const spurs=pow(ridge(joint*.37,.087*b),3)
 const crest=1.65*clamp(1-abs(joint+2.75)*.36-abs(b-31.8)*.35)
             -1.12*clamp(1-abs(fall-.85)*.71-abs(b-33)*.22)
 return max(0,z*.914+.72*noise(x*.26,y*.21)*clamp(z*.5)+shoulder*(crest+.83*spurs-.61*noise(joint*.86,b*.23))+
   flank*(.49*noise(flow*1.09,y*.48)-1.63*channel+.32*rib+.58*noise(flow*.48,y*.18)))
}
const crags=[
 [-57,21,-46,24,2,9,7],[-46,24,-40,31,9,13,8],[-40,31,-36,33,13,15,8],
 [-36,33,-31,29,15,9,8],[-36,33,-32,32,15,13.1,4.7],[-31,29,-26,32,9,11,6],[-26,32,-16,24,11,2,6],
 [-46,24,-49,13,9,4,6],[-40,31,-40,23,13,8,5],[-40,23,-44,17,8,4,4],
 [-31,29,-27,19,9,3,5],[-36,33,-42,39,14,6,7],[-36,33,-33,23,14,6,4],
 [-49,27,-51,33,6,4,6],[-33,23,-36,19,6,4,3],[-26,32,-22,23,11,5,4]]
const peaks=[[15,34,9,9,11],[22,28,9,9,8],[49,21,8,9,7],[48,8,8,8,6],[34,-34,6,8,8]]
export const pads=[[-32,14,7,5.2],[0,29,5,4],[-33,-22,7,3],[31,3,6,2.2],[25,-22,5,1.5]]
// Meander long streams and open river mouths only away from foundations.
// Shipping lanes keep a clear corridor even at the most eccentric phase.
function catchment(x,y,phase,rough,kind) {
 const bend=sin(phase+y*.135)*3.2+1.44*sin(phase*.7+y*.42)
 const channel=kind==='valley'?abs(y-.28*x-3.1*sin(x*.29+phase))-1.55 :
   y< -5?abs(x-3-4*sin(y*.22)-2*sin(y*.45)-bend)-1.75 :
   x< -9&&x> -49?abs(y+5+.72*x-2.7*sin(x*.26)-.58*bend)-1.38:100
 const branch=y< -24&&x> -15 ? abs(x+3+(y+24)*.51-bend)-.79:100
 const outlet=kind==='isles'?abs(x+13+5*sin(y*.2+phase))-2.36:100
 return min(channel,branch,outlet)+rough*.28
}
export function field(x,y,terrain){
 const phase=terrain?.phase??0
 const n=noise(x*.14,y*.14),m=noise(x*.37,y*.37),f=noise(x*.96,y*.96)
 const rough=n*2.1+m*.95+f*.48+noise(x*2,y*2)*.19
 const el=(a,b,w,h)=>min(w,h)*(1-Math.sqrt(((x-a)/w)**2+((y-b)/h)**2))
 const desert=clamp(el(-35,-27,38,27)*.11+rough*.1+.35)
 const fire=clamp(el(40,14,25,23)*.12+rough*.12+.28)
 const ice=clamp(el(-36,29,32,20)*.12+rough*.08+.4)
 const coast=max(el(0,3,37,32),el(-34,23,27,21),el(-50,9,14,14),el(-4,33,25,16),el(37,11,22,23),el(17,-21,29,20),el(-36,-18,23,24),el(-20,-25,17,19),el(3,-33,13,14),el(48,-7,16,8),el(42,-30,10,7),el(-58,-29,7,5),el(-57,34,9,6),el(59,24,6,6),el(-21,46,6,4),el(-26,-47,7,4),el(20,48,6,3))
 const lake=max(el(0,0,16.5,13),el(-11,5,9,6),el(8,-8,9,8),el(36,-24,9,9),el(33,-31,9,12),el(-59,-17,12,6),el(-19,-26,4.2,2.86))
 const river=catchment(x,y,phase,rough,terrain?.kind)
 const outer=clamp((hypot(x,y)-30)*.067)
 const tide=outer*(4.8*noise(.056*x+phase,.039*y-phase)+2.4*sin(.14*x+.27*y+phase))
 const coastEdge=coast+rough*1.6+tide
 let edge=min(coastEdge,-lake+rough*.8,river)
 // Preserve both animated ship tracks, including the turning circles.
 if(x>28&&y< -18)edge=min(edge,hypot((x-36.87)*2,y+29.5)-6.7,
    hypot((x-42)*.48,y+43)-6.25,hypot((x-52)*.67,y+41)-4.8)
 if(y< -44)edge=min(edge,hypot((x+5)*.46,y+51)-6.3)
 let z=min(edge*.54,1.4)+min(edge*.12,1.5)+max(0,edge)*.014+(rough*.45+noise(x*.062,y*.062)*1.6)*clamp(edge*.33)
 let mt=0
 for(const [cx,cy,rx,ry,h] of peaks){
   const a=(x-cx)/rx,b=(y-cy)/ry
   if(abs(a)>1.5||abs(b)>1.5)continue
   const u=a+.1*n+.43*sin(phase+cx*.48),v=b+.08*m+.34*cos(phase+cy*.54)
   const spur=clamp((abs(u)+abs(v))*.68)*.21*ridge(2.45*u+phase,v+.64*u)
   const d=Math.sqrt(.023+u*u+.89*v*v+.36*u*v)-.15
   mt=max(mt,h*(1-1.1*d+.105*n+.042*m+.018*f+spur))
 }
 mt*=.88+.12*ridge(x*.32,y*.21)+.04*ridge(x*.94,y*.76)
 if(x< -11&&y>7)mt+=massif(x+4.5*sin(phase+.088*y),y+3.4*cos(phase+.082*x))*.96
 z+=mt*clamp(edge*.28)
 if(desert){
   const k=clamp((noise(x*.085+3,y*.092)+.14+rough*.028)*1.3)
   z+=(1.9+floor(k*3)*1.43+.45*sin(x*.79-y*.94+n*1.9)-z*.76)*desert*clamp(edge*.25)
 }
 const r=hypot((x-39)*.9,y-15)+rough*.48
 if(fire)z+=fire*(max(0,13-r*.89)+.42*rough*clamp((r-3)*.26)-clamp((4-r)/1.35)*4.3+max(0,9-r)*.15*n)
 for(const [a,b,l,h] of pads) {
   const t=clamp((l+2.8-hypot(x-a,y-b))/3.6)
   z+=(h-z)*t*t*(3-2*t)
 }
 // Quay, civic terrace and upper neighbourhood follow one continuous slope.
 if(x>13&&x<30&&y< -13&&y> -31){
   const f=clamp(min(x-13,30-x,-y-13,y+31)*.46)
   const h=1.29+clamp((20-x)*.34)*.93+clamp((y+21)*.32)*.88
     -clamp((x-25.8)*.48)*.95-clamp((-y-26)*.35)*.23
   z+=(h-z)*f*f*(3-2*f)
 }
 if(x>27.7&&x<31&&y> -29.65&&y< -18.75){
   z=min(z,.27+max(0,abs(y+24.2)-5.05)*3+max(0,28.1-x)*2)
 }
 if(y>3&&y<11&&abs(x+32)<1.7)z=min(z,1.37+.43*(y-3)+max(0,abs(x+32)-.83)*2)
 return [z,desert,fire,ice,r,n,m,f]
}
// Reflect only a narrow strip of the seabed around each coast. A shallow
// underwater shelf must disappear before the survey's rectangular limit.
function shallows(h,x,y){
 const deep=min(0,h)
 const rim=clamp((76.6-max(abs(x),abs(y)))*.15)
 return 255*clamp(.99+deep*(.109-.024*deep))*rim*rim*(3-2*rim)
}
const step=.32, size=481, offset=(size-1)/2
// Native coordinates are used by the mesh builders and boat tracks.
function readGrid(A,x,y){
 x=clamp(x/step+offset,0,size-1.001);y=clamp(y/step+offset,0,size-1.001)
 const i=floor(x),j=floor(y),k=i+j*size
 x-=i;y-=j
 return (A[k]*(1-x)+A[k+1]*x)*(1-y)+(A[k+size]*(1-x)+A[k+size+1]*x)*y
}
// Compatibility export for offline audits. Live samplers retain their own
// grid so comparing two worlds never changes the first one's coordinates.
let current=()=>-12
export function H(x,y){return current(x,y)}
// Course identity chooses the coast once. Never use progress, title edits or frame time.
// A comparison URL only changes the local view, it never writes the course recipe.
export function terrainFor(project,override,lessonCount){
 const count=lessonCount??project?.regions?.reduce((sum,r)=>sum+r.nodes.filter(n=>!n.teaching_role||n.teaching_role==='lesson').length,0)
 const key=String(project?.atlas_world?.seed||project?.id||'')
 let code=0
 for(const letter of key)code=(Math.imul(code,31)+letter.charCodeAt(0))>>>0
 const kind=kinds.includes(override)?override:kinds[code%kinds.length]
 const phase=(code%1021)/1021*tau
 return {...(count?capacity(count):{scale:1,radius:0}),kind,phase,turn:layoutOf(kind).bearing+.31*sin(phase)}
}

// Extend the height field itself so normals, water depth, pick targets and
// vegetation all agree. Preserve the inner lake, settlements and shipping lanes.
export function shelf(row,x,y,{kind,phase}){
 const sound=kind==='sound'||kind==='isles'
 if(kind==='basin'||kind==='valley'||(sound ? y>60||y< -70||x<29&&x> -28 : y<21&&y> -23))return row
 const n=row[5],m=row[6],f=row[7]
 const u=x+n*1.65+m*.58+sin(y*.22+phase)*1.6
 const v=y+m*.88+f*.38+cos(x*.17+phase)*2
 const lobe=(a,b,w,h,s=0)=>min(w,h)*(1-hypot((u-a)/w,(v-b+(u-a)*s)/h))
 let edge,height
 if(sound){
   // Overlapping spits enclose long tidal sounds cut by oblique channels.
   edge=x>0 ? max(lobe(54,31,17,8,-.8),lobe(59,11,12,5,.54),
     lobe(55,-13,15,5.6,.48),lobe(56,-25,11,4,.15),lobe(48,-19,6,15,-.34))
     : max(lobe(-54,-33,16,6,-.57),lobe(-60,-24,10,5,.41),
     lobe(-51,-44,14,4.6,-.44),lobe(-63,1,8,7))
   height=1.4+.42*n+.31*m+.15*f+max(0,edge)*(.36+.19*sin(x*.49-y*.3))
 }else{
   const shelf=y>0?max(lobe(21,46,44,17,-.13),lobe(-19,49,23,8,.17),lobe(26,57,15,11,.24))
     :max(lobe(-23,-45,19,14,.35),lobe(-10,-52,6,12,.35))
   edge=min(shelf,-max(lobe(9,47,9,5,.11),lobe(32,47,6,10,-.5),lobe(-23,-47,8,4,.29)))
   const crest=abs(v-(y>0?54:-52)-4*sin(u*.17+phase)-.1*u)
   height=3.4+1.23*n+.63*m+.27*f+max(0,8-crest)*(.57+.26*ridge(u*.42,v*.2))
 }
 // Keep the southern passage open even when a glacial headland turns west.
 if(y< -36&&x<15)edge=min(edge,hypot((x+5)*.51,y+51)-7.5+.76*n+.45*m)
 if(y< -18&&x>28)edge=min(edge,hypot((x-36.87)*2,y+29.5)-6.7,hypot((x-42)*.48,y+43)-6.25,hypot((x-52)*.67,y+41)-4.8)
 if(sound&&x<0)edge=min(edge,hypot((x+58)*.74,y+17)-4+.7*n)
 // Fade below sea level, including at the height texture's rim. Abrupt
 // cutoffs here would leave square patches of turquoise in deep water.
 const margin=sound?min(54-y,y+62,abs(x)-38):abs(y)-31
 edge=min(edge,margin+.97*n+.44*m,2*(74-max(abs(x),abs(y)))+n)
 const z=min(height,.72*edge+.54*min(0,edge))+.17*f-max(0,max(abs(x),abs(y))-68)**2*.14
 if(z<=row[0]||z< -9)return row
 const cover=clamp((z-row[0])*.37)
 row[0]=z
 row[1]*=1-cover
 row[2]*=1-cover
 row[3]+=((sound?0:clamp(.3+z*.09))-row[3])*cover
 return row
}

// Two one-byte channels on the terrain, baked only on learning changes.
// R is cool haze, G warm light. Never use the route to infer a completion.
export function explorationField(geometry,size=481,step=.32){
 const offset=(size-1)/2
 const data=new Uint8Array(size*size*2)
 const light=new T.BufferAttribute(data,2,true).setUsage(T.DynamicDrawUsage)
 geometry.setAttribute('discovery',light)
 let last
 function dab(x,y,r,channel,peak){
   const u=x/step+offset,v=y/step+offset,a=r/step
   for(let j=max(0,Math.ceil(v-a));j<=min(size-1,v+a);j++){
     const dy=(v-j)**2
     for(let i=max(0,Math.ceil(u-a));i<=min(size-1,u+a);i++){
       const distance=(dy+(u-i)**2)/(a*a)
       if(distance>=1)continue
       const k=(j*size+i)*2+channel
       data[k]=max(data[k],peak*(1-distance)**2)
     }
   }
 }
 return (stops,segments)=>{
   const key=JSON.stringify([stops,segments])
   if(key===last)return false
   last=key
   data.fill(0)
   const radius=stops.length>90?3.8:5.4
   for(const [x,y,state] of stops){
     if(!state)dab(x,y,radius,0,215)
     else{
       dab(x,y,radius*.95,1,state===2?220:105)
       if(state===2)dab(x,y,1.4,1,255)
     }
   }
   for(const [x,y,u,v,active] of segments){
     const d=hypot(u-x,v-y),steps=Math.ceil(d/.39)
     for(let i=1;i<steps;i++){
       const t=i/steps,s=sin(PI*t)*min(d*.11,2.3)
       const a=x+(u-x)*t+(y-v)*s/d,b=y+(v-y)*t+(u-x)*s/d
       dab(a,b,active?.98:.67,1,active?204:120)
     }
   }
   light.needsUpdate=true
   return true
 }
}

export function land(scene,dusk,ownedTextures=new Set(),terrain=terrainFor()){
 // A course or map switch remounts the scene. Keep settlements on their anchors.
 seed=terrainSeed
 const A=new Float32Array(size*size)
 const nativeHeight=(x,y)=>readGrid(A,x,y)
 const glacier=terrain.kind==='highlands',coast=terrain.kind==='sound'||terrain.kind==='isles'
 const nightHeat=new Uint8Array(A.length)
 const pos=[],col=[],idx=[],tex=new Uint8Array(size*size),fields=[]
 // Narrow rock spines visible beyond the north coast. They belong to the
 // same height field as the mainland, so tide lines and occlusion match.
 const nativeZ=new Float32Array(A.length)
 const skerries=[[-24,59,6.9,3.6,4.6],[-15,60,4.2,3.2,2.6],[-30,56,2,1.4,1.2],[-38,68,5,3,2],
 [34,55,8.3,2.8,3.4],[42,58,4.8,4.5,5],[49,55,2.4,2,1.7],[54,50,1.5,1.4,1.7],[59,52,3.4,2.2,2.4]]
 const color=new T.Color(),other=new T.Color()
 for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const x=(i-offset)*step,y=(j-offset)*step,k=i+j*size
    const row=field(x,y,terrain)
    nativeZ[k]=row[0]
    shelf(row,x,y,terrain)
    inland(row,x,y,terrain)
    if(y>35){
      const detail=noise(.51*x,.62*y)+.52*noise(x*1.28,y*.72)
      for(const [a,b,w,d,u] of skerries){
        const X=x-a,Y=y-b+.18*X
        if(abs(X)>w+12||abs(Y)>d+10)continue
        const radius=hypot(X/w,Y/d)
        const ht=u*(1-radius**1.6)+detail*.94+.38*noise(x*.73,y*.16)-max(0,radius-1)*3.1
        if(ht>-10&&ht>row[0]){
          row[0]=ht
          row[1]=row[2]=row[3]=0
          row[8]=true
        }
      }
    }
    const z=A[k]=row[0]
    fields.push(row);pos.push(x,y,z);tex[k]=shallows(z,x,y)
 }
 // Settle unstable scree at bake time. Geometry, roads and snow all
 // sample the same final surface, including during a camera flight.
 const drift=new Float32Array(A.length)
 for(let pass=0;pass<5;pass++){
   drift.fill(0)
   for(let j=offset+32;j<offset+142;j++)for(let i=offset-191;i<offset-39;i++){
     const k=j*size+i
     if(A[k]<3.5)continue
     for(const l of [k-1,k+1,k-size,k+size]){
       const excess=A[k]-A[l]-.405
       if(excess>0){drift[k]-=.17*excess;drift[l]+=.17*excess}
     }
   }
   for(let k=0;k<A.length;k++)A[k]+=drift[k]
 }
 // Etch rock strata into the exposed faces, never place loose shards
 // over the snow. Adjacent ledges taper back into the slope.
 for(let j=offset+35;j<offset+139;j++)for(let i=offset-185;i<offset-43;i++){
    const k=i+j*size,z=A[k]
    if(z<4.8)continue
    const x=(i-offset)*step,y=(j-offset)*step
    const d=hypot(A[k+1]-A[k-1],A[k+size]-A[k-size])/(step*2)
    const flow=x+.47*y-.14*z+.52*noise(x*.38,y*.18)
    const planes=noise(flow*.74,z*.21+.078*y)
    const rill=pow(ridge(flow*1.22,z*.23),3)
    const s=clamp((d-.4)*1.7)*clamp((z-4.8)*.46)
    A[k]+=s*(.58*planes-.29*rill+.11*noise(x*1.7-z*.83,y*1.03))
 }
 for(let k=0;k<A.length;k++){
    const [,d,b,s,r,n,m,f]=fields[k],z=pos[k*3+2]=A[k],x=pos[k*3],y=pos[k*3+1]
    const slope=hypot(A[k+1]-A[k-1],A[k+size]-A[k-size])/(step*2)||0
    // Lava keeps a luminous core at night. Bake the broad reflected
    // warmth around the crater and the recessed sandstone court once.
    const dx=x+32,dy=y+24
    const courtyard=max(0,1-(dx*dx+dy*dy)*.024)
    nightHeat[k]=255*clamp(max(0,1-r*.109)**2*(glacier?0:1.6)+.14*courtyard*courtyard)
    const grit=n*.5+m*.3+f*.2, moss=noise(x*.08+3,y*.07)+grit*.3
    const blend=(hex,t)=>color.lerp(other.set(hex),clamp(t))
    color.set(0x548163)
    blend(0xa7b662,.52+moss+.28*grit);blend(0xe0b55f,clamp((-y-6)*.06)*(.7+grit))
    blend(0x386456,(y-10)*.07+n*.3)
    blend(0x63706c,(slope-.51)*1.9);blend(0x5a6e7a,s*.63);blend(0x394756,s*(.54+grit))
    blend(0xdda568,d);blend(0xb75835,d*clamp(slope*1.1-.41));blend(0x77382c,d*clamp((slope-.9)*.75))
    blend(0x572e36,b*.7);blend(0x393345,b*(.86+grit*.42));blend(0x963d2b,b*clamp(grit*1.49+.32))
    if(glacier){
      blend(0x627e92,b*.97)
      blend(0xdaeff2,b*(.59+grit*.48+clamp((z-4)*.12)-slope*.39))
      blend(0x99e3e7,(3.2-r)*2);blend(0x2aa6b2,(2.9-r)*3)
      blend(0x92b4ca,s*clamp((abs(y)-32)*.15))
    }else{
      if(coast)blend(0x328989,(1-b)*(1-d)*(1-s)*clamp((z-1)*.69)*(.58+.25*moss))
      blend(0xff6225,(3.2-r)*2);blend(0xffea3d,(2.9-r)*3)
    }
    blend(0xece1ae,(.89-z)*1.7-slope*.66-b)
    const wind=(A[k+1]-A[k-1])*.36+(A[k+size]-A[k-size])*.2
    const seam=noise(x*.69+y*.33,z*.32+y*.12)+.40*noise(x*1.55-y*.81,z*.78+y*.24)
    const shelf=clamp((z-4)*.24)*s
    blend(0x8c827d,shelf*(.41+seam*.68))
    // Wind leaves exposed faces, but snow collects in the grooves between
    // ribs. Bake the mask at mesh creation, leaving the frame shader alone.
    const scour=shelf*clamp((slope-.64)*.83)*clamp((z-5.6)*.35)
    const fold=noise(x*.68+y*.26-z*.13,z*.18+y*.13)
    blend(0x475969,scour*(.72+fold))
    const snow=clamp(s*.89+min(z-5,7.5)*.103-slope*.54+grit*.27+wind+shelf*(.52*seam-.05)-d*2-b*2-scour*(.31+.48*fold))
    blend(0x7798ae,snow*1.55*(1-b));blend(0xf0f6fe,(snow-.42)*2.34*(1-b))
    // Wind-scoured slopes keep their bedrock. The altitude of the frost
    // line and the sediment bands varies continuously with the course.
    if(glacier){
      const frost=clamp(.54+.32*moss+.24*grit+.17*wind+.13*(z-2)+.009*y-.54*slope-.65*d+.17*sin(x*.23+terrain.phase))
      blend(0x799aab,frost+.38*clamp(1.23-z))
      blend(0xe0f0fa,(frost-.29)*1.86)
    }else if(coast){
      const tidal=clamp(1.45-z+.36*grit)*(1-b)
      blend(0xf8d594,tidal*(.81+.19*sin(y*1.28+terrain.phase+3*moss)))
      blend(0xe6b672,(1-s)*(1-b)*clamp(.49+.74*moss-.38*slope+.31*grit))
    }
    const ao=clamp((A[k+5]+A[k-5]+A[k+size*5]+A[k-size*5])*.25-z,0,1)||0
    if(fields[k][8])color.set(slope>1.14?0x455362:z<1.3?0x64767c:0x517766)
    color.multiplyScalar(1+f*.079+m*.064+(rnd()-.5)*.083-.42*ao)
    col.push(color.r,color.g,color.b)
    if(k%size<size-1&&k<A.length-size&&max(z,A[k+size],A[k+1],A[k+size+1])>-.05){
       const l=k+size
       // Preserve the original seeded settlements when adding offshore faces.
       const seaFace=max(nativeZ[k],nativeZ[k+1],nativeZ[l],nativeZ[l+1])<=-.05
       if((seaFace?grit+.5:rnd())>.5)idx.push(k,k+1,l,k+1,l+1,l)
       else idx.push(k,k+1,l+1,k,l+1,l)
    }
 }
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.setIndex(idx);g.computeVertexNormals()
 g.setAttribute('heat',new T.BufferAttribute(nightHeat,1,true))
 const mesh=new T.Mesh(g,new T.MeshLambertMaterial({vertexColors:true}))
 const time={value:0,explore:explorationField(g),nativeHeight}
 // Small mipmapped tile, sampled in object space so strokes stay put during flights.
 const grains=new Uint8Array(256*256*4)
 for(let j=0;j<256;j++)for(let i=0;i<256;i++){
    function tile(n){
      const a=i*n/256,b=j*n/256,x=floor(a),y=floor(b)
      const at=(u,w)=>v[((x+u)%n)+256*((y+w)%n)]
      const t=a-x,r=b-y
      return (at(0,0)*(1-t)+at(1,0)*t)*(1-r)+(at(0,1)*(1-t)+at(1,1)*t)*r
    }
    const f=tile(8)*.53+tile(16)*.26+tile(32)*.13+tile(64)*.08
    grains.set([128+126*f,128+125*tile(64),128+125*tile(16),255],4*(j*256+i))
 }
 const grainMap=new T.DataTexture(grains,256,256)
 grainMap.wrapS=grainMap.wrapT=T.RepeatWrapping;grainMap.generateMipmaps=true
 grainMap.minFilter=T.LinearMipmapLinearFilter;grainMap.magFilter=T.LinearFilter;grainMap.needsUpdate=true
 mesh.material.onBeforeCompile=shader=>{
   shader.uniforms.dusk=dusk;shader.uniforms.time=time;shader.uniforms.ink={value:grainMap}
   shader.vertexShader="attribute float heat;attribute vec2 discovery;varying vec2 trail;varying float warmth;varying vec3 terrain;varying float grade;\n"+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n trail=discovery;warmth=heat;terrain=position;grade=1.-normal.z;')
   shader.fragmentShader="uniform float dusk;varying vec2 trail;varying float warmth;varying vec3 terrain;varying float grade; uniform float time; uniform sampler2D ink;\n"+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    totalEmissiveRadiance+=dusk*warmth*vec3(1.,.219+.27*warmth,.037);
    vec2 q=terrain.xy;
    float cliff=smoothstep(.055,.48,grade);
    float sand=smoothstep(.08,.32,diffuseColor.r-diffuseColor.b);
    vec3 strata=texture2D(ink,(q+terrain.z*vec2(.32,-.23))*.126).rgb-.5;
    vec2 cutUV=vec2(q.x-.49*q.y+.28*terrain.z,terrain.z+.11*q.y-.046*q.x);
    vec3 striae=texture2D(ink,cutUV*vec2(.074,.31)+strata.r*.035).rgb-.5;
    float band=mix(terrain.z*.85+.85*q.x+.45*q.y+1.7*strata.r+.37*striae.b,
      cutUV.y*1.43+.64*strata.r+.18*striae.b,sand);
    float ledge=smoothstep(.24,.82,fract(band))-.45;
    float contour=smoothstep(.07,.42,abs(fract(band+.12)-.5));
    float valley=striae.x*1.12+ledge*mix(.22,.56,sand)+striae.g*.26;
    float fissure=(1.-smoothstep(.015,.11,abs(strata.r+striae.b*.19)));
    float grain=.23*strata.r+.068*strata.g+.11*strata.b;
    // Stationary cues survive reduced motion. The moving cloud is only modulation.
    float mist=trail.r*(.43+strata.b*.32)*(1.-trail.g);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.34,.47,.58),mist);
    totalEmissiveRadiance+=mist*vec3(.028,.061,.09)+trail.g*vec3(.31,.18,.039)*(.72+dusk);
    float joint=mix(1.,.99+valley*.91-.27*fissure,cliff);
    diffuseColor.rgb*=max(.39,joint+(.082*ledge+.132*striae.r)*sand-.025*contour*cliff);
    diffuseColor.rgb+=vec3(.034,.025,.013)*max(strata.b,0.);
    float clouds=sin(q.x*.16+time*.15+sin(q.y*.24))*sin(q.y*.1+q.x*.06+time*.06);
    diffuseColor.rgb *= (1.+grain+.048*valley)*(.982-.18*smoothstep(.25,1.,clouds));`)
 }
 mesh.receiveShadow=mesh.castShadow=true;scene.add(mesh)
 const outer=terrain.radius?frontier(scene,terrain,noise,mesh.material):null
 time.shade=outer?.shade
 const offshore=outer&&explorationField(outer.geo,outer.n,outer.step)
 const side=outer ? Math.ceil(terrain.radius*1.22/step)*2+1 : size
 const depthMap=outer?new Uint8Array(side*side):tex
 if(outer){
   const center=(side-1)/2
   for(let j=0;j<side;j++)for(let i=0;i<side;i++){
     const x=(i-center)*step,y=(j-center)*step
     const coreDepth=max(abs(x),abs(y))<76.6?shallows(nativeHeight(x,y),x,y):0
     const offshoreDepth=shallows(outer.height(x,y),0,0)
     depthMap[i+side*j]=max(coreDepth,offshoreDepth)
   }
 }
 const depths=new T.DataTexture(depthMap,side,side,T.RedFormat)
 // Both samplers live in onBeforeCompile closures, outside the material properties.
 ownedTextures.add(grainMap);ownedTextures.add(depths)
 depths.magFilter=depths.minFilter=T.LinearFilter;depths.needsUpdate=true
 const sea=new T.MeshLambertMaterial()
 const water=new T.Mesh(new T.PlaneGeometry(4200,4200),sea)
 water.receiveShadow=true
 sea.onBeforeCompile=shader=>{
 Object.assign(shader.uniforms,{depths:{value:depths},time,dusk})
 shader.vertexShader='varying vec2 p;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n p=position.xy;')
 shader.fragmentShader=shader.fragmentShader.replace('void main() {',`#include <shadowmask_pars_fragment>
 varying vec2 p; uniform sampler2D depths;uniform float time,dusk;
 float hash(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
 float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
 vec3 seaColor(){
 float d=texture2D(depths,p/${(side*step).toFixed(2)}+.5).r*(1.-smoothstep(${(side*step/2-5).toFixed(2)},${(side*step/2).toFixed(2)},max(abs(p.x),abs(p.y))));
 float t=time*.38;
 float n=noise(p*.083)+.32*noise(p*.27);
 float h=noise(p*vec2(.9,6.)+vec2(t*.47,t)+n);
 vec3 c=mix(vec3(.024,.086,.17),vec3(.07,.235,.32),clamp(.68+n*.42-length(p*vec2(1.,1.2))*.009+.002*p.y,0.,1.));
 c=mix(c,vec3(.065,.305,.388),smoothstep(.02,.8,d+n*.18));
 c=mix(c,vec3(.13,.54,.56),smoothstep(.65,1.13,d+n*.085));
 ${glacier?'c=c*vec3(.96,.85,1.15)+vec3(.13,.19,.22)*smoothstep(.74,.96,d+.13*h);':
    coast?'c=mix(c,vec3(.064,.48,.44),.73*smoothstep(.32,.91,d+.17*n));':''}
 c+=.116*smoothstep(.91,.992,d+.034*h)+.125*smoothstep(.971,.999,d);
 c+=.048*smoothstep(.935,.991,cos(d*93.-t*2.2+n*4.))*smoothstep(.74,.96,d);
 // Sunlight over the open strait, narrowing towards the storm coast.
 float current=sin(p.y*.42+4.*n+.22*t+p.x*.09);
 float outer=smoothstep(42.,60.,length(p*vec2(.84,1.)));
 c+=outer*vec3(.054,.085,.087)*(.53+.47*current)*smoothstep(.17,.89,n);
 c+=outer*vec3(.29,.24,.16)*smoothstep(.76,.993,h)*exp(-abs(p.x+.16*p.y+38.)*.047);
 c+=.022*(h-.5)+.21*smoothstep(.85,.98,h)*(.16+.55*n+.23*d);
 // A broken stripe of moonlight on the strait, attached to the water.
 float glint=smoothstep(.77,.999,h)*(.18+.82*smoothstep(.06,.77,n));
 vec3 moonlit=c*vec3(.31,.51,.69)+vec3(.009,.019,.051);
 moonlit+=vec3(.33,.49,.62)*glint*exp(-abs(p.x+.21*p.y+22.)*.09);
 return mix(c,moonlit,dusk)*(.58+.42*getShadowMask());
 }
 void main(){`).replace('#include <opaque_fragment>', 'gl_FragColor=vec4(seaColor(),1.);').replace('#include <colorspace_fragment>','').replace('#include <fog_fragment>', 'gl_FragColor.rgb=mix(gl_FragColor.rgb,mix(vec3(.65,.75,.81),vec3(.149,.243,.38),dusk),smoothstep(fogNear,fogFar,vFogDepth));')
 }
 scene.add(water);hinterland(scene,dusk,terrain)
 const core=time.explore
 const sample=(x,y)=>max(abs(x),abs(y))<76?nativeHeight(x,y):-12
 time.nativeHeight=outer?(x,y)=>max(sample(x,y),outer.height(x,y)):sample
 time.height=current=surface(time.nativeHeight,terrain)
 Object.assign(H,current)
 time.explore=survey((stops,paths)=>{
   if(!core(stops,paths))return false
   offshore?.(stops,paths)
   return true
 },current)
 return time
}

// Beyond the main coast the coarser relief continues through the frustum.
function hinterland(scene,dusk,terrain){
 const xyz=[],rgb=[],index=[],color=new T.Color()
 const otherShore=new T.Color(terrain.kind==='highlands'?0xbacfd9:terrain.kind==='sound'?0xb1ad7c:0x85a66a)
 const half=max(104,Math.ceil(terrain.radius*.53)+39),N=half*2+1
 for(let j=0;j<N;j++)for(let i=0;i<N;i++){
    const x=(i-half)*2.6,y=(j-half)*2.6,k=j*N+i
    const m=noise(x*.06,y*.06),n=noise(x*.021+30+terrain.phase,y*.022-4+terrain.phase*.58)
    const d=hypot(x/95,y/76)
    const mask=terrain.radius?clamp((hypot(x,y)-terrain.radius*1.18)*.08):clamp((d-1)*3.1)
    const fade=clamp((half-hypot(i-half,j-half)+5*n+3*m)*.09)
    const z=-3.1+mask*fade*(-.42+14*n+6.26*m+noise(x*.11,y*.08)*5.8)
    xyz.push(x,y,z)
    color.set(z>10?0xe1eaea:z>5?0x53747b:z>1?0x3b6964:0x41757a)
    color.lerp(otherShore,clamp((z-.5)*.27+n*.3-m*.4)*.8)
    color.multiplyScalar(.91+.17*m)
    rgb.push(color.r,color.g,color.b)
    if(i&&j&&max(z,xyz[(k-1)*3+2],xyz[(k-N)*3+2],xyz[(k-N-1)*3+2])>0){
      index.push(k-N-1,k-N,k,k-N-1,k,k-1)
    }
 }
 const geom=new T.BufferGeometry()
 geom.setAttribute('position',new T.Float32BufferAttribute(xyz,3));geom.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
 geom.setIndex(index);geom.computeVertexNormals()
 const distant=new T.MeshLambertMaterial({vertexColors:true})
 distant.onBeforeCompile=shader=>{
    shader.uniforms.dusk=dusk
    shader.vertexShader='varying vec3 shore;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n shore=position;')
    shader.fragmentShader='uniform float dusk;varying vec3 shore;\n'+shader.fragmentShader.replace('#include <fog_fragment>',`#include <fog_fragment>
     float relief=sin(shore.x*.8+sin(shore.y*1.9))*sin(shore.y*1.2+shore.x*.37);
     float haze=smoothstep(.1,2.6,shore.z+relief*.76);
     gl_FragColor.rgb*=.83+.16*relief+.08*sin(shore.z*4.+relief);
     vec3 surf=mix(vec3(.04,.15,.22),vec3(.24,.47,.48),smoothstep(.0,.68,shore.z+.2*relief));
     gl_FragColor.rgb=mix(mix(surf*mix(vec3(1.),vec3(.31,.51,.69),dusk),gl_FragColor.rgb,haze),mix(vec3(.65,.75,.81),vec3(.149,.243,.38),dusk),smoothstep(fogNear,fogFar,vFogDepth));`)
 }
 scene.add(new T.Mesh(geom,distant))
}

