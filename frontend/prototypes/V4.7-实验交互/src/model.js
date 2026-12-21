import {exposure} from './frontier.js'
import {villages} from './settlement.js'
import {layoutOf} from './composition.js'
import * as T from 'three'
import {field,shelf,terrainFor,pads,noise,sin,cos,atan2,hypot,abs,min,max,PI,tau,rnd,clamp} from './land'
export function build(scene,clock,dusk,terrain=terrainFor()){
const H=clock.nativeHeight
const coast=terrain.kind==='sound'||terrain.kind==='isles',glacier=terrain.kind==='highlands'
const canopy=coast?[0xe09072,0xf7bb87,0xee967b,0xc96053,0xffd59b]:glacier?
 [0x6eaba1,0x478787,0xc2d999,0x5a9b7e,0xf5c35c]:[0x88aa39,0xbac553,0x529041,0x338153,0xe5a92a]
const ticks=[]
// Annotate existing faces rather than adding a point light per window.
// Spatial variation uses no draws from the terrain's seeded generator.
const litFaces=[],pools=[]
// Rasterise a small, fixed warm spill onto existing masonry vertices at
// build time. No light list, point sprites or per-frame distance tests.
function pool(x,y,z,r,strength){
 pools.push({x,y,z,r,strength})
}
function illuminateRange(first,power){
 litFaces.push([first,verts.length/3,power])
}
function windowLight(x,y,z){
 const variation=(sin(x*13.7+y*7.41+z*11.3)*4923.31)%1
 return abs(variation)<.33?0:.33+.67*abs(variation)
}
function paneBox(x,y,z,w,d,h,k,a=0){
 const start=verts.length/3
 box(x,y,z,w,d,h,k,a)
 litFaces.push([start,verts.length/3,1])
}
let verts=[],colors=[]
const palette=new Map(), pick=arr=>arr[Math.floor(rnd()*arr.length)], between=(a,b)=>a+rnd()*(b-a)
function tri(a,b,c,k){
 if(!palette.has(k))palette.set(k,new T.Color(k).toArray())
 const t=palette.get(k);verts.push(...a,...b,...c);colors.push(...t,...t,...t)
}
function quad(a,b,c,d,k){tri(a,b,c,k);tri(a,c,d,k)}
function batch(dynamic=false){
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(verts,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
 g.computeVertexNormals()
 const m=new T.Mesh(g,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}))
 m.receiveShadow=true;m.castShadow=!dynamic;scene.add(m);verts=[];colors=[];return m
}
const rad=(x,y,z,r,a)=>[x+r*cos(a),y+r*sin(a),z]
function around(n,f,off=0){for(let i=0;i<n;i++)f(off+tau*i/n,i)}
function loft(a,b,k){
 for(let i=0;i<a.length;i++){const j=(i+1)%a.length;quad(a[i],a[j],b[j],b[i],k)}
}
function box(x,y,z,w,d,h,k,a=0,r=1){
 const X=w/2,Y=d/2
 const ring=(q,l)=>[[-X,-Y],[X,-Y],[X,Y],[-X,Y]].map(([i,j])=>[x+q*(i*cos(a)-j*sin(a)),y+q*(j*cos(a)+i*sin(a)),l])
 let b=ring(r,z+h);loft(ring(1,z),b,k);quad(...b,k)
}
function cyl(x,y,z,r,b,h,k,n=8,off=.19){
 let p=rad(x,y,z,r,off),q=rad(x,y,z+h,b,off)
 for(let j=1;j<=n;j++){
   const a=tau*j/n+off,u=rad(x,y,z,r,a),v=rad(x,y,z+h,b,a)
   tri(p,u,q,k);if(b){tri(q,u,v,k);if(j>1&&j<n)tri(rad(x,y,z+h,b,off),q,v,k)}
   p=u;q=v
 }
}
function beam(a,b,r,k,s=r,n=5){
 const v=new T.Vector3(...b).sub(new T.Vector3(...a)).normalize()
 const i=v.clone().cross(abs(v.z)>.95?new T.Vector3(1,0,0):new T.Vector3(0,0,1)).normalize(),j=v.clone().cross(i)
 const ring=(o,R)=>Array.from({length:n},(_,l)=>o.map((t,u)=>t+R*(i.getComponent(u)*cos(tau*l/n)+j.getComponent(u)*sin(tau*l/n))))
 loft(ring(a,r),ring(b,s),k)
}
const ico=new T.IcosahedronGeometry(1,0).attributes.position
function rock(x,y,z,w,h,k,ratio=.87){
 const a=rnd()*tau,C=cos(a),S=sin(a)
 function pt(i){const l=ico.getX(i)*w,r=ico.getY(i)*w*ratio;return [x+l*C-r*S,y+l*S+r*C,z+h*ico.getZ(i)]}
 for(let i=0;i<ico.count;i+=3)tri(pt(i),pt(i+1),pt(i+2),k)
}
const lime=0xf5e1b2,white=0xfff4db,stone=0xbca680,dark=0x23354a,blue=0x35657c,red=0xb8492d,brass=0xeeb656,wood=0x754432,copper=0x167b79
function roof(x,y,z,w,d,h,k,a=0){
 const p=(i,j,l)=>[x+i*cos(a)-j*sin(a),y+j*cos(a)+i*sin(a),z+l]
 const A=p(-w,-d,0),B=p(w,-d,0),C=p(w,d,0),D=p(-w,d,0),E=p(-w,0,h),F=p(w,0,h)
 quad(A,B,F,E,k);quad(F,C,D,E,k);tri(A,E,D,lime);tri(B,C,F,lime)
}
// A semicircular lintel and two vertical jambs in the facade's local plane.
function arch(x,y,z,w,h,a,k,edge){
 const p=(t,v)=>[x+t*cos(a),y+t*sin(a),z+v]
 const r=w*.5,s=h-r
 const lamp=k===0xffca73?1:windowLight(x,y,z)
 const first=verts.length/3
 quad(p(-r,0),p(r,0),p(r,s),p(-r,s),k)
 if(lamp){
    litFaces.push([first,verts.length/3,lamp,x,y,z,w,h,a])
    pool(x,y,z+.45*h,clamp(1.3*h,.64,2.35),.086*lamp)
 }
 if(edge)for(const t of [-r,r])beam(p(t,0),p(t,s),w*.083,edge,w*.083,4)
 for(let i=0;i<6;i++){
   const u=i*PI/6,v=(i+1)*PI/6
   const A=p(r*cos(u),s+r*sin(u)),B=p(r*cos(v),s+r*sin(v))
   tri(p(0,s),A,B,k)
   if(lamp)litFaces.push([verts.length/3-3,verts.length/3,lamp,x,y,z,w,h,a])
   if(edge)beam(A,B,.072*w,edge,.072*w,4)
 }
}
function house(x,y,z,u,k,a=0,wall=lime){
 const alpine=x< -17,quay=y< -12
 const type=Math.floor(4*(.5+.5*noise(x*1.99,y*1.97)))
 const extra=quay&&type===2?.64*u:0
 const h=between(.92,1.47)*u+extra
 const w=u*(.71+.07*cos(x*4)),d=u*(.54+.065*sin(y)),rise=u*(alpine?.83:quay?.36+type*.129:.55)
 const p=(l,b,t)=>[x+l*cos(a)-b*sin(a),y+l*sin(a)+b*cos(a),z+t]
 const trim=alpine?0x604534:quay?0x994829:0x297578
 const roofTile=quay&&coast?[0x2e7477,0x497e97,0x48706d,0x32596f][type%4]:quay?[0xa34229,0xd66437,0x803d2d,0xad4734][type%4]:k
 // Splayed stone foot, timber wall and deep overhanging eave.
 box(x,y,z-1.7*u,w*2.5,d*2.5,1.98*u,alpine?0x767477:0x957959,a,.83)
 box(x,y,z+.19*u,w*2,d*2,h-.19*u,wall,a)
 box(x,y,z+h-.09*u,2*w+.2*u,2*d+.17*u,.11*u,trim,a)
 const W=w+.16*u,D=d+.15*u
 const hip=alpine?.06*w:quay&&type%2?.89*w:.26*w
 const A=p(-W,-D,h),B=p(W,-D,h),C=p(W,D,h),L=p(-W,D,h)
 const E=p(-W+hip,0,h+rise),F=p(W-hip,0,h+rise)
 quad(A,B,F,E,roofTile);quad(F,C,L,E,roofTile);tri(A,E,L,roofTile);tri(B,C,F,roofTile)
 beam(E,F,.049*u,alpine?0x95b6c4:trim)
 for(const sign of [-1,1]){
   for(let j of [-.56,0,.56]){
     let t=j*w
     arch(...p(t,sign*(d+.014*u),.35*h),u*.195,h*.38,a,j===0&&type===1?0xffca73:dark)
     if(quay&&sign<0)box(...p(t,-d-.053*u,.326*h),.32*u,.083*u,.055*u,lime,a)
   }
   arch(...p(sign*(w+.023*u),0,.29*h),.23*u,.46*h,a+PI/2,dark)
   if(alpine){
     for(let b of [-d,d])box(...p(w*sign,b,.21*u),.085*u,.085*u,h-.2*u,trim,a)
     beam(p(-w,sign*d,.25*u),p(-w*.33,sign*d,h-.05*u),.045*u,trim)
   }
 }
 if(extra){for(let i of [-.45,0,.45])arch(...p(w*i,-d-.018*u,h-.47*u),.18*u,.32*u,a,dark)}
 if(quay&&type>1){
    box(...p(0,-d-.104*u,.28*h),1.35*w,.32*u,.082*u,stone,a)
    box(...p(0,-d-.207*u,.28*h+.14*u),1.35*w,.06*u,.17*u,copper,a)
 }
 if((alpine&&u<1.5)||type===1){
   box(...p(-w*.46,-.39*D,h+.11*u),.39*u,.45*u,rise*.69,wall,a)
   roof(...p(-w*.46,-.37*D,h+.71*rise),.31*u,.25*u,.28*u,roofTile,a+PI/2)
   arch(...p(-w*.46,-.39*D-.24*u,h+.41*rise),.15*u,.23*u,a,dark)
 }
 if((!quay||type!==0)&&u<1.5){
    box(...p(w*.55,.29*D,h),.17*u,.2*u,rise*1.21,stone,a)
    box(...p(w*.55,.29*D,h+rise*1.2),.22*u,.24*u,.09*u,trim,a)
 }
}
function tower(x,y,z,r,h,k,dome=false){
 cyl(x,y,z,r,r*.91,h,lime,10)
 for(let f of [.18,.77,.98])cyl(x,y,z+h*f,r*1.08,r*1.1,r*.13,white,10)
 around(10,a=>{
    const [i,j]=rad(x,y,z,r*.923,a)
    arch(i,j,z+h*.37,r*.245,min(h*.35,r*1.22),a+PI/2,dark,r>1.1?stone:0)
    if(r>.8){
     const [b,c]=rad(x,y,z,r*.944,a+PI/10)
     cyl(b,c,z,r*.077,r*.054,h*.88,white,5)
    }
 },.19+PI/10)
 cyl(x,y,z+h*.84,r*1.02,r*1.08,.08*r,stone,10)
 z+=h
 if(dome){
 for(let i=0;i<5;i++)cyl(x,y,z+sin(i*PI/10)*r*1.28,cos(i*PI/10)*r*1.08,cos((i+1)*PI/10)*r*1.08,(sin((i+1)*PI/10)-sin(i*PI/10))*r*1.28,k,16)
 z+=r*1.28
 }else{
 cyl(x,y,z,r*1.26,.75*r,.5*r,k,10);cyl(x,y,z+.5*r,.75*r,.54*r,.62*r,k,10);cyl(x,y,z+1.1*r,.56*r,.045*r,2.4*r,k,10);cyl(x,y,z+.5*r,.79*r,.79*r,.058*r,brass,10);z+=r*3.5
 }
 cyl(x,y,z-.1,r*.11,0,r,brass);rock(x,y,z+.25*r,.16*r,.17*r,brass)
}
const roads=[]
function road(points,w=.64,col=0xe1bd7c,lift=.137){
 const pts=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p,0))).getSpacedPoints(points.length*34)
 let prev
 for(let i=0;i<pts.length;i++){
 const {x,y}=pts[i],d=pts[min(pts.length-1,i+1)].clone().sub(pts[max(i-1,0)]).normalize(),u=-d.y*w/2,v=d.x*w/2
 const a=[x-u,y-v,max(.51,H(x-u,y-v)+lift)],b=[x+u,y+v,max(.51,H(x+u,y+v)+lift)]
 if(prev)quad(prev[0],a,b,prev[1],a[2]===.51?stone:col)
 if(lift===.137&&i%3===0)roads.push([x,y]);prev=[a,b]
 }
}
const layout=layoutOf(terrain.kind)
for(const path of layout.roads)road(path)
road([[0,29],[9,21],[18,17],[24,9],[31,3]])
road([[-33,-22],[-38,-14],[-31,-4],[-34,1],[-32,3]],.49)
function bridge(x,y,X,Y,z,Z,w,hanging=false){
 const l=hypot(X-x,Y-y),a=atan2(Y-y,X-x),n=Math.ceil(l/2)
 const pt=(i,j,h)=>[x+(X-x)*i/n-sin(a)*j,y+(Y-y)*i/n+cos(a)*j,z+(Z-z)*i/n+(hanging?-.53:.66)*sin(i*PI/n)+h]
 for(let i=0;i<n;i++){
 const r=w/2
 quad(pt(i,-r,0),pt(i+1,-r,0),pt(i+1,r,0),pt(i,r,0),0xdeb77d)
 if(!hanging)box(...pt(i,0,-2.8),.49,w,2.82,stone,a)
 else {
    for(let k=0;k<5;k++)box(...pt(i+k*.2,0,.04),.28,w+.14,.075,wood,a)
    for(const sign of [-1,1]){
     const end=t=>1.62-.99*sin(t*PI/n)
     beam(pt(i,r*sign,end(i)),pt(i+1,r*sign,end(i+1)),.057,wood)
     beam(pt(i,r*sign,.04),pt(i,r*sign,end(i)),.042,wood)
    }
    continue
 }
 for(let j of [-r,r]){
 const p=pt(i,j,0),q=pt(i+1,j,0)
 quad(p,pt(i,j,-.34),pt(i+1,j,-.34),q,stone)
 for(let u=0;u<6;u++){
   const soffit=t=>pt(i+t,j,-.33-.74*(1-sin(PI*t)))
   const f=u/6,g=(u+1)/6
   quad(pt(i+f,j,-.31),soffit(f),soffit(g),pt(i+g,j,-.31),stone)
   beam(soffit(f),soffit(g),.069,white,.069,4)
 }
 beam(p,q,.105,white)
 const start=verts.length/3
 cyl(...p,.12,.088,.47,white,5)
 if(i%2===0){
   illuminateRange(start,.88)
   pool(p[0],p[1],p[2]+.24,1.94,.29)
 }
 beam(pt(i,j,.36),pt(i+1,j,.36),.046,brass)
 }
 }
}
// Water capital. Four bridges meet a tiered civic centre.
if(terrain.kind==='basin')for(let [x,y] of [[-19,0],[19,0],[0,15],[0,-15]]){
 const l=hypot(x,y);bridge(x/l*5,y/l*5,x,y,1.18,max(.6,H(x,y)+.2),1.45)
}
// Bake a complete building in its own frame before placing it. Keep its
// window coordinates, lanterns and spill together in the existing town draw.
for(const [x,y,,style,r] of layout.ports){
 const start=verts.length,firstPool=pools.length,firstLight=litFaces.length
 if(style==='tide')tideHall()
 else if(style==='archive')ridgeArchive()
 else lakeRotunda()
 for(let i=start;i<verts.length;i+=3){
   verts[i]=x+r*verts[i];verts[i+1]=y+r*verts[i+1];verts[i+2]*=r
 }
 for(const p of pools.slice(firstPool)){p.x=x+r*p.x;p.y=y+r*p.y;p.z*=r;p.r*=r}
 for(const face of litFaces.slice(firstLight))if(face[6]){
   face[3]=x+r*face[3];face[4]=y+r*face[4]
   for(let i=5;i<=7;i++)face[i]*=r
 }
 if(terrain.kind!=='basin'){
   const [u,v]=layout.roads.flat().reduce((a,b)=>hypot(a[0]-x,a[1]-y)<hypot(b[0]-x,b[1]-y)?a:b)
   const k=5.5*r/hypot(u-x,v-y)
   bridge(x+(u-x)*k,y+(v-y)*k,u,v,1.3*r,max(.59,H(u,v)+.15),.97)
 }
}
function lakeRotunda(){
cyl(0,0,-.5,6.7,6.5,1.6,stone,32);cyl(0,0,1.09,6.6,6.6,.23,white,32)
cyl(0,0,1.31,4.1,4,1.24,0xd7b473,24)
cyl(0,0,2.52,4.2,4.1,.2,white,24)
tower(0,0,2.69,2.28,3.05,copper,true)
around(8,(a,i)=>{
 let [x,y]=rad(0,0,2.65,3.12,a);tower(x,y,2.65,.61,i%2?2:1.2,i%2?brass:copper,true)
},PI/8)
around(20,(a,i)=>{
 if(i%5===0)return
 let [x,y]=rad(0,0,1.33,5.23,a);house(x,y,1.33,.84,pick([copper,blue,0x59aba4]),a+PI/2)
},0)
}
function tideHall(){
 // Limestone tidal steps, a scalloped glass facade and a fan of vaulted
 // shells. Ribs follow the same surface as the roof and share its seams.
 const sea=0x245564, shell=0xffefd1
 cyl(0,0,-.65,6.97,6.45,1.74,0xab7051,24)
 cyl(0,0,1.08,6.64,6.62,.19,shell,24)
 for(let j=0;j<5;j++)cyl(0,0,1.27+j*.15,5.4-j*.19,5.38-j*.19,.15,j%2?0xeab875:0xffdf9d,24)
 cyl(0,0,2.01,4.44,4.22,1.08,sea,36)
 around(36,a=>{
   const [x,y]=rad(0,0,2.02,4.38,a)
   cyl(x,y,2.02,.084,.12,1.07,white,5)
 },0)
 cyl(0,0,3.02,4.45,4.52,.17,shell,36)
 for(const side of [-1,1])for(let j=0;j<3;j++){
   const angle=side*(j+.5)*.802, h=6.04-j*1.46
   const at=(t,u)=>{
     const a=angle+u*.401, r=4.37*t
     const crown=1-u*u
     return [r*sin(a),r*cos(a),3.19+(t**1.7)*(1.28+(h-1.28)*crown)+.61*crown*sin(PI*t)]
   }
   for(let i=0;i<8;i++){
     const u=i*.25-1, v=u+.25
     for(let k=0;k<8;k++){
       const s=k/8,t=(k+1)/8
       quad(at(s,u),at(s,v),at(t,v),at(t,u),i%2?shell:0xf4d7ab)
       if(i%2===0 && (i>0||j||side>0))beam(at(s,u),at(t,u),i===0?.062:.026,i===0?brass:white,.035,4)
       if(j===2&&i===7){
         const a=at(s,1),b=at(t,1)
         quad([a[0],a[1],3.19],[b[0],b[1],3.19],b,a,sea)
         beam(a,b,.065,brass)
       }
     }
     const a=at(1,u), b=at(1,v)
     const first=verts.length/3
     quad([a[0],a[1],3.17],[b[0],b[1],3.17],b,a,i%2?0x438b92:sea)
     illuminateRange(first,i%3===0?.49:.17)
     beam([a[0],a[1],3.17],a,.038,copper)
     beam(a,b,.069,white)
   }
 }
 // Open-air theatre looking south towards the water.
 for(let j=0;j<7;j++){
    const y=-3.86-j*.37
    box(0,y,1.25,3.5-j*.19,.4,1.97-j*.27,j%2?0xe4c394:shell)
 }
 for(let j=0;j<3;j++){
    cyl(0,-1.2,3.19+j*.16,1.48-j*.21,1.46-j*.21,.16,[brass,copper,white][j],24)
 }
 for(const sign of [-1,1]){
    for(let k=0;k<4;k++){
      const a=sign*(.5+.155*k), [x,y]=rad(0,0,0,5.91,a-PI/2)
      cyl(x,y,1.23,.116,.09,1.1,copper,6)
      beam([x,y,2.28],[x+.14,y+.28,2.96],.48,k%2?0xe27c4e:shell,.04,6)
    }
 }
}
function ridgeArchive(){
 const ice=0xdfedf2, slate=0x324665, tile=0x305976, flint=0x67728a
 cyl(0,0,-.64,7.12,6.65,1.81,flint,8,PI/8)
 cyl(0,0,1.16,6.87,6.88,.18,ice,8,PI/8)
 // Two wings enclose a lantern atrium. Alternating snow ledges, steep
 // gables and narrow windows keep the profile legible from the far bank.
 for(const sign of [-1,1]){
   const x=sign*3.22
   box(x,0,1.31,1.88,6.2,2.64,0xe5c4a1)
   roof(x,0,3.93,3.29,1.13,1.81,tile,PI/2)
   beam([x,-3.3,5.74],[x,3.3,5.74],.125,ice)
   for(let i=-2;i<=2;i++){
     arch(x+sign*.95,1.16*i,1.75,.66,1.85,PI/2,slate,ice)
     box(x+sign*.68,i*1.16,4.43,.68,.57,.48,lime)
     roof(x+sign*.68,i*1.16,4.91,.46,.41,.45,ice)
   }
   tower(sign*3.1,3.29,1.33,1.05,3.88,slate)
   tower(sign*3.08,-3.38,1.33,.83,2.44,tile)
   box(sign*1.94,2.14,1.32,2.28,1.69,2.22,stone)
   roof(sign*1.94,2.14,3.54,1.24,.99,.82,slate)
 }
 for(let i=0;i<8;i++)box(0,-4.69+i*.365,1.32,2.88,.39,.17*(1+i),i%2?0xc7b8ac:white)
 for(let i=0;i<3;i++){
   const r=2.52-.46*i,z=1.31+2.44*i
   cyl(0,0,z,r,r,2.02,slate,8,PI/8)
   around(8,a=>{
     const [x,y]=rad(0,0,z,r*.926,a)
     arch(x,y,z+.16,r*.37,1.63,a+PI/2,0xd07b3c,white)
     const [p,q]=rad(0,0,z,r,a+PI/8)
     cyl(p,q,z,.14,.09,2.04,ice,5)
   })
   cyl(0,0,z+1.99,r+.36,r-.28,.58,tile,8,PI/8)
   cyl(0,0,z+1.96,r+.35,r+.35,.1,ice,8,PI/8)
 }
 cyl(0,0,8.7,1.43,.31,2.55,slate,8,PI/8)
 around(8,a=>beam(rad(0,0,8.7,1.43,a),rad(0,0,11.24,.31,a),.06,brass,.024),PI/8)
 cyl(0,0,11.17,.35,0,1.23,brass)
}
if(terrain.kind==='basin')for(const [x,y] of [[-8,-6],[8,5],[-7,7],[7,-6]]){
 cyl(x,y,-.2,1.8,1.55,1.13,stone,10)
 if(coast){
   cyl(x,y,.93,1.58,1.58,.12,white,12)
   around(6,a=>cyl(x+cos(a),y+sin(a),1,.094,.083,1.21,wood,6))
   cyl(x,y,2.18,1.34,.09,1.04,0xce633c,12)
 }else tower(x,y,.93,.68,1.6,glacier?blue:copper,!glacier)
 bridge(x,y,x*.47,y*.47,1,1.32,.74)
}
// Alpine cloister
box(-32,14,1.2,11,6,4.2,0x9d9b98)
box(-32,14,5.31,11.4,6.4,.33,white)
house(-32,14.8,5.64,2.8,blue)
for(let i=-3;i<=3;i++)arch(-32+i,11.36,5.65,.74,1.68,0,0x253849,0xeadbbb)
for(const i of [-1,1]){
 tower(-32+i*4.44,16,5.64,1.23,4.2,dark)
 tower(-32+i*4.56,11.68,5.64,.83,2.7,blue)
 tower(-32+i*2.23,13.66,5.64,.79,4.4,blue)
}
tower(-32,15.6,5.64,1.42,8.63,0x224971)
for(let i=-4;i<=4;i++){
 box(-32+i,11.68,5.62,.26,.48,1.86,white)
 box(-32+i,10.97,3,.33,.28,2.52,stone)
}
box(-32,11.68,7.39,8.6,.67,.3,blue)
bridge(-32,11,-32,3,5.97,H(-32,3)+.42,1.55)
road([[-32,3],[-36,4.9],[-36.7,6.5],[-35.1,7.5],[-35.5,10.7]],.48,0xdbc49e)
road([[-32,3],[-30,5.5],[-28,6.7],[-26,8.16],[-23.6,9.7],[-24,12]],.5,0xe4cfa2)
for(const [x,y,u,a,slate] of [
 [-27.1,9.52,.93,.14,blue],[-29.17,8.58,1.08,.69,0x394e67],[-24.95,10.48,.74,.81,0x327478],
 [-35.92,8.39,1.03,-.17,blue],[-38.26,9.48,1.19,.38,0x394e67],[-38.57,6.18,.77,1.13,0x357071],[-24.46,6.15,.86,-.33,blue]
]){
 const z=H(x,y)+.15
 const at=(i,j,h)=>[x+i*cos(a)-j*sin(a),y+j*cos(a)+i*sin(a),z+h]
 box(x,y,z-3.89,2.23*u,2.06*u,3.92,0x887d70,a,.92)
 box(x,y,z+.026,2.09*u,1.93*u,.091,0xe6d7b9,a)
 house(x,y,z+.11,u,slate,a)
 // Each stepped porch returns to grade rather than ending in mid-air.
 const front=-.94*u
 let steps=2
 while(steps<11&&z+.11-H(...at(0,front-.148*steps,0))>.17*steps)steps++
 const base=H(...at(0,front-.148*steps,0))
 for(let j=0;j<steps;j++){
    const [X,Y]=at(0,front-.148*j,0)
    const high=z+.121-(z+.12-base)*j/steps
    box(X,Y,z-3.46,.64,.156,max(.01,high-z+3.46),stone,a)
 }
 for(const side of [-1,1]){
    box(...at(side*.68*u,front,.1),.49*u,.2,.22,wood,a)
    cyl(...at(side*.68*u,front,.32),.21*u,.11*u,.24,0x556c4a,6)
 }
}
// A hanging path crosses the glacial cut. Sags for the handrails and
// walkway are calculated independently, with vertical links at each slat.
function pass(){
 const slate=0x344e62,oak=0x855232,snow=0xd4e5e6
 const x=-41.58,X=-33.64,y=21.26,Y=23.79
 const z=max(H(x,y),H(x-1.54,y),H(x+.8,y+.26))+.87,Z=H(X,Y)+.32
 const p=(i,j,h)=>[x+i*(X-x),y+i*(Y-y)+j,z+(Z-z)*i+h]
 const deck=i=>-.95*4*i*(1-i),rail=i=>1.8-1.93*4*i*(1-i)
 for(const t of [0,1]){
   const [u,v,H0]=p(t,0,0)
   box(u,v,H0-.33,1.5,1.64,.34,slate)
   for(const s of [-.6,.6]){
     const xx=u+(t?-.52:.52)
     box(xx,v+s,H(xx,v+s)-.54,.24,.24,H0-H(xx,v+s)+.57,oak)
     beam([u+(t?.9:-.9),v+s,H0-1.9],[xx,v+s,H0-.3],.099,oak)
     box(...p(t,s,0),.14,.15,2.05,oak)
     box(...p(t,s,1.89),.21,.25,.22,snow)
   }
   box(...p(t,0,1.62),.18,1.63,.21,oak)
   roof(...p(t,0,1.8),.99,.38,.42,slate,PI/2)
 }
 for(let j=0;j<27;j++){
    const t=j/27,u=(j+1)/27
    box(...p((t+u)/2,0,deck((t+u)/2)),.284,1.25,.11,j%3?0xae7750:0xc4915e)
    for(const s of [-.51,.51]){
       beam(p(t,s,rail(t)),p(u,s,rail(u)),.047,oak,.047,4)
       beam(p(t,s,deck(t)),p(u,s,deck(u)),.065,oak,.065,4)
       if(j%3===0)beam(p(t,s,deck(t)),p(t,s,rail(t)),.032,oak,.032,4)
    }
 }
 // The refuge is set back into the slope on the west landing.
 box(x-1.4,y,z-2.42,2.02,1.49,2.4,0x72747a,0,.92)
 box(x-1.4,y,z-.06,2.32,2.05,.23,oak)
 for(const X of [x-.62,x-1.4,x-2.18]){
   beam([X,y-.72,z-1.18],[X,y-1.24,z-.04],.105,oak)
   box(X,y-.78,z-.04,.18,1.31,.16,oak)
 }
 box(x-1.4,y,z+.16,1.99,1.75,1.34,oak)
 roof(x-1.4,y,z+1.5,1.27,1.17,1.07,0x9e4836)
 for(const i of [-.71,-.24,.24,.71])paneBox(x-1.4+i,y-.89,z+.63,.26,.08,.48,0xffce77)
 box(x-1.4,y-.92,z+.46,2.18,.56,.12,snow)
 box(x-2.02,y+.31,z+1.6,.34,.33,1.36,slate)
 beam([x,y+.57,z+1.9],[x,y+.57,z+3.16],.053,oak)
 tri([x,y+.57,z+3.14],[x,y+.57,z+2.65],[x+.84,y+.7,z+2.87],red)
 road([[X,Y],[-35.64,22.6],[-34.22,21.8],[-36.48,20.05],[-35.78,17]],.41,0xab997f,.125)
}
pass()
// Branching forest terraces
function giant(x,y,z,R){
 cyl(x,y,z-.8,1.72*R,.65*R,7*R,wood)
 around(9,(a,i)=>{
 beam(rad(x,y,z+2*R,.66*R,a),rad(x,y,z-.65*R,3.7*R,a),.67*R,wood,.24*R)
 const spread=between(2.3,4.36)*R
 const p=rad(x,y,z+(glacier?7.1+i*.93:coast?8.26+i*.18:8.1+i*.4)*R,spread*(glacier?1.14-.088*i:coast?1.26:1),a)
 if(coast)p[0]+=1.7*R
 beam([x,y,z+3.6*R],p,.62*R,wood,.24*R)
 const k=pick(canopy)
 for(let j=0;j<6;j++)rock(...rad(...p,between(.4,2.4)*R,j),between(1.32,1.99)*R,between(1.03,1.62)*R,k)
 if(R>1){
   for(let j=0;j<18;j++){
     const angle=a+between(-1.6,1.6), [u,v]=rad(...p,between(1.51,3.28),angle)
     rock(u,v,p[2]+between(-.58,1.28),between(.64,1.54),between(.6,1.13),pick([k,k,canopy[0],canopy[2]]))
     if(glacier && j%4===0){
       cyl(u,v,p[2]-.36,.029,.28,.86,0xc5ecfa,5)
       rock(u,v,p[2]+.74,1.21,.61,0xecf8fc)
     }else if(j%4===0){
       const h=between(1.22,3.16)
       beam([u,v,p[2]],[u+.26,v,p[2]-h],.087,0x486938,.027)
       for(let m=0;m<4;m++)rock(u+.22,v,p[2]-h*.27*m,.22,.53,0x78993c)
     }
   }
 }
 })
 cyl(x,y,z+3.26*R,1.63*R,3.08*R,.93*R,wood,16);cyl(x,y,z+4.19*R,3.14*R,3.14*R,.24*R,brass,16)
 around(7,(a,i)=>{
    if(i===0||i===3)return
    const [u,v,h]=rad(x,y,z+4.43*R,2.22*R,a)
    cyl(u,v,h,.81*R,.71*R,1.32*R,0xe9c88d,9)
    cyl(u,v,h+1.29*R,1.07*R,.36*R,.86*R,i%2?0x95401b:0xd46425,9)
    cyl(u,v,h+2.12*R,.37*R,0,.66*R,0x814830)
    around(5,b=>{
      const [j,l]=rad(u,v,h,.72*R,b)
      box(j,l,h+.36*R,.082*R,.29*R,.59*R,wood,b)
      paneBox(j,l,h+.46*R,.1*R,.19*R,.41*R,0xffcf78,b)
    })
 })
 around(28,a=>{
    const p=t=>rad(x,y,z+4.85*R,3.05*R,t)
    const q=p(a)
    cyl(q[0],q[1],q[2]-.49*R,.058*R,.068*R,.55*R,wood,5)
    beam(q,p(a+tau/28),.044*R,wood)
 })
 if(R>1){
  for(let t=0;t<58;t++){
    const b=t*.19-.33
    box(...rad(x,y,z+.06+t*.094,2.43,b),1.22,.47,.12,0xb16535,b)
    if(t%3===0)cyl(...rad(x,y,z+t*.094,3,b),.074,.082,.77,wood)
    beam(rad(x,y,z+t*.094+.77,3,b),rad(x,y,z+(t+1)*.094+.77,3,b+.19),.043,brass)
  }
 }
}
// The settlement follows the wooded terrace. The same root embeds the trunk,
 // low lantern towers and both ends of each hanging path in the terrain.
