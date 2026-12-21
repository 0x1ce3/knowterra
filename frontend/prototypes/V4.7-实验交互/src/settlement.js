// Buildable parcels follow contours. All offsets are in local ground units,
// independent of model requests, exploration and the order of camera visits.
export function villages({phase,kind,radius},height,lanes,noise) {
 const {sin,cos,abs,hypot,min,max,atan2}=Math
 const outer=[],occupied=[...lanes]
 const flat=(x,y,h)=>h>.74&&h<5.4&&
   max(abs(height(x-.72,y)-h),abs(height(x+.72,y)-h),
     abs(height(x,y-.72)-h),abs(height(x,y+.72)-h))<.55
 const result=[]
 const count=kind==='cities'?5:kind==='valley'?4:2
 const pockets=[[8,17],[-18,-11],[13,-12],[-13,15],[-6,-18]]
 // Search for separate pieces of viable land instead of spawning houses in the sea.
 if(radius)for(let i=0;i<920&&outer.length<Math.floor((radius-69)*.125)+2;i++){
   const a=i*2.399963+phase,r=78+(radius-78)*(.53+.45*sin(i*11.47))
   const x=cos(a)*r,y=sin(a)*r
   if(flat(x,y,height(x,y))&&outer.every(([u,v])=>hypot(u-x,v-y)>30))outer.push([x,y])
 }
 for(const [cx,cy] of [...pockets.slice(0,count),...outer]){
   const inland=hypot(cx,cy)<70
   const limit=inland?4:7
   let center
   for(let i=0;i<50;i++){
     const x=cx+.52*Math.sqrt(i)*cos(phase+2.4*i),y=cy+.52*Math.sqrt(i)*sin(phase+2.4*i)
     const z=height(x,y)
     if(!flat(x,y,z)||occupied.some(([u,v])=>abs(u-x)<2&&abs(v-y)<2))continue
     center=[x,y,z];break
   }
   if(!center)continue
   const [x,y]=center
   const a=atan2(height(x-1,y)-height(x+1,y),height(x,y+1)-height(x,y-1))
   const u=cos(a),v=sin(a),bend=noise(x*.08,y*.08)*.086
   const curve=(s,t)=>[x+s*u-(t+bend*s*s)*v,y+s*v+(t+bend*s*s)*u]
   const street=[center],homes=[]
   for(const sign of [1,-1]){
     for(let j=1;j<=4;j++){
       const [fx,fy]=curve(sign*j*1.36,0)
       const fz=height(fx,fy)
       if(!flat(fx,fy,fz)||occupied.some(([p,q])=>hypot(fx-p,fy-q)<.88))break
       if(sign===1)street.push([fx,fy,fz])
       else street.unshift([fx,fy,fz])
       for(const side of [1,-1]){
         const [px,py]=curve(sign*j*1.36,side*(1.28+.21*cos(j+phase)))
         const h=height(px,py)
         if(homes.length>=limit||!flat(px,py,h)||abs(h-fz)>.76||
           occupied.some(([p,q])=>abs(p-px)<1.5&&abs(q-py)<1.5)||
           homes.some(([p,q])=>hypot(p-px,q-py)<1.62))continue
         homes.push([px,py,h,a+atan2(2*bend*sign*j*1.36,1)+(side<0?Math.PI:0)])
       }
     }
   }
   if(homes.length<2)continue
   occupied.push(...street,...homes)
   result.push({center,street,homes,inland})
 }
 return result
}
