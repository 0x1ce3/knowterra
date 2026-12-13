import { activeVista, vistaSite, mounts } from './island-plan'
import { dressCliff, addVista } from './cliff'
import * as T from 'three'
import { animateSurface, cloudFalls } from './coast-effects'
import { Parts, seeded, tau, type Point } from '../asset-lab/parts'
import planting from '../asset-lab/models/planting.json' with { type: 'json' }
import type { Island, Habitat } from './island-plan'

function palette(rock:string, grass:string, water:string, shade:string, leaf:string, light:string, air:string) {
  return {rock,grass,water,shade,leaf,light,air}
}
export const palettes = {
  meadow: palette('#575985','#a8db53','#26dcd4','#12785d','#52b941','#fff199','#48d7ad'),
  sakura: palette('#885484','#ffb292','#29bed0','#b53560','#ff759c','#ffe2ef','#ff679f'),
  dream: palette('#382569','#5863ba','#13daca','#51288e','#ca65ff','#76fff5','#9b58ff'),
  aurora: palette('#336096','#e5faff','#58dbee','#145476','#55aab9','#85ffe7','#786cff'),
  dune: palette('#a94436','#ffc654','#67bbaa','#227469','#82aa45','#fff0a5','#ff752f'),
  ember: palette('#322337','#914042','#ff6415','#451e37','#e34022','#ffbd49','#ff4829'),
  reef: palette('#257693','#ffdfae','#2af0dc','#cf3067','#ff705a','#fff1bc','#27e3fa'),
  astral: palette('#453a87','#9188de','#61a6ef','#5543b1','#818bff','#fff5a5','#8094ff'),
  autumn: palette('#7d3e48','#ef9635','#65c6bc','#a91e29','#ff561d','#ffd735','#ff9935'),
  cloud: palette('#7177ae','#f6efe6','#98deff','#8892cd','#c8d9ff','#fffceb','#afb4ff'),
} satisfies Record<Habitat,ReturnType<typeof palette>>

// GLBs are instance-owned. Retain baked shading and the separate progress
// multiplier on the material. Never tint the central landmark in a fused LOD.
function* surface(model:T.Group,island:Island,key:Habitat) {
  const pal=palettes[key]
  const stone=new T.Color(pal.rock), turf=new T.Color(pal.grass), water=new T.Color(pal.water)
  const original=new T.Color(), scratch=new T.Color(), v=new T.Vector3()
  model.updateMatrixWorld(true)
  const meshes:T.Mesh[]=[]
  model.traverse(mesh=>{if(mesh instanceof T.Mesh)meshes.push(mesh)})
  for(const mesh of meshes){
    const {position,color}=mesh.geometry.attributes
    if(!color || mesh.name==='Ford'||mesh.name==='Seeds') continue
    if(mesh.name==='Woodland' && model.getObjectByName('Valley')) {
      mesh.visible=false
      continue
    }
    const wet=mesh.name==='Cascade'||mesh.name==='Current'||mesh.name==='Mist'
    if(wet && mesh.material instanceof T.MeshStandardMaterial) mesh.material.emissive.copy(water).multiplyScalar(.32)
    for(let i=0;i<position.count;i++){
      if(i && i%2048===0)yield
      v.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld)
      const {x,y,z}=v
      if(island.landmark && y>1.28 && x*x+(z+1.3)**2<17) continue
      const r=color.getX(i),g=color.getY(i),b=color.getZ(i)
      // Wetland GLBs use flat shading without a NORMAL attribute. Preserve
      // the authored depth bands, shoals and flowers through habitat changes.
      if(island.relief==='lagoon' && y>-.05 && y<.35){
        if(b>r*1.3 && g>r*1.5){
          scratch.setRGB(r,g,b).lerp(water,key==='ember' ? .85:.15)
          color.setXYZ(i,scratch.r,scratch.g,scratch.b)
        }
        continue
      }
      const light=Math.sqrt(.26*r+.59*g+.15*b)
      const pool=wet || (mesh.geometry.attributes.normal?.getY(i)>.84 && b>r*2 && g>r*2 && g>.19 && y>-.6 && y<1.1)
      if(pool) scratch.copy(water).multiplyScalar(.52+.76*light)
      else {
        const blend=T.MathUtils.smoothstep(y,-1.45,.25)
        const variation=.08*Math.sin(1.4*x+z)+.06*Math.sin(z*3-x)
        scratch.copy(stone).lerp(turf,blend*T.MathUtils.clamp(.12+.91*light+variation,0,1))
        scratch.multiplyScalar(.38+.93*light).lerp(original.setRGB(r,g,b),.13)
      }
      color.setXYZ(i,scratch.r,scratch.g,scratch.b)
    }
    color.needsUpdate=true
    yield
  }
}

