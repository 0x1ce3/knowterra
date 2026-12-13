import * as T from 'three'
import { Parts, polar, seeded, tau, type Point } from '../asset-lab/parts.ts'

export type Realm = 'region' | 'sanctuary'
const gold='#f1b658', ivory='#ffe6a4', jade='#58f4da', lapis='#294476'
const tilt=(x:number,y:number,z:number)=>new T.Quaternion().setFromEuler(new T.Euler(x,y,z))

function bake(parts:Parts, name:string, glow=0) {
  const mesh=parts.finish()
  // Baked contact shading keeps the feet of the cliffs and the sunken basin readable.
  const {position,color}=mesh.geometry.attributes
  const landscape=name==='region'||name==='sanctuary'
  if (landscape && !glow) {
    for(let i=0;i<position.count;i++){
      const x=position.getX(i), y=position.getY(i), z=position.getZ(i)
      const r=Math.hypot(x,z*1.16)
      const lake=name==='region' && Math.abs(y)<.001
      const shade=lake ? (.36+.6*Math.min(1,r/4)) :
        T.MathUtils.clamp(.72+.13*y+.11*Math.sin(x*2+z*3)-.22*Math.exp(-Math.abs(r-5)),.25,1.04)
      color.setXYZ(i,color.getX(i)*shade,color.getY(i)*shade,color.getZ(i)*(lake?1.14:shade))
    }
  }
  mesh.name=name
  mesh.userData.unique=true
  mesh.material.metalness=.13
  mesh.material.roughness=.58
  if(glow) {
    mesh.material.emissive.set('#68d5ed')
    mesh.material.emissiveIntensity=glow
  }
  return mesh
}

// One rigid casting and a suspended miniature. Both use the existing crystal clock.
export function threshold(kind:Realm,lit:boolean) {
  const frame=new Parts(), core=new Parts(), group=new T.Group()
  const trim=lit?'#6fffc9':gold
  frame.column([0,-.13,0],.80,1.06,.52,lapis,10)
  frame.column([0,.16,0],1.02,.94,.14,trim,10)
  frame.column([0,.25,0],.91,.82,.12,'#174359',10)
  for(let j=0;j<4;j++) frame.box([0,.26-j*.10,.78+j*.17],[1-j*.1,.13,.22],j%2?gold:ivory)
  for(const sign of [-1,1]){
    if(kind==='region'){
      // Two unfurling fronds curl toward the suspended river seed.
      for(let j=0;j<10;j++){
        const a=j*.22
        const at=(v:number):Point=>[sign*(.71+.35*Math.sin(v*1.94)),.31+v*.97,-.10*Math.sin(v)]
        const v=at(a)
        frame.beam(v,at(a+.22),.096,trim,.081)
        const q=tilt(.1,-.3*sign,-sign*(.69-a*.28))
        frame.add(new T.OctahedronGeometry(),j%2?'#186872':'#23ac97',
          [v[0]+sign*.18,v[1]+.19,v[2]],q,[.19,.49-j*.017,.14])
        frame.add(new T.OctahedronGeometry(),j%2?jade:ivory,[v[0]+sign*.16,v[1]+.17,v[2]+.11],q,[.042,.33,.058])
      }
      frame.beam([sign*.91,1.63,.07],[sign*.91,.92,.07],.017,trim)
      frame.add(new T.OctahedronGeometry(),ivory,[sign*.91,.86,.07],undefined,[.09,.18,.09])
    }else{
      // Faceted broken orbit, notches and folded brass wings.
      for(let j=0;j<12;j++){
        const t=(j+.5)*Math.PI/12
        const r=j===5?1.14:1
        frame.add(new T.BoxGeometry(),j%3?'#615493':trim,[sign*r*Math.sin(t),1.42+r*Math.cos(t),0],
          tilt(0,0,-sign*t),[.205,.16,.32])
        frame.add(new T.OctahedronGeometry(),ivory,[sign*1.01*Math.sin(t),1.42+1.01*Math.cos(t),.19],
          tilt(0,0,-sign*t),[.042,.109,.045])
      }
      for(let n=0;n<4;n++)frame.add(new T.OctahedronGeometry(),n%2?trim:'#ab99ea',
        [sign*(1.04+.12*n),1.43-.24*n,-.11],tilt(0,0,-sign*.86),[.14,.68-n*.1,.18])
    }
  }
  if(kind==='region'){
    core.rock([0,.87,0],[.58,.42,.51],'#226375')
    core.column([0,1.08,0],.45,.54,.13,'#88dfa5',9)
    for(let j=0;j<3;j++){
      const x=(j-1)*.24
      core.add(new T.ConeGeometry(.2,j===1?.91:.54,6),j===1?jade:'#19b6be',[x,1.36,0])
      core.beam([x,1.1,.41],[x*.7,.42,.46],.057,'#84ecff',.018)
    }
    core.ring([0,1.23,0],.68,.025,ivory,1.2)
  }else{
    frame.ring([0,1.42,0],.86,.047,ivory,0)
    frame.ring([0,1.42,0],1.12,.032,trim,0)
    core.ring([0,1.28,0],.69,.032,trim,.76)
    for(let i=0;i<8;i++){
      const a=i*tau/8
      core.add(new T.OctahedronGeometry(),i%2?'#e489ff':ivory,[.37*Math.sin(a),1.28+.37*Math.cos(a),0],
        tilt(0,0,-a),[.116,i%2?.18:.36,.16])
    }
    core.add(new T.IcosahedronGeometry(.23),jade,[0,1.28,.04])
    frame.add(new T.OctahedronGeometry(),ivory,[0,2.64,0],undefined,[.13,.26,.12])
  }
  group.add(bake(frame,'threshold'),bake(core,kind,.19))
  return group
}

