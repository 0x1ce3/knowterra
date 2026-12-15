import * as T from 'three'
import { seeded, tau } from '../asset-lab/parts'

// A single static mesh below the playable coasts. No labels, hit targets or
// separate time source. All layers share the same key light as the mountains.
export function skyReefs(seed: number, sun: T.Vector3) {
  const random = seeded(seed ^ 0x7c218)
  const points: number[] = [], colors: number[] = []
  const key = sun.clone().normalize()
  const normal = new T.Vector3(), side = new T.Vector3()
  function face(a:T.Vector3, b:T.Vector3, c:T.Vector3, tint:T.Color) {
    normal.subVectors(b,a).cross(side.subVectors(c,a)).normalize()
    const light = .56 + .48*Math.max(0,normal.dot(key)) + .17*normal.y
    for (const v of [a,b,c]) {
      points.push(v.x,v.y,v.z)
      colors.push(tint.r*light,tint.g*light,tint.b*light)
    }
  }
  function crag(x:number, y:number, z:number, size:number, tree=false) {
    const count = tree ? 5 : 8
    const stretch = tree ? 1 : .65+random()*.9
    const slope = tree ? 0 : random()*.65-.3
    const angle = random()*tau
    const edges = Array.from({length:count},(_,i) => {
      const a = angle + tau*(i+.16*random())/count
      const radius = size*(.72+.38*random())
      return new T.Vector3(stretch*radius*Math.cos(a), size*(random()-.5)*.17, radius*.78*Math.sin(a))
    })
    const bands = tree ? [[0,1],[2.65,.02]] : [[-1.95,.06],[-.87,.72],[-.42,1.04],[-.12,1],[0,.85],[.08,.18]]
    const palette = tree ? [0x459f98] : [0x363969,0x464775,0x5c638f,0x708fa2,0x81c6ac]
    let last:T.Vector3[] = []
    for(const [index,[level,width]] of bands.entries()){
      const ring=edges.map(v=>new T.Vector3(x+v.x*width+size*level*slope,y+v.y*width+level*size,z+v.z*width))
      if(index){
        const color = new T.Color(palette[index-1])
        for(let i=0;i<count;i++){
          const j=(i+1)%count
          face(last[i],ring[i],ring[j],color)
          face(last[i],ring[j],last[j],color)
          if(index===bands.length-1) face(ring[i],new T.Vector3(x+size*level*slope,y+size*level,z),ring[j],color)
        }
      }
      last=ring
    }
  }
  // Broken shelves and outliers, with open channels between each cluster.
  // Preserve the navigable plane even when the camera is near the horizon.
  for(let bank=0;bank<2;bank++){
    const count = bank ? 7 : 5
    for(let i=0;i<count;i++){
      const a = tau*(i+.82*random())/count
      const distance = (bank ? 21 : 14)+random()*5
      const x = Math.cos(a)*distance, z = Math.sin(a)*distance
      const size = (bank ? 1.8 : .82)*(.63+random()*.79)
      const y = (bank ? -8 : -5)-random()*4
      const fragments = 2+Math.floor(random()*4)
      for(let j=0;j<fragments;j++){
        const k = j ? size*(.14+.48*random()) : size
        const along = j ? (random()-.5)*8*size : 0
        const across = j ? (random()-.5)*3*size : 0
        const px=x+Math.sin(a)*along+Math.cos(a)*across
        const pz=z-Math.cos(a)*along+Math.sin(a)*across
        const py=y-(j ? random()*3 : 0)
        crag(px,py,pz,k)
        if (k>.62) {
          const trees=2+Math.floor(random()*5)
          for(let t=0;t<trees;t++)
            crag(px+k*(random()-.5)*.74,py+k*.035,pz+k*(random()-.5)*.55,k*(.08+random()*.17),true)
        }
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3))
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  const material = new T.MeshBasicMaterial({vertexColors:true, transparent:true, depthWrite:false, toneMapped:false})
  material.onBeforeCompile = shader => {
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      float depth = 1./gl_FragCoord.w - length(cameraPosition);
      float haze = smoothstep(-7.,28.,depth);
      outgoingLight=mix(outgoingLight,vec3(.11,.17,.38),.1+.51*haze);
      diffuseColor.a*=.82-.58*haze;
      #include <opaque_fragment>`)
  }
  const mesh = new T.Mesh(geometry,material)
  mesh.layers.set(1)
  mesh.renderOrder=-22
  return mesh
}
