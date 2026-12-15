import data from './models/coasts.json'
import type { Recipe } from './recipe'
import { Parts, type Point } from './parts'

export const coasts = data
export function anchor(shape: Recipe['shape']): Point {
  const [x, z] = data[shape].anchor
  return [x, 0, z]
}
// Samples are ray hits on Blender's triangulated underside. Radii already
// account for the coast, inner holes, pendant clearance and satellite scale.
export function mantle({ shape, wall }: Recipe, far: boolean) {
  const m = new Parts()
  const { sockets, islands } = data[shape]
  const occupied: number[][] = []
  let count = 0
  for (const [x, z, y, r, raw, i] of [...sockets].sort((a, b) => b[3] - a[3])) {
    const [cx, cz] = islands[i].keel
    const dx = cx - x,
      dz = cz - z
    if (r < 0.105 || (far && r < 0.23)) continue
    // Keep the lantern readable, and avoid overlapping fittings on tiny islets.
    const h = Math.min(raw, Math.max(0.1, (Math.hypot(dx, dz) - 0.37 * islands[i].scale) * 0.61))
    if (
      h < 0.12 ||
      occupied.some(
        ([u, v, s]) =>
          Math.hypot(u - x, v - z) < (s + r) * (wall === 'B07' ? 1.15 : wall === 'B06' ? 0.76 : 0.56),
      )
    )
      continue
    occupied.push([x, z, r])
    const start: Point = [x, y + Math.min(0.19, r * 0.64), z]
    const depth = Math.min(h * 1.48, 1.5)
    const tip: Point = [x + dx * 0.054, y - depth, z + dz * 0.054]
    const k = count++ % 3
    const mid: Point = [x, y - h * 0.5, z]
    switch (wall) {
      case 'B01':
        m.beam(start, mid, r * 0.9, ['#505775', '#4e5872', '#615770'][k], r * 0.74, 6)
        break
      case 'B02':
        m.beam(start, mid, r, '#6a506a', r * 0.8, 7)
        m.beam(mid, tip, r * 0.81, ['#584668', '#4b4261', '#363952'][k], 0.012, 7)
        break
      case 'B03':
        m.rock([x, y - h * 0.17, z], [r, h * 0.74, r], '#534978', x)
        if (k !== 1) m.beam([x, y - h * 0.22, z], tip, r * 0.52, k ? '#6eb6cc' : '#8e83cc', 0.015, 5)
        break
      case 'B04':
        for (let n = 0; n < 3; n++)
          m.column(
            [x, y - h * n * 0.32, z],
            r * (0.9 - n * 0.16),
            r * (1.03 - n * 0.16),
            h * 0.39,
            ['#ac765b', '#81565a', '#69506a'][n],
            8,
          )
        break
      case 'B05': {
        const pull = Math.min(0.32, (r * 0.86) / Math.hypot(dx, dz))
        const knee: Point = [x + dx * 0.11, y - h * 0.6, z + dz * 0.11]
        m.beam(start, knee, r * 0.83, '#744934', r * 0.52, 7)
        m.beam(
          knee,
          [x + dx * pull, y - h * 0.85, z + dz * pull],
          r * 0.54,
          k ? '#563e41' : '#705037',
          0.018,
          6,
        )
        break
      }
      case 'B06':
        m.column(mid, r * 0.82, r, h + 0.3, k ? '#3b5369' : '#355957', 8)
        m.column([x, y - h * 0.84, z], r * 0.88, r * 0.88, 0.054, '#e3a456', 8)
        if (!far) m.column([x, y - h - 0.15, z], r * 0.47, r * 0.61, 0.11, '#977657', 8)
        break
      case 'B07': {
        // Arch endpoints both terminate inside the stone shell.
        const span = r * 0.84
        let a: Point = [x - span, y + 0.46, z]
        const steps = far ? 4 : 7
        for (let j = 1; j <= steps; j++) {
          const angle = (Math.PI * j) / steps
          const b: Point = [x - span * Math.cos(angle), y + 0.46 - (h + 0.65) * Math.sin(angle), z]
          m.beam(a, b, r * 0.32, k ? '#897375' : '#67617b', r * 0.32, 5)
          a = b
        }
        break
      }
      case 'B08':
        m.beam(start, mid, r, '#bce0ea', r * 0.85, 6)
        m.beam(mid, [x, y - depth, z], r * 0.85, k ? '#74acca' : '#9dbce4', 0.01, 5)
        if (!far)
          m.beam(
            [x + r * 0.56, y + 0.15, z],
            [x + r * 0.56, y - depth * 0.74, z],
            r * 0.28,
            '#deefff',
            0.01,
            5,
          )
    }
  }
  return m.finish()
}
