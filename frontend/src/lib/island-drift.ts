import * as T from 'three'

type Coast = { root: T.Group; site: { id: string; island?: { seed: number } } }
type Route = { line: T.Mesh | T.Line; edge: { source: string; target: string } }

// One transparent cutout per visible coast, rebuilt only after the camera
// settles. No canvas readback to JS. The live 3D scene stays authoritative.
export function islandDrift(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  host: HTMLElement,
  labels: Map<string, HTMLButtonElement>,
) {
  const source = renderer.domElement
  const layers = new Map<string, { surface: HTMLCanvasElement; top: number }>()
  const currents: HTMLCanvasElement[] = []
  const motions: Animation[] = []
  let timer = 0
  function clear() {
    window.clearTimeout(timer)
    for (const animation of motions) animation.cancel()
    motions.length = 0
    for (const { surface } of layers.values()) {
      surface.remove()
      surface.width = surface.height = 0
    }
    for (const el of currents.splice(0)) {
      el.remove()
      el.width = el.height = 0
    }
    layers.clear()
    delete host.dataset.drift
  }
  function offset(id: string) {
    const layer = layers.get(id)
    return layer
      ? layer.surface.getBoundingClientRect().top - host.getBoundingClientRect().top - layer.top
      : 0
  }
  function schedule(items: Coast[], routes: Route[], lens: T.PerspectiveCamera, enabled: () => boolean) {
    timer = window.setTimeout(() => {
      if (!enabled() || document.hidden || document.querySelector('[role=dialog]')) return
      const entries = items.filter((it) => it.root.visible)
      if (!entries.length || entries.some((it) => !it.site.island)) return
      const width = host.clientWidth,
        height = host.clientHeight
      const px = source.width / width,
        py = source.height / height
      const visible = entries
        .map(({ root, site }) => {
          const v = root.position.clone().applyMatrix4(lens.matrixWorldInverse)
          const depth = -v.z
          v.applyMatrix4(lens.projectionMatrix)
          const x = ((v.x + 1) * width) / 2,
            y = ((1 - v.y) * height) / 2
          const r = root.scale.x * 6.3
          const radius = (r * height * lens.projectionMatrix.elements[5]) / (2 * Math.max(1, depth - r))
          const l = Math.max(0, Math.floor((x - radius) * px)),
            u = Math.max(0, Math.floor((y - radius) * py))
          const w = Math.min(source.width, Math.ceil((x + radius) * px)) - l,
            h = Math.min(source.height, Math.ceil((y + radius) * py)) - u
          return { root, site, depth, l, u, w, h }
        })
        .sort((a, b) => b.depth - a.depth)
      // Bounded resident surfaces; never allocate an unbounded high-DPI stack.
      if (visible.some((e) => e.w <= 0 || e.h <= 0) || visible.reduce((n, e) => n + e.w * e.h, 0) > 10000000)
        return
      const roads = routes.filter((r) => r.line.visible)
      // All coasts share a minute-long timeline but complete 5–7 independent cycles.
      const waves = new Map<string, (t: number) => number>()
      const animate = (node: HTMLElement, frame: (t: number) => Keyframe) => {
        const keys = Array.from({ length: 241 }, (_, i) => frame(i / 240))
        motions.push(
          node.animate([{}, keys[0]], { duration: 900, easing: 'ease-in-out' }),
          node.animate(keys, { delay: 900, duration: 60000, iterations: Infinity }),
        )
      }
      const capture = (ctx: CanvasRenderingContext2D, l: number, u: number, w: number, h: number) => {
        const ratio = renderer.getPixelRatio()
        renderer.setScissor(l / ratio, (source.height - u - h) / ratio, w / ratio, h / ratio)
        renderer.setScissorTest(true)
        lens.layers.disable(1)
        try {
          renderer.render(scene, lens)
          ctx.drawImage(source, l, u, w, h, 0, 0, w, h)
        } finally {
          lens.layers.enable(1)
          renderer.setScissorTest(false)
        }
      }
      let pixels = visible.reduce((n, e) => n + e.w * e.h, 0)
      try {
        for (const { root } of entries) root.visible = false
        for (const { line } of roads) line.visible = false
        for (const { root, site, l, u, w, h } of visible) {
          const surface = document.createElement('canvas')
          surface.width = w
          surface.height = h
          const ctx = surface.getContext('2d', { alpha: true })
          if (!ctx) throw new Error('Canvas unavailable')
          root.visible = true
          capture(ctx, l, u, w, h)
          root.visible = false
          surface.setAttribute('aria-hidden', 'true')
          surface.style.cssText =
            'position:absolute;pointer-events:none;left:' +
            l / px +
            'px;top:' +
            u / py +
            'px;width:' +
            w / px +
            'px;height:' +
            h / py +
            'px'
          host.appendChild(surface)
          layers.set(site.id, { surface, top: u / py })
          const seed = Array.from(site.id).reduce(
            (n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0,
            site.island!.seed,
          )
          const amplitude = (width < 640 ? 6 : 12) + (seed % 4)
          const phase = ((seed % 100) / 100) * Math.PI * 2
          const wave = (t: number) => amplitude * Math.sin(t * Math.PI * 2 * (5 + (seed % 3)) + phase)
          waves.set(site.id, wave)
          const label = labels.get(site.id)
          for (const node of label ? [surface, label] : [surface]) {
            animate(node, (t) => ({ translate: '0 ' + wave(t).toFixed(3) + 'px' }))
          }
          surface.dataset.coast = site.id
        }
        // Project the current once. Shear its cached strip along the chord
        // so both endpoints ride their own shore without a WebGL render loop.
        for (const { line, edge } of roads) {
          const from = waves.get(edge.source),
            to = waves.get(edge.target)
          if (!from || !to) continue
          const pos = line.geometry.getAttribute('position')
          const points = Array.from({ length: pos.count }, (_, i) => {
            const q = new T.Vector3().fromBufferAttribute(pos, i).project(lens)
            return new T.Vector2(((q.x + 1) * width) / 2, ((1 - q.y) * height) / 2)
          })
          const box = new T.Box2().setFromPoints(points)
          const l = Math.max(0, Math.floor(box.min.x * px) - 2),
            u = Math.max(0, Math.floor(box.min.y * py) - 2)
          const w = Math.min(source.width, Math.ceil(box.max.x * px) + 2) - l,
            h = Math.min(source.height, Math.ceil(box.max.y * py) + 2) - u
          if (w <= 0 || h <= 0) continue
          pixels += w * h
          if (pixels > 10000000) throw new Error('Surface budget exceeded')
          const strip = document.createElement('canvas')
          strip.width = w
          strip.height = h
          const ctx = strip.getContext('2d')
          if (!ctx) throw new Error('Canvas unavailable')
          line.visible = true
          capture(ctx, l, u, w, h)
          line.visible = false
          currents.push(strip)
          strip.setAttribute('aria-hidden', 'true')
          strip.style.cssText =
            'position:absolute;pointer-events:none;transform-origin:0 0;left:' +
            l / px +
            'px;top:' +
            u / py +
            'px;width:' +
            w / px +
            'px;height:' +
            h / py +
            'px'
          host.insertBefore(strip, layers.values().next().value!.surface)
          const a = points[0],
            delta = points[points.length - 1].clone().sub(a)
          delta.divideScalar(Math.max(1, delta.lengthSq()))
          animate(strip, (t) => {
            const change = to(t) - from(t),
              sx = change * delta.x,
              sy = change * delta.y
            const shift = from(t) + sx * (l / px - a.x) + sy * (u / py - a.y)
            return { transform: 'matrix(1,' + sx + ',0,' + (1 + sy) + ',0,' + shift + ')' }
          })
        }
        renderer.render(scene, lens)
        const start = document.timeline.currentTime
        if (start !== null) for (const m of motions) m.startTime = start
        host.dataset.drift = String(layers.size)
        host.dataset.frames = String(renderer.info.render.frame)
      } catch {
        clear()
        for (const { root } of entries) root.visible = true
        for (const { line } of roads) line.visible = true
        renderer.render(scene, lens)
      } finally {
        for (const { root } of entries) root.visible = true
        for (const { line } of roads) line.visible = true
      }
    }, 950)
  }
  return { clear, offset, schedule }
}
