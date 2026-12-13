import { loadWonder } from './wonders'
import type { Wonder } from '../lib/island-plan'
import { decorateCrystal, type Crystal } from './gems'
import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { island } from './terrain'
import { building, crystal } from './landmarks'
import { animateScenery, scenery } from './scenery'
import { landscape } from './landscape'
import { climates, grounds } from './recipe'
import type { Mode, Recipe } from './recipe'

export function assemble(recipe: Recipe, mode: Mode) {
  const object = new T.Group()
  if (mode === 'crystal') object.add(crystal())
  else {
    const terrain = mode === 'landmark' ? null : island(recipe.shape)
    if (terrain) object.add(terrain.surface)
    if (mode !== 'shape') {
      const house = building(recipe.landmark)
      if (terrain) house.position.set(...terrain.anchor)
      object.add(house)
    }
  }
  return object
}

function release(root: T.Group) {
  root.traverse((child) => {
    if (child instanceof T.Mesh) {
      child.geometry.dispose()
      for (const material of [child.material].flat()) material.dispose()
    }
  })
}

// Local-only asset catalogue. A course or model response can never provide a URL.
const files = import.meta.glob<string>('./models/*.glb', { query: '?url', import: 'default', eager: true })
import { coasts, anchor, mantle } from './coasts'