// Local axes for a wind-swept clump. Lower facets are darker, with a
// distinct lip, stem and crown even when only the far silhouette survives.
function plant(p:Parts, key:Habitat, [x,y,z]:number[], scale:number, angle:number, far:boolean) {
  const {shade,leaf,light}=palettes[key]
  const cos=Math.cos(angle),sin=Math.sin(angle)
  const at=(u:number,h:number,v=0):Point=>[x+scale*(cos*u-sin*v),y+scale*h,z+scale*(sin*u+cos*v)]
  const rod=(a:Point,b:Point,r:number,end:number,c:string)=>p.beam(a,b,r*scale,c,end*scale,5)
  const crown=(a:Point,r:number,h:number,c:string)=>p.rock(a,[r*scale,h*scale,.87*r*scale],c,angle)
  const trunk='#613446'
  const foot=at(0,-.32)
  if(!far) {
    // Small companion growth tucked against each trunk, away from the paths.
    crown(at(-.17,.045,.08),.43,.24,shade)
    crown(at(.28,.05,-.14),.34,.31,leaf)
    for(let j=0;j<5;j++){
      const a=2.4*j, dx=.45*Math.cos(a), dz=.43*Math.sin(a)
      const tip=at(dx,.34+.21*Math.cos(a),dz)
      p.tri(at(dx*.5-.11,-.1,dz*.55),tip,at(dx*.5+.11,-.1,dz*.55),j%2?light:leaf)
    }
  }
  if(key==='dream'){
    rod(foot,at(.18,1.38),.2,.095,'#a1d6ff')
    const n=far?6:11
    const rim=(j:number)=>at(.18+.95*Math.cos(tau*j/n),1.2+.07*Math.sin(tau*3*j/n),.95*Math.sin(tau*j/n))
    const cap=(j:number)=>at(.18+.56*Math.cos(tau*j/n),1.86,.56*Math.sin(tau*j/n))
    for(let j=0;j<n;j++){
      p.tri(at(.18,1.23),rim(j),rim(j+1),j%2?light:'#4f94fc')
      p.tri(rim(j),cap(j),rim(j+1),j%2?shade:'#9142e9')
      p.tri(cap(j),cap(j+1),rim(j+1),leaf)
      p.tri(cap(j),at(.18,2.09),cap(j+1),j%2?'#ff99ef':leaf)
      if(!far && j%3===0){
        rod(rim(j),at(.12+.86*Math.cos(tau*j/n),.71,.86*Math.sin(tau*j/n)),.022,.045,light)
        crown(cap(j),.096,.076,light)
      }
    }
    if(!far) {
      rod(at(-.36,-.18),at(-.55,.52),.092,.063,light)
      crown(at(-.55,.55),.38,.23,leaf)
    }
  }else if(key==='reef'||key==='dune'){
    const coral=key==='reef'
    rod(foot,at(0,1.65),coral ? .19:.24,.13,shade)
    for(let j=0;j<(far?2:4);j++){
      const dx=(j%2?1:-1)*(.41+.07*j), h=.42+j*.23
      const b=at(dx,h+.12,j*.1)
      rod(at(0,h),b,.11,.093,leaf)
      rod(b,at(dx,h+.64,j*.15),.094,.068,leaf)
      if(!far){
        if(coral) rod(b,at(dx*1.54,h+.44),.07,.041,light)
        crown(at(dx,h+.65,j*.15),.115,.1,coral?light:'#ff6953')
      }
    }
  }else if(key==='astral'||key==='ember'){
    for(const j of [-1,0,1]){
      const h=j===0?1.98:j===1?1.24:.85
      rod(at(.19*j,-.2),at(.53*j,h*.7),.23,.29,shade)
      rod(at(.53*j,h*.7),at(.68*j,h),.29,0,j?leaf:light)
    }
    if(key==='astral'&&!far){
      const arc=(i:number)=>at(.94*Math.cos(i*.39),1.15+.94*Math.sin(i*.39),-.34)
      for(let i=0;i<10;i++) if(i!==4) rod(arc(i),arc(i+1),.062,.062,'#ffcc69')
    }
  }else if(key==='aurora'){
    rod(foot,at(0,1),.14,.065,trunk)
    for(let i=0;i<3;i++){
      const r=.89-i*.19, h=.46+i*.56
      p.column(at(0,h+.45),r*scale,0,.98*scale,shade,7)
      p.column(at(0,h+.65),r*.91*scale,0,.87*scale,'#e6faff',7)
    }
  }else if(key==='cloud'){
    rod(foot,at(.12,1.93),.14,.06,'#957693')
    for(let j=0;j<(far?2:3);j++){
      const dx=[-.37,.35,-.1][j]
      rod(at(0,.56+j*.36),at(dx,1.02+j*.54),.09,.04,'#957693')
      crown(at(dx,1.02+j*.54),1.14-j*.21,.38,j===2?light:leaf)
      crown(at(dx+.13,1.23+j*.54),.68-j*.13,.33,'#fffaf0')
    }
  }else{
    const wide=key==='sakura'
    rod(foot,at(.12,1.19),.17,.08,trunk)
    crown(at(.12,1.42),.9,wide ? .48:.91,shade)
    for(let j=0;j<(far?2:4);j++){
      const dx=[.17,-.58,.8,-.02][j], h=[1.86,1.51,1.39,1.59][j], dz=[0,.18,-.17,-.59][j]
      if(j&&!far) rod(at(.07,.76),at(dx,h,dz),.074,.035,trunk)
      crown(at(dx,h,dz),j ? .64:.81,wide ? .46:.68,j===0||j===3?light:leaf)
    }
    if(!far) for(let j=0;j<5;j++){
      const a=j*2.4
      p.tri(at(.42*Math.cos(a),-.07,.42*Math.sin(a)),at(.58*Math.cos(a),.36,.58*Math.sin(a)),at(.17,.08),j%2?leaf:light)
    }
  }
}