const groveX=2.4*sin(terrain.phase+layout.bearing*4)
const groveY=29+2*cos(terrain.phase+layout.bearing*4)
const floorZ=H(groveX,groveY)
giant(groveX,groveY,floorZ,1.22)
for(let i=0;i<84;i++){
 const a=i*2.4,r=5.43*Math.sqrt(i/84)
 const height=glacier?24.3-r*1.62:coast?17.34-r*.34:19.47-r*.42
 const leaves=glacier?[0x88babc,0xb3dce1,0xe2f3f9,0x659799]:coast?canopy:[0xcad257,0x8db442,0xacc542,0xe1c24f]
 rock(groveX+r*cos(a)+(coast?2:0),groveY+r*sin(a),floorZ-4+height+sin(i)*.81,between(.95,1.93),between(.85,1.56),pick(leaves))
}
for(let x of [-4.8,4.8]){
 tower(groveX+x,groveY-3.6,H(groveX+x,groveY-3.6),.84,3.4,glacier?blue:coast?copper:red,coast)
}
for(const [u,v] of [[-10,23],[11,23],[5,37]]){
 const x=u+3*cos(terrain.phase+u),y=v+2*sin(terrain.phase+v)
 const z=H(x,y)
 if(z<.45)continue
 giant(x,y,z,.49);bridge(groveX,groveY,x,y,floorZ+5.35,z+2.1,.84,true)
}
// Caldera and foundry
for(let a of [-.47,-1.42,-2.1,2.88,1.5,.56]){
 const points=[]
 for(let i=0;i<=14;i++)points.push([39+cos(a+i*.031)*i*1.05+(rnd()-.5)*1.14,15+sin(a+i*.031)*i+(rnd()-.5)*1.18])
 // Tessellate strips over the terrain, including the inner crater wall.
 const path=new T.CatmullRomCurve3(points.map(([x,y])=>new T.Vector3(x,y,0)))
 let last
 for(let j=0;j<=145;j++){
   const t=j/145,q=path.getPoint(t),n=path.getTangent(t)
   const row=[-.34,-.14,0,.14,.34].map(r=>{
     const x=q.x-n.y*r,y=q.y+n.x*r
     return [x,y,H(x,y)+.106+abs(r)*.03]
   })
   if(last)for(let u=0;u<4;u++)quad(last[u],row[u],row[u+1],last[u+1],glacier?(u===1||u===2?0x8febeb:0x387194):u===1||u===2?0xffb322:0xbb2c14)
   last=row
 }
}
for(let i=-2;i<=2;i++){
 const x=31+i*2,y=3+sin(i*3)
 box(x,y,2,2.2,4,2.51,glacier?0x8493a1:0x704b42)
 roof(x,y,4.48,1.1,2.14,glacier?1.75:1,glacier?0xd2e4f0:dark)
 cyl(x,y+1,4.5,.65,.44,3+cos(i*2),glacier?0x3a586c:0x442d32)
 cyl(x,y+1,7.4+cos(i*2),.6,.62,.35,brass)
}
function wheel(x,y,z,r){
 around(18,a=>{
 const p=t=>[x+r*cos(t),y,z+r*sin(t)]
 beam(p(a),p(a+tau/18),.14*r,0xca7935)
 beam([x,y,z],p(a),.037*r,brass)
 box(...p(a),.13*r,.24*r,.18*r,brass)
 })
}

