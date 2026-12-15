import { seeded, tau } from '../asset-lab/parts'

// Draw once per course. Only the compositor moves the sky behind the 3D surface.
export function skyRiver(seed: number) {
  const random = seeded(seed)
  const sky = document.createElement('canvas')
  sky.style.cssText =
    'position:absolute;inset:-4%;width:108%;height:108%;pointer-events:none;object-fit:cover'
  sky.setAttribute('aria-hidden', 'true')
  const w = (sky.width = 1280),
    h = (sky.height = 820)
  const ctx = sky.getContext('2d')!
  const light = [1, 0, 1, 2][seed >>> 30]
  const skyColors = [
    ['#132659', '#255ea2', '#187db4', '#173680', '#191f54'],
    ['#301e64', '#5140ad', '#2869b3', '#223481', '#0c225b'],
    ['#102857', '#235e98', '#0e869a', '#114471', '#092456'],
  ][light]
  const gradient = ctx.createLinearGradient(0, 0, 0, h)
  skyColors.forEach((color, i) => gradient.addColorStop(i / 4, color))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, w, h)
  function mist(x: number, y: number, rx: number, ry: number, tone: string, alpha: number, angle = 0) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.scale(rx, ry)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    g.addColorStop(0, tone)
    g.addColorStop(1, tone + '00')
    ctx.fillStyle = g
    ctx.globalAlpha = alpha
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  const phase = random() * tau
  const stream = (x: number) =>
    h *
    (0.53 + 0.16 * Math.cos(x * 0.005 + phase) + 0.045 * Math.cos(x * 0.009 + phase) - 0.13 * (x / w - 0.5))
  const slope = (x: number) => Math.atan((stream(x + 2) - stream(x - 2)) / 4)
  mist(240, 50, 580, 310, light === 2 ? '#6bffd8' : '#dc94fe', 0.48)
  mist(w - 95, 120, 490, 300, light === 2 ? '#ffe079' : '#ffa895', 0.45)
  // Feathered cloud banks; keep the middle open for routes and captions.
  for (const edge of [0, h]) {
    for (let j = 0; j < 19; j++) {
      const x = random() * w
      const y = edge + (edge ? -1 : 1) * (random() * 124 - 35)
      const r = 40 + random() * 125
      for (let i = 0; i < 22; i++) {
        const cx = x + (random() - 0.5) * r * 3,
          cy = y + random() * 48,
          cr = r * (0.3 + random() * 0.6)
        mist(cx, cy, cr * 1.4, cr * 0.62, light === 2 ? '#9afde6' : edge ? '#8274ed' : '#edc6fd', 0.125, -0.1)
        mist(
          cx,
          cy + 14,
          cr * 1.45,
          cr * 0.62,
          light === 2 ? '#0c4c74' : edge ? '#20195f' : '#282d83',
          0.235,
          -0.1,
        )
      }
    }
  }
  ctx.globalCompositeOperation = 'screen'
  for (let i = 0; i < 200; i++) {
    const x = random() * w
    mist(
      x,
      stream(x) + (random() - 0.5) * 104,
      75 + random() * 136,
      16 + random() * 65,
      i % 3 ? '#24d3cc' : '#639fff',
      0.066,
      slope(x),
    )
  }
  for (let i = 0; i < 54; i++) {
    const dx = (random() - 0.5) * 105,
      start = random() * w - 290,
      length = 100 + random() * 410
    ctx.beginPath()
    for (let x = start; x <= start + length; x += 4)
      ctx.lineTo(x, stream(x) + dx + 13 * Math.sin(x * 0.013 + i))
    const g = ctx.createLinearGradient(start, 0, start + length, 0)
    g.addColorStop(0, '#7dfbff00')
    g.addColorStop(0.5, '#80ffff48')
    g.addColorStop(1, '#7dfbff00')
    ctx.strokeStyle = g
    ctx.lineWidth = 0.4 + random() * 1.9
    ctx.stroke()
  }
  for (let i = 0; i < 1900; i++) {
    const x = random() * w,
      y = i % 3 === 0 ? stream(x) + (random() - 0.5) * 145 : random() * h
    const r = 0.28 + random() ** 5 * 1.45
    ctx.fillStyle = i % 4 ? '#b9efff' : '#ffdd95'
    ctx.globalAlpha = random() * 0.68
    ctx.beginPath()
    ctx.arc(x, y, r, 0, tau)
    ctx.fill()
    if (i % 49 === 0) {
      mist(x, y, 11, 11, '#74dfff', 0.31)
      mist(x, y, 1, 7, '#ffffff', 0.84)
      mist(x, y, 6, 1, '#fff8df', 0.84)
    }
  }
  return sky
}
