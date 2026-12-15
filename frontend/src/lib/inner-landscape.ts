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
export function threshold(kind:Realm,lit:boolean,time={value:0}) {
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
  for(let i=0;i<20;i++){
    const a=tau*i/20
    frame.add(new T.OctahedronGeometry(),i%2?trim:jade,polar(.977,a,.1),tilt(0,a,0),[.054,.11,.046])
  }
  const casting=bake(frame,'threshold')
  casting.material.metalness=.35
  casting.material.roughness=.37
  group.add(casting,bake(core,kind,.14))
  if(kind==='sanctuary'){
    // An inset night sky behind the brass iris. No texture or render target.
    const veil=new T.Mesh(new T.CircleGeometry(.89,48),new T.ShaderMaterial({
      side:T.DoubleSide,uniforms:{time},
      vertexShader:`varying vec2 v;void main(){v=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec2 v;uniform float time;
        void main(){
          float r=length(v), a=atan(v.y,v.x), t=time*.46;
          float filigree=pow(.5+.5*cos(4.*a+12.*r-t+sin(5.*r+t)),3.);
          vec3 ink=mix(vec3(.018,.022,.14),vec3(.21,.1,.64),filigree);
          ink+=vec3(.17,.68,.92)*pow(r/.89,6.)+vec3(.42,.28,.72)*exp(-5.*r);
          float stars=fract(sin(dot(floor(v*32.),vec2(74.2,51.9)))*2531.);
          ink+=step(.962,stars)*(1.-smoothstep(.01,.145,length(fract(v*32.)-.5)));
          gl_FragColor=vec4(ink,1.);
          #include <colorspace_fragment>
        }`
    }))
    veil.position.set(0,1.42,-.12)
    veil.userData.unique=true
    group.add(veil)
  }
  return group
}

export function perch(index:number,count:number):Point {
  if(count===1)return [0,.08,0]
  const a=index*tau/count+(count===4?Math.PI/4:0)
  return [-Math.cos(a)*3.23,.08,Math.sin(a)*2.68]
}