for(let i of [-1,1]){
 const x=31+i*5.45
 cyl(x,3,1.65,1.21,1.1,4.42,0x723730)
 for(let t of [3.1,5.4,6.04])cyl(x,3,t,1.22,1.18,.21,0xdf8a41)
 cyl(x,3,6.25,1.31,.3,1.51,0x475064)
}
for(let i=0;i<3;i++){
 const x=26+i*1.89
 box(x,1.65,3.25,1.1,1.3,1.48,0x733a24)
 paneBox(x,1,3.74,.66,.06,.47,brass)
}
// Sandstone sanctuary
const sand=0xf2bd6f,ochre=0xb47338
for(const [x,y,r] of [[-43,-19,3.93],[-39,-27,2.32],[-24,-30,2.5]]){
 const z=H(x,y);for(let j=0;j<7;j++)box(x,y,z+(j-1)*r/4,(7-j)*r*.29,(7-j)*r*.29,r*.31,j===6?brass:sand,.23,.92)
}
for(let j=0;j<3;j++)box(-32,-22,2.95+j*.38,12-j*.72,9-j*.8,.43,j===1?ochre:sand)
for(let i of [-1,1])for(let j=-2;j<=2;j++){
 const x=-32+i*4.6,y=-22+j*1.5,h=j===-1?1.12:2.35
 cyl(x,y,4,.49,.34,h,0xffd484);box(x,y,4+h,.95,.95,.31,sand)
}
box(-32,-20.7,4,5,3.9,4,ochre,0,.76)
box(-32,-21.8,6.8,3.66,3,4.5,sand,0,1.17)
for(let i of [-1,1]){
 box(-32+i*2.16,-21.5,6,1.66,3.73,5.39,ochre,0,.61)
 for(let j=0;j<6;j++)box(-32+i*(2.28-j*.067),-23.39,6.3+j*.87,1.4-j*.08,.19,.21,0xe4a74a)
 const inlay=verts.length/3
 box(-32+i*.98,-23.48,9,.98,.29,.26,wood)
 illuminateRange(inlay,.56)
 pool(-32+i*.98,-23.48,9,2.45,.19)
 box(-32+i*.98,-23.48,9.62,1.42,.32,.36,ochre)
}
box(-32,-23.68,8.13,.68,.85,1.53,0xe4a74a,0,.6)
box(-32,-23.42,7.54,1.26,.23,.2,ochre)
box(-32,-21.43,11.1,5.53,4.3,1.04,brass,0,.78)
box(-32,-21.43,12.14,4.24,3.46,.57,0x32616a)
cyl(-32,-21.44,12.71,1.88,1.22,1,brass,4,PI/4)
rock(-32,-23.24,11.67,.65,.86,0x198888)
for(let x of [-35,-29])cyl(x,-28,1.7,.86,.41,4.6,sand,4,PI/4)
// Upper lane, west court and lower fishermen's ward. Leave a view corridor
// to the belfry and a carriage-width opening onto the quay.
const paving=0xefd3aa
road([[18,-17],[19.6,-19.5],[20,-21.7],[21.6,-23.8],[23.7,-24.2]],1.04,paving,.062)
road([[19.4,-19.2],[22.6,-19.1],[25,-19.76],[26.8,-20.2],[27.1,-24.2],[26.6,-27.9]],.59,0xddb687,.08)
road([[16.5,-24.3],[18.1,-22.8],[20,-21.7]],.59,paving,.08)
road([[18.2,-22.8],[19.98,-25],[21.1,-26.5],[21.3,-29.8]],.58,0xf3d29f,.072)
road([[20.8,-26],[22.65,-26.51],[24,-26.1],[26.9,-25.85]],.62,0xefd5b0,.087)
road([[23.9,-23.8],[23,-21.3],[22.75,-19.1]],.8,paving,.07)
for(const [x,y,u,a] of [
 [16.78,-17.7,1.22,-.26],[17.6,-19.61,1.07,1.12],[16.9,-21.54,.85,.71],
 [20.17,-17.34,1.21,.29],[22.53,-17.46,1.23,-.11],[24.91,-18,1.06,-.27],[26.69,-18.59,.83,-.38],
 [21.49,-20.59,.99,.1],[22.04,-22.12,.74,.52],[18.32,-21.38,.69,1.04],
 [16.7,-25.34,1.08,.67],[18.55,-24.99,.76,-.65],[18.16,-26.48,.79,-.37],
 [19.59,-27.18,.86,1.37],[19.82,-28.73,.65,1.17],
 [22.57,-27.91,.91,.32],[24.53,-27.42,.99,.11],[25.97,-27.2,.64,1.41],
 [25.95,-21,.56,.07],[26.38,-22.62,.53,1.27]]){
   house(x,y,H(x,y),u,red,a,pick([lime,white,0xe4ad70,0xffdcaf]))
}
// Circular mosaic, raised coping, bronze bowl and water.
const squareX=23.92,squareY=-24.26
for(const [r,z,col] of [[2.31,1.393,0xb28a67],[2.21,1.407,paving],[1.68,1.414,0xd2ad81],[1.59,1.421,0xfee4be],[.98,1.43,0xc2926b],[.89,1.5,white],[.74,1.69,stone],[.635,1.704,0x218e97]]){
 cyl(squareX,squareY,1.22,r,r,z-1.22,col,16)
}
around(12,a=>{
 tri(rad(squareX,squareY,1.433,1,a-.115),rad(squareX,squareY,1.433,1.57,a),rad(squareX,squareY,1.433,1,a+.115),0xb97556)
})
cyl(squareX,squareY,1.7,.23,.097,.56,white)
cyl(squareX,squareY,2.26,.13,.42,.19,copper,12)
cyl(squareX,squareY,2.45,.39,.35,.047,0x74dbdc,12)
cyl(squareX,squareY,2.49,.075,.026,.28,brass)
for(let i=0;i<10;i++){
 const x=25.67+i*.266,z=1.41-i*.105
 box(x,-24.16,-.15,.278,1.62,z+.15,i%2?0xd0a67d:paving)
 for(const side of [-1,1])box(x,-24.16+side*.84,-.15,.278,.16,z+.36,white)
}
// Market loggia and its striped cloth face the square.
for(let j=0;j<3;j++){
 const x=20.66+j*.56,y=-24.88-j*.33,z=H(x,y)
 box(x,y,z-.53,.59,.74,.98,0xbc8555,-.53)
 for(let i of [-1,1]){
   const X=x+i*.13,Y=y-i*.076
   box(X,Y,z+1,.3,.93,.061,i<0?white:j===1?red:copper,-.53)
 }
 cyl(x+.11,y+.37,z,.042,.04,1,wood,5)
}
// Low walls along the field edge and small shaded courtyards.
for(const [x,y,X,Y] of [[16.18,-26.1,18.86,-28.43],[18.86,-28.43,19.12,-29.75],[21.97,-29.44,24.66,-28.72],[15.86,-18.42,15.52,-21.2],[15.52,-21.2,16.32,-22.13]]){
 const n=Math.ceil(hypot(X-x,Y-y)/.34)
 for(let j=0;j<n;j++){
   const t=(j+.5)/n,u=x+(X-x)*t,v=y+(Y-y)*t
   box(u,v,H(u,v)-.59,.36,.19,.92,0xc2ac84,atan2(Y-y,X-x))
 }
}
for(const [x,y] of [[16.13,-19.72],[16.06,-20.72],[16.66,-26.18],[17.31,-26.79],[23.47,-28.56],[26.7,-18.01],[20.7,-28.38]]){
 const z=H(x,y)
 cyl(x,y,z-.33,.096,.061,1.23,wood,5)
 for(const t of [-1,1])cyl(x+t*.17,y+t*.07,z+.63+t*.13,.42,.28,.52,t>0?0x79a145:0x51703f,7,x)
}
for(const [x,y,h] of [[19,-18.3,1.57],[18.4,-20.55,1.32],[20.84,-22.1,1.8],[26.3,-25.35,1.38],[22.52,-25.93,.99],[25.85,-19.31,1.46],[17.2,-23,1.73],[23.76,-18.17,1.38]]){
 const z=H(x,y)
 cyl(x,y,z-.23,.25,.28,.54,0xb36744)
 cyl(x,y,z+.23,.22,.31,h*.38,0x295141,7)
 cyl(x,y,z+.23+h*.38,.31,.026,h*.62,0x396342,7)
}
// Open bell gallery above the harbour, with an octagonal tiled cupola.
const belfryX=24.8,belfryY=-21.7
cyl(belfryX,belfryY,.4,1.23,1,5.4,0xf4cc98,8,PI/8)
for(const l of [3,5.47,7.63])cyl(belfryX,belfryY,l,1.26,1.32,.22,white,8,PI/8)
around(8,a=>{
 const [u,v]=rad(belfryX,belfryY,0,1.04,a+PI/8)
 cyl(u,v,5.69,.141,.122,2.03,lime,6)
 const [x,y]=rad(belfryX,belfryY,0,.99,a)
 arch(x,y,3.43,.38,1.37,a+PI/2,dark,stone)
})
cyl(belfryX,belfryY,6.21,.59,.32,.86,brass,10)
cyl(belfryX,belfryY,6.15,.66,.57,.13,brass,10)
cyl(belfryX,belfryY,7.81,1.44,.72,.66,red,8,PI/8)
cyl(belfryX,belfryY,8.47,.74,.077,1.23,0xc5491a,8,PI/8)
cyl(belfryX,belfryY,9.64,.077,.055,1.47,brass)
tri([belfryX,belfryY,11.1],[belfryX,belfryY,10.5],[belfryX+1.39,belfryY-.22,10.82],copper)