export function catalogue() {
  // The building casts a soft contact shadow only in assembled views.
  const shade = new T.Mesh(
    new T.PlaneGeometry(3.7, 3.7),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec2 v;
      void main(){ v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 v;
      void main(){
        float d=length(v-.5);
        float contact=1.-smoothstep(.29,.395,d);
        float soft=1.-smoothstep(.28,.5,length(v-vec2(.53,.54)));
        gl_FragColor=vec4(.10,.13,.18,.31*contact+.22*soft);
      }`,
    }),
  )
  shade.rotation.x = -Math.PI / 2
  // Restore the grass beneath the removed paving. Its shadow is baked into
  // vertex colours, so keep this variant separate from the normal meadow.
  const meadows = new Map<T.BufferGeometry, T.BufferGeometry>()
  function unpaved(root: T.Group) {
    const bounds = new T.Box3()
    root.traverse((o) => {
      if (/^Trail/.test(o.name)) {
        bounds.expandByObject(o)
        o.visible = false
      }
    })
    if (bounds.isEmpty()) return
    bounds.expandByScalar(0.15)
    const vertex = new T.Vector3()
    root.traverse((o) => {
      if (!(o instanceof T.Mesh) || !/^Meadow/.test(o.name)) return
      const base: T.BufferGeometry = o.geometry
      if (!meadows.has(base)) {
        const copy = base.clone()
        const { position, color } = copy.attributes
        for (let i = 0; i < position.count; i++) {
          vertex.fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld)
          if (!bounds.containsPoint(vertex)) continue
          const g = color.getY(i)
          if (g <= 0) continue
          const lift = Math.max(1, 0.43 / g)
          color.setXYZ(i, color.getX(i) * lift, g * lift, color.getZ(i) * lift)
        }
        meadows.set(base, copy)
      }
      o.geometry = meadows.get(base)!
    })
  }
  const loader = new GLTFLoader()
  const cache = new Map<string, Promise<T.Group>>()
  function load(key: string) {
    const hit = cache.get(key)
    if (hit) return hit
    const url = files['./models/' + key + '.glb']
    if (!url) throw new Error('Missing sculpture: ' + key)
    const pending = loader
      .loadAsync(url)
      .then(({ scene }) => {
        scene.traverse((o) => {
          if (!(o instanceof T.Mesh)) return
          o.castShadow = o.receiveShadow = true
          const material = o.material
          material.side = T.DoubleSide
          material.shadowSide = T.DoubleSide
          if (material.name === 'Jewel' || material.name === 'Glass') {
            material.onBeforeCompile = (shader: T.WebGLProgramParametersWithUniforms) => {
              // Sample a procedural mineral vein inside each facet along the
              // refracted view ray. No framebuffer copy or transmission pass.
              shader.vertexShader =
                'varying vec3 cutPosition;\n' +
                shader.vertexShader.replace(
                  '#include <begin_vertex>',
                  '#include <begin_vertex>\ncutPosition = position;',
                )
              shader.fragmentShader = 'varying vec3 cutPosition;\n' + shader.fragmentShader
              shader.fragmentShader = shader.fragmentShader.replace(
                '#include <opaque_fragment>',
                `
              vec3 viewRay = isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
              vec3 ray = refract(-viewRay,normal,0.68);
              vec3 pointInStone = cutPosition + 0.17 * (ray * mat3(viewMatrix));
              float edge = pow(1. - saturate(dot(normal,viewRay)),3.);
              float cut = dot(pointInStone,vec3(8.,19.,-6.));
              float vein = pow(0.5+0.5*cos(cut+0.75*sin(1.41*cut)),10.);
              float glint = pow(saturate(dot(reflect(-viewRay, normal),normalize(vec3(-.44,.68,.61)))),18.);
              outgoingLight = outgoingLight*.78 + diffuseColor.rgb*(.54+vein*.44)
                + vec3(.38,.78,.85)*edge + vec3(1.,.95,.8)*glint;
              #include <opaque_fragment>
            `,
              )
            }
          }
        })
        // A mild contrast curve after AgX preserves the warm painted palette.
        const materials = new Set<T.Material>()
        scene.traverse((o) => {
          if (o instanceof T.Mesh) materials.add(o.material)
        })
        for (const mat of materials) {
          const prepare = mat.onBeforeCompile.bind(mat)
          const cacheKey = mat.customProgramCacheKey()
          mat.customProgramCacheKey = () => cacheKey + '-paint'
          mat.onBeforeCompile = (shader, renderer) => {
            prepare(shader, renderer)
            shader.fragmentShader = shader.fragmentShader.replace(
              '#include <colorspace_fragment>',
              `
              #include <colorspace_fragment>
              vec3 paint=gl_FragColor.rgb;
              float gray=dot(paint,vec3(.2126,.7152,.0722));
              gl_FragColor.rgb=(mix(vec3(gray),paint,1.13)-.42)*1.08+.42;
            `,
            )
          }
        }
        return scene
      })
      .catch((error) => {
        cache.delete(key)
        throw error
      })
    cache.set(key, pending)
    return pending
  }
  return {
    unpaved,
    async compose(recipe: Recipe, mode: Mode, far = false, gem: Crystal = { id: 'K01', status: 'explored' }) {
      const ids =
        mode === 'crystal'
          ? [gem.id]
          : mode === 'landmark'
            ? [recipe.landmark]
            : mode === 'shape'
              ? [recipe.shape]
              : [recipe.shape, recipe.landmark]
      const objects = await Promise.all(ids.map((id) => load(id + (far ? '-far' : ''))))
      const group = new T.Group()
      for (const obj of objects) group.add(obj.clone())
      if (mode === 'crystal') decorateCrystal(group, gem)
      if (mode === 'world' || mode === 'shape') {
        if (mode === 'shape') unpaved(group)
        const plant = recipe.flora === 'E01' ? undefined : await load(recipe.flora + (far ? '-far' : ''))
        landscape(group.children[0] as T.Group, recipe, plant)
      }
      if ((mode === 'world' || mode === 'shape') && recipe.wall !== 'B01') {
        group.children[0].traverse((o) => {
          if (o.name.startsWith('Keel') && o.name.includes('fractured')) o.visible = false
        })
        const rocks = mantle(recipe, far)
        rocks.userData.unique = true
        group.add(rocks)
      }
      if (mode === 'world') {
        group.children[1].position.fromArray(anchor(recipe.shape))
        const contact = shade.clone()
        contact.position.copy(group.children[1].position)
        contact.position.y = 0.009
        group.add(contact)
        scenery(group, recipe, far)
      }
      return group
    },
    dispose() {
      for (const geometry of meadows.values()) geometry.dispose()
      meadows.clear()
      shade.geometry.dispose()
      shade.material.dispose()
      for (const asset of cache.values()) void asset.then(release, () => {})
      cache.clear()
    },
  }
}

export function freeInstance(root: T.Group) {
  root.traverse((o) => {
    if (o instanceof T.Mesh && o.userData.localMaterial) o.material.dispose()
    if (o instanceof T.InstancedMesh) o.dispose()
    if (o instanceof T.Mesh && o.userData.localGeometry) o.geometry.dispose()
    if (o instanceof T.Mesh && o.userData.unique) {
      o.geometry.dispose()
      o.material.dispose()
    }
  })
}
export function startStudio(host: HTMLElement) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(2, Math.max(window.devicePixelRatio, 1.25)))
  renderer.toneMapping = T.AgXToneMapping
  renderer.toneMappingExposure = 1.31
  renderer.shadowMap.enabled = true
  // Camera movement alone doesn't change a world-space shadow map.
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.type = T.PCFShadowMap
  const canvas = renderer.domElement
  canvas.setAttribute('aria-label', '可旋转的三维模型')
  canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab'
  host.appendChild(canvas)
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-6, 6, 6, -6, 0.1, 100)
  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.minZoom = 0.55
  controls.maxZoom = 4
  controls.minPolarAngle = 0.025
  controls.maxPolarAngle = Math.PI - 0.025
  const sun = new T.DirectionalLight('#ffebcc', 3.0)
  sun.position.set(-5, 10, 7)
  sun.castShadow = true
  sun.shadow.mapSize.set(1536, 1536)
  Object.assign(sun.shadow.camera, { left: -6, right: 6, bottom: -6, top: 6, near: 0.1, far: 24 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.radius = 4
  sun.shadow.normalBias = 0.009
  sun.shadow.bias = -0.00018
  const rim = new T.DirectionalLight('#ffdb9e', 2.75)
  rim.position.set(-2, 6, -5)
  scene.add(sun, rim, new T.HemisphereLight('#e1edff', '#b3cef4', 1.16))
  const fill = new T.DirectionalLight('#87cfff', 1.62)
  fill.position.set(-3, -6, 4)
  const sky = new T.DirectionalLight('#c8e8ff', 1.35)
  sky.position.set(7, 5, 4)
  scene.add(fill, sky)
  const assets = catalogue()
  let detail = false
  let revision = 0
  let current = new T.Group()
  let mode: Mode = 'world'
  const wide = () => mode === 'group' || mode === 'climates'
  let rotor: T.Object3D | undefined
  let frame = 0
  let last = 0
  const wonderClock = {value:0}
  let spinning = false

  // Screen-space LOD: remove only peripheral decorations at small scale.
  // Keep the island, silhouette, routes, main light and crystal core readable.
  let bands: { scale: number; root: T.Object3D; accents: T.Mesh[]; compact: boolean }[] = []
  const render = () => {
    const pixels = (8 * camera.zoom * host.clientWidth) / (camera.right - camera.left)
    for (const band of bands) {
      const compact = pixels * band.scale < (band.compact ? 455 : 425)
      if (compact === band.compact) continue
      renderer.shadowMap.needsUpdate = true
      band.compact = compact
      if (band.root.children[0]?.name === 'near') {
        band.root.children[0].visible = !compact
        band.root.children[1].visible = compact
      } else for (const part of band.accents) part.visible = !compact
    }
    renderer.render(scene, camera)
    const stats = renderer.info.render
    const summary = [stats.calls, stats.triangles, bands.filter((b) => b.compact).length].join('/')
    if (host.dataset.render !== summary) host.dataset.render = summary
  }
  function resize() {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    const aspect = w / h
    const [width, height] = wide()
      ? [17.7, 14.6]
      : mode === 'world'
        ? [10.8, 9.7]
        : mode === 'shape'
          ? [10.8, 9.6]
          : [5.9, 6.45]
    const view = Math.max(height, width / aspect) / 2
    Object.assign(camera, { left: -view * aspect, right: view * aspect, top: view, bottom: -view })
    camera.updateProjectionMatrix()
    const size = renderer.getSize(new T.Vector2())
    if (size.x !== w || size.y !== h) renderer.setSize(w, h, false)
    render()
  }
  function reset() {
    if (rotor) rotor.rotation.z = 0.56
    renderer.shadowMap.needsUpdate = true

    camera.zoom = 1
    const y = wide() ? 0 : mode === 'world' ? 0.04 : mode === 'shape' ? -1.14 : 2.12
    controls.target.set(0, y, 0)
    camera.position.set(
      wide() ? 0 : mode === 'crystal' ? 2 : 5,
      y + (wide() ? 10 : mode === 'world' ? 6.85 : mode === 'shape' ? 13 : 4),
      16,
    )
    camera.updateProjectionMatrix()
    controls.update()
    render()
  }
  function turn(rad: number) {
    const arm = camera.position.clone().sub(controls.target)
    arm.applyAxisAngle(new T.Vector3(0, 1, 0), rad)
    camera.position.copy(controls.target).add(arm)
    controls.update()
  }
  function tick(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    if (spinning && !document.hidden) {
      // Keep the group shadow atlas cached during an orbit. Animate sails in close-up only.
      if (rotor && !wide()) {
        rotor.rotation.z -= dt * 0.58
        renderer.shadowMap.needsUpdate = true
      }
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) animateScenery(current, now / 1000)
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) wonderClock.value += dt
      turn(dt * 0.32)
    }
    if (spinning) frame = requestAnimationFrame(tick)
  }
  function spin(value: boolean) {
    cancelAnimationFrame(frame)
    spinning = value
    if (value) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  // Pick only on a short tap, never at the end of an orbit or pinch.
  let press: PointerEvent | undefined
  const begin = (event: PointerEvent) => {
    press = wide() && event.isPrimary && event.button === 0 ? event : undefined
  }
  const pick = (event: PointerEvent) => {
    const start = press
    press = undefined
    if (
      !start ||
      start.pointerId !== event.pointerId ||
      !wide() ||
      Math.hypot(start.clientX - event.clientX, start.clientY - event.clientY) > 5
    )
      return
    const rect = canvas.getBoundingClientRect()
    const ray = new T.Raycaster()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (event.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (event.clientY - rect.top)) / rect.height,
      ),
      camera,
    )
    let root: T.Object3D | null =
      ray.intersectObjects(current.children).find(({ object }) => {
        for (let p: T.Object3D | null = object; p; p = p.parent) if (!p.visible) return false
        return true
      })?.object ?? null
    if (!root) {
      reset()
      return
    }
    while (root && root.parent !== current) root = root.parent
    if (!root) return
    camera.position.sub(controls.target).add(root.position)
    controls.target.copy(root.position)
    camera.zoom = Math.min(controls.maxZoom, 1.52 / root.scale.x)
    camera.updateProjectionMatrix()
    controls.update()
    render()
  }
  canvas.addEventListener('pointerdown', begin)
  canvas.addEventListener('pointerup', pick)
  const restore = () => {
    renderer.shadowMap.needsUpdate = true
    render()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  controls.addEventListener('change', render)
  canvas.addEventListener('webglcontextrestored', restore)
  return {
    reset,
    underside() {
      const y = wide() ? -1 : mode === 'shape' || mode === 'world' ? -1.03 : 1.6
      controls.target.set(0, y, 0)
      camera.position.set(4, y - 12, 16)
      camera.zoom = 1
      camera.updateProjectionMatrix()
      controls.update()
      render()
    },
    spin,
    turn,
    zoom(factor: number) {
      camera.zoom = T.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom)
      camera.updateProjectionMatrix()
      render()
    },
    async show(recipe: Recipe, next: Mode, sculpted: boolean, gem?: Crystal, wonder?: Wonder) {
      const token = ++revision
      const part = async (r: Recipe, m: Mode) => {
        if (wonder && m === 'landmark') return loadWonder(wonder, wonderClock)
        if (!sculpted) return assemble(r, m)
        if (next !== 'group' && next !== 'climates') return assets.compose(r, m, false, gem)
        const pair = new T.Group()
        const [near, far] = await Promise.all([assets.compose(r, m), assets.compose(r, m, true)])
        near.name = 'near'
        far.name = 'far'
        far.visible = false

        far.traverse((o) => {
          if (/^(Garden.*wildflowers|Keel.*geodes|Cliffs.*trailing)/.test(o.name)) o.visible = false
        })
        pair.add(near, far)
        return pair
      }
      const model = new T.Group()
      const variant = (index: number): Recipe => {
        const ids = Object.keys(grounds) as Recipe['ground'][]
        const ground = ids[(ids.indexOf(recipe.ground) + index) % ids.length]
        const [wall, flora] = climates[ground]
        return { ...recipe, ground, wall, flora }
      }
      if (next === 'climates') {
        const tiles = await Promise.all([0, 1, 2, 3].map((i) => part(i ? variant(i) : recipe, 'shape')))
        tiles.forEach((tile, i) => {
          tile.position.set(i % 2 ? 4.48 : -4.48, i < 2 ? 2.0 : -1.0, i < 2 ? -3.8 : 3.8)
          tile.scale.setScalar(0.88)
          model.add(tile)
        })
      } else if (next === 'group') {
        const [left, right] = (Object.keys(coasts).sort() as Recipe['shape'][]).filter(
          (id) => id !== recipe.shape,
        )
        const [main, side, wild] = await Promise.all([
          part(recipe, 'world'),
          part(
            {
              ...variant(1),
              shape: left,
              feature: 'F04',
              air: 'G06',
              landmark: recipe.landmark === 'D01' ? 'D02' : 'D01',
            },
            'world',
          ),
          part({ ...variant(2), shape: right }, 'shape'),
        ])
        main.position.set(0, -0.52, 2.7)
        main.rotation.y = -0.23
        main.scale.setScalar(1.08)
        side.position.set(-5.68, 1.7, -3.8)
        side.rotation.y = 0.26
        side.scale.setScalar(0.61)
        wild.position.set(5.45, 0.9, -3.7)
        wild.rotation.y = -0.58
        wild.scale.setScalar(0.57)
        // No path to an absent building on the uninhabited island.

        model.add(main, side, wild)
      } else model.add(await part(recipe, next))
      if (token !== revision) {
        if (!sculpted) release(model)
        else freeInstance(model)
        return
      }
      const resetView = mode !== next || !current.parent
      scene.remove(current)
      if (!detail) release(current)
      else freeInstance(current)
      detail = sculpted
      current = model
      bands = current.children.map((root) => {
        const accents: T.Mesh[] = []
        if (sculpted)
          root.traverse((o) => {
            if (o instanceof T.Mesh && /^(Garden.*wildflowers|Keel.*geodes|Cliffs.*trailing)/.test(o.name))
              accents.push(o)
          })
        return { root, accents, compact: false, scale: root.scale.x }
      })
      const span = wide() ? 12 : 6
      Object.assign(sun.shadow.camera, { left: -span, right: span, bottom: -span, top: span })
      sun.shadow.camera.updateProjectionMatrix()
      controls.enablePan = next === 'group'
      rotor = model.getObjectByName('mill-sails')
      scene.add(current)
      mode = next
      renderer.shadowMap.needsUpdate = true
      if (rotor) rotor.rotation.z = 0.56
      if (resetView) reset()
      resize()
    },
    dispose() {
      spin(false)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', begin)
      canvas.removeEventListener('pointerup', pick)
      canvas.removeEventListener('webglcontextrestored', restore)
      controls.removeEventListener('change', render)
      controls.dispose()
      revision++
      if (!detail) release(current)
      else freeInstance(current)
      assets.dispose()
      sun.shadow.dispose()
      renderer.dispose()
      canvas.remove()
    },
  }
}
