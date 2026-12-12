import type { Ecology } from './island-plan'
import * as T from 'three'
import { seeded, tau } from '../asset-lab/parts'

export type Climate = 'fjord' | 'mesa' | 'grove'
// Transparent ribbons sit outside the playable area. World-space depth testing
// hides the far halves behind the cliffs. No screen filter or animation loop.
export function atmosphere(
  kind: Climate,
  clock: { value: number },
  distant = false,
  paper = false,
  life?: Ecology,
  burst?: { value: number },
) {
  const ice = kind === 'fjord',
    hot = kind === 'mesa'
  const group = new T.Group()
  const uniforms = {
    time: clock,
    coverage: { value: life?.coverage ?? 0.5 },
    mastery: { value: life?.mastery ?? 0 },
    stage: { value: life?.stage ?? 2 },
    burst: burst ?? { value: 1 },
    climate: { value: ice ? 1 : hot ? 2 : paper ? 3 : 0 },
    particleScale: { value: distant ? 0.34 : 1 },
    high: { value: new T.Color(paper ? '#fff1bb' : ice ? '#85ffe7' : hot ? '#fff0a5' : '#e1ffb2') },
    low: { value: new T.Color(paper ? '#e57aa0' : ice ? '#786cff' : hot ? '#ff752f' : '#43cdb2') },
    rise: { value: ice ? 4.25 : hot ? 1.6 : 1.92 },
    speed: { value: ice ? 0.144 : hot ? 0.284 : 0.173 },
    density: { value: ice ? 0.8 : hot ? 0.75 : 0.55 },
  }
  const geometry = new T.PlaneGeometry(1, 1, distant ? 84 : 192, distant ? 4 : 10)
  const weather = ice
    ? `
      float folds=.5+.5*sin(64.*x+sin(23.*x+time)*2.4+4.*d);
      mist+=smoothstep(0.,.18,d)*(.14+.42*folds)*(1.-smoothstep(.23,.62,d));
      ray*=.82;
    `
    : hot
      ? `
      float eddy=sin(11.*x-time+sin(6.*x+time)*1.8);
      mist*=.8+.4*eddy;
      ray=.65*ray+.49*exp(-40.*abs(d+.11+.067*eddy))+.28*exp(-56.*abs(d-.21-.07*eddy));
    `
      : `
      ray*=.77;
      mist+=.2*exp(-45.*pow(abs(d+.12*sin(5.*x)),2.));
    `
  const material = new T.ShaderMaterial({
    uniforms,
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      uniform float time,rise,speed,burst;
      varying vec2 v;
      void main(){
        float a=uv.x*6.2831853;
        float f=a-speed*time;
        float t=uv.y;
        float w=sin(3.*a+time*.48)+.42*cos(7.*a-time*.67);
        float r=.054*w-.32*(t-.46)+.042*cos(5.*f);
        r+=.15*burst*sin(3.14159*burst);
        vec3 p=vec3((15.31+11.*r)*cos(a),
          -1.14+.5*w+.53*sin(2.*f)+rise*(t-.36)*(.94+.27*cos(5.*a-time)),
          (12.46+9.*r)*sin(a));
        v=vec2(a,t);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      varying vec2 v;
      uniform float time,speed,density,coverage,mastery,stage,burst;
      uniform vec3 high,low;
      void main(){
        float x=v.x-speed*time;
        float d=v.y-.35-.056*sin(7.*x+time*.39)-.031*sin(13.*x);
        float mist=exp(-13.*d*d)*(.57+.21*sin(17.*x+v.y*6.)+.12*cos(33.*x+time)+.07*cos(85.*x-v.y*6.));
        float ray=exp(-abs(d)*58.)+.41*exp(-48.*abs(d-.128-.08*sin(5.*x)));
        ${weather}
        float w=(.23+.77*smoothstep(-.52,1.1,sin(3.*x)+.36*sin(7.*x+.71)+.2*sin(11.*x)));
        float opacity=density*w*(mist+ray)*smoothstep(0.,.25,v.y)*(1.-smoothstep(.62,1.,v.y));
        vec3 tint=mix(low,high,clamp(.24+ray-.34*d,0.,1.));
        float wake=sin(3.14159*burst);
        float edge=1.-smoothstep(.012,.06,abs(d-.20-.033*sin(x*12.)));
        float crown=stage>=4.?edge*(.45+.43*mastery):0.;
        vec3 finish=mastery>=1.?vec3(1.,.58,.085):vec3(.24,1.,.85);
        tint=mix(tint,finish,min(1.,crown+wake));
        opacity=opacity*(.79+.21*coverage+.76*wake)+crown*.76;
        gl_FragColor=vec4(tint,opacity);
        #include <colorspace_fragment>
      }`,
  })
  material.forceSinglePass = true
  const ribbon = new T.Mesh(geometry, material)
  const rng = seeded(382)
  const particles = new T.BufferGeometry()
  const positions: number[] = [],
    uv: number[] = []
  for (let i = 0; i < (distant ? 36 : 112); i++) {
    const a = rng() * tau,
      b = rng(),
      c = rng()
    for (const [u, v] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      positions.push(a, b, c)
      uv.push(u, v)
    }
  }
  particles.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  particles.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  const sparks = new T.Mesh(
    particles,
    new T.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `
    varying vec2 v;
    varying float glow,style;
    uniform float time,climate,particleScale,stage,burst,coverage,mastery;
    void main(){
      float a=position.x,b=position.y,c=position.z;
      float t=time*(.78+.38*c);
      float phase=fract(b+t*.127);
      float fade=smoothstep(0.,.16,phase)*(1.-smoothstep(.75,1.,phase));
      float r=sqrt(c);
      float angle=0.;
      vec2 shape=vec2(1.);
      vec3 p=vec3(12.6*r*cos(a),2.25+2.7*b,10.5*r*sin(a));
      style=climate;
      glow=fade;
      if(climate==1.){
        // Falling ice, each flake tracing its own crosswind.
        p.y=8.4-8.*phase;
        p.x+=1.5*sin(phase*3.2+a)+phase*2.;
        p.z+=.7*cos(t*.7+a);
        shape=vec2(.064+.087*b);
        glow*=.78+.22*sin(4.*t+a);
      }else if(climate==2.){
        // Low, elongated gusts passing over the terraces.
        p.x=27.*(phase-.5);
        p.y=1.25+2.45*c+.48*sin(a+phase*8.);
        p.z=10.5*cos(a)+sin(phase*5.+a);
        shape=vec2(.36+.66*c,.052+.036*b);
        vec2 wind=(modelViewMatrix*vec4(1.,.07*cos(a+phase*8.),.14,0.)).xy;
        angle=atan(wind.y,wind.x);
        glow*=.59;
      }else if(b<.38){
        // A small number of tumbling leaves, or gold flecks above the folio.
        p.x+=2.8*sin(a+phase*2.4);
        p.y=6.9-phase*6.;
        p.z+=1.45*cos(t+a);
        angle=a+t*1.57;
        shape=vec2(.18+.06*c,.04+.072*abs(sin(t*2.+a)));
        style=4.;
      }else{
        p+=vec3(sin(t+a),.68*cos(1.7*t+a),sin(.78*t+2.*a));
        shape=vec2(.24);
        glow=.5+.48*sin(2.*t+a);
      }
      // Reuse the existing particle batch. Wisps disperse as the shore
      // opens up. Golden wing pairs appear only in the final two stages.
      if(c<.19&&stage<3.){
        style=5.;
        p=vec3(11.*cos(a+.09*time),1.3+1.4*b+.44*sin(t),9.7*sin(a+.09*time));
        angle=.13*sin(t+a);
        shape=vec2(5.6,1.48);
        glow=.21*(1.-coverage)*(.71+.29*sin(t));
      }else if(c<.15&&stage>=3.){
        style=6.;
        p=vec3(8.*cos(a+t*.27),3.+1.8*b+.62*sin(t*2.),6.8*sin(a+t*.27));
        shape=vec2(.48*(.4+.6*abs(sin(5.*t+a))),.31);
        angle=sin(t+a)*.55;
        glow=.89;
      }else if(b>.78&&burst<1.){
        style=0.;
        p=vec3(10.*burst*cos(a),1.+8.*sin(3.14159*burst)*b,8.*burst*sin(a));
        shape=vec2(.48);
        glow=sin(3.14159*burst);
      }else glow*=.64+.36*coverage+.25*mastery;
      vec4 eye=modelViewMatrix*vec4(p,1.);
      eye.xy+=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*(uv*shape)*particleScale;
      v=uv;
      gl_Position=projectionMatrix*eye;
    }`,
      fragmentShader: `
      varying float glow,style;
      uniform vec3 high;
      varying vec2 v;
      void main(){
       float d=length(v);
       vec3 color=high;
       float opacity=exp(-12.*d*d)+.26*max(0.,1.-d);
       if(style==1.){
         color=vec3(.75,.93,1.);
         opacity=1.-smoothstep(.18,.87,d);
       }else if(style==2.){
         color=vec3(1.,.56,.12);
         opacity=exp(-6.*v.y*v.y)*(1.-smoothstep(.08,1.,abs(v.x)));
       }else if(style==4.){
         color=vec3(1.,.71,.15);
         opacity=1.-smoothstep(.74,1.,abs(v.x)+v.y*v.y);
       }
       if(style==5.){
         color=vec3(.43,.72,1.);
         opacity=exp(-3.*v.x*v.x-6.*pow(abs(v.y-.17*sin(4.*v.x)),2.))*(1.-smoothstep(.66,1.,d));
       }else if(style==6.){
         color=vec3(1.,.74,.17);
         vec2 wing=vec2(abs(v.x)-.44,v.y-.22);
         opacity=1.-smoothstep(.34,.51,length(vec2(wing.x,wing.y-.75*wing.x)));
       }
       gl_FragColor=vec4(color,glow*opacity);
       #include <colorspace_fragment>
      }`,
    }),
  )
  for (const mesh of [ribbon, sparks]) {
    mesh.userData.unique = true
    mesh.raycast = () => {}
    mesh.frustumCulled = false
    group.add(mesh)
  }
  return group
}