export function perch(index:number,count:number):Point {
  if(count===1)return [0,.08,0]
  const a=index*tau/count+(count===4?Math.PI/4:0)
  return [-Math.cos(a)*3.23,.08,Math.sin(a)*2.68]
}

// Closed silhouette, horizon detail and floor in a single static draw.
export function innerLandscape(kind:Realm,seed:number,accent:string) {
  const p=new Parts(), rng=seeded(seed), pool=kind==='region'
  const n=64
  const heights=Array.from({length:n},()=>rng())
  function pt(i:number,band:number):Point {
    const a=i*tau/n, noise=heights[i%n]-.5
    const r=[4.5,5.3,6.9,6.5,4.9,1.65][band]+(pool?.44*Math.sin(3*a)+noise*.8:.09*Math.cos(8*a))
    const y=[0,.04,-.12,-1.23,-1.85,-3.64][band]+(band>1?noise*(pool?1.1:.3):0)
    return [Math.sin(a)*r,y,Math.cos(a)*r*.84]
  }
  const tones=pool?['#79c891','#4caa79','#296276','#224766','#203052']:['#423b75','#2c3061','#8861a0','#372c63','#181839']
  for(let i=0;i<n;i++){
    p.tri([0,0,0],pt(i,0),pt(i+1,0),pool?'#299eaa':'#292450')
    for(let j=0;j<5;j++){
      const a=pt(i,j),b=pt(i+1,j),c=pt(i,j+1),d=pt(i+1,j+1)
      p.tri(a,c,b,tones[j]);p.tri(c,d,b,tones[j])
    }
    p.tri([0,-4,0],pt(i+1,5),pt(i,5),tones[4])
    const a=i*tau/n, [x,,z]=pt(i,2)
    if(pool){
      const h=.3+rng()*(z<0?2.5:.42)
      p.rock([x,h*.26,z],[.75,h,.92],i%3?'#407675':'#609883',a)
      if(z<1 && rng()>.62){
        const top=.58+h*1.08
        p.beam([x,0,z],[x,top,z],.16,'#754643',.08)
        for(let k=0;k<3;k++)p.rock([x+.55*Math.cos(k*2),top+.32*k,z+.46*Math.sin(k*2)],
          [.78,.58,.72],[accent,'#38b795','#a7e384'][k],a)
      }
      if(rng()>.69){
        const [u,,v]=pt(i,0)
        p.column([u,.04,v],.32,.32,.055,'#4aa579',9)
        for(let j=0;j<6;j++)p.add(new T.OctahedronGeometry(),j%2?'#ff9d9b':'#ffdfbc',
          [u+.13*Math.sin(j),.14,v+.13*Math.cos(j)],tilt(.98,j,0),[.075,.18,.075])
      }
    }else{
      p.add(new T.BoxGeometry(),i%4?'#ab82be':ivory,polar(4.15,a,.035),tilt(0,a,0),[.038,.05,i%4?.18:.42])
      if(i%4===0 && i!==32){
        const h=z<0?1.9+2.9*rng():.55
        p.column([x,h*.39,z],.47,.36,h,lapis,6)
        p.column([x,h*.89,z],.41,.43,.13,gold,6)
        p.add(new T.OctahedronGeometry(),i%8?accent:'#bc93f2',[x,h*.89+.54,z],undefined,[.31,.56,.31])
        for(const f of [.18,.71,.78]) p.column([x,h*f,z],.435,.435,.06,f===.71?accent:gold,6)
        for(let j=0;j<6;j++){
          const b=j*tau/6
          p.add(new T.OctahedronGeometry(),ivory,[x+.36*Math.sin(b),h*.48,z+.36*Math.cos(b)],undefined,[.07,h*.16,.07])
        }
      }
    }
  }
  if(pool){
    for(const side of [-1,1]){
      for(let i=0;i<8;i++){
        const x=side*(2.03+.15*i)
        const y=2.48-.08*i+.17*rng()
        p.rock([x,y*.4,-4.85],[.68,y*.78,.68],'#346c72')
        p.beam([x,y,-4.08],[x,.08,-3.92],.091,i%3?'#81e8ee':'#d2ffff',.115)
        p.rock([x,y+.04,-4.28],[.36,.14,.38],'#54bd91')
        p.beam([x,y-.2,-3.99],[x,.12,-3.79],.02,'#e2fffd',.035)
        p.rock([x,.12,-3.9],[.31,.16,.23],'#b4ffff')
      }
    }
    for(let j=0;j<32;j++){
      const a=rng()*tau
      p.add(new T.TorusGeometry(1+rng()*3,.017,3,10,.13+rng()*.25),'#98f6df',[0,.025,0],tilt(Math.PI/2,0,a))
    }
  }else{
    for(const r of [1.4,2.5,3.92,4.42]) p.ring([0,.03,0],r,.021,gold)
    for(let j=0;j<16;j++){
      const a=j*tau/16
      p.tri(polar(.49,a-.22,.04),polar(.49,a+.22,.04),polar(j%2?1.22:2.15,a,.04),j%2?'#967cce':'#dfb681')
    }
    for(let i=0;i<32;i++){
      const a=i*tau/32
      const at:Point=[Math.sin(a)*2.37,1.87+Math.cos(a)*2.37,-5.64]
      p.add(new T.OctahedronGeometry(),i%4?accent:ivory,at,tilt(0,0,-a),[.085,i%4?.18:.38,.12])
    }
    for(let i=0;i<3;i++)p.ring([0,1.87,-5.7],2.11+i*.36,.052,i===1?accent:gold,.12*i)
    p.add(new T.OctahedronGeometry(),ivory,[0,2.4,-5.65],undefined,[.47,1.13,.47])
  }
  const mesh=bake(p,kind)
  return mesh
}

// A single batched layer of falling spray or rising motes. No per-frame geometry changes.
export function motes(kind:Realm,seed:number) {
  const parts=new Parts(), rng=seeded(seed)
  for(let i=0;i<100;i++){
    const spray=kind==='region' && i<52
    const at:Point=spray ? [(i%2?1:-1)*(2+rng()*1.17),.28+2*rng(),-3.66] :
      polar(3.9+rng()*2.17,rng()*tau,.48+rng()*1.94)
    const size=.017+rng()*.034
    parts.add(new T.OctahedronGeometry(),spray?'#cfedff':i%3?ivory:jade,at,undefined,[size,size*(spray?3:1.8),size])
  }
  const obj=bake(parts,'motes',.24)
  return obj
}
