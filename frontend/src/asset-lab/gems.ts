import * as T from 'three'
import { Parts, tau } from './parts'
import { states, type Crystal } from '../lib/crystal-kind'
export * from '../lib/crystal-kind'
export function decorateCrystal(group: T.Group, { status, id, step, total }: Crystal) {
  const phase = Object.keys(states).indexOf(status)
  group.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const gem = o.material.name === 'Jewel'
    if (phase >= 2 && !gem) return
    const mat = (o.material = new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: phase === 0 ? 0.99 : gem ? 0.19 : 0.52,
      metalness: gem ? 0.07 : 0.24,
    }))
    o.userData.localMaterial = true
    if (!phase) {
      mat.vertexColors = false
      mat.color.set(gem ? '#738999' : '#475666')
    } else if (phase === 1) {
      mat.color.set(gem ? '#89cef8' : '#8892ac')
    } else {
      mat.emissive.set(phase === 3 ? '#13795b' : '#143868')
      mat.emissiveIntensity = 0.68
      mat.transparent = true
      mat.opacity = 0.79
    }
  })
  const m = new Parts()
  if (phase > 0) {
    const full = phase === 3,
      teal = full ? '#64ffbe' : '#7bdcff'
    const count = phase === 1 ? 1 : phase === 2 ? 3 : 6
    for (let i = 0; i < count; i++) {
      const a = (i * tau) / 6
      m.rock([Math.sin(a) * 1.07, 0.5, Math.cos(a) * 1.07], [0.09, 0.15, 0.09], teal, a)
    }
    if (full) {
      m.ring([0, 0.24, 0], 1.14, 0.053, teal)
      m.ring([0, 0.48, 0], 1.13, 0.027, '#ffe086')
      for (let j = 0; j < 5; j++) {
        const a = (j - 2) * 0.48
        m.rock(
          [Math.sin(a) * 0.83, 4.12 + Math.cos(a) * 0.47, 0],
          [0.075, j === 2 ? 0.218 : 0.116, 0.07],
          '#ffda71',
        )
      }
    }
    if (phase === 1) m.beam([0, 0.91, 0.42], [0, 1.48, 0.42], 0.098, teal, 0.013, 5)
    else if (id === 'K05') for (const x of [-0.74, 0.74]) m.rock([x, 2.48, 0], [0.213, 0.43, 0.213], teal)
    else m.rock([0, 2.58, 0], [0.21, 0.471, 0.21], teal)
  }
  if (id === 'K03' && step && total) {
    for (let j = 0; j < total; j++) {
      const a = (tau * j) / total
      const r = j === step - 1 ? 0.176 : 0.074
      m.rock([1.7 * Math.sin(a), 2.468 + 1.7 * Math.cos(a), 0.1], [r, r, r], j < step ? '#ffcf58' : '#56748a')
    }
  }
  if (!phase && !step) return
  const signals = m.finish()
  signals.userData.unique = true
  group.add(signals)
}