// Closed silhouette, horizon detail and floor in a single static draw.
export function innerLandscape(kind:Realm,seed:number,accent:string,time={value:0}) {
  const p=new Parts(), rng=seeded(seed), pool=kind==='region'
  const n=64, style=(seed>>>0)%3, phase=rng()*tau
  const stone=['#26305e','#38305d','#143c51'][style]
  const leaf=['#7fd4a0','#ffa786','#8ed2ed'][style]
  const rim=['#8ac89a','#c5bd81','#80bebc'][style]
  const heights=Array.from({length:n},()=>rng())
  function pt(i:number,band:number):Point {
    const a=i*tau/n, noise=heights[i%n]-.5
    const r=[4.5,5.3,6.9,6.5,4.9,1.65][band]+(pool ? .44*Math.sin((3+style)*a+phase)+noise*.51 : .26*Math.cos((6+style)*a))
    const y=[0,.04,-.12,-1.23,-1.85,-3.64][band]+(band>1?noise*(pool?1.1:.3):0)
    return [Math.sin(a)*r,y,Math.cos(a)*r*.84]
  }
  const tones=pool?[rim,'#39846b','#255869','#243655','#19283d']:[stone,'#282954','#695888','#382b5e','#181839']
  for(let i=0;i<n;i++){
    p.tri([0,0,0],pt(i,0),pt(i+1,0),pool?'#127589':'#1a1840')
    for(let j=0;j<5;j++){
      const a=pt(i,j),b=pt(i+1,j),c=pt(i,j+1),d=pt(i+1,j+1)
      p.tri(a,c,b,tones[j]);p.tri(c,d,b,tones[j])
    }
    p.tri([0,-4,0],pt(i+1,5),pt(i,5),tones[4])
    const a=i*tau/n, [x,,z]=pt(i,2)
    if(pool){
      const h=.18+rng()*(z<0?1.28:.39)+Math.max(0,-z*.24)
      if((i%2 || z<0) && !(z< -4 && Math.abs(x)<3.5))p.rock([x,h*.24-.15,z],[.54+rng()*.51,h,.73],i%3?'#326975':'#578c78',a)
      if(z<1.5 && rng()>.55 && !(z<-3 && Math.abs(x)<3.6)){
        const top=.78+h*.83
        p.beam([x,-.15,z],[x,top,z],.13,'#453041',.048)
        for(let k=0;k<5;k++){
          const u=x+.47*Math.cos(k*2),v=z+.5*Math.sin(k*2),y=top+.2*k
          p.beam([x,top-.55,z],[u,y,v],.062,'#67394a',.018,5)
          p.rock([u,y,v],[.46+rng()*.22,.36,.55],['#145464','#268b7d',accent,leaf,'#b7e394'][k],a)
        }
      }
      if(z>0 && rng()<.48){
        for(let j=0;j<5;j++)p.beam([x,.07,z],[x+.29*Math.sin(j),.25+rng()*.45,z+.19*Math.cos(j)],.044,leaf,.004,4)
      }
      if(rng()>.69 && (i%2===0 || Math.sin(3*a+phase)>.82)){
        const [u,,v]=pt(i,0)
        p.column([u,.04,v],.32,.32,.055,'#4aa579',9)
        for(let j=0;j<6;j++)p.add(new T.OctahedronGeometry(),j%2?'#ff9d9b':'#ffdfbc',
          [u+.13*Math.sin(j),.14,v+.13*Math.cos(j)],tilt(.98,j,0),[.075,.18,.075])
      }
    }else{
      p.add(new T.BoxGeometry(),i%4?'#ab82be':ivory,polar(4.15,a,.035),tilt(0,a,0),[.038,.05,i%4?.18:.42])
      if((i+style)%4===0 && (Math.abs(x)>3.55 || z>0) && (rng()>.26 || (x>0 && z<0))){
        const broken=(rng()<.39 && Math.abs(z+3) > 1.6) || z>0
        if(broken){
          const h=.16+.74*rng()
          p.column([x,h*.3,z],.57,.41,h,stone,7)
          p.column([x,h*.73,z],.45,.45,.047,gold,7)
          for(let j=0;j<4;j++)p.rock([x+rng()-.5,h*.79,z+rng()-.5],[.23,.08+rng()*.35,.26],j?stone:accent,j)
          continue
        }
        const h=1.32+2.52*rng()
        p.column([x,h*.39,z],.47,.32,h,stone,6)
        p.column([x,.1,z],.62,.49,.52,'#292447',8)
        p.column([x,.34,z],.5,.5,.06,gold,8)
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
      const x=side*(style===1?1.65:2.46), h=side===1?1.69+style*.34:2.85-style*.38
      for(let j=-4;j<=4;j++){
        const u=x+j*.31
        p.rock([u,h*.33,-5.08],[.54,h*.65,.56],j%2?'#245262':'#386a6c',j)
        if(Math.abs(j)>2)p.rock([u,h,-4.49],[.59,.24,.54],rim,j)
      }
      p.rock([x,h-.26,-4.96],[1.26,.35,.49],'#1c6168')
      // Continuous parabolic sheet, with a curled lip and a broken foam line.
      function point(j:number,t:number):Point{
        return [x+(j-6)*(.122+.028*t),.04+(h+.29)*(1-t*t),-4.57+1.23*t+.032*Math.cos(j*2)]
      }
      for(let j=0;j<12;j++){
        for(let k=0;k<8;k++){
          const a=point(j,k/8),b=point(j+1,k/8),c=point(j,(k+1)/8),d=point(j+1,(k+1)/8)
          const tone=['#68cedc','#97f6ff','#60c7da','#46a4c1','#91e1ea'][j%5]
          p.tri(a,b,c,tone);p.tri(b,d,c,tone)
        }
        const [u,,v]=point(j,1)
        p.rock([u,.12,v],[.21,.09+rng()*.16,.23],j%2?'#91e4ee':'#eeffff')
      }
    }
    for(let j=0;j<18;j++){
      const a=rng()*tau
      p.add(new T.TorusGeometry(1+rng()*3,.012,3,10,.13+rng()*.25),'#98f6df',[0,.025,0],tilt(Math.PI/2,0,a))
    }
  }else{
    for(let j=0;j<12;j++){
      const angle=j*tau/12
      p.add(new T.TorusGeometry(4.88,.057,5,14,.41),j%3?gold:ivory,[0,.05,0],tilt(Math.PI/2,0,angle))
      const a=polar(4.49,angle,.11),b=polar(5.24,angle,.11)
      for(const sign of [-1,1]){
        const c=polar(4.85,angle+sign*.036,.11)
        p.beam(a,c,.023,gold);p.beam(b,c,.023,gold)
      }
    }
    for(const r of [1.4,2.5,3.92,4.42]) p.ring([0,.03,0],r,.021,gold)
    for(let j=0;j<16+4*style;j++){
      const a=j*tau/(16+4*style)
      p.tri(polar(.49,a-.22,.04),polar(.49,a+.22,.04),polar(j%2?1.22:2.15,a,.04),j%2?'#967cce':'#dfb681')
    }
    for(let i=0;i<32;i++){
      const a=i*tau/32
      const at:Point=[Math.sin(a)*2.37,1.87+Math.cos(a)*2.37,-5.64]
      p.add(new T.OctahedronGeometry(),i%4?accent:ivory,at,tilt(0,0,-a),[.085,i%4?.18:.38,.12])
    }
    for(let i=0;i<3;i++)p.ring([0,1.87,-5.7],2.11+i*.36,.052,i===1?accent:gold,.12*i)
    for(const side of [-1,1]){
      for(let i=0;i<5;i++){
        const x=side*(2.59+i*.23),y=1.8-.17*i
        p.add(new T.OctahedronGeometry(),i%2?accent:gold,[x,y,-5.49],tilt(0,0,-side*.74),[.16,1.38-.2*i,.15])
      }
    }
    p.add(new T.OctahedronGeometry(),ivory,[0,2.03,-5.65],undefined,[.29,.88,.29])
    p.ring([0,2.03,-5.65],1.04,.026,accent,.83)
  }
  const mesh=bake(p,kind)
  if(pool){
    mesh.material.onBeforeCompile=shader=>{
      shader.uniforms.tide=time
      shader.vertexShader='varying vec3 localP;\n'+shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nlocalP=position;')
      shader.fragmentShader='varying vec3 localP; uniform float tide;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        if(abs(localP.y)<.001){
          vec2 q=localP.xz;
          float f=sin(q.y*27.+tide*1.65+sin(6.*q.x+tide))+sin(q.x*6.+tide*.91+q.y*4.);
          diffuseColor.rgb+=vec3(.1,.28,.31)*smoothstep(1.72,2.,f);
          diffuseColor.rgb+=vec3(.015,.056,.061)*(1.+sin(q.y*7.+sin(q.x*4.)+tide));
        }else if(localP.z< -3.2 && vColor.b>.55 && vColor.r<.56 && localP.y>.08){
          diffuseColor.rgb+=vec3(.4,.52,.52)*smoothstep(.55,.98,sin(localP.y*8.+tide*7.+2.*sin(localP.x*17.)));
        }`)
    }
  }
  return mesh
}

// A single batched layer of falling spray or rising motes. No per-frame geometry changes.
export function motes(kind:Realm,seed:number) {
  const parts=new Parts(), rng=seeded(seed)
  for(let i=0;i<100;i++){
    const spray=kind==='region' && i<52
    const at:Point=spray ? [(i%2?1:-1)*((seed>>>0)%3===1?1.65:2.46)+rng()*1.5-.75,.21+.38*rng(),-3.16] :
      polar(3.9+rng()*2.17,rng()*tau,.48+rng()*1.94)
    const size=.017+rng()*.034
    parts.add(new T.OctahedronGeometry(),spray?'#cfedff':i%3?ivory:jade,at,undefined,[size,size*(spray?3:1.8),size])
  }
  const obj=bake(parts,'motes',.24)
  return obj
}
