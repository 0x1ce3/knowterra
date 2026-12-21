// Lengths are expressed in the same units as the camera, not in screen pixels.
// New coasts grow outside the detailed 481² core. Keep their grid aligned
// with that core, including across size changes.
export function capacity(count) {
  const scale=count<=8?.86:count<=20?1.1:count<=40?1.34:1.51
  const radius=count<=40?0:count<=80?91:count<=120?107:count<=160?117:
    count<=224?140:count<=304?155:172
  return {scale,radius}
}

export function surface(height,profile) {
  const {scale,turn=0,radius}=profile
  const c=Math.cos(turn),s=Math.sin(turn)
  const local=(x,y)=>[(c*x+s*y)/scale,(c*y-s*x)/scale]
  const global=(x,y)=>[(c*x-s*y)*scale,(c*y+s*x)*scale]
  const width=(radius||68)*scale
  return Object.assign((x,y)=>height(...local(x,y))*Math.sqrt(scale), {width,scale,global,local})
}

export function survey(explore,sample) {
  return (points,paths)=>explore(
    points.map(([x,y,k])=>[...sample.local(x,y),k]),
    paths.map(([x,y,u,v,k])=>[...sample.local(x,y),...sample.local(u,v),k]))
}
