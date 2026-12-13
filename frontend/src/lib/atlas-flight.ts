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
