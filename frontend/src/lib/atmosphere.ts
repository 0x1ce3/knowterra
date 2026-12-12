import * as T from 'three'
import { seeded, tau } from '../asset-lab/parts'

export type Climate = 'fjord' | 'mesa' | 'grove'
// Transparent ribbons sit outside the playable area. World-space depth testing
// hides the far halves behind the cliffs. No screen filter or animation loop.
export function atmosphere(kind: Climate, clock: { value: number }, distant = false, paper = false) {
  const ice = kind === 'fjord',
    hot = kind === 'mesa'
  const group = new T.Group()
  const uniforms = {
    time: clock,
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
      uniform float time,rise,speed;
      varying vec2 v;
      void main(){
        float a=uv.x*6.2831853;
        float f=a-speed*time;
        float t=uv.y;
        float w=sin(3.*a+time*.48)+.42*cos(7.*a-time*.67);
        float r=.054*w-.32*(t-.46)+.042*cos(5.*f);
        vec3 p=vec3((15.31+11.*r)*cos(a),
          -1.14+.5*w+.53*sin(2.*f)+rise*(t-.36)*(.94+.27*cos(5.*a-time)),
          (12.46+9.*r)*sin(a));
        v=vec2(a,t);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      varying vec2 v;
      uniform float time,speed,density;
      uniform vec3 high,low;
      void main(){
        float x=v.x-speed*time;
        float d=v.y-.35-.056*sin(7.*x+time*.39)-.031*sin(13.*x);
        float mist=exp(-13.*d*d)*(.57+.21*sin(17.*x+v.y*6.)+.12*cos(33.*x+time)+.07*cos(85.*x-v.y*6.));
        float ray=exp(-abs(d)*58.)+.41*exp(-48.*abs(d-.128-.08*sin(5.*x)));
        ${weather}
        float w=(.23+.77*smoothstep(-.52,1.1,sin(3.*x)+.36*sin(7.*x+.71)+.2*sin(11.*x)));
        float opacity=density*w*(mist+ray)*smoothstep(0.,.25,v.y)*(1.-smoothstep(.62,1.,v.y));
        gl_FragColor=vec4(mix(low,high,clamp(.24+ray-.34*d,0.,1.)),opacity);
        #include <colorspace_fragment>
      }`,
  })
  material.forceSinglePass = true
  const ribbon = new T.Mesh(geometry, material)
  const rng = seeded(382)
  const particles = new T.BufferGeometry()
  const positions: number[] = [],
    uv: number[] = []
  for (let i = 0; i < (distant ? 8 : 64); i++) {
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
    varying float glow;
    uniform float speed,time;
    void main(){
      float a=position.x+time*speed*(.72+.46*position.y);
      float r=(position.z-.5)*3.4;
      vec3 p=vec3(cos(a)*(15.3+r),-1.+.95*sin(a*3.+time*.51)+3.*(position.y-.5),sin(a)*(12.4+r));
      vec4 eye=modelViewMatrix*vec4(p,1.);
      glow=.46+.44*sin(position.x*6.+time*1.34);
      eye.xy+=uv*(.065+.102*position.y)*(.55+glow);
      v=uv;
      gl_Position=projectionMatrix*eye;
    }`,
      fragmentShader: `
      varying float glow;
      uniform vec3 high;
      varying vec2 v;
      void main(){
       float d=length(v);
       gl_FragColor=vec4(high,glow*(exp(-14.*d*d)+.25*max(0.,1.-d)));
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

// A single low cloud bank below the islands. Fixed world coordinates give
// parallax on orbit, with no screen overlay and no extra animation loop.
export function cloudBank(clock: { value: number }) {
  const mesh = new T.Mesh(
    new T.PlaneGeometry(86, 96, 52, 64),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time: clock },
      vertexShader: `
    varying vec4 cloud;
    uniform float time;
    void main(){
      vec2 surface=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      vec2 p=surface*.24-vec2(time*.047,time*.015);
      float d=p.y+.29*p.x+.47*sin(.93*p.x+time*.12)+.19*sin(p.x*2.3+p.y);
      float w=.54+.23*sin(1.71*p.x+.52*p.y)+.13*sin(3.1*p.y-p.x);
      float veil=pow(.5+.5*cos(2.12*d),4.)+ .25*pow(.5+.5*cos(4.24*d+.42*sin(5.*p.x)),6.);
      float edge=1.-smoothstep(15.,42.,length(surface));
      float rim=smoothstep(9.,20.,length(surface));
      vec3 hue=mix(vec3(.28,.14,.48),vec3(.21,.73,.89),w);
      cloud=vec4(hue,(.18+.42*rim)*w*edge*veil);
    }
   `,
      fragmentShader: `
    varying vec4 cloud;
    void main(){
      gl_FragColor=cloud;
      #include <colorspace_fragment>
    }
   `,
    }),
  )
  mesh.renderOrder = -2
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = -3.8
  mesh.userData.unique = true
  mesh.raycast = () => {}
  return mesh
}
