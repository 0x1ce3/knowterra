import * as T from 'three'
import type { Site } from './world-view'
import { clearingFor } from './island-plan'
import surfaces from '../asset-lab/models/landforms.json' with { type: 'json' }
import { directions, lit } from './study-route'

// One transparent batch per district. CPU work (including surface probes)
// happens at placement only. Animation uses the scene's existing render clock.
export function clearingLight(items: {site: Site; root: T.Object3D}[],
  edges: {source:string; target:string}[], floor: T.Object3D | undefined,
  bursts: Map<string, {value:number; fog?:boolean}>) {
  const xyz: number[] = [], uv: number[] = [], data: number[] = [], indices: number[] = []
  const events = items.map(i => bursts.get('site:' + i.site.id))
  const progress = new Float32Array(items.length).fill(1)
  function quad(p: T.Vector3, kind: number, size: number, seed: number, index: number) {
    const base = xyz.length / 3
    for (let i=0; i<4; i++) {
      xyz.push(p.x,p.y,p.z)
      uv.push(i%2*2-1, i<2 ? -1 : 1)
      data.push(kind,size,seed,index)
    }
    indices.push(base,base+1,base+2,base+2,base+1,base+3)
  }
  items.forEach(({site,root},i) => {
    const p = root.position
    const small = items.length > 6 || site.district?.region !== undefined
    const r = small ? .64 : 1
    // Mist, then a horizontal compass rose, then rising facets on a new gain.
    if (!lit(site.status) || events[i]?.fog)
      quad(p,0,3.85*r, (site.status === 'active' ? .58 : 1) * (site.gateway ? .25 : site.realm ? .4 : 1),i)
    if (lit(site.status) || site.next)
      quad(p,1,1.85*r,site.next ? 0 : site.status === 'complete' ? 2 : 1,i)
    if (events[i]) {
      quad(p,3,4.6*r,site.status === 'complete' ? 2 : 1,i)
      for (let k=0;k<16;k++) quad(p,4,r,k,i)
    }
  })

  const sites = items.map(item=>item.site)
  const {from,next,to} = directions(sites,edges)
  const ray = new T.Raycaster(undefined,new T.Vector3(0,-1,0))
  function trail(a: Site,b: Site,bright: boolean) {
    const start = items[sites.indexOf(a)].root.position
    const end = items[sites.indexOf(b)].root.position
    const d = a.district, other = b.district
    if (d?.island.relief && other && d.region === undefined && other.region === undefined) {
      const x = clearingFor(d.island,d.index).slot
      const y = clearingFor(other.island,other.index).slot
      if (x !== y) {
        // Baked into the Blender mesh, so no frame-time raycasts across bays.
        const links: Record<string, number[][]> = surfaces[d.island.relief].paths
        const path = links[Math.min(x,y) + '-' + Math.max(x,y)]
        for (let j=1;j<path.length-1;j++) {
          const p = new T.Vector3().fromArray(path[x<y ? j : path.length-1-j])
          if (p.distanceTo(start)<1.1 || p.distanceTo(end)<1.1) continue
          p.y += .42
          quad(p,2,bright ? .40 : .205,j/path.length,sites.indexOf(b))
        }
        return
      }
    }
    const offset = end.clone().sub(start)
    const bend = new T.Vector3(-offset.z,0,offset.x).normalize().multiplyScalar(Math.min(1.55,offset.length()*.24) * (offset.z>0 ? -1 : 1))
    const n = Math.min(64,Math.ceil(offset.length()*3))
    for (let j=1;j<n;j++) {
      const t = j/n
      const p = start.clone().lerp(end,t).addScaledVector(bend,Math.sin(Math.PI*t))
      if (Math.min(p.distanceTo(start),p.distanceTo(end)) < 1.1) continue
      ray.ray.origin.set(p.x,p.y+1.6,p.z)
      const hit = floor && ray.intersectObject(floor,true)[0]
      if (hit && Math.abs(hit.point.y-p.y)<1.5) p.y = hit.point.y
      p.y += .46
      quad(p,2,bright ? .40 : .205,t,sites.indexOf(b))
    }
  }
  if (next && from) trail(from,next,true)
  if (next && to && !from) trail(next,to,true)
  for (const e of edges) {
    const a = sites.find(s=>s.id===e.source), b = sites.find(s=>s.id===e.target)
    if (a && b && lit(a.status) && lit(b.status)) trail(a,b,false)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geometry.setAttribute('info',new T.Float32BufferAttribute(data,4))
  geometry.setIndex(indices)
  const time = {value:0}
  const mesh = new T.Mesh(geometry,new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    uniforms:{time,progress:{value:progress}},
    vertexShader:`
      attribute vec4 info;
      uniform float progress[${items.length}];
      uniform float time;
      varying vec2 q;
      varying vec4 v;
      void main(){
        q=uv;
        float k=info.x, r=info.y, seed=info.z, i=info.w;
        float t=progress[int(i)];
        v=vec4(k,seed,t,i);
        if(t>=1. && (k==0. || k>=3.)){
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        vec3 p=position;
        vec2 face=vec2(0.);
        if(k==0.){
          p.y+=r*.22;
          face=uv*r*vec2(1.12,.63);
        }else if(k==1. || k==3.){
          p.y+=k==1.?.28:.45;
          p.xz+=uv*r;
        }else if(k==2.){
          float pulse=.5+.5*cos(seed*9.-time*4.);
          v.w=r;
          face=uv*r*(.85+.38*pulse);
        }else{
          float angle=seed*2.4+t;
          float spread=r*(.5+1.25*sin(t*2.6));
          p+=vec3(cos(angle)*spread,r*(.4+t*(5.+mod(seed,4.))),sin(angle)*spread);
          face=uv*r*vec2(.225,.49)*(1.-t*t);
        }
        vec4 eye=modelViewMatrix*vec4(p,1.);
        eye.xy+=face;
        // Lift the mist toward the viewer just enough to drape over slopes.
        if(k==0.) eye.z+=r*.55;
        if(k==4.) eye.z+=r*.65;
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader:`
      varying vec2 q;
      varying vec4 v;
      uniform float time;
      void main(){
        int kind=int(floor(v.x+.5));
        float seed=v.y, t=v.z, d=length(q);
        vec3 gold=vec3(1.,.74,.22), mint=vec3(.38,1.,.85);
        vec3 color=abs(seed-1.)<.5?mint:gold;
        float alpha=0.;
        if(kind==0){
          float phase=time*.38+v.w*7.;
          float w=sin(q.x*9.+phase)+.52*sin(q.x*19.-phase);
          vec2 p=vec2(q.x,q.y-.09*w);
          float veil=sin(p.x*16.+p.y*7.+phase)*sin(p.y*11.-phase);
          float haze=1.-smoothstep(.33,1.,length(p)+.065*veil);
          float clear=smoothstep(.16,.47,length(vec2(q.x,q.y-.38)));
          float rim=smoothstep(-.32,.55,p.y+.08*sin(q.x*13.+phase));
          color=mix(vec3(.23,.35,.58),vec3(.82,.94,1.),rim);
          color+=vec3(.12,.14,.16)*pow(.5+.5*sin(9.*p.y+1.3*w+phase),4.);
          alpha=haze*(.10+.87*clear)*seed*(1.-smoothstep(.0,.54,t));
        }else if(kind==1 || kind==3){
          float radius=kind==1?.77:.24+.73*(1.-pow(1.-t,3.));
          float diff=abs(d-radius);
          float glint=1.-smoothstep(.008,.035,diff);
          float rays=.5+.5*cos(atan(q.y,q.x+.0001)*12.-time);
          alpha=glint+.55*(1.-smoothstep(.0,.18,diff))+
            (1.-smoothstep(.01,.06,abs(diff-.09)))*pow(rays,4.);
          if(kind==3) alpha=(alpha+.62*(1.-smoothstep(.0,.28,diff)))*(1.-smoothstep(.2,.86,t));
          color=mix(color,vec3(1.),.68*glint);
        }else if(kind==2){
          color=v.w>.3?gold:mint;
          alpha=.72*(1.-smoothstep(.0,1.,d))+(1.-smoothstep(.16,.37,d));
          color=mix(color,vec3(1.),1.-smoothstep(.0,.26,d));
        }else{
          alpha=(1.-smoothstep(.25,.86,abs(q.x)+abs(q.y)))*(1.-smoothstep(.5,1.,t));
          color=mix(vec3(1.),gold,d);
        }
        gl_FragColor=vec4(color,clamp(alpha,0.,1.));
      }`
  }))
  mesh.userData.unique=true
  mesh.frustumCulled=false
  mesh.raycast=()=>{}
  mesh.renderOrder=14
  return { mesh, tick(seconds:number){
    time.value=seconds
    events.forEach((event,i)=>{progress[i]=event?.value ?? (lit(items[i].site.status) ? 1 : 0)})
  }}
}
