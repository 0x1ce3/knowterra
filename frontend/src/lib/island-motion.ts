import * as T from 'three'

type Turn = {
  pointer: number
  x: number
  y: number
  island?: T.Group
  angle: number
  radius: number
  bearing: number
  polar: number
}

// Keep OrbitControls for pan, wheel and touch. Capture only right-button
// gestures on the overview, before OrbitControls starts its own orbit.
export function worldLook(
  canvas: HTMLCanvasElement,
  camera: T.OrthographicCamera,
  target: T.Vector3,
  begin: (event: PointerEvent) => T.Group | null | undefined,
  change: (island?: T.Group) => void,
) {
  let turn: Turn | undefined
  function start(e: PointerEvent) {
    if (e.button !== 2 || !e.isPrimary || turn || e.buttons !== 2) return
    const island = begin(e)
    if (island === undefined) return
    e.preventDefault()
    e.stopImmediatePropagation()
    canvas.setPointerCapture(e.pointerId)
    const s = new T.Spherical().setFromVector3(camera.position.clone().sub(target))
    turn = {
      pointer: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      island: island ?? undefined,
      angle: island?.rotation.y ?? 0,
      radius: s.radius,
      bearing: s.theta,
      polar: s.phi,
    }
    canvas.style.cursor = 'grabbing'
    canvas.dataset.gesture = island ? 'island' : 'orbit'
  }
  function move(e: PointerEvent) {
    if (!turn || e.pointerId !== turn.pointer) return
    e.stopImmediatePropagation()
    if (!(e.buttons & 2)) {
      finish()
      return
    }
    const dx = (e.clientX - turn.x) / canvas.clientWidth
    const dy = (e.clientY - turn.y) / canvas.clientHeight
    if (turn.island) {
      turn.island.rotation.y = turn.angle + dx * Math.PI * 2
    } else {
      // Keep the user's panned pivot fixed. The eye travels around it, so
      // near and far coasts exchange places even across repeated full turns.
      const yaw = turn.bearing - dx * Math.PI * 2
      const pitch = T.MathUtils.clamp(turn.polar - dy * 2.35, 0.25, 1.31)
      camera.position.setFromSphericalCoords(turn.radius, pitch, yaw).add(target)
    }
    change(turn.island)
  }
  function finish(e?: PointerEvent) {
    if (!turn || (e && e.pointerId !== turn.pointer)) return
    const id = turn.pointer
    turn = undefined
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    canvas.style.cursor = 'grab'
    delete canvas.dataset.gesture
    change()
  }
  const cancel = () => finish()
  canvas.addEventListener('pointerdown', start, true)
  canvas.addEventListener('pointermove', move, true)
  canvas.addEventListener('pointerup', finish, true)
  canvas.addEventListener('pointercancel', finish, true)
  canvas.addEventListener('lostpointercapture', finish, true)
  window.addEventListener('blur', cancel)
  return {
    cancel,
    get active() {
      return !!turn
    },
    dispose() {
      cancel()
      canvas.removeEventListener('pointerdown', start, true)
      canvas.removeEventListener('pointermove', move, true)
      canvas.removeEventListener('pointerup', finish, true)
      canvas.removeEventListener('pointercancel', finish, true)
      canvas.removeEventListener('lostpointercapture', finish, true)
      window.removeEventListener('blur', cancel)
    },
  }
}

// World-space markings give the eye a fixed reference as the camera orbits.
export function skyDial() {
  const points: number[] = []
  const segment = (a: number, b: number, r: number, s: number) => {
    points.push(Math.cos(a) * r, -2.8, Math.sin(a) * r, Math.cos(b) * s, -2.8, Math.sin(b) * s)
  }
  const unit = Math.PI / 180
  for (let i = 0; i < 360; i++) {
    const angle = i * unit
    for (const radius of [15.8, 16.1, 20.6, 27.5]) {
      if (radius === 20.6 && i % 90 > 65) continue
      segment(angle, angle + unit, radius, radius)
    }
    if (i % 2 === 0) segment(angle, angle, 16.1, 16.1 + (i % 30 === 0 ? 1 : i % 10 === 0 ? 0.48 : 0.17))
    if (i % 45 === 0) segment(angle, angle, 19, 28.4)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  const dial = new T.LineSegments(
    geometry,
    new T.LineBasicMaterial({
      color: 0xffecbf,
      transparent: true,
      opacity: 0.39,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  dial.layers.set(1)
  dial.renderOrder = -10
  return dial
}
