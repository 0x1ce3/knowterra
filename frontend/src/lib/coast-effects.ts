import * as T from 'three'
import lips from '../asset-lab/models/spillways.json'
import type { Island } from './island-plan'

type Clock = { value: number }

// Share the existing terrain pass. Local coordinates stay fixed during orbit.
// Keep any existing GLB wind, water and landmark shader patches.
const heat = `
    vec2 q = coastPoint.xz - heatCenter;
    float r = length(q);
    float mask = smoothstep(-.9,.34,coastPoint.y)*(1.-smoothstep(8.,10.7,r));
    vec2 d = q / max(.05,r);
    float jag = abs(fract(r*.61)-.5)*.45 + abs(fract(r*1.74)-.5)*.21;
    float phase = atan(d.y,d.x+.00001)*4. + jag + .25*sin(2.4*r) + .07*sin(7.*r);
    float trunk = abs(sin(phase)) * max(.38,r*.25);
    float branch = abs(sin(phase+.61*abs(fract(.26*r+.18*d.y)-.5)+.32*sin(1.42*r))) * max(.5,r*.31);
    float pulse = .5+.5*sin(r*3.7-2.4*flowTime+2.*d.x);
    float veins = min(trunk,branch*2.+.017);
    float aa = clamp(fwidth(veins),.006,.08);
    float width = .032+.026*pulse;
    float core = 1.-smoothstep(width,width+aa,veins);
    float fire = exp(-11.*veins);
    float pool = crater*(1.-smoothstep(.78,1.42,coastPoint.y))*(1.-smoothstep(1.65,2.53,length(q*vec2(1.,1.23))+.19*sin(4.*q.y+q.x)));
    float swirl = .5+.5*sin(6.*r-1.38*flowTime+2.*sin(3.*q.x+flowTime*.43));
    float strength = mask*mix(.07,1.,max(smoothstep(1.46,2.64,r),pool*.81));
    totalEmissiveRadiance += strength*(vec3(1.38,.126,.009)*fire +
      vec3(1.62,.59,.065)*core*(.57+.68*pulse) + pool*vec3(1.66,.23,.012)*(.63+swirl));
`
const shimmer = `
  if(abs(coastPoint.y-.035)<.022){
    vec2 q = coastPoint.xz;
    float wave = sin(q.y*21.+2.7*sin(q.x*4.+.6*flowTime)-flowTime*1.95);
    float sparkle = smoothstep(.84,1.,wave)*smoothstep(.23,.97,sin(q.x*7.+q.y*5.+flowTime));
    totalEmissiveRadiance += vec3(.43,.83,.92)*sparkle*.72;
  }
`

export function animateSurface(scene:T.Group, island:Island, time:Clock) {
  const hot = island.habitat==='ember'
  if(!hot && island.relief!=='lagoon') return
  scene.updateMatrixWorld(true)
  const patched = new Set<T.MeshStandardMaterial>()
  scene.traverse(obj=>{
    if(!(obj instanceof T.Mesh) || !(obj.material instanceof T.MeshStandardMaterial)) return
    if(scene.getObjectByName('Valley') && obj.name!=='Valley') return
    const mat=obj.material
    if(patched.has(mat)) return
    patched.add(mat)
    const prior=mat.onBeforeCompile, cache=mat.customProgramCacheKey()
    const transform=obj.matrixWorld.clone()
    mat.customProgramCacheKey=()=>cache+(hot?':heat':':ripples')
    mat.onBeforeCompile=(shader,renderer)=>{
      prior.call(mat,shader,renderer)
      shader.uniforms.localCoast={value:transform}
      shader.uniforms.flowTime=time
      shader.uniforms.crater={value:Number(island.relief==='caldera')}
      shader.uniforms.heatCenter={value:island.relief==='caldera'?new T.Vector2(0,-1.7):new T.Vector2(-1.3,0)}
      shader.vertexShader='varying vec3 coastPoint; uniform mat4 localCoast;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\ncoastPoint=(localCoast*vec4(position,1.)).xyz;')
      shader.fragmentShader='varying vec3 coastPoint; uniform float flowTime,crater; uniform vec2 heatCenter;\n'+shader.fragmentShader.replace(
        '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n'+(hot?heat:shimmer))
    }
  })
}

// One ribbon batch per cloud coast, with a curved crest, streaks and
// dissolving banks of mist. No particles, render targets or per-frame uploads.
export function cloudFalls(island:Island,time:Clock,far:boolean) {
  const positions:number[]=[], uv:number[]=[], indices:number[]=[]
  const rows=far?10:19
  for(const [j,[x,y,z]] of lips[island.relief??island.climate].entries()){
    const center=island.landmark==='L02'?-x:x
    const length=[5.7,7.45,4.65][j], width=[.81,1.42,.62][j]
    for(let layer=0;layer<2;layer++){
      const start=positions.length/3
      for(let i=0;i<=rows;i++){
        const t=i/rows
        const swell=1+.91*t*t+.21*Math.cos(6*t+j)
        for(const u of [-1,1]){
          positions.push(center+width*(u*swell*(layer ? .67 : 1)+.29*layer+.36*t*Math.sin(6*t+j)),
            y+.18-length*t*t-.1*layer,
            z-.58+1.64*(1-Math.exp(-10*t))+1.28*t+.32*layer-.25+.27*u*Math.sin(j*3.8))
          uv.push(u,t+2*(j*2+layer))
        }
        const k=start+i*2
        if(i) indices.push(k-2,k-1,k,k,k-1,k+1)
      }
    }
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geometry.setIndex(indices)
  const mesh=new T.Mesh(geometry,new T.ShaderMaterial({
    uniforms:{clock:time},transparent:true,depthWrite:false,side:T.DoubleSide,
    vertexShader:`
      uniform float clock;
      varying vec2 v;
      void main(){
        v=uv;
        float t=mod(uv.y,2.);
        vec3 p=position;
        p.x+=.31*t*sin(6.*t-clock*.86+uv.y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec2 v;
      uniform float clock;
      void main(){
        float t=mod(v.y,2.), layer=floor(v.y*.5);
        float a=t*t*8.-clock*1.86+layer;
        float x=v.x+.06*sin(a+v.x*2.)+.025*sin(2.*a+layer);
        float spray=sin(8.*x+.46*sin(a)+layer)*.5+.5;
        float flow=sin(23.*x+.37*sin(a)+layer)*.5+.5;
        float tail=1.-smoothstep(.56,.98,t+.066*sin(8.*x+a));
        float mist=1.-smoothstep(.26,.98,abs(x));
        float current=.5+.5*cos(3.2*a+4.*x+sin(8.*x));
        float fade=smoothstep(.0,.14,t)*tail*mist;
        vec3 color=mix(vec3(.22,.57,1.),vec3(.93,1.,1.),.26+.38*spray+.35*flow);
        gl_FragColor=vec4(color,fade*(.38+.20*spray+.22*flow+.31*current));
        #include <colorspace_fragment>
      }`
  }))
  mesh.material.forceSinglePass=true
  mesh.userData.unique=true
  mesh.name='Cloud spillways'
  return mesh
}
