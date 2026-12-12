import * as T from 'three'

type Turn = {
  pointer: number
  x: number
  y: number
  island?: T.Group
  angle: number
  radius: number
  eye: T.Vector3
  bearing: number
  polar: number
  distance: number
}

// Keep OrbitControls for pan, wheel and touch. Capture only right-button
// gestures on the overview, before OrbitControls starts its own orbit.
export function worldLook(
  canvas: HTMLCanvasElement,
  camera: T.OrthographicCamera,
  target: T.Vector3,
  lens: T.PerspectiveCamera,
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
      eye: lens.position.clone(),
      distance: lens.position.distanceTo(target),
      bearing: s.theta,
      polar: s.phi,
    }
    canvas.style.cursor = 'grabbing'
    canvas.dataset.gesture = island ? 'island' : 'look'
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
      // Aim from the observer's eye with a small sideways truck for parallax.
      const yaw = turn.bearing + dx * T.MathUtils.degToRad(lens.fov) * lens.aspect * 0.92
      const pitch = T.MathUtils.clamp(turn.polar + dy * T.MathUtils.degToRad(lens.fov), 0.53, 1.15)
      const axis = new T.Vector3().setFromSphericalCoords(1, pitch, yaw)
      const side = new T.Vector3(Math.cos(turn.bearing), 0, -Math.sin(turn.bearing))
      target
        .copy(turn.eye)
        .addScaledVector(axis, -turn.distance)
        .addScaledVector(side, -dx * 1.4)
      camera.position.copy(target).addScaledVector(axis, turn.radius)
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
