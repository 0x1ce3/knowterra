// Orbit on the short arc, including a drag through the -π / +π seam.
export function bearing(start: number, end: number, t: number) {
  const delta = end - start
  return start + Math.atan2(Math.sin(delta), Math.cos(delta)) * t
}

// Multiplicative zoom keeps apparent speed independent of the map scale.
export function magnification(start: number, end: number, t: number) {
  return start * Math.pow(end / start, t)
}

// A slow load or a hidden tab must not consume the landing animation.
export function flightStep(elapsed: number, delta: number, duration: number, paused: boolean) {
  return paused ? elapsed : Math.min(duration, elapsed + Math.max(0, Math.min(34, delta)))
}

// At a portal only the dolly continues through the cut. Position and yaw
// settle first so a different local coordinate frame never causes a sideways jump.
export function portalProgress(t:number, entering:boolean, departure:boolean) {
  const x=Math.max(0,Math.min(1,t))
  const lead=x*x*(1.6-.6*x)
  const trail=1-(1-x)*(1-x)*(1.6-.6*(1-x))
  const pose=x*x*x*(10+x*(6*x-15))
  const dolly=departure ? lead : trail
  return {pose,dolly,arc: (entering?1:-1)*16*x*x*(1-x)*(1-x)}
}

// Web Storage is optional. A malformed pose or a very different viewport
// must not strand the learner off the map.
// Appending chapters can change the number of coasts in a sector while its
// map ID stays the same. A bookmark from that layout can crop the new shores.
export function chartLayout(sites: readonly { id: string; island?: { seed: number; coastSlot?: number } }[]) {
  if (!sites.some(s => s.island)) return ''
  return JSON.stringify(sites.map(({id, island}) => [id, island?.seed, island?.coastSlot]))
}
export function viewKey(project: string, map: string, portrait: boolean, layout = ''){
  return layout ? 'kt-chart-1:' + JSON.stringify([project, map, portrait, layout])
    : 'kt-view-1:' + JSON.stringify([project,map,portrait])
}
export function readView(raw:string|null) {
  if(!raw)return
  try {
    const a:unknown=JSON.parse(raw)
    if(!Array.isArray(a)||a.length!==7||!a.every(v=>Number.isFinite(v)&&Math.abs(v)<1000))return
    const distance=Math.hypot(a[0]-a[3],a[1]-a[4],a[2]-a[5])
    if(distance<1||distance>500||a[6]<.01||a[6]>24||a[4]<=a[1])return
    return a as number[]
  }catch{return}
}
