import type * as T from 'three'

// One clock for the live world. Derive height from the anchor each time,
// never from the previous frame, so panning and orbiting cannot reset it.
export function placeCoast(root: T.Group, id: string, seed: number) {
  let hash = seed
  for (const ch of id) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0
  const base = root.position.y
  const phase = ((hash % 100) * Math.PI) / 50
  const speed = (2 * Math.PI) / (8.5 + (hash % 370) / 100)
  const amplitude = 0.28 + 0.035 * (hash % 4)
  return (time: number | null) => {
    root.position.y = base + (time === null ? 0 : amplitude * Math.sin(time * speed + phase))
  }
}