// Background preparation and synchronous overview assembly consume the same
// deterministic steps, including the exact same random sequence for foliage.
export function applyHabitat(scene:T.Group,island:Island,time:{value:number},far:boolean) {
  const steps=habitatSteps(scene,island,time,far)
  while(!steps.next().done){ /* already on the active map */ }
}

export function* habitatSteps(scene:T.Group,island:Island,time:{value:number},far:boolean) {
  const key=island.habitat
  animateSurface(scene,island,time)
  if(key) yield* surface(scene,island,key)
  yield
  const vista=activeVista(island)
  if(vista==='falls') scene.add(cloudFalls(island,time,far))
  const sites=planting[island.relief??island.climate]
  const reserved=vista==='stones'||vista==='gate' ? vistaSite(sites,island) : -1
  const flora=island.flora ?? key
  if(island.wall || reserved>=0) {
    const accents=new Parts()
    if(island.wall) dressCliff(scene,accents,island,island.wall,far)
    if(reserved>=0) addVista(accents,sites[reserved],island,vista)
    const batch=accents.finish()
    batch.name='CoastalAccents'
    batch.userData.unique=true
    scene.add(batch)
  }
  if(!flora) return
  const p=new Parts(),random=seeded(island.seed)
  for(const [i,[x,y,z]] of sites.entries()){
    if(far&&i>=14) break
    if(i%3===0)yield
    const wetland=island.relief==='lagoon'
    const size=wetland ? (.66+.5*random())*(i<7?1:.55)*(z>4 ? .69:1) : (.81+.55*random())*(i<9||z< -4?1:.61)*(z>3 ? .66:1)
    const angle=random()*tau
    if(reserved>=0 && Math.hypot(x-sites[reserved][0],z-sites[reserved][2])<1.75) continue
    if (island.wonder) {
      const [mx,,mz,scale]=mounts[island.relief ?? island.climate]
      if (Math.hypot(mx-x,mz-z)<2.25*scale+size) continue
    }
    plant(p,flora,[island.landmark==='L02'?-x:x,y,z],size,angle,far)
  }
  const mesh=p.finish()
  mesh.userData.unique=true
  mesh.name='Canopy-'+flora
  const rigid=['astral','ember','dune'].includes(flora)
  mesh.material.onBeforeCompile=shader=>{
    shader.uniforms.windTime=time
    shader.uniforms.sway={value:rigid?0:flora==='reef' ? .043:.022}
    shader.vertexShader='uniform float windTime,sway;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n transformed.x+=sway*sin(windTime*1.34+position.z*.64)*max(0.,position.y);')
  }
  scene.add(mesh)
}
