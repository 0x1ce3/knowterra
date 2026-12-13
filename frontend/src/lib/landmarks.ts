import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { freeInstance } from '../asset-lab/studio'
import type { Atlas3DSiteInput } from './atlas-3d-scene'
import whale from '../asset-lab/models/L01.glb?url'
import calf from '../asset-lab/models/L01-far.glb?url'
import book from '../asset-lab/models/L02.glb?url'
import pocket from '../asset-lab/models/L02-far.glb?url'

export const studies = { L01: [whale, calf], L02: [book, pocket] }
export type Study = keyof typeof studies

// The two studies are preview-only. Only a local asset ID can select a model.
export function stageLandmark(
  id: Study,
  parent: T.Group,
  sites: Pick<Atlas3DSiteInput,'status'>[],
  gained: boolean,
  refresh: () => void,
  loader = new GLTFLoader(),
) {
  const explored = sites.filter((s) => s.status === 'explored' || s.status === 'complete').length
  const mastered = sites.filter((s) => s.status === 'complete').length
  const time = { value: 0 }
  let batch: T.Group | undefined, update: ((t: number, still: boolean) => void) | undefined
  let disposed = false,
    pending = false,
    failed = false,
    far: boolean | undefined
  let started: number | undefined
  function animate(model: T.Group) {
    const part = (name: string) => {
      const obj = model.getObjectByName(name)
      if (!(obj instanceof T.Mesh)) throw new Error('Missing landmark part ' + name)
      return obj
    }
    model.position.set(0.39, id === 'L01' ? 1.32 : 1.39, -1.28)
    if (id === 'L01') {
      model.rotation.y = 0.18
      const body = part('Whale'),
        stars = part('Starlight'),
        near = part('FinNear'),
        away = part('FinFar')
      const starCount = stars.geometry.index?.count ?? stars.geometry.attributes.position.count
      stars.geometry.setDrawRange(0, Math.floor(starCount / 4) * explored)
      stars.visible = explored > 0
      stars.material = stars.material.clone()
      stars.material.emissive.setHex(0xffbc48)
      stars.material.emissiveIntensity = 0.25 + explored * 0.26
      // Keep the stars on the same skin as the tail without extra geometry.
      body.material = body.material.clone()
      for (const surface of [body, stars]) {
        const mat: T.MeshStandardMaterial = surface.material
        mat.customProgramCacheKey = () => 'whale-fluke'
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.tick = time
          shader.vertexShader = 'uniform float tick;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float flex = smoothstep(.7, 2.8, position.x);
            transformed.y += .22 * flex * sin(tick * 1.32 - .65);
            transformed.z += .16 * flex * sin(tick * 1.32 + .74);`,
          )
        }
      }
      const drops = part('Droplets')
      drops.frustumCulled = false
      drops.material = drops.material.clone()
      drops.material.emissive.setHex(0x32acdf)
      drops.material.onBeforeCompile = (shader: T.WebGLProgramParametersWithUniforms) => {
        shader.uniforms.tick = time
        shader.vertexShader =
          'uniform float tick;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `
          #include <begin_vertex>
          float drop=floor(position.y+.5);
          float cycle=fract(drop*.618+tick*.55);
          transformed.y=.23+.71*cycle+(position.y-drop)*sin(cycle*3.14159);
          transformed.x+=.083*sin(4.*transformed.y+tick);
        `,
          )
      }
      return (t: number, still: boolean) => {
        const breath = still ? 0 : Math.sin(1.32 * t)
        const spread = still
          ? 0
          : Math.sin(Math.PI * Math.min(1, (t - (started ?? t)) / 2.2)) * (gained ? 0.57 : 0)
        body.position.y = 0.118 + breath * 0.072
        stars.position.copy(body.position)
        for (const [i, fin] of [near, away].entries()) {
          const s = i ? -1 : 1
          fin.position.set(-0.48, body.position.y + 2.38, 0.09 + s * 1.09)
          fin.rotation.x = s * (0.22 + 0.18 * breath - spread)
        }
      }
    }
    model.rotation.y = -0.16
    const birds = part('Flight'),
      peaks = part('Peaks')
    const sheets = [part('PageLeft'), part('PageRight')]
    // Add one gilded leaf per mastered clearing, sharing the page buffers.
    const leaves = Array.from({ length: mastered }, (_, i) => {
      const leaf = sheets[i % 2].clone()
      leaf.userData.unique = false
      model.add(leaf)
      return leaf
    })
    return (t: number, still: boolean) => {
      const phase = still ? 0 : Math.sin(1.27 * t)
      const open = still ? 1 : Math.min(1, (t - (started ?? t)) / 1.8)
      birds.position.y = phase * 0.16
      birds.rotation.y = phase * 0.054
      const lift = 0.98 + (0.02 * mastered) / sites.length
      peaks.scale.y = lift
      peaks.position.y = 0.91 * (1 - lift)
      sheets.forEach((sheet, i) => {
        sheet.position.set(i ? 2.1 : -2.1, 1.285, 0)
        sheet.rotation.z = (i ? 1 : -1) * (0.27 + mastered * 0.031 + 0.113 * (i ? phase : -phase))
      })
      leaves.forEach((leaf, i) => {
        leaf.position.set(i % 2 ? 2.1 : -2.1, 1.242 + i * 0.009, 0)
        leaf.rotation.z =
          (i % 2 ? 1 : -1) * (0.05 + 0.023 * i + (gained && i === mastered - 1 ? 0.051 * (1 - open) : 0))
      })
    }
  }
  async function load(low: boolean) {
    pending = true
    let model: T.Group | undefined
    try {
      model = (await loader.loadAsync(studies[id][Number(low)])).scene
      model.traverse((o) => {
        if (o instanceof T.Mesh) o.userData.unique = true
      })
      if (disposed) {
        freeInstance(model)
        return
      }
      const next = animate(model)
      if (batch) {
        parent.remove(batch)
        freeInstance(batch)
      }
      parent.add(model)
      batch = model
      update = next
      far = low
    } catch (error) {
      if (model) freeInstance(model)
      failed = true
      console.warn('Landmark preview unavailable', id, error)
    } finally {
      pending = false
      if (!disposed) refresh()
    }
  }
  return {
    async still(){
      await load(false)
      if(failed)throw new Error('Landmark unavailable: '+id)
      update?.(0,true)
    },
    frame(pixelWidth: number, t: number, still: boolean) {
      if (!pending && !failed && (far === undefined || (far ? pixelWidth > 165 : pixelWidth < 132)))
        void load(pixelWidth < 150)
      if (update) {
        if (!still) started ??= t
        time.value = t
        update(t, still)
      }
      return failed ? 'failed' : pending ? 'loading' : far ? 'far' : 'near'
    },
    dispose() {
      disposed = true
    },
  }
}
