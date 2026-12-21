import * as T from 'three'

// The sea floor outside the authored coast is surveyed at a fixed spacing.
// Adding land changes the outer mask only. Existing ranges keep their relief.
export function frontier(scene,terrain,noise,material) {
 const {radius,phase,kind}=terrain
 // Cap survey density for a small lesson grown into a full curriculum.
 const step=radius>230?1.25:radius>180?1:.8,half=Math.ceil(radius*1.18/step)+2,n=2*half+1
 const positions=new Float32Array(n*n*3),colors=new Float32Array(n*n*3)
 const z=new Float32Array(n*n),faces=[],color=new T.Color(),tint=new T.Color()
 const {sin,cos,abs,min,max,hypot,floor}=Math
 const clamp=x=>min(1,max(0,x))
 const cold=kind==='highlands', coast=kind==='sound'
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
   const x=(i-half)*step,y=(j-half)*step,k=i+j*n
   const a=Math.atan2(y,x),d=hypot(x,y),p=phase*9
   const c=noise(x*.031+p,y*.025),b=noise(.087*x,.079*y-p),f=noise(x*.45,y*.45)
   const rough=c*5+b*2.2+f*.76
   const inlet=noise(x*.017+p,y*.022-p)+.26*b+.09*f
   const edge=min(d-75-3.2*sin(a*6+phase)+rough,radius*(.98+.09*cos(a*3+phase)+.047*sin(7*a))+rough-d,
     24*(inlet+.20+.18*sin(5*a+phase)),d-71)
   const spine=abs(noise(.028*x+.13*b,.035*y+p))
   const fold=clamp(.52+.68*noise(.027*x,.019*y+p)-.24*c)
   const ridge=(1-spine)**3*fold*(cold?15:11)
   const h=z[k]=min(edge*.83,(1.8+.57*c+.34*b+.21*f)+clamp(edge*.19)*ridge*(1+.22*b+.19*f))
   positions[3*k]=x;positions[3*k+1]=y;positions[3*k+2]=h
   color.set(coast?0x347563:cold?0x62858d:0x497958)
   color.lerp(tint.set(cold?0xbfdad9:coast?0xd7bb6b:0xb8b65f),clamp(.44+b*.37+c*.51))
   color.lerp(tint.set(0x525c6a),clamp((h-3)*.36))
   color.lerp(tint.set(0xe5f2f4),clamp((h-(cold?4:7)+f)*.58))
   color.lerp(tint.set(cold?0x90b7b9:0xe9c487),clamp((1.1-h)*1.7))
   color.multiplyScalar(1+f*.12+.08*b).toArray(colors,3*k)
   if(i&&j&&max(h,z[k-1],z[k-n],z[k-1-n])>-.1)faces.push(k-n-1,k-n,k,k-n-1,k,k-1)
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.BufferAttribute(positions,3))
 geo.setAttribute('color',new T.BufferAttribute(colors,3))
 geo.setAttribute('heat',new T.BufferAttribute(new Uint8Array(n*n),1,true))
 geo.setIndex(faces);geo.computeVertexNormals()
 const mesh=new T.Mesh(geo,material)
 mesh.receiveShadow=true
 scene.add(mesh)
 function height(x,y){
   const a=x/step+half,b=y/step+half,i=floor(a),j=floor(b)
   if(i<0||j<0||i>=n-1||j>=n-1)return -12
   const k=i+j*n,u=a-i,v=b-j
   // Match the two triangles forming this cell even at a sharp ridge.
   return u>v ? (1-u)*z[k]+(u-v)*z[k+1]+v*z[k+n+1] :
     (1-v)*z[k]+(v-u)*z[k+n]+u*z[k+n+1]
 }
 return {geo,height,n,step}
}