for(let i=0;i<4;i++){
 const x=28.65+.13*i,y=-20.6-i*2.5
 box(x,y,-.81,1.66,2.53,1.22,stone)
 box(x,y,.41,1.74,2.51,.085,0xe1c399)
 box(x+.84,y,-.5,.18,2.51,1,0x97745c)
}
for(let i=0;i<8;i++){
 const t=i*PI/4,x=30+1.9*cos(t),y=5.3+1.8*sin(t)
 cyl(x,y,2,1,.88,3.3+sin(i)*.6,0x853e2f)
 cyl(x,y,5.3+sin(i)*.6,1.05,0,1.1,0x3d4654)
}
for(let j=0;j<4;j++){
 const y=-20.6-j*2.5
 box(31.56,y,.19,4.31,.74,.32,wood)
 for(let i=0;i<15;i++)box(29.56+i*.283,y,.51,.268,.78,.038,i%3===1?0xbc885d:0xa57248)
 for(let x of [29.7,31.58,33.47])for(let d of [-.36,.36])cyl(x,y+d,-.4,.108,.108,1.18,stone,5)
}
function ship(x,y,r,a){
 const p=(u,v,w)=>[x+r*(u*cos(a)-v*sin(a)),y+r*(v*cos(a)+u*sin(a)),r*w]
 // A continuous flared hull with sheer at bow and stern.
 const outline=[[-1.61,-.32,.57],[-.61,-.55,.46],[.57,-.53,.44],[1.34,-.32,.54],[1.96,0,.83],[1.34,.32,.54],[.57,.53,.44],[-.61,.55,.46],[-1.61,.32,.57]]
 const rim=(u,h)=>outline.map(([i,j,z])=>p(i*u,j*u,h*z))
 const deck=rim(1,1)
 loft(rim(.74,-.24),rim(.98,.79),wood)
 loft(rim(.98,.79),deck,0xecba71)
 for(let i=0;i<deck.length;i++)tri(deck[i],deck[(i+1)%deck.length],p(0,0,.43),0x8b5136)
 box(...p(-1.14,0,.48),.56*r,.74*r,.39*r,lime,a)
 box(...p(-1.14,0,.87),.68*r,.81*r,.11*r,copper,a)
 cyl(x,y,.4*r,.09*r,.052*r,3.75*r,wood)
 beam(p(.92,0,.51),p(2.26,0,1.01),.068*r,wood,.042*r)
 beam(p(.02,0,3.73),p(2.23,0,.99),.017*r,wood)
 for(const side of [-1,1]){
   // Sails cut in panels, fuller in the middle and pulled taut at the clew.
   const tip=p(side*.047,0,side===1?3.39:3.81)
   const sail=(u,v)=>p(side*(.047+u*(1-v)*1.51),-u*(.32*(1-v)+.26*sin(PI*v)),tip[2]/r*v+(1-v)*(1+u*.18))
   for(let i=0;i<4;i++){
     const t=i/4,f=t+.25
     const k=side===1?lime:white
     if(i===3)tri(sail(0,t),sail(1,t),tip,k)
     else quad(sail(0,t),sail(1,t),sail(1,f),sail(0,f),k)
   }
 }
 tri(p(0,0,4.15),p(0,0,3.82),p(-.84,0,4.07),red)
}
for(const p of [[32.35,-21.86,.82,.04],[29.02,-31.72,.69,-1.48],[-58,-17,.92,-.3],[-9,-3,.52,.11]])if(H(p[0],p[1])<0)ship(...p)
// A ring of wind-bent palms and a broken arcade mark the oasis approach.
for(let j=0;j<15;j++){
 const a=j*2.4, x=-19+cos(a)*between(4.2,6.5),y=-26+sin(a)*between(3.5,5.4),z=H(x,y)
 if(z<.12||z>2.69)continue
 const tip=[x+.48*cos(a),y+.48*sin(a),z+between(1.6,3)]
 beam([x,y,z-.36],tip,.147,wood,.102)
 around(7,t=>{
 const p=rad(...tip,1.23,t),m=rad(...tip,.62,t)
 p[2]-=.38;m[2]+=.23
 const u=[m[0]-.26*sin(t),m[1]+.26*cos(t),m[2]],v=[m[0]+.26*sin(t),m[1]-.26*cos(t),m[2]]
 quad(tip,v,p,u,j%2?0x578138:0x337452)
 },a)
}
for(let i=0;i<7;i++){
 const x=-39+i*2.13,y=-13.2+.48*sin(i*.7),h=i===4?1.6:3.66
 cyl(x,y,1.02,.49,.39,h,0xdba15c)
 box(x,y,h+1.02,1.05,1,.4,sand)
 if(i<3||i===5)box(x+1.07,y,h+1.43,2.25,.96,.46,ochre)
}
// Fields follow the contours near the grain port.
road([[21.3,-29.8],[21.58,-30.44],[20.32,-30.21],[18.34,-30.1],[17.46,-31.42],[17.59,-32.97]],.52,0xe2b676,.09)
road([[17.59,-32.97],[15.33,-33.12],[13.33,-33.48],[12.39,-31.5],[12.87,-29.1]],.35,0xc68d52,.083)
// Street-side granary. A covered arcade opens onto the cart lane.
const granaryY=-30.81
const granaryZ=H(22.23,granaryY)+.06
box(23.87,granaryY,granaryZ-.11,3.89,2.19,.29,0xe1c8a6)
// The warehouse projects over a sheltered landing, supported on stone piles.
for(const x of [22.21,23.06,23.87,24.71,25.55]){
 for(const s of [-1,1]){
   box(x,granaryY+.84*s,-.76,.4,.44,granaryZ+.66,0xab8969,0,.75)
   box(x,granaryY+.84*s,granaryZ-.39,.37,.38,.29,0xd4b88a,0,1.29)
 }
}
for(let i=0;i<10;i++){
 const u=25.82+i*.21
 box(u,granaryY,.06,.223,.93,granaryZ+.12-i*.159,i%2?0xb5a07c:stone)
}
box(27.89,granaryY-.02,.24,.85,3.52,.19,wood)
for(let i=0;i<18;i++)box(27.89,granaryY-1.69+.196*i,.43,.91,.178,.058,0xbd8555)
for(const s of [-1,1])for(const j of [-1,1])cyl(27.89+s*.42,granaryY+1.62*j,-.12,.089,.089,.88,wood,6)
box(23.87,granaryY+.2,granaryZ+.14,3.47,1.32,1.41,0xe4af71)
for(let j=-2;j<=2;j++){
 const x=23.87+j*.84
 box(x,granaryY-.9,granaryZ+.15,.16,.21,1.18,stone)
 box(x,granaryY-.9,granaryZ+1.22,.22,.25,.12,white)
 if(j===2)continue
 arch(x+.42,granaryY-.5,granaryZ+.21,.61,.88,0,dark)
}
box(23.87,granaryY-.93,granaryZ+1.35,3.68,.19,.19,wood)
roof(23.87,granaryY,granaryZ+1.52,1.96,1.16,.61,0x95412b)
arch(25.62,granaryY+.15,granaryZ+.18,.62,1.13,PI/2,wood,lime)
box(25.79,granaryY+.15,granaryZ+1.36,.64,1.19,.08,copper)
for(const j of [-1,1])beam([25.61,granaryY+.15+j*.43,granaryZ+.97],[26.06,granaryY+.15+j*.43,granaryZ+1.36],.048,wood)
for(let j of [-1,1]){
 const x=23.87+j*.88
 box(x,granaryY,granaryZ+2,.57,.63,.43,paving)
 arch(x,granaryY-.33,granaryZ+2.12,.24,.29,0,dark)
 roof(x,granaryY,granaryZ+2.41,.43,.45,.33,0x98351e,PI/2)
}
for(const [x,y,s] of [[19.1,-30.9,.69],[19.63,-31.31,.51],[15.82,-31.82,.72],[15.03,-31.65,.56],[23.55,-34.97,.76]]){
 const z=H(x,y)
 if(z<.62)continue
 cyl(x,y,z-.34,s*.82,s*.71,s+.39,0xd59431)
 cyl(x,y,z+s,s*.93,.11,s*.88,0xedb955)
 cyl(x,y,z+.74*s,.089,.049,1.55*s,wood,5)
}
for(const [x,y,w,d,k] of [[15,-31,5,3,0xcd9a3e],[20,-32,4,3,0x98a34c],[16,-35,5,3,0xd7aa49],[22,-36,5,3,0xe4b255],[12,-27,4,3,0x869c44]]){
 const p=(a,b)=>{const u=x+a+.23*b,v=y+b-.22*a;return [u,v,H(u,v)+.055]}
 for(let j=-d/2;j<d/2-.01;j+=.5)for(let i=-w/2;i<w/2;i+=.32){
 const points=[p(i,j),p(i+.32,j),p(i+.32,j+.4),p(i,j+.4)]
 if(points.every(v=>v[2]>.4))quad(...points,k)
 }
 for(let i=0;i<w;i+=.31){
    const a=p(i-w/2,-d/2),b=p(i-w/2+.31,-d/2)
    if(min(a[2],b[2])>.25)box((a[0]+b[0])*.5,(a[1]+b[1])*.5,(a[2]+b[2])*.5-.52,.32,.15,.67,0xb79768,-.22)
 }
}
settlements()
// Frame the desert statue with two broken pylons and a recessed entrance.
for(const side of [-1,1]){
 const x=-32+side*3.73,y=-25.42
 box(x,y,4.03,2.16,1.69,3.01,0xd49553,.0,.68)
 box(x,y,7.04,1.64,1.31,.22,0x2d6969)
 const lampBase=verts.length/3
 box(x,y,7.26,1.64,1.31,.48,0xeab574,0,1.21)
 illuminateRange(lampBase,.49)
 pool(x,y,7.4,3.2,.31)
 pool(x+side*.2,y-.42,4.38,2.9,.25)
 for(let i=0;i<3;i++)beam([x-.41+.41*i,y-.8,4.47],[x-.41+.41*i,y-.62,6.68],.073,0xb46c35)
}
for(let i=0;i<2;i++){
 const x=-32+(i-.5)*1.17
 box(x,-22.72,4.02,.96,.24,2.27,0x634739)
 for(let h of [4.22,5.98])box(x,-22.88,h,1.12,.17,.11,brass)
}
box(-32,-22.92,6.23,3.05,.56,.38,0x367275)
// Route beacons make long paths readable from the world view. They sit beside
// the roads and are baked into the same static geometry batch as the towns.
function beacon(x,y,c,scale=.82){
 const z=H(x,y)
 if(z<-.1)return
 cyl(x,y,z-.04,.18*scale,.21*scale,.64*scale,0x5b6470,6)
 const cap=verts.length/3
 cyl(x,y,z+.58*scale,.24*scale,.12*scale,.23*scale,c,8)
 illuminateRange(cap,.91)
 pool(x,y,z+.5*scale,2.14,.37)
 const [u,v]=rad(x,y,z,.31*scale,.4)
 box(u,v,z+.78*scale,.07*scale,.07*scale,.44*scale,brass,.4)
}
function beaconRoute(points,c){
 for(let i=0;i<points.length;i++){
  const [x,y]=points[i],z=H(x,y);beacon(x,y,c,.82+.18*(i%2))
  if(i<points.length-1){const [X,Y]=points[i+1],a=atan2(Y-y,X-x)
   beam([x+cos(a)*.34,y+sin(a)*.34,z+.42],[X-cos(a)*.34,Y-sin(a)*.34,H(X,Y)+.42],.024,0xd4c58b,.014,4)
  }
 }
}
beaconRoute([[-31.5,3],[-34.4,6.2],[-35.2,9.6],[-31.4,11.9]],0xa9d8e6)
beaconRoute([[18.4,-17.2],[20.2,-20.1],[23.7,-24.3],[26.7,-27.2]],0xf2b66e)
beaconRoute([[10,20],[15,17.5],[20,12.3],[25.7,8]],0x8bd8c7)
// Distant pines and a pair of stone sails frame the far channel. No new draw call.
for(const [cx,cy,r] of [[-24,59,5.3],[-15,60,2.8],[34,55,6.5],[42,58,3.6]]){
 for(let i=0;i<22;i++){
   const x=cx+r*sin(i*7.16),y=cy+.91*cos(i*2.34)-.19*(x-cx),z=H(x,y),h=.95+.38*sin(i*4.82)
   if(z>1)cyl(x,y,z-.16,.31*h,0,h*1.68,i%3?0x26464a:0x496352,5)
 }
}
for(const [x,y] of [[-20,54],[46,52],[50,51.6]]){
 const h=1.61+.45*cos(x)
 cyl(x,y,-.46,1.32,.51,h,0x50616a,6)
 cyl(x,y,h-.46,.52,.11,.78,0x80928a,5)
}
// Search only the new shelf, never pave the harbour, bridge ends or existing roads.
// Fan fishing sheds along contours, or nest a ring of slate huts round a snow well.
if(coast||glacier){
 const hamlets=coast?[[59,36],[-56,-40],[60,-15]]:[[20,43],[52,49],[-31,-45]]
 for(const [cx,cy] of hamlets){
   const plots=[]
   for(let i=0;i<130&&plots.length<6;i++){
     const a=i*2.39996+terrain.phase,r=.69*Math.sqrt(i)
     const x=cx+r*cos(a),y=cy+r*sin(a)*(coast?.65:1)+.21*(x-cx),z=H(x,y)
     if(z<.93||z>4.5||field(x,y)[0]>-.55||plots.some(p=>hypot(x-p[0],y-p[1])<2.05))continue
     if(max(...[H(x+.78,y),H(x-.78,y),H(x,y+.78),H(x,y-.78)].map(h=>abs(h-z)))>.46)continue
     plots.push([x,y,z])
   }
   if(plots.length<3)continue
   const [u,v,h]=plots[0]
   for(const [i,[x,y,z]] of plots.entries()){
     roads.push([x,y])
     if(i){
       const turn=coast?atan2(H(x-.5,y)-H(x+.5,y),H(x,y+.5)-H(x,y-.5)):atan2(y-v,x-u)+PI/2
       house(x,y,z,.73+.12*cos(y),coast?0x387c84:0x405670,turn,coast?white:0xc9baa4)
       continue
     }
     // Stone cistern with a glazed lip and a lantern canopy.
     cyl(u,v,h-.8,1.09,.86,1.11,stone,10)
     cyl(u,v,h+.31,.88,.88,.13,glacier?0xe3ebf4:copper,10)
     cyl(u,v,h+.44,.69,.69,.02,0x388599,10)
     for(let j=0;j<6;j++){
       const [a,b]=rad(u,v,h,.78,j*PI/3)
       cyl(a,b,h+.42,.068,.054,1.36,wood,5)
     }
     cyl(u,v,h+1.73,1.11,.17,glacier?1.2:.56,glacier?0x446885:0xcb643d,6)
     paneBox(u,v,h+1.29,.29,.29,.39,brass)
     pool(u,v,h+1.31,2.6,.49)
   }
 }
}
// Road shoulders and village lights are baked with the existing town.
const colonies=villages(terrain,H,roads,noise)
const gardens=[]
for(const {center:[cx,cy,z],street,homes,inland} of colonies){
 const tint=glacier?0x406686:coast?0x2e7982:0xbd6239
 const upland=z>2.6
 road(street.map(([x,y])=>[x,y]),.49,upland?0xc9b695:0xe1bd84)
 cyl(cx,cy,z-.51,.95,.88,.64,stone,9)
 if(upland)tower(cx,cy,z+.13,.6,1.86,tint,glacier)
 else{
   cyl(cx,cy,z+.12,.7,.65,.27,lime,10)
   cyl(cx,cy,z+.38,.55,.55,.044,0x35909a,10)
   cyl(cx,cy,z+.35,.08,.05,1.46,wood,6)
   paneBox(cx,cy,z+1.73,.31,.31,.45,brass)
   pool(cx,cy,z+1.73,3,.84)
 }
 for(const [x,y,h,a] of homes){
   roads.push([x,y])
   const u=.64+.12*cos(x*3.6+y)
   house(x,y,h,u,sin(x*2.3)>0?tint:blue,a,upland?0xc9b391:white)
   if(!inland)gardens.push([x,y])
 }
}
const towns=batch()
const pos=towns.geometry.attributes.position
// R: source, GB: window coordinates, A: diffuse spill.
const lamps=new Uint8Array(pos.count*4)
for(const [a,b,amount,x,y,z,w,h,angle] of litFaces){
 for(let i=a;i<b;i++){
   lamps[i*4]=Math.round(amount*255)
   if(w){
     const u=(pos.getX(i)-x)*cos(angle)+(pos.getY(i)-y)*sin(angle)
     lamps[i*4+1]=Math.round(255*clamp(.5+u/w))
     lamps[i*4+2]=Math.round(255*clamp((pos.getZ(i)-z)/h))
   }
 }
}
// Small grid buckets keep the bake local, even for a dense town.
const bins=new Map()
const cell=(x,y)=>floorCell(x)+256*floorCell(y)
function floorCell(x){return Math.floor(x/4)}
for(const l of pools){
 for(let j=floorCell(l.y-l.r);j<=floorCell(l.y+l.r);j++)
 for(let i=floorCell(l.x-l.r);i<=floorCell(l.x+l.r);i++){
   const key=i+256*j
   if(!bins.has(key))bins.set(key,[])
   bins.get(key).push(l)
 }
}
for(let i=0;i<pos.count;i++){
 const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i)
 const local=bins.get(cell(x,y))
 if(!local)continue
 let spill=0
 for(const l of local){
   const a=max(0,1-((x-l.x)**2+(y-l.y)**2+(z-l.z)**2)/(l.r*l.r))
   spill+=a*a*l.strength
 }
 lamps[i*4+3]=Math.round(255*clamp(spill))
}
bins.clear()
pools.length=litFaces.length=0
towns.geometry.setAttribute('lamp',new T.BufferAttribute(lamps,4,true))
towns.material.onBeforeCompile=shader=>{
  shader.uniforms.time=clock
  shader.uniforms.dusk=dusk
  shader.vertexShader='attribute vec4 lamp;varying vec4 glow;varying vec3 townP;varying float lava;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
   glow=lamp;townP=position;lava=distance(position.xy,vec2(39.,15.));`)
  shader.fragmentShader='uniform float dusk;varying vec4 glow;varying vec3 townP;varying float lava;uniform float time;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
    float evening=smoothstep(.16,.97,dusk);
    float radiance=glow.r;
    if(radiance>0. && glow.b>0.){
       vec2 st=glow.gb;
       vec2 w=fwidth(st);
       // Fade the crossbars under one pixel to avoid shimmer at altitude.
       vec2 d=abs(st-vec2(.5,.60));
       vec2 mullion=(1.-smoothstep(vec2(.014),vec2(.04)+w*.45,d))*(1.-smoothstep(vec2(.03),vec2(.13),w));
       radiance*=(.62+.48*st.y)*(1.-.84*max(mullion.x,mullion.y));
    }
    totalEmissiveRadiance+=evening*(radiance*vec3(1.5,.65,.175)+glow.a*vec3(1.,.425,.125));
    float u=townP.x+townP.y;float band=townP.z*(townP.x< -19.&&townP.y< -10.?2.25:4.6);
    vec2 stoneUV=vec2(u*1.63+mod(floor(band),2.)*.5,band);
    vec2 grad=fwidth(stoneUV);
    vec2 grout=smoothstep(vec2(.022),vec2(.045)+grad,abs(fract(stoneUV+.5)-.5));
    float fade=(1.-smoothstep(.11,.63,max(grad.x,grad.y)))*smoothstep(.002,.044,grad.y);
    totalEmissiveRadiance+=evening*.32*${glacier?'vec3(.04,.45,.55)':'vec3(.75,.11,.011)'}*(1.-smoothstep(2.4,8.,lava));
    diffuseColor.rgb*=1.-(.13*(1.-grout.y*grout.x)+.032*sin(floor(band)*8.45))*fade;
    if(lava<16.&&${glacier?'diffuseColor.g>.55&&diffuseColor.b>.65':'diffuseColor.r>.4&&diffuseColor.b<.023'}){
      totalEmissiveRadiance=${glacier?'vec3(.034,.22,.28)':'vec3(.63,.125,.006)'}*(.75+.4*sin(lava*3.9-time*2.75));
    }`)
}
populate()
life()
return t=>{for(const f of ticks)f(t)}
function life(){
 for(const [x,y,z,r,rate] of [[30,.45,4.55,2.6,.17],[34,.3,3.4,1.34,-.33]]){
   wheel(0,0,0,r)
   const m=batch(true);m.position.set(x,y,z)
   ticks.push(t=>m.rotation.y=t*rate)
 }
 for(const [x,y,w,d,r,speed,phase] of [[42,-43,9,2.8,1.12,.104,.5],[36.87,-29.5,1.48,4.9,.73,.19,1.2],[52,-41,4.6,2,.67,.128,1.8],[-5,-51,9,1.72,1,.086,3]]){
   ship(0,0,r,0)
   for(let i of [-1,1])tri([-1,.31*i,.04],[-4.2,1.03*i,.04],[-1.7,.32*i,.04],0x91c4c1)
   const m=batch(true)
   ticks.push(t=>{
     const a=phase+t*speed
     m.position.set(x+cos(a)*w,y+sin(a)*d,.067+.046*sin(t*2+phase))
     m.rotation.set(.056*sin(t*1.83),.029*sin(t*2.46),atan2(cos(a)*d,-sin(a)*w),'ZYX')
   })
 }
 const flock=[]
 // Reuse the three flights and their single buffer. Avoid per-vertex
 // trigonometry and temporary arrays while orbiting the camera.
 const paths=coast?[[-16,6,10,5,9],[16,-9,8,4,8],[35,-22,10,8,11]]:
   glacier?[[-22,12,9,6,17],[7,23,12,7,20],[30,-11,11,7,15]]:
   [[-19,3,10,10,14],[20,24,10,10,14],[34,-21,10,10,14]]
 for(let j=0;j<3;j++)for(let i=0;i<6;i++){
    const x=i*1.46,y=abs(i-2.8)*1.17
    for(let sign of [-1,1]){
     const begin=verts.length/3
     quad([x+.25,y,0],[x-.2,y,0],[x-.16,y+sign*.58,.17],[x+.15,y+sign*.55,.17],white)
     tri([x-.16,y+sign*.58,.17],[x+.15,y+sign*.55,.17],[x-.33,y+sign*1.14,.24],white)
     for(let k=begin;k<verts.length/3;k++)flock.push(y)
    }
 }
 const birds=batch(true)
 birds.frustumCulled=false
 const att=birds.geometry.attributes.position,base=att.array.slice()
 ticks.push(t=>{
   let i=0
   for(let j=0;j<paths.length;j++){
     const [x,y,rx,ry,z]=paths[j],a=t*(.14+j*.017)+j*1.9+terrain.phase
     const sa=sin(a),ca=cos(a)
     for(let k=0;k<6;k++){
       const glide=.5+.5*cos(t*.89+j+k*.45)
       const lift=z+sin(a*2+k)*.74,wing=sin(t*5.2+k)*.32*glide+.09
       const end=i+att.count/(paths.length*6)
       for(;i<end;i++){
         const u=(base[3*i]-4)*.68,v=(base[3*i+1]-1)*.68
         att.setXYZ(i,x+(rx+v)*sa+u*ca,y+(ry+v)*ca-u*sa,lift+abs(base[3*i+1]-flock[i])*wing)
       }
     }
   }
   att.needsUpdate=true
 })
 // One small sprite batch for warm chimney plumes, cold mist and drifting embers.
 const atlas=document.createElement('canvas');atlas.width=atlas.height=64
 const ctx=atlas.getContext('2d'),gradient=ctx.createRadialGradient(32,32,0,32,32,32)
 gradient.addColorStop(0,'#ffffffff');gradient.addColorStop(.44,'#ffffff88');gradient.addColorStop(1,'#ffffff00')
 ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64)
 const smoke=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:new T.CanvasTexture(atlas),opacity:.235,transparent:true,depthWrite:false}),100)
 smoke.frustumCulled=false;scene.add(smoke)
 const obj=new T.Object3D()
 for(let i=0;i<100;i++)smoke.setColorAt(i,new T.Color(i<36?0xc5afb1:i<60?0xffffff:i<72?(glacier?0xadebf9:0xffad58):0xe7f4ec))
 smoke.onBeforeRender=(_,__,cam)=>{
   const t=clock.value
   smoke.material.opacity=.235-.125*dusk.value
   obj.quaternion.copy(scene.quaternion).invert().multiply(cam.quaternion)
   for(let i=0;i<100;i++){
     const a=(i*.381966+t*(i<36?.184:i<60?.045:.32))%1,side=i%3-1
     if(i<36){
       obj.position.set(31+side*2+a*a*4+.29*sin(i+t),4+sin(side*3)+a*.64,7.78+cos(side*2)+a*6)
       obj.scale.setScalar((.85+2.5*a)*sin(PI*a)**.57)
     }else if(i<60&&coast){
       // Wisps follow the seaward edge, leaving the quays readable.
       const age=(t*.052+i*.618)%1
       obj.position.set(34+sin(i*4.32)*9+age*9,-30+cos(i*3.6)*5,.68+age*.66)
       obj.scale.set(5.2*sin(age*PI),.85*sin(age*PI),1)
     }else if(i<60){
       obj.position.set(-52+((i*3.98+t*.51)%32),20+3.6*sin(i*17),6.8+1.2*sin(i+t*.4))
       obj.scale.set((glacier?10:7.9)*sin(a*PI),1.9*sin(a*PI),1)
     }else if(i>=72){
       const age=(t*.026+i*.637)%1,group=i<86?-1:1
       obj.position.set(group*(31+sin(i*1.63)*15)+age*7,56+cos(i*2.2)*5,1.42+.62*sin(i*2.7+t*.25))
       obj.scale.set(12*sin(age*PI),1.32*sin(age*PI),1)
     }else{
       obj.position.set(39+sin(i*61)*1.92+a*a*2,15+cos(i*61)*1.75,12+a*5)
       obj.scale.setScalar(.58*sin(a*PI))
     }
     obj.updateMatrix();smoke.setMatrixAt(i,obj.matrix)
   }
   smoke.instanceMatrix.needsUpdate=true
 }
}
function settlements(){
 // Clock court, slate dormitories and ribs of the academy's great hall.
 for(let x of [-35.55,-28.45]){
   box(x,14.58,5.61,1.32,4.1,2.6,0xe3dac5)
   roof(x,14.58,8.18,2.19,.91,1.27,0x284665,PI/2)
   for(let y of [13.4,14.63,15.91])box(x,y,7.77,1.45,.16,1.11,0x45657e)
 }
 for(let i=-3;i<=3;i++){
    box(-32+i*.72,13.29,6.2,.32,.17,1.8,0x26566e)
    box(-32+i*.72,13,8.23,.38,.58,1.5,0x234864)
    roof(-32+i*.72,13,9.72,.3,.31,.53,0x183048,PI/2)
 }
 around(24,a=>beam([-32+.79*cos(a),14.22,12+.79*sin(a)],[-32+.79*cos(a+PI/12),14.22,12+.79*sin(a+PI/12)],.09,brass))
 beam([-32,14.17,12],[-32.37,14.17,12.37],.06,wood)
 beam([-32,14.17,12],[-31.77,14.17,12.63],.05,wood)
 // Porticos and inlaid dome ribs in the lake city.
 if(terrain.kind==='basin'){
 around(12,a=>{
   for(let j=0;j<5;j++){
    const point=i=>rad(0,0,5.79+sin(i*PI/10)*2.94,2.53*cos(i*PI/10),a)
    beam(point(j),point(j+1),.055,brass)
   }
 })
 around(52,a=>{
    if(abs(sin(2*a))<.25)return
    const [x,y]=rad(0,0,0,6.34,a)
    cyl(x,y,.22,.103,.106,1.72,white,6)
    box(x,y,1.91,.91,.25,.17,brass,a+PI/2)
 })
 }
 // Canal district: low arcades and teal awnings along the quay.
 for(let i=0;i<8;i++){
   if(i===3||i===4)continue
   const y=-19.5-1.22*i
   box(28.35,y,-.68,.98,1.22,2.31,0xe6ca95)
   arch(27.846,y,.49,.84,1.01,PI/2,0x503932,lime)
   arch(28.86,y,.47,.64,.88,PI/2,dark,stone)
   box(28.35,y,1.59,1.16,1.219,.102,white)
   roof(28.35,y,1.69,.61,.56,.32,0xb54a30,PI/2)
   if(i===2||i===7)arch(28.32,y-.625,.56,.54,.85,0,dark,lime)
   for(let j=0;j<4;j++)box(29.17,y+.3*j-.46,1.37,.86,.3,.12,j%2?white:i%3?copper:red)
   box(29.55,y-.47,-.47,.09,.09,1.85,wood)
 }
 for(let i=0;i<2;i++){
   const x=30.1,y=-20.6-7.5*i
   cyl(x,y,.46,.21,.11,2.87,wood)
   beam([x,y,2.8],[x+2,y,3.49],.112,wood)
   beam([x,y,1.46],[x+1.6,y,3.35],.083,wood)
   beam([x-.49,y,3.33],[x+.81,y,3.07],.072,0xcba065)
   cyl(x,y,3.31,.158,.11,.24,brass)
   beam([x+2,y,3.49],[x+2,y,1.47],.03,dark)
   box(x+2,y,1.16,.51,.42,.33,ochre)
   for(const s of [-.16,.16])box(x+2+s,y,1.15,.048,.45,.36,wood)
   for(let j=0;j<3;j++){
      const X=x+.54+.43*j,Y=y+.089*sin(j)
      const h=.32+.17*(j%2)
      box(X,Y,.545,.39,.42,h,0xc78a56)
      box(X,Y,.548,.085,.46,h+.014,wood)
   }
 }
 for(let x of [25.6,36.4]){
   beam([x,3,5.5],[x,4,8.65],.31,0xad5830)
   beam([x,4,8.65],[31,4,8.65],.31,0xad5830)
   for(let i=0;i<5;i++)beam([x+(31-x)*i/5,4,8.65],[x+(31-x)*i/5+.14,4,8.65],.39,brass)
 }
 for(let i=0;i<11;i++){
   const w=5.3-i*.18
   box(-32,-29.6+i*.38,1.52+i*.24,w,.45,.33,sand)
 }
}
function populate(){
 const wind=[]
 // Leaves overlap at survey altitude. Keep the largest crown of each tree
 // and the rocks, dropping the narrow trunks and hidden inner whorls only
 // in that view. Full geometry still casts its shadow on the first frame.
 const buried=[]
 function underCrown(start){buried.push([start,verts.length/3])}
 // Distinct strata for talus, split basalt and eroded sandstone.
 function outcrop(x,y,z,r,h,kind){
    const sides=kind===1?6:5,angle=rnd()*tau
    const lean=between(-.31,.31)*r, aspect=kind===2?.6:between(.59,.93)
    const tints=[[0x6d7680,0x5e6771,0x969491],[0x4b3540,0x332e39,0x594348],[0xa84f2e,0xcc773c,0xd49553]][kind]
    const c=pick(tints)
    const shape=Array.from({length:sides},(_,j)=>{
        const a=j*tau/sides+angle+between(-.21,.21)
        return [r*cos(a)*between(.8,1.18),aspect*r*sin(a),between(-.19,.11)]
    })
    function rim(t,s){
      return shape.map(([i,j,d])=>[x+i*s+lean*t,y+j*s-lean*t*.54,z+h*(t+t*d)])
    }
    let lower=rim(-1.05,1.1)
    const levels=kind===2?[[.33,1],[.43,.82],[.64,.94],[1,.61]]:kind===1?[[.86,.83],[1,.66]]:[[.41,.89],[1,.34]]
    for(const [t,width] of levels){
      const next=rim(t,width)
      loft(lower,next,kind===2&&t===.43?tints[0]:c)
      lower=next
    }
    for(let i=1;i<sides-1;i++)tri(lower[0],lower[i],lower[i+1],tints[2])
 }
 function fir(x,y,z,r,u,k,l){
    const a=rnd()*tau,tip=[x+.04*u,y,z+1.59*u]
    let prev
    for(let i=0;i<=12;i++){
      const b=i*PI/6+a,v=(i%2?.57:1)*(.96+.16*cos(3*b+l)),p=[x+cos(b)*r*v,y+sin(b)*r*v,z+(i%2?.24:-.14+.11*sin(2*b))*u]
      if(prev)tri(prev,p,tip,k)
      prev=p
    }
 }
 const grove=glacier?[0x285569,0x447e80,0x2b5b56,0x334b60]:[0x346846,0x407b42,0x3b6645,0x164c45,0x597e33,0x31593d]
 const birch=coast?[0xea8261,0xc55339,0xf1a954,0xc86b40]:[0xf9ad30,0xc05721,0xe88c24,0xbfbd45]
 for(let i=0;i<16500;i++){
   const x=between(-66,66),y=between(-51,51),z=H(x,y)
   if(z<-.41||layout.ports.some(([u,v,r])=>hypot(x-u,y-v)<r)||x>15&&x<29.5&&y< -16&&y> -30||x>10&&x<24&&y<-27&&y>-38||pads.some(([a,b,r])=>hypot(x-a,y-b)<r+1)||roads.some(([a,b])=>(x-a)**2+(y-b)**2<1.25))continue
   const [,d,b,s,r]=shelf(field(x,y,terrain),x,y,terrain)
   const scale=between(.52,1.37),gro= noise(x*.16+terrain.phase*5,y*.12)+.47*noise(x*.36,y*.44)+.32*sin(.27*x-.09*y+terrain.phase)
   if(z<.33||rnd()<.058){
     if(z>5.18&&s>.5)continue
     const R=scale*between(.26,.82)
     if(z<.33)rock(x,y,z-.16,R,R*between(.42,.8),pick([0x59645f,0xa59e89,0x4d6267]))
     else if(s>.41||b>.44||d>.54)outcrop(x,y,z-.1,R,R*between(.66,1.4),d>.54?2:b>.44?1:0)
     else rock(x,y,z-.09,R,R*.66,pick([0x57715d,0x8b8877,0xa69580]))
   }else if(b>.49&&r>3.48&&gro>.12&&rnd()<.29){
     const high=between(.82,2.63)*scale
     outcrop(x,y,z-.21,scale*.55,high,1)
     if(rnd()<.62)outcrop(x+.49,y+.33,H(x+.49,y+.33)-.19,scale*.41,high*.67,1)
   }else if(d>.56&&rnd()<.034){
     outcrop(x,y,z-.19,scale*.93,between(.58,1.89),2)
   }else if(d<.54&&b<.51&&z<7.6&&gro>-.37&&!(x>18&&x<32&&y<-15&&y>-30)&&rnd()<(y>15?.87:.62)){
    const slope=hypot(H(x+.5,y)-H(x-.5,y),H(x,y+.5)-H(x,y-.5))
    if((abs(x+32)<2.58&&y>0&&y<11)||(x> -40&&x< -22&&y>4.4&&y<10.2)||slope>1.09||z<.62||s>.52&&z>5.5)continue
    const u=scale*(.68+gro*.45)*clamp(1.31-z*.096,.58,1.1)
    const c=pick(grove)
    const start=verts.length/3
    const wet=y<0&&x>8&&x<32||coast&&abs(x)>49,local=noise(x*.125+terrain.phase,y*.162)
    const form=glacier && (y>0||local>-.36)?'fir':coast&&s<.41&&local<.14?'umbrella':
      wet&&local>-.08?'cypress':s>.42||x< -15&&y>6||local>.31?'fir':local<-.31?'broad':'birch'
    const height=(form==='broad'?1.22:1.74)*u
    cyl(x,y,z-.37,.11*u,.068*u,height+.36,wood,5)
    underCrown(start)
    if(form==='umbrella'){
      // Low, windswept crowns along the coast; leave gaps between groves.
      const r=u*between(.78,1.14),h=z+1.88*u
      beam([x,y,z+.77*u],[x+.54*u,y,h],.098*u,wood,.058*u,4)
      rock(x+.51*u,y,h,r,.52*u,local<-.2?0x38725c:0x678242)
      rock(x-.23*u,y+.31*u,h-.19*u,.66*r,.42*u,0x305e46)
    }else if(form==='fir'){
      const snow=glacier?(z*.22+y*.007+local*.35>rnd()*.72):s>.57&&z>2.8&&rnd()<.79
      const spread=between(.72,1.04)
      for(let l=0;l<3;l++){
       const t=between(.9,1.08)*u
       const whorl=verts.length/3
       fir(x+.047*l*u,y,z+(.46+l*.69)*u,(.93-l*.16)*t*spread,t,snow&&l>0?(l===2?0xdce6eb:0x86a5a5):l===2?0x476c54:c,l)
       if(l===1)underCrown(whorl)
      }
    }else if(form==='cypress'){
      const r=between(.31,.53)*u
      rock(x,y,z+1.52*u,r,u*1.38,pick([0x1e5149,0x37583e,0x306447]))
      cyl(x,y,z+1.97*u,r*.81,0,u*1.45,0x366345,6)
    }else{
      const autumn=noise(x*.14+21,y*.13)>(glacier?.13:coast?.08:.32)
      const key=autumn?pick(birch):pick([0x57823e,0x779742,0x50763a,0x397456])
      const a=rnd()*tau,flat=form==='broad'
      if(flat)beam([x,y,z+.58*u],rad(x,y,z+height,.65*u,a),.09*u,wood,.057*u,4)
      for(let j=0;j<(flat?3:2);j++){
        const [p,q]=rad(x,y,z,(flat?.67:.34)*u,a+2.48*j)
        rock(p,q,z+height+u*(flat?.16*j:.54*j),(flat?1.02:.69)*u,(flat?.65:1.02)*u,j===0&&!autumn?0x3e6737:key)
      }
    }
    for(let j=start;j<verts.length/3;j++)wind[j]=clamp((verts[j*3+2]-z)/3)
   }
 }
 if(terrain.radius){
   // Distribute clusters in the same climate field as the receiving slope.
   // Only the outer canopy is planted here, after the mainland is complete.
   const r=terrain.radius
   for(let i=0;i<min(18200,r*r*.59);i++){
     const x=r*1.1*sin(i*13.33+terrain.phase),y=r*1.1*sin(i*47.67)
     if(hypot(x,y)<71)continue
     const z=H(x,y)
     if(z<.05||z>10||gardens.some(([u,v])=>abs(x-u)<2&&abs(y-v)<2))continue
     const groveMask=noise(x*.122,y*.11)*.74+.41*noise(x*.057,y*.04)
     const warm=exposure(x,y,terrain.phase,noise)
     const scale=(.62+.37*(1+cos(i*1.45)))*clamp(1+groveMask*.6,.78,1.42)
     if(z<.48||z>6.7||warm>.74&&groveMask<.08){
       if(i%3===0){
         if(warm>.74)outcrop(x,y,z-.12,scale*.74,scale*1.17,2)
         else rock(x,y,z-.26,scale*.72,scale*.75,z>6.7?0x80868b:0x736d60)
         clock.shade(x,y,scale)
       }
     }else if(groveMask>-.095&&hypot(H(x+.4,y)-H(x-.4,y),H(x,y+.4)-H(x,y-.4))<.94){
       const start=verts.length/3
       const k=grove[i%grove.length]
       clock.shade(x,y,scale*1.24)
       cyl(x,y,z-.41,.12*scale,.065*scale,1.33*scale+.41,wood,4)
       underCrown(start)
       const t=z+1.32*scale
       if(glacier||z>3.3||warm<-.44){
         fir(x,y,z+.4*scale,.78*scale,scale,k,i)
         fir(x,y,z+1.12*scale,.55*scale,scale*.78,z>4.6?0xe2eef0:grove[(i+2)%grove.length],i)
       }else if(warm>.38){
         rock(x,y,t,.73*scale,scale*.96,birch[i%birch.length])
         if(i%2===0)rock(x+.36*scale,y,t+.52*scale,.63*scale,.81*scale,0xf8ba52)
       }else{
         rock(x,y,t,1.16*scale,scale*.73,k)
         rock(x-.46*scale,y+.28*scale,t+.39*scale,.88*scale,.61*scale,i%2?0x588942:0x50845b)
       }
       for(let j=start;j<verts.length/3;j++)wind[j]=clamp((verts[j*3+2]-z)*.43)
     }
   }
 }
 const mesh=batch()
 mesh.geometry.userData.buried=buried
 const weights=new Float32Array(mesh.geometry.attributes.position.count)
 wind.forEach((a,i)=>weights[i]=a)
 mesh.geometry.setAttribute('canopy',new T.BufferAttribute(weights,1))
 mesh.material.onBeforeCompile=shader=>{
  shader.uniforms.time=clock
  shader.vertexShader='attribute float canopy;uniform float time;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
    transformed.x+=.19*canopy*canopy*sin(time*1.72+position.x*.32+position.y*.39);`)
 }
}
}

