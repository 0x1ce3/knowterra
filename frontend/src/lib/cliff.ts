import * as T from 'three'
import { Parts, seeded, type Point } from '../asset-lab/parts'
import { sockets, type Island, type Vista, type Wall } from './island-plan'

const tones = {
  geode:['#222754','#285599','#40e2ec'],
  roots:['#30233e','#784036','#cf914c'],
  strata:['#45253e','#c45936','#ffc459'],
}

// Deform the instance once in world units. A smooth zero-weight collar keeps
// the top surface, socket row and routes identical across all styles.
export function dressCliff(scene:T.Group, p:Parts, island:Island, style:Wall, far:boolean) {
  const [shadow,body,light]=tones[style]
  const dark=new T.Color(shadow), mid=new T.Color(body), seam=new T.Color(light)
  const v=new T.Vector3(), c=new T.Color()
  scene.updateMatrixWorld(true)
  scene.traverse(mesh=>{
    if(!(mesh instanceof T.Mesh) || !['Valley','Overview',island.relief??island.climate].includes(mesh.name)) return
    const geom=mesh.geometry
    const pos=geom.attributes.position, color=geom.attributes.color
    const inverse=mesh.matrixWorld.clone().invert()
    for(let i=0;i<pos.count;i++){
      v.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld)
      const {x,y,z}=v
      if(y>-.48) continue
      const depth=T.MathUtils.smoothstep(-y,1.12,4.8)
      const tilt=.32*Math.sin(.74*x+.34*z)+.16*Math.cos(x-z)
      const band=Math.sin(4*(y+tilt))
      const width=style==='strata'?1+.058*depth*band:1-depth*(style==='roots'?.19:.085)
      v.x*=width
      v.z*=width
      v.y+=depth*(style==='strata'?1.15+tilt:style==='roots'?.5+tilt:-.65+tilt)
      v.applyMatrix4(inverse)
      pos.setXYZ(i,v.x,v.y,v.z)
      if(color){
        c.copy(mid).lerp(dark,.18+.7*depth)
        c.lerp(seam,style==='strata' ? .71*Math.max(0,band)**3 : .19*(1+tilt))
        color.setXYZ(i,c.r,c.g,c.b)
      }
    }
    pos.needsUpdate=true
    if(color) color.needsUpdate=true
    if(geom.attributes.normal) geom.computeVertexNormals()
    geom.computeBoundingSphere()
    geom.computeBoundingBox()
  })
  const rand=seeded(Array.from(island.id).reduce((n,c)=>Math.imul(n ^ c.charCodeAt(0),31),island.seed))
  const flip=island.landmark==='L02'?-1:1
  for(const [i,[u,z]] of sockets[island.relief??island.climate].entries()){
    const x=flip*u, side=i?1:-1
    const start:Point=[x,-1.1,z-.33]
    const tip:Point=[x,-1.65,z+.58]
    p.beam(start,tip,.78,body,.57,6)
    if(style==='geode'){
      for(const j of [0,-1,1]){
        const h=(j===0?3.1:j<0?1.86:1.08)+rand()*.62-i*.46
        const dx=side*(.32+j*.75+rand()*.48)
        const end:Point=[x+dx,-1.65-h,z+.66+rand()*.48]
        const r=(j?.29:.55)*(1-i*.18)
        p.beam(tip,end,r,j<0?'#3581c8':j>0?'#56ebc6':'#56c4f2',r*.68,5)
        p.beam(end,[end[0]+.24*dx,end[1]-r*1.52,end[2]],r*.68,'#c6fffc',.01,5)
      }
    } else if(style==='roots'){
      for(const j of [0,1,-1]){
        let last=tip
        const n=far?5:9
        const len=(j===0?4.85:2.8)+rand()*.9-i*.7
        for(let k=1;k<=n;k++){
          const t=k/n
          const pt:Point=[x+side*.51*Math.sin(t*6)+j*t*1.38,-1.65-t*len,z+.62+.38*Math.sin(t*5+j)]
          const r=j?.23:.41
          p.beam(last,pt,r*(1-t+1/n),j?body:'#ac683e',r*(1-t)+.016,5)
          if(k===n-1 || (!far && k===4)) p.rock(pt,[.23,.36,.23],'#8ceaba')
          last=pt
        }
      }
    } else {
      // Faceted shelf with a shared mineral vein along its broken edge.
      for(let j=0;j<3+i;j++){
        const y=-1.52-j*.57, width=1.65-.21*j+.25*rand()
        const cx=x+side*(j*.23-.21), cz=z+.24-.12*j
        const rim=Array.from({length:7},(_,k):Point=>{
          const a=k*.898+.25*j
          return [cx+width*Math.cos(a),y+.17*Math.cos(a+side),cz+(.83+.35*rand())*Math.sin(a)]
        })
        for(const [k,a] of rim.entries()){
          const b=rim[(k+1)%rim.length]
          const lower=([u,h,v]:Point,drop:number):Point=>[cx+.78*(u-cx),h-drop,cz+.81*(v-cz)]
          const c=lower(a,.52),d=lower(b,.52)
          p.tri(a,b,[cx,y+.29,cz],body)
          p.tri(a,b,c,shadow); p.tri(b,d,c,body)
          p.tri(c,d,[cx,y-.92,cz],shadow)
          if(k<4) p.beam(a,b,.044,light,.047,3)
        }
      }
    }
  }
}

export function addVista(p:Parts, site:number[], island:Island, kind:Vista){
  const [u,y,z]=site, x=island.landmark==='L02'?-u:u
  p.rock([x,y-.09,z],[.84,.4,.69],'#425880')
  if(kind==='stones'){
    for(const j of [-1,0,1]){
      const h=j===0?1.54:j<0?.8:1.05
      const a:Point=[x+.54*j,y+h,z]
      p.column(a,.035,.26,.61,'#5d78ce',5)
      p.column([a[0],a[1]+.4,z],.26,.02,.21,'#92fff3',5)
    }
  } else {
    let last:Point=[x,y+.14,z]
    for(let j=1;j<=11;j++){
      const a=4.96*j/11
      const next:Point=[x-.72*Math.sin(a),y+.86-.72*Math.cos(a),z]
      p.beam(last,next,.14,'#ffd280',.14-.008*j,5)
      last=next
    }
    p.rock([x,y+.85,z],[.18,.31,.18],'#6ff8fc')
  }
}
