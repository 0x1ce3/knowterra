// Allocate space at the projected site itself. The directory remains the
// accessible fallback for occluded and offscreen sites. All units are CSS px.
export function placeSites(sites, width, height, obstacles) {
  const gap = 6
  const names = width < 620 ? 2 : width < 1080 ? 3 : 4
  const used = []
  let expanded = 0
  const short = width < 620 ? 164 : 176
  function fits(a, w, margin = gap) {
    const left = a.x - w/2, right = left + w, top = a.y - a.height/2, bottom = top + a.height
    if (left < margin || top < margin || right > width-margin || bottom > height-margin) return false
    if (obstacles.some(b => left < b.right+margin && right > b.left-margin && top < b.bottom+margin && bottom > b.top-margin)) return false
    return !used.some(b => a !== b && Math.abs(a.x-b.x) < (w+b.span)/2 + margin &&
      Math.abs(a.y-b.y) < (a.height+b.height)/2 + margin)
  }
  // Stable ties, with a small dead band to keep names from blinking on
  // fractional camera changes. A hovered lesson always gets first refusal.
  sites.sort((a,b) => b.priority-a.priority || Number(b.wasFull)-Number(a.wasFull))
  for (const a of sites) {
    a.span = 0
    if (!fits(a, a.height)) continue
    a.span = a.height
    if (a.priority >= 3 && expanded < names) {
      if (fits(a,a.width)) a.span = a.width
      else if (a.width > short && fits(a,short)) a.span = short
      if (a.span > a.height) expanded++
    }
    used.push(a)
  }
  for (const a of used) {
    if (expanded >= names) break
    if (a.span > a.height) continue
    if (fits(a, a.width, a.wasFull ? gap : gap+5)) a.span = a.width
    else if (a.width > short && fits(a,short)) a.span = short
    if (a.span > a.height) expanded++
  }
  return sites
}
