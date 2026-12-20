import type { Portal } from './atlas-portals'
import auroraURL from '../asset-lab/models/realm-aurora.glb?url'
import engineURL from '../asset-lab/models/realm-engine.glb?url'
import teaURL from '../asset-lab/models/realm-tea.glb?url'
import archiveURL from '../asset-lab/models/realm-archive.glb?url'
import abyssURL from '../asset-lab/models/realm-abyss.glb?url'
import origamiURL from '../asset-lab/models/realm-paper.glb?url'
import dialURL from '../asset-lab/models/realm-dial.glb?url'
import moon from '../asset-lab/models/realm-moon.glb?url'
import mirror from '../asset-lab/models/realm-mirror.glb?url'
import amber from '../asset-lab/models/realm-amber.glb?url'
import type { RealmTheme } from './realm-themes'
import folio from '../asset-lab/models/realm-folio.glb?url'
import whale from '../asset-lab/models/realm-whale.glb?url'
import loop from '../asset-lab/models/realm-loop.glb?url'
import seedPod from '../asset-lab/models/realm-seed.glb?url'
import { innerLandscape, motes, perch, threshold, type Realm } from './inner-landscape'
import { radius } from './world-recipe'
import { mountedWonder } from '../asset-lab/wonders'
import { flightStep, bearing, magnification, portalProgress, viewKey, readView } from './atlas-flight'
import { clearingLight } from './clearing-light'
import { lit, reward } from './study-route'
import { starRay } from './star-ray'
import { cloudSea, sunrise } from './cloud-sea'
import { placeCoast } from './island-drift'
import { skyDial, worldLook } from './island-motion'
import type { Island, District } from './island-plan'
import {
  regrowth,
  terrainLife,
  detailAt,
  type Detail,
  coastalReefs,
  relief,
  seaCurrent,
  overviewIsland,
  overviewModels,
  surfaceModels,
  overviewScale,
  islandPosition,
  landing,
  anchorsOf,
} from './archipelago'
import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { habitatSteps } from './habitat'
import { animateMeadow } from './meadow'
import { clearingFor } from './island-plan'
import { folioTree, loadCrystals, riverCrystal } from './grove'
import fjordURL from '../asset-lab/models/fjord.glb?url'
import mesaURL from '../asset-lab/models/mesa.glb?url'
import climates from '../asset-lab/models/climates.json' with { type: 'json' }
import { skyRiver } from './sky-river'
import { atmosphere } from './atmosphere'
import { stageLandmark, studies } from './landmarks'
import paperURL from '../asset-lab/models/paper-cape.glb?url'
import groveURL from '../asset-lab/models/grove.glb?url'
import meadowURL from '../asset-lab/models/meadow.glb?url'
import valleyURL from '../asset-lab/models/valley.glb?url'
import valley from '../asset-lab/models/valley.json' with { type: 'json' }
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { catalogue, freeInstance } from '../asset-lab/studio'
import { animateScenery } from '../asset-lab/scenery'
import type { Crystal } from '../asset-lab/gems'
import { initial, type Recipe } from '../asset-lab/recipe'
import type { Atlas3DSiteInput, Atlas3DEdgeInput } from './atlas-3d-scene'
import { Parts, seeded, tau } from '../asset-lab/parts'

export type TravelAssets = { coast?: Island; theme?: RealmTheme; portals: Portal[]; count:number }
export type Site = Atlas3DSiteInput & {
  studyStep?: number
  parallel?: boolean
  reason?: string
  theme?: RealmTheme
  realm?: Realm
  gateway?: Realm
  portal?: Portal
  island?: Island
  district?: District
  kit?: Recipe
  order?: 'pre' | 'in' | 'post'
  family?: Crystal['id']
  output?: string[]
  comparison?: string[][]
  goal?: string
}
type CameraPose = { target: T.Vector3; eye: T.Vector3; zoom: number }
type Item = {
  site: Site
  root: T.Group
  groundHeight?: number
  quality?: boolean
  detail?: Detail
  busy?: boolean
  failed?: boolean
}
type Line = T.Line<T.BufferGeometry, T.LineDashedMaterial>

const ease = (n: number) => n * n * (3 - 2 * n)

// Subtle stepped shelves under the crystals. Only real dependency edges form trails.
function shelf(site: Site, color: string) {
  const p = new Parts()
  const rand = seeded(Array.from(site.id).reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0), 7))
  p.column([0, -0.16, 0], 1.52, 1.71, 0.32, color, 12)
  p.column([0, -0.44, 0], 0.91, 1.53, 0.32, '#444966', 12)
  for (let i = 0; i < 19; i++) {
    const a = (i * tau) / 19
    p.rock(
      [1.42 * Math.sin(a), -0.32, 1.42 * Math.cos(a)],
      [0.35, 0.24 + rand() * 0.39, 0.34],
      i % 3 ? '#555472' : '#706489',
      a,
    )
    if (i % 3 === 0) p.rock([1.34 * Math.sin(a), 0.024, 1.34 * Math.cos(a)], [0.17, 0.13, 0.16], color)
  }
  const mesh = p.finish()
  mesh.userData.unique = true
  return mesh
}

export function createWorld(
  host: HTMLElement,
  labels: Map<string, HTMLButtonElement>,
  activate: (id: string) => void,
  fail: (reason: 'graphics' | 'asset') => void,
  inspect: (id: string | null) => void,
  navigating: (title: string | null) => void,
  unavailable: (key:string)=>void,
  projectId?:string,
) {
  const surface = document.createElement('canvas')
  const context = surface.getContext('webgl2', { alpha: true, antialias: true })
  if (!context) throw new Error('WebGL2 unavailable')
  const renderer = new T.WebGLRenderer({ canvas: surface, context, alpha: true, antialias: true })
  const canvas = renderer.domElement
  canvas.dataset.worldRenderer = 'webgl'
  host.appendChild(canvas)
  canvas.style.cssText = 'position:relative;display:block;width:100%;height:100%;touch-action:none'
  renderer.setPixelRatio(Math.min(1.55, window.devicePixelRatio))
  renderer.toneMapping = T.AgXToneMapping
  renderer.toneMappingExposure = 1.31
  const camera = new T.OrthographicCamera(-10, 10, 10, -10, 0.1, 600)
  const scene = new T.Scene()
  const air = new T.Fog(0x859cd4, 0, 1)
  const wildlife = starRay(scene)
  const floats = new Map<T.Group, ReturnType<typeof placeCoast>>()
  const controls = new OrbitControls(camera, canvas)
  controls.mouseButtons = { LEFT: T.MOUSE.PAN, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.ROTATE }
  controls.touches = { ONE: T.TOUCH.PAN, TWO: T.TOUCH.DOLLY_ROTATE }
  controls.minPolarAngle = 0.53
  controls.maxPolarAngle = 1.15
  controls.minZoom = 0.25
  controls.maxZoom = 7
  controls.zoomToCursor = true
  for (const [color, intensity, x, y, z] of [
    [0xffefd8, 2.45, -5, 10, 7],
    [0xffe1b0, 2.91, sunrise.x, sunrise.y, sunrise.z],
    [0x88baff, 1.06, -3, -6, 4],
    [0xc8e8ff, 1.18, 7, 5, 4],
  ]) {
    const light = new T.DirectionalLight(color, intensity)
    light.position.set(x, y, z)
    scene.add(light)
  }
  scene.add(new T.HemisphereLight(0xe1edff, 0x96add6, 1.12))
  const lib = catalogue()
  // UI-5.1 opt-in greybox. The regular atlas and its saved coordinates remain intact.
  const query = new URLSearchParams(window.location.search)
  const terrain = query.get('terrain')
  const previewVariant = terrain === 'fjord' || terrain === 'mesa' ? terrain : null
  const anchors = previewVariant ? climates[previewVariant] : valley.anchors
  const previewGrove = !!previewVariant || terrain === 'grove'
  const bare = previewGrove && query.get('bare') === '1'
  const previewMeadow = previewGrove || query.get('terrain') === 'meadow'
  let clock: { value: number } | undefined
  const clayMode = previewMeadow || query.get('terrain') === 'clay'
  // Artist-authored clearings for this review only; a reordered lesson list
  // must not swap the entrance clearing with the upper terrace.
  const clearings = new Map(
    ['traversal-pre', 'traversal-in', 'traversal-post', 'traversal-contour'].map(
      (id, index) => [id, anchors[index]] as const,
    ),
  )
  const previewStudy = terrain === 'grove' && !bare ? query.get('landmark') : null
  let showcase: ReturnType<typeof stageLandmark> | undefined
  let gained = false
  // Only transitions observed in this session earn a burst. Keep it pending
  // while a lesson dialog covers the scene. Reloaded completions stay quiet.
  let lights: ReturnType<typeof clearingLight> | undefined
  const bursts = new Map<string, { value: number; fog?: boolean }>()
  let lastBurstFrame = 0
  function celebrate(now: number) {
    const dt = lastBurstFrame ? Math.min(0.08, (now - lastBurstFrame) / 1000) : 0
    lastBurstFrame = now
    for (const [id, burst] of bursts) {
      burst.value = Math.min(1, burst.value + dt / 2.6)
      if (burst.value >= 1) bursts.delete(id)
    }
  }
  const previewMarked = bare
    ? false
    : previewGrove
      ? query.get('markers') !== '0'
      : query.get('markers') === '1'
  const view = query.get('view')
  let variant = previewVariant as 'fjord' | 'mesa' | null,
    grove = false,
    meadow = false,
    marked = true,
    study: string | null = null
  let drift: ReturnType<typeof motes> | undefined
  let realm: Realm | undefined
  let district: District | undefined,
    outer = false
  const overviewClock = { value: 0 }
  let sky: HTMLCanvasElement | undefined
  let skyDrift: Animation | undefined
  let skySeed: number | undefined
  const orientations = new Map<string, number>()
  const upAxis = new T.Vector3(0, 1, 0)
  const lens = new T.PerspectiveCamera(30, 1, 0.1, 600)
  let clouds: ReturnType<typeof cloudSea> | undefined
  const dial = skyDial()
  scene.add(dial)
  lens.layers.enable(1)
  let viewCamera: T.Camera = camera
  // Retain the orbit target and pan/zoom semantics. Use a real perspective
  // projection for the archipelago, including picking and label projection.
  function projectWorld() {
    camera.updateMatrixWorld()
    if(!outer && passage?.inner && !reduce.matches){
      // Match orthographic scale at the target plane, bringing real parallax
      // into the short approach without changing the steady-state projection.
      const t=flight ? flight.elapsed/flight.duration : passage.depart ? 1 : 0
      const proximity=passage.depart ? ease(t) : 1-ease(t)
      const distance=1/(.002+.049*proximity)
      lens.aspect=width/height
      lens.fov=T.MathUtils.radToDeg(2*Math.atan(height/(2*scale*camera.zoom*distance)))
      lens.position.copy(camera.position).sub(controls.target).setLength(distance).add(controls.target)
      lens.quaternion.copy(camera.quaternion)
      lens.updateProjectionMatrix()
      lens.updateMatrixWorld()
      viewCamera=lens
      return
    }
    if (!outer) {
      viewCamera = camera
      return
    }
    const baseDistance = immersive()
      ? Math.max(16, height / (2 * scale * camera.zoom * Math.tan((21 * Math.PI) / 180)))
      : (width < 640 ? 118 : 76) * Math.max(1, home(true).zoom / camera.zoom)
    // Flatten perspective gradually as the globe meets the local orthographic camera.
    const distance = T.MathUtils.lerp(baseDistance, 175, horizon)
    // Start at the orbit pivot so whichever coast rotates away recedes into blue.
    air.near = distance - 1
    air.far = distance + (width < 640 ? 54 : 26) + horizon * 160
    lens.aspect = width / height
    lens.fov = T.MathUtils.radToDeg(2 * Math.atan(height / (2 * scale * camera.zoom * distance)))
    lens.position.copy(camera.position).sub(controls.target).setLength(distance).add(controls.target)
    lens.quaternion.copy(camera.quaternion)
    lens.updateProjectionMatrix()
    lens.updateMatrixWorld()
    if (sky) {
      const s = new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target))
      const x = Math.sin(s.theta - Math.atan2(15, 85)) * 8 - controls.target.x * 0.12
      const y = (s.phi - 0.99) * -11 - controls.target.z * 0.14
      sky.style.scale = '1.22'
      sky.style.translate = T.MathUtils.clamp(x, -11, 11) + '% ' + T.MathUtils.clamp(y, -10, 10) + '%'
    }
    viewCamera = lens
  }
  const landscape = new T.Group()
  scene.add(landscape)
  let clay = false
  let waitingForGround = false
  // A GLTF is consumed once. Never share a mutable scene or keep a second GPU world.
  const loader = new GLTFLoader()
  const readModel = loader.loadAsync.bind(loader)
  const prepared = new Map<string, ReturnType<typeof readModel>>()
  loader.loadAsync = url => {
    const ready = prepared.get(url)
    prepared.delete(url)
    return ready ?? readModel(url)
  }
  const warmed = new WeakMap<T.Group,ReturnType<typeof animateMeadow>>()
  // Compile with the actual lighting and material variants while the overview
  // still renders. Keep temporary material references until the first local draw.
  const previews = new Set<T.Group>()
  function previewCopy(source: T.Group) {
    const copy = source.clone()
    copy.traverse(o=>{
      if (o instanceof T.Mesh) {
        o.geometry = o.geometry.clone()
        o.material = o.material.clone()
      }
    })
    return copy
  }
  // compileAsync waits for linking. Resolve the first-use uniform/attribute
  // locations before the camera cut as well, while the source world is live.
  async function prime(group:T.Group, trip:object) {
    await renderer.compileAsync(group,camera,scene)
    if(disposed || passage!==trip)return
    group.traverse(o=>{
      if(!(o instanceof T.Mesh))return
      const props=renderer.properties.get(o.material) as {currentProgram?:{getUniforms?:()=>unknown}}
      props.currentProgram?.getUniforms?.()
    })
  }
  const dressed = new WeakSet<T.Group>()
  function* dressCoast(surface:T.Group, island:Island) {
    if (dressed.has(surface)) return
    const timer = warmed.get(surface) ?? (query.get('weather') !== 'off' ? animateMeadow(surface) : {value:0})
    warmed.set(surface,timer)
    surface.traverse(o=>{if(o instanceof T.Mesh)terrainLife(o,island)})
    yield* habitatSteps(surface,island,timer,false)
    yield
    const parts=new Parts()
    coastalReefs(parts,island)
    const rocks=parts.finish()
    rocks.userData.unique=true
    surface.add(rocks)
    dressed.add(surface)
  }
  async function warmCoast(island: Island, trip: object, url: string) {
    const [{scene: surface}, crystals] = await Promise.all([prepare(url),loadCrystals()])
    if (disposed || passage !== trip) return
    const steps=dressCoast(surface,island)
    let started=performance.now()
    while (!steps.next().done) {
      if(performance.now()-started<3 || reduce.matches)continue
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
      if(disposed || passage!==trip)return
      started=performance.now()
    }
    const sample = new T.Group()
    previews.add(sample)
    const air = atmosphere(island.climate, {value:0}, false, island.landmark==='L02', island.ecology, undefined, island.air ?? island.habitat)
    sample.add(air)
    sample.add(riverCrystal({status:'active',next:true,terrain:false},0,island.climate,crystals))
    if (island.landmark) {
      const id = island.landmark
      const probe = new GLTFLoader()
      probe.loadAsync = async () => {
        const gltf = await prepare(studies[id][width<640 ? 1 : 0])
        return {...gltf,scene:previewCopy(gltf.scene)}
      }
      await stageLandmark(id,sample,[],false,()=>{},probe).still()
    }
    if (disposed || passage !== trip) {
      freeInstance(sample)
      previews.delete(sample)
      return
    }
    await Promise.all([surface,sample].map(group=>prime(group,trip)))
  }
  const compiled=new WeakSet<T.Group>()
  function paintTheme(model:T.Group){
    model.traverse(o=>{
      if(o instanceof T.Mesh){
        o.userData.unique=true
        o.material.side=T.DoubleSide
        o.material.roughness=.74
        o.material.metalness=.07
        if(o.name==='Silk'){
          o.material=o.material.clone()
          o.material.transparent=true
          o.material.depthWrite=false
          o.material.opacity=.62
          o.material.emissive.set('#4eacc0')
          o.material.emissiveIntensity=.29
          o.material.onBeforeCompile=(shader:T.WebGLProgramParametersWithUniforms)=>{
            shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',
              '#include <color_fragment>\n diffuseColor.a *= smoothstep(0.02,0.42,vColor.g) * (1.-smoothstep(0.73,1.,vColor.r));')
          }
        }
        o.material.flatShading=!o.geometry.hasAttribute('normal')
      }
    })
  }
  async function compileDestination(url:string,trip:object,gate=false){
    const {scene:model}=await prepare(url)
    if(disposed || passage!==trip)return
    compiled.add(model)
    if(gate)model.traverse(o=>{
      if(o instanceof T.Mesh){
        o.userData.unique=true
        o.material.side=T.DoubleSide
      }
    })
    else paintTheme(model)
    await prime(model,trip)
  }
  // Only prepare the chosen destination, never all intermediate maps or the entire catalogue.
  let preparedWonder:T.Group|undefined
  async function warmDestination(trip:object, assets:TravelAssets, target:string) {
    const tasks:Promise<unknown>[]=[]
    const coast=assets.coast
    // The clearing shader embeds the local item count. Compile exactly this
    // variant before releasing the previous space, without retaining a scene.
    if(assets.count && items.length && (!lights || items.length!==assets.count)){
      const sample=new T.Group()
      previews.add(sample)
      const probes=Array.from({length:assets.count},(_,i)=>({
        root:new T.Object3D(),site:{...items[0].site,id:String(i),next:false}
      }))
      sample.add(clearingLight(probes,[],undefined,new Map()).mesh)
      tasks.push(prime(sample,trip))
    }
    if(coast){
      const url=coast.relief ? surfaceModels[coast.relief] : terrainURL(coast.climate,coast.landmark)
      tasks.push(warmCoast(coast,trip,url))
      if(coast.wonder && !coast.landmark){
        tasks.push(prepare(url).then(async ({scene:surface})=>{
          if(disposed || passage!==trip)return
          const timer=warmed.get(surface) ?? (query.get('weather')!=='off'?animateMeadow(surface):{value:0})
          warmed.set(surface,timer)
          const model=await mountedWonder(coast,timer,false,coast.ecology?.mastery)
          if(disposed || passage!==trip){freeInstance(model);return}
          preparedWonder=model
          await prime(model,trip)
        }))
      }
    }else if(lastShell && lastShell.mapId===target && lastShell.floor.name===assets.theme){
      await Promise.allSettled(tasks)
      return
    }else if(assets.theme){
      const url=themeURLs[assets.theme]
      if(url)tasks.push(compileDestination(url,trip))
      tasks.push(loadCrystals().then(async crystals=>{
        if(disposed || passage!==trip)return
        const sample=new T.Group()
        previews.add(sample)
        sample.add(riverCrystal({status:'active',next:true,terrain:false},0,'grove',crystals))
        sample.add(motes('sanctuary',3))
        await prime(sample,trip)
      }))
    }
    if(!coast && !assets.theme)tasks.push(loadCrystals())
    for(const gate of assets.portals){
      const url=portalFiles['../asset-lab/models/gate-'+gate+'.glb']
      if(url)tasks.push(compileDestination(url,trip,true))
    }
    // Existing loadGround fallbacks handle missing optional art.
    await Promise.allSettled(tasks)
  }
  function dropSamples() {
    if(preparedWonder)freeInstance(preparedWonder)
    preparedWonder=undefined
    // On cancellation the warmed terrain may never be attached. Release its
    // compiled programs as well as the short-lived material probes.
    for (const unused of prepared.values()) {
      void unused.then(({scene})=>{
        if (warmed.has(scene) || compiled.has(scene)) {
          scene.traverse(o=>{ if(o instanceof T.Mesh) o.userData.unique = true })
          freeInstance(scene)
        }
      },()=>{})
    }
    prepared.clear()
    for (const group of previews) freeInstance(group)
    previews.clear()
  }
  const parentModels = new Map<string, string[]>()
  async function warmReturn(island: Island, trip: object) {
    // The example island supplies the shared wind, cloud and reef programs.
    const probe = new GLTFLoader()
    probe.loadAsync = async url => {
      const model = await prepare(url)
      return {...model, scene: previewCopy(model.scene)}
    }
    const sample = await overviewIsland(island,overviewClock,query.get('weather')!=='off','far',undefined,probe)
    if (disposed || passage !== trip) {
      freeInstance(sample)
      return
    }
    previews.add(sample)
    await renderer.compileAsync(sample,lens,scene)
  }
  function prepare(url: string) {
    if (!prepared.has(url)) prepared.set(url, readModel(url))
    return prepared.get(url)!
  }
  function terrainURL(climate: Island['climate'], landmark?: Island['landmark']) {
    return climate === 'fjord' ? fjordURL : climate === 'mesa' ? mesaURL :
      landmark === 'L02' ? paperURL : groveURL
  }
  // Retain at most one previous inner space, never a second render loop.
  // Dynamic routes and reward effects are always rebuilt from current progress.
  const themeURLs: Partial<Record<RealmTheme,string>> = { folio, whale, loop, seed:seedPod, dial:dialURL, moon, mirror, amber,
    aurora:auroraURL, engine:engineURL, tea:teaURL, archive:archiveURL, abyss:abyssURL, paper:origamiURL }
  type Shell = { mapId:string; animate?: (t:number)=>void; key:string; floor:T.Group; entries:T.Object3D[]; clock:{value:number}; dust:ReturnType<typeof motes> }
  let lastShell:Shell|undefined
  let incoming:Shell|undefined
  let activeShell:Shell|undefined
  function release(shell?:Shell){
    if(!shell)return
    shell.floor.add(...shell.entries)
    freeInstance(shell.floor)
  }
  // Vite exposes URLs only. Decode visible portals; the ordinary shell owns disposal.
  const portalFiles=import.meta.glob<string>('../asset-lab/models/gate-G*.glb',
    {eager:true,query:'?url',import:'default'})
  // Intent-only prefetch. Browser HTTP cache, two files at most, no decoder,
  // scene graph or GPU allocations until the neighbouring sector is opened.
  function prefetchZone(coasts:Island[], gates:Portal[]) {
    if (disposed || passage || document.hidden || (navigator as Navigator & {connection?:{saveData:boolean}}).connection?.saveData) return
    const urls = [
      ...coasts.map(i=>overviewModels[i.relief ?? i.landmark ?? i.climate]),
      ...gates.map(g=>portalFiles['../asset-lab/models/gate-'+g+'.glb']),
    ]
    for(const url of new Set(urls.slice(0,2))) {
      if(!url || hints.has(url))continue
      hints.add(url)
      void fetch(url,{cache:'force-cache',priority:'low',signal:prefetch.signal})
        .then(r=>{if(!r.ok)throw new Error();return r.arrayBuffer()})
        .catch(()=>hints.delete(url))
    }
  }
  const hints=new Set<string>()
  const prefetch=new AbortController()
  async function loadPortals(token:number) {
    const visible=items.filter(i=>i.site.gateway && i.site.portal)
    const gates=new Map<string,T.Group>()
    await Promise.all(visible.map(async ({site})=>{
      const url=portalFiles['../asset-lab/models/gate-'+site.portal+'.glb']
      if(!url)return
      try{
        const {scene}=await loader.loadAsync(url)
        scene.traverse(o=>{ if(o instanceof T.Mesh)o.userData.unique=true })
        const frame=scene.getObjectByName('Frame'), core=scene.getObjectByName('Focus')
        if(!(frame instanceof T.Mesh && core instanceof T.Mesh)){
          freeInstance(scene)
          return
        }
        core.material=core.material.clone()
        for(const part of [frame,core]){
          part.material.side=T.DoubleSide
          part.material.roughness=.61
          part.material.metalness=.12
        }
        core.name=site.portal!
        core.material.emissive.set(lit(site.status)?'#46d8ac':'#ffcf8b')
        core.material.emissiveIntensity=lit(site.status)?.29:.084
        if(lit(site.status))frame.material.emissive.set('#123b2d')
        const group=new T.Group()
        group.add(frame,core)
        gates.set(site.id,group)
      }catch{
        console.warn('入口资源不可用，保留原生入口',site.portal)
      }
    }))
    if(disposed || token!==epoch){
      gates.forEach(g=>freeInstance(g))
      return
    }
    return gates
  }
  async function loadGround(token: number) {
    waitingForGround = true
    try {
      const crystals = grove && !bare ? loadCrystals() : undefined
      const coast=district?.island
      if (realm && coast && crystals) {
        const models = await crystals
        if (disposed || token !== epoch) return
        const seed = Array.from(map).reduce((n, c) => Math.imul(n, 31) + c.charCodeAt(0), coast.seed)
        const accent = coast.habitat === 'ember' || coast.habitat === 'autumn' ? '#ff9861'
          : coast.habitat === 'dream' || coast.habitat === 'sakura' ? '#ff9ad8' : '#72e9f9'
        const theme=items[0]?.site.theme
        const key=JSON.stringify([map,realm,theme,seed,accent,coast.climate,
          items.map(({site:s})=>[s.id,s.gateway,s.portal,s.family,s.status,s.order,s.next])])
        if(incoming?.key===key && (!theme || incoming.floor.name===theme)){
          activeShell=incoming
          incoming=undefined
        }else{
          release(incoming)
          incoming=undefined
          const url=theme && themeURLs[theme]
          const model=url ? await loader.loadAsync(url).then(g=>g.scene).catch(()=>{
            console.warn('主题资源未加载，使用原生场景', theme)
            return undefined
          }) : undefined
          if(model && !compiled.has(model))paintTheme(model)
          if(disposed || token!==epoch){
            if(model)freeInstance(model)
            return
          }
          const dust=motes(model?'sanctuary':realm,seed), timer={value:0}, floor=new T.Group()
          floor.add(model ?? innerLandscape(realm,seed,accent,timer),dust)
          floor.name=model && theme ? theme : realm==='region'?'falls':'altar'
          const driftMesh=model?.getObjectByName('Drift')
          const swimmer=model?.getObjectByName('Whale')
          const heart=model?.getObjectByName('Heart')
          const orbit=model?.getObjectByName('Orbit')
          const keeper=model?.getObjectByName('Keeper')
          const bunny=model?.getObjectByName('Bunny')
          const petals=model?.getObjectByName('Petals')
          const bee=model?.getObjectByName('Bee')
          const pollen=model?.getObjectByName('Pollen')
          const swans=model?.getObjectByName('Swans')
          const pearl=model?.getObjectByName('Pearl')
          const sand=model?.getObjectByName('Sand')
          // Bind once per shell. All local poses share the existing scene clock.
          function poseFor(part:T.Object3D|undefined, name:string) {
            if(!(part instanceof T.Mesh))return
            const index=part.morphTargetDictionary?.[name]
            const weights=part.morphTargetInfluences
            if(index!==undefined && weights)return (v:number)=>{ weights[index]=v }
          }
          const blink=poseFor(keeper,'Blink') ?? poseFor(bee,'Blink')
          const tail=poseFor(keeper,'Tail'), flutter=poseFor(bee,'Flutter')
          const leftEar=poseFor(bunny,'EarL'), rightEar=poseFor(bunny,'EarR')
          const nuzzle=poseFor(swans,'Nuzzle')
          const breeze=poseFor(model?.getObjectByName('Silk'),'Breeze')
          const pulse=poseFor(model?.getObjectByName('Enamel'),'Pulse')
          const curl=poseFor(model?.getObjectByName('Steam'),'Curl')
          const leftWheel=model?.getObjectByName('WestWheel'), rightWheel=model?.getObjectByName('EastWheel')
          const snow=model?.getObjectByName('Snow'), blossoms=model?.getObjectByName('Blossoms')
          const book=model?.getObjectByName('Codex'), letters=model?.getObjectByName('Letters')
          const nacre=model?.getObjectByName('PearlDream'), bubbles=model?.getObjectByName('Bubbles')
          const saturn=model?.getObjectByName('Saturn'), planes=model?.getObjectByName('Planes')
          function animate(t:number){
            breeze?.(.5+.48*Math.sin(t*.92))
            if(snow)snow.position.y=.21*Math.cos(t*.77)
            pulse?.(Math.max(0,Math.sin(t*2.8))**4)
            if(leftWheel)leftWheel.rotation.z=t*.28
            if(rightWheel)rightWheel.rotation.z=-t*.44
            curl?.(.5+.46*Math.sin(t*1.34))
            if(blossoms)blossoms.rotation.y=t*.088
            if(book){
              book.position.y=.16*Math.sin(t*1.48)
              book.rotation.z=.052*Math.sin(t*.91)
            }
            if(letters)letters.position.y=.27*Math.sin(t*1.08)
            if(nacre)nacre.position.y=.21*Math.sin(t*1.23)
            if(bubbles){
              bubbles.position.y=.41*Math.sin(t*.86)
              bubbles.rotation.y=.049*Math.cos(t*.68)
            }
            if(saturn)saturn.rotation.z=.071*Math.sin(t*.87)
            if(planes){
              planes.rotation.y=.34*Math.sin(t*.67)
              planes.position.y=.39*Math.cos(t*1.23)
            }
            if(blink){
              const phase=t%7.8
              blink(Math.max(0,1-Math.min(Math.abs(phase-2),Math.abs(phase-5.8),Math.abs(phase-6.1))/.135))
            }
            tail?.(.5+.46*Math.sin(t*1.71))
            flutter?.(.5+.49*Math.sin(t*19))
            leftEar?.(Math.max(0,Math.sin(t*1.44))**12)
            rightEar?.(.63*Math.max(0,Math.sin(t*1.44-.38))**14)
            nuzzle?.(.36+.36*Math.sin(t*1.18))
            if(keeper)keeper.rotation.z=.022*Math.sin(t*1.36)
            if(sand){
              // Counter-clockwise sweep about the hourglass waist.
              const angle=t*.42
              sand.rotation.z=angle
              sand.position.x=2*Math.sin(angle)
              sand.position.y=2*(1-Math.cos(angle))
            }
            if(bunny)bunny.position.y=.063*Math.sin(t*1.96)
            if(petals){
              petals.rotation.y=t*.12
              petals.position.y=.29*Math.sin(t*1.17)
            }
            if(swans)swans.position.y=.094*Math.sin(t*1.56)
            if(pearl)pearl.position.y=.119*Math.sin(t*1.56)
            if(bee){
              bee.position.y=.143*Math.sin(t*2.2)
              bee.position.x=.22*Math.sin(t*.97)
            }
            if(pollen)pollen.rotation.y=t*.09
            if(driftMesh){
              driftMesh.position.y=.19*Math.sin(t*1.26)
              driftMesh.position.x=.36*Math.sin(t*.78)
              driftMesh.rotation.z=.037*Math.sin(t*.96)
            }
            if(swimmer){
              swimmer.position.y=.24*Math.sin(t*.81)
              swimmer.rotation.z=.049*Math.cos(t*.81)
            }
            if(heart)heart.position.y=.145*Math.sin(t*1.64)
            if(orbit){
              orbit.rotation.y=.054*Math.sin(t*.84)
              orbit.position.y=.17*Math.sin(t*1.43)
            }
          }
          const gates=await loadPortals(token)
          if(!gates){ freeInstance(floor);return }
          const entries=items.map(({site})=>site.gateway ? gates.get(site.id) ?? threshold(site.gateway,lit(site.status),timer)
            : riverCrystal(site,site.district!.index,coast.climate,models))
          activeShell={mapId:map,animate,key,floor,entries,clock:timer,dust}
        }
        host.dataset.theme=activeShell.floor.name
        if(sky){
          const tint:Record<string,number>={folio:-32,whale:-8,loop:53,seed:-60,falls:-30,altar:54,dial:108,moon:65,mirror:25,amber:156,aurora:-17,engine:115,tea:72,archive:96,abyss:14,paper:47}
          const atmospheres:Record<string,string[]> = {
            aurora:['#8af1e4','#507cad','#242759'],
            engine:['#ffccac','#b96481','#472953'],
            tea:['#fff6e1','#e8b4d3','#676ca5'],
            archive:['#ffc782','#93567e','#2c1939'],
            abyss:['#57e8fc','#1c7798','#111847'],
            paper:['#f3d6ff','#9674de','#41316e'],
            dial:['#ffd0a2','#d78498','#573966'],
            moon:['#ffddc6','#9d8fce','#393865'],
            amber:['#ffcd81','#c8787c','#593053'],
            mirror:['#bcf4fb','#818cdb','#292d69'],
          }
          const tones=atmospheres[activeShell.floor.name]
          if(tones){
            host.style.background='radial-gradient(ellipse 34% 9% at 51% 88%,#24174755,transparent),radial-gradient(ellipse at 49% 32%,'+tones[0]+','+tones[1]+' 46%,'+tones[2]+' 93%)'
            sky.style.opacity=theme==='dial'||theme==='amber'?'.31':'.38'
          }
          sky.style.filter='hue-rotate('+tint[activeShell.floor.name]+'deg)'
        }
        clock=activeShell.clock
        drift=activeShell.dust
        landscape.add(activeShell.floor)
        for(const [i,item] of items.entries())item.root.add(activeShell.entries[i])
        lights = clearingLight(items,paths,undefined,bursts)
        landscape.add(lights.mesh)
        host.dataset.crystals = items.map(i=>i.root.children[0]?.children[1]?.name).join('/')
        return
      }
      const { scene: model } = await loader.loadAsync(
        district?.island.relief ? surfaceModels[district.island.relief] : variant === 'fjord'
          ? fjordURL
          : variant === 'mesa'
            ? mesaURL
            : grove && !bare
              ? study === 'L02'
                ? paperURL
                : groveURL
              : meadow
                ? meadowURL
                : valleyURL,
      ).catch(error=>{
        if(coast?.composed && !disposed && token===epoch) {
          unavailable(coast.relief ?? coast.climate)
          return null
        }
        throw error
      }) ?? {scene:null}
      const models = await crystals
      if(!model) return
      model.traverse((o) => {
        if (o instanceof T.Mesh) o.userData.unique = true
      })
      if (disposed || token !== epoch) {
        freeInstance(model)
        return
      }
      if (models) {
        const gates=await loadPortals(token)
        if(!gates){freeInstance(model);return}
        // Sample the authored surface once at load, never on animation frames.
        const floor = model.getObjectByName(district?.island.relief ?? variant ?? 'Valley')
        model.updateMatrixWorld(true)
        const probe = new T.Raycaster(undefined, new T.Vector3(0,-1,0), 0, 1.2)
        for (const item of items) {
          const { site, root } = item
          if (floor && site.district) {
            probe.ray.origin.copy(root.position)
            probe.ray.origin.y += .6
            const hit = probe.intersectObject(floor, true).find(h => h.face && h.face.normal.clone().transformDirection(h.object.matrixWorld).y > .75)
            if (hit) item.groundHeight = root.position.y = hit.point.y
          }
          const d = site.district
          const index = d ? d.region !== undefined ? d.index : clearingFor(d.island,d.index).slot
            : [...clearings.keys()].indexOf(site.id)
          root.add(site.gateway ? gates.get(site.id) ?? threshold(site.gateway,lit(site.status),clock) : riverCrystal(site,index,variant ?? 'grove',models))
        }
        if (district && items.length) {
          lights = clearingLight(items,paths,floor,bursts)
          landscape.add(lights.mesh)
        }
        host.dataset.crystals = items.map(i=>i.root.children[0]?.children[1]?.name).join('/')
      }
      if (district && !dressed.has(model)) {
        const steps=dressCoast(model,district.island)
        while(!steps.next().done){ /* direct load without an outgoing scene */ }
      }
      if (meadow && query.get('weather') !== 'off') clock = warmed.get(model) ?? animateMeadow(model)
      landscape.add(model)
      if (district?.island.progress?.some(Boolean)) landscape.add(regrowth(district.island))
      if (study === 'L01' || study === 'L02') {
        showcase = stageLandmark(
          study,
          landscape,
          items.map((i) => i.site),
          gained,
          changed,
          loader,
        )
        clock ??= { value: 0 }
      } else if (district?.island.wonder) {
        const island = district.island
        const main = preparedWonder ?? await mountedWonder(island, clock ?? {value:0}, false, island.ecology?.mastery)
          .catch(() => {
            if(!island.composed) return new T.Group().add(folioTree())
            if(!disposed && token===epoch) unavailable(island.wonder!)
            return new T.Group()
          })
        if (disposed || token !== epoch) {
          freeInstance(main)
          return
        }
        preparedWonder=undefined
        landscape.add(main)
      } else if (!district?.island.relief && grove && !variant && !bare) landscape.add(folioTree())
      if (grove && clock && query.get('weather') !== 'off')
        landscape.add(
          atmosphere(
            variant ?? 'grove',
            clock,
            false,
            study === 'L02',
            district?.island.ecology,
            district ? bursts.get(district.island.id) : undefined,
            district?.island.air ?? district?.island.habitat,
          ),
        )
    } catch {
      if (!disposed && token === epoch) fail('asset')
    } finally {
      if (token === epoch) {
        waitingForGround = false
        changed()
      }
    }
  }
  const poses = new Map<string, CameraPose>()
  function remember(id:string,p:CameraPose){
    if(!id)return
    const key=viewKey(projectId ?? '',id,width<640)
    poses.set(key,p)
    if(!projectId)return
    try{sessionStorage.setItem(key,JSON.stringify([...p.target.toArray(),...p.eye.toArray(),p.zoom]))}catch{/* private tab */}
  }
  function recall(id:string){
    const key=viewKey(projectId ?? '',id,width<640)
    const previous=poses.get(key)
    if(previous)return previous
    if(!projectId)return
    try{
      const a=readView(sessionStorage.getItem(key))
      if(a)return {target:new T.Vector3().fromArray(a),eye:new T.Vector3().fromArray(a,3),zoom:a[6]}
    }catch{/* no storage */}
  }
  // The immediate child along each return route also works for breadcrumb jumps.
  const via = new Map<string,string>()
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  let width = 1,
    height = 1,
    scale = 1,
    epoch = 0,
    map = '',
    disposed = false,
    dirty = true
  let selected: string | null = null
  let items: Item[] = [],
    roads: {
      edge: Atlas3DEdgeInput
      line: Line | ReturnType<typeof seaCurrent>
      follow: () => void
      lit: boolean
      curve: T.QuadraticBezierCurve3
    }[] = []
  // One clock for input and wildlife. Carry the fractional remainder on
  // high-refresh displays; never replay missed frames after a suspended tab.
  const frameMs = 1000 / 60
  let nextWorldFrame = 0
  let ambient = 0
  let raf = 0,
    last = 0,
    locked = false,
    viewChanged = false
  let passage: { original: CameraPose; source: string; direct?:string; inner:boolean; altitude:number; forward: boolean; depart: boolean } | null = null
  let arrival: { target: CameraPose; focus?: string } | null = null
  let blend: HTMLCanvasElement | undefined
  let horizon = 0
  let handoff: (() => void) | undefined
  let flight: { horizon:number; elapsed: number; last: number; duration: number; from: CameraPose; to: CameraPose; end: () => void } | null =
    null
  let previousPoint: PointerEvent | null = null
  const point = new T.Vector3()
  const ray = new T.Raycaster()
  const pose = (): CameraPose => ({
    target: controls.target.clone(),
    eye: camera.position.clone(),
    zoom: camera.zoom,
  })
  function apply(p: CameraPose) {
    controls.target.copy(p.target)
    camera.position.copy(p.eye)
    camera.zoom = p.zoom
    camera.updateProjectionMatrix()
    controls.update()
    dirty = true
  }
  function request() {
    if (!raf && !disposed) raf = requestAnimationFrame(tick)
  }
  function changed() {
    dirty = true
    request()
  }
  function moved() {
    if (!flight) viewChanged = true
    changed()
  }
  function tween(to: CameraPose, duration: number, end = () => {}) {
    if (disposed) return
    if (reduce.matches) {
      flight = null
      controls.enabled = !passage
      apply(to)
      end()
      changed()
      return
    }
    flight = { horizon, elapsed: 0, last: performance.now(), duration, from: pose(), to, end }
    controls.enabled = false
    request()
  }
  function advance(now: number) {
    if (!flight) return
    const { from, to, duration, end } = flight
    flight.elapsed = flightStep(flight.elapsed, now - flight.last, duration, document.hidden || dialogOpen)
    flight.last = now
    const fraction = reduce.matches ? 1 : flight.elapsed / duration
    const route = passage?.inner ? portalProgress(fraction,passage.forward,passage.depart) : undefined
    const v = route?.pose ?? ease(fraction)
    const target = from.target.clone().lerp(to.target, v)
    const a = new T.Spherical().setFromVector3(from.eye.clone().sub(from.target))
    const b = new T.Spherical().setFromVector3(to.eye.clone().sub(to.target))
    const tilt = T.MathUtils.lerp(a.phi,b.phi,v)
    const eye = new T.Vector3().setFromSphericalCoords(
      T.MathUtils.lerp(a.radius,b.radius,v), tilt, bearing(a.theta,b.theta,v)).add(target)
    if(route){
      // A shallow rising arc clears foreground crystals before the final descent.
      const lift=route.arc*(passage?.depart ? .42 : .22)
      target.y+=lift
      eye.y+=lift
    }
    if (passage && outer) horizon = passage.depart ? v : 1-v
    else if (horizon) horizon = flight.horizon * (1-v)
    if (passage?.depart && outer) {
      const coast = items.find(i=>i.site.id===passage?.source)
      if (coast) target.y += v * (coast.root.position.y - passage.altitude)
      eye.y = target.y + Math.cos(tilt) * T.MathUtils.lerp(a.radius,b.radius,v)
    }
    if (passage && !passage.depart && blend && !passage.inner) {
      const fade=ease(Math.min(1,fraction*2.6))
      blend.style.opacity=String(1-fade)

    }
    apply({target, eye, zoom: magnification(from.zoom, to.zoom, route?.dolly ?? v)})
    if (fraction >= 1) {
      flight = null
      controls.enabled = !passage
      end()
    }
  }
  function tick(now: number) {
    raf = 0
    if (disposed) return
    // Closing the last dialog calls changed() and flushes any accumulated updates.
    if (dialogOpen && host.dataset.phase === 'ready') return
    advance(now)
    const liveWorld =
      outer && !reduce.matches && !document.hidden && !dialogOpen && query.get('weather') !== 'off'
    const motion =
      liveWorld ||
      (!reduce.matches &&
        !document.hidden &&
        !outer &&
        items.length <= 12 &&
        (clock ||
          items.some((i) => i.site.terrain && i.root.visible && i.quality === false) ||
          roads.some((r) => r.edge.recommended)))
    const paced = liveWorld || (motion && clock && !dialogOpen)
    if (paced) {
      if (now + 0.5 < nextWorldFrame) {
        request()
        return
      }
      nextWorldFrame = (now - nextWorldFrame >= frameMs ? now : nextWorldFrame) + frameMs
    } else nextWorldFrame = 0
    const delay = 86
    const obscured = dialogOpen
    if (dirty || paced || (motion && !obscured && now - last >= delay - 6)) {
      if (clock) clock.value = motion ? now / 1000 : 0
      if (motion && !outer) {
        for (const item of items)
          if (item.root.visible && item.quality === false) animateScenery(item.root, now / 1000)
        for (const road of roads)
          if (road.line.material instanceof T.LineDashedMaterial && road.edge.recommended)
            road.line.material.dashSize = 0.39 + 0.13 * Math.sin(now / 630)
      }
      if (reduce.matches) {
        for (const burst of bursts.values()) burst.value = 1
        bursts.clear()
      } else if (bursts.size && !dialogOpen && !document.hidden && !flight && host.dataset.phase === 'ready')
        celebrate(now)
      else lastBurstFrame = 0
      if (drift && clock){
        activeShell?.animate?.(clock.value)
        drift.position.y=.16*Math.sin(clock.value*1.65)
        drift.rotation.y=realm==='region'?.012*Math.cos(clock.value):clock.value*.068
      }
      lights?.tick(clock?.value ?? 0)
      wildlife.update(now / 1000, liveWorld && !flight && query.get('wildlife') !== 'off')
      if (outer) {
        if (liveWorld) overviewClock.value = now / 1000
        if (reduce.matches) overviewClock.value = 0
        const time =
          reduce.matches || query.get('float') === 'off' || query.get('weather') === 'off'
            ? null
            : overviewClock.value
        for (const place of floats.values()) place(time)
        if (time === null) delete host.dataset.drift
        else host.dataset.drift = String(floats.size)
        host.dataset.worldTime = overviewClock.value.toFixed(3)
        clouds?.update(overviewClock.value)
      }
      render()
      last = now
      dirty = false
    }
    if ((flight && !document.hidden && !dialogOpen) || paced) request()
    else if (motion && !ambient && !obscured)
      ambient = window.setTimeout(
        () => {
          ambient = 0
          request()
        },
        // A drag can render just before an outstanding idle timer fires.
        // Wait only the remaining interval instead of skipping a whole beat.
        Math.max(0, delay - (performance.now() - last) - 4),
      )
  }
  function immersive() {
    return (
      outer &&
      width >= 800 &&
      width / height >= 1.18 &&
      items.length === 4 &&
      items.every(({site}) => site.island && (site.island.coastSlot ?? 0) < 4)
    )
  }
  function home(overview = false): CameraPose {
    if (outer && !overview && !immersive() && width >= 800 && width / height >= 1.18) {
      const all = home(true)
      all.eye.copy(all.target).add(new T.Vector3(15, 61, 85))
      all.zoom *= items.length <= 3 ? 1.27 : 1.11
      return all
    }
    if (immersive() && !overview) {
      const target = new T.Vector3(0, 0.34, 0.65)
      const zoom = Math.min(width / 31.2, height / 20.8) / scale
      return { target, eye: target.clone().add(new T.Vector3(15, 58, 85)), zoom }
    }
    if (clay) {
      if (realm) {
        const target = new T.Vector3(0,1.14,0)
        const zoom = Math.min(width / (width<640 ? 11 : 17), height / 13.6) / scale
        return {target,eye:target.clone().add(new T.Vector3(9,realm==='region'?61:76,85)),zoom}
      }
      if (district?.region !== undefined) {
        const target = new T.Vector3(...anchorsOf(district.island)[district.region])
        return {
          target,
          eye: target.clone().add(new T.Vector3(15, 77, 85)),
          zoom: Math.min(width / 7.1, height / 9.8) / scale,
        }
      }
      const overhead = view === 'top'
      const reverse = view === 'back'
      const fit = Math.max(
        1,
        Math.min(
          (width - 32) / (district?.island.relief === 'spine' ? 35 : grove ? 30 : 29),
          (height - (width < 640 ? 175 : 155)) /
            (grove ? (overhead ? 23 : 24) : meadow ? (overhead ? 20 : 21) : overhead ? 22 : 23),
        ),
      )
      if (study && view === 'detail') {
        const target = new T.Vector3(0.39, 3.46, -1.48)
        return {
          target,
          eye: target.clone().add(new T.Vector3(15, 35, 93)),
          zoom: Math.min((width - 20) / 8.7, (height - 130) / 7.65) / scale,
        }
      }
      const mid = new T.Vector3(-0.4, 0, overhead ? -0.7 : reverse ? 1 : -1)
      return {
        target: mid,
        eye: mid
          .clone()
          .add(
            overhead
              ? new T.Vector3(0, 112, 0.12)
              : reverse
                ? new T.Vector3(-38, 67, -82)
                : new T.Vector3(15, 77, 85),
          ),
        zoom: fit / scale,
      }
    }
    const bounds = new T.Box3()
    for (const { root, site } of items) {
      const dx = site.terrain ? 5.15 * root.scale.x : 2.4,
        dz = site.terrain ? 6.9 * root.scale.x : 4.25
      const { x, z: depth } = outer
        ? root.position.clone().applyAxisAngle(new T.Vector3(0, 1, 0), -Math.atan2(15, 85))
        : root.position
      const z = outer ? depth - root.position.y * 1.12 : depth
      bounds.expandByPoint(new T.Vector3(x - dx, 0, z - dz))
      bounds.expandByPoint(new T.Vector3(x + dx, 0, z + dz))
    }
    const mid = bounds.getCenter(new T.Vector3())
    const size = bounds.getSize(new T.Vector3())
    const top = width >= 640 ? Math.min(height * 0.25, 95) : 12
    const fit = Math.min(
      (width - 32) / Math.max(7, size.x),
      (height - top - (width < 640 ? 154 : 67)) / Math.max(6, size.z * 0.64 + 3),
    )
    const zoom = (Math.max(1, fit) / scale) * (immersive() ? 0.85 : 1)
    if (outer) mid.applyAxisAngle(new T.Vector3(0, 1, 0), Math.atan2(15, 85))
    mid.z -= (top - (width < 640 ? 145 : 45)) / (2 * 0.64 * zoom * scale)
    return {
      target: mid,
      eye: mid.clone().add(outer ? new T.Vector3(15, 77, 85) : new T.Vector3(0, 72, 86)),
      zoom,
    }
  }
  // Narrow screens use a two-column reading order without changing the saved world.
  function arrange() {
    if (clay) {
      items.forEach(({ root, site, groundHeight }) => {
        if (realm) root.position.set(...perch(site.district!.index,items.length))
        else if (site.district) root.position.copy(landing(site.district, items.length).p)
        else root.position.fromArray(clearings.get(site.id)!)
        if (groundHeight !== undefined) root.position.y = groundHeight
      })
      return
    }
    if (outer) {
      const seed = items.find((item) => item.site.island)?.site.island?.seed ?? 0
      const fixed = items.every(({site}) => site.island?.coastSlot !== undefined)
      items.forEach(({ root, site }, i) => {
        const slot = fixed ? site.island!.coastSlot! : i
        const count = fixed ? 4 : items.length
        root.position.copy(islandPosition(slot, count, width < 640, seed))
        floats.set(root, placeCoast(root, site.id, seed))
        root.scale.setScalar(site.island ? relief(slot % count, count, width < 640) : 1)
      })
      // Bound each silhouette by half the nearest horizontal distance.
      // Only shrink the wide coasts. Authored camera poses and drift stay intact.
      if(items.length>1) for(const item of items){
        const coast=item.site.island
        if(!coast?.composed) continue
        const {x,z}=item.root.position
        let gap=Infinity
        for(const other of items) if(item!==other)
          gap=Math.min(gap,Math.hypot(x-other.root.position.x,z-other.root.position.z))
        const limit=(gap-.24)/(2*overviewScale*radius[coast.relief??coast.climate])
        item.root.scale.setScalar(Math.min(item.root.scale.x,limit))
      }
      if (items.length)
        wildlife.route(
          items.map((item) => item.root),
          width < 640,
        )
      return
    }
    let row = 0,
      offset = 0
    for (const terrain of [true, false]) {
      const batch = items.filter((i) => i.site.terrain === terrain)
      if (!batch.length) continue
      const step = terrain ? 10.8 : 6
      const depth = terrain ? 19 : 10.8
      batch.forEach(({ site, root }, i) => {
        const col = i % 2
        if (width < 640)
          root.position.set(
            (col - (i === batch.length - 1 && !col ? 0 : 0.5)) * step,
            0,
            offset + Math.floor(i / 2) * depth + col * 0.6,
          )
        else root.position.set(site.x, 0, site.z)
      })
      row = Math.ceil(batch.length / 2)
      offset += depth * row
    }
  }
  function adjust() {
    const wasImmersive = immersive()
    const mobile = width < 640

    width = host.clientWidth
    height = host.clientHeight
    if (!width || !height) return
    scale = Math.min(width, height) / 18
    Object.assign(camera, {
      left: -width / 2 / scale,
      right: width / 2 / scale,
      top: height / 2 / scale,
      bottom: -height / 2 / scale,
    })
    camera.updateProjectionMatrix()
    if (canvas.width!==Math.floor(width*renderer.getPixelRatio()) ||
        canvas.height!==Math.floor(height*renderer.getPixelRatio()))renderer.setSize(width,height,false)
    if (items.length && (mobile !== width < 640 || wasImmersive !== immersive())) {
      // Each viewport class retains independent camera bookmarks.
      arrange()
      trails()
      viewChanged = false
    }
    if (items.length && !viewChanged && !flight && !passage) apply(home())
    changed()
  }
  const bridges = new T.Group()
  scene.add(bridges)
  function clean() {
    floats.clear()
    showcase?.dispose()
    showcase = undefined
    delete host.dataset.crystals
    delete host.dataset.landmark
    lights = undefined
    drift = undefined
    if(activeShell){
      activeShell.floor.removeFromParent()
      for(const entry of activeShell.entries)entry.removeFromParent()
      release(lastShell)
      lastShell=activeShell
      activeShell=undefined
    }
    freeInstance(landscape)
    landscape.clear()
    landscape.position.set(0, 0, 0)

    clock = undefined
    waitingForGround = false
    freeInstance(bridges)
    bridges.clear()
    for (const { root } of items) {
      scene.remove(root)
      freeInstance(root)
    }
    for (const { line } of roads) {
      scene.remove(line)
      line.geometry.dispose()
      line.material.dispose()
    }
    items = []
    roads = []
  }
  async function populate(item: Item, far: boolean, detail: Detail) {
    const token = epoch
    item.busy = true
    const { site, root } = item
    let replacing=false
    try {
      const obj = site.island
        ? await overviewIsland(
            site.island,
            overviewClock,
            query.get('weather') !== 'off',
            detail,
            bursts.get(site.island.id),
            loader,
            key=>{
              replacing=true
              if(!disposed && token===epoch) unavailable(key)
            },
          )
        : await lib.compose(site.kit ?? initial, site.terrain ? 'world' : 'crystal', far, {
            status: site.status,
            id: site.family ?? 'K02',
          })
      if (disposed || token !== epoch) {
        freeInstance(obj)
        return
      }
      const old = root.getObjectByName('specimen')
      if (old instanceof T.Group) {
        root.remove(old)
        freeInstance(old)
      }
      obj.name = 'specimen'
      if (!site.terrain) obj.scale.setScalar(0.76)
      else if (!site.island) obj.rotation.y = -0.21
      root.add(obj)
      item.quality = far
      if (site.island) item.detail = detail
    } catch {
      if (token === epoch && !disposed) {
        if(replacing) return
        item.failed = true
        if (site.island && item.detail) {
          host.dataset.lodError = site.id
          return
        }
        host.dataset.assetError = site.id
        fail('asset')
      }
    } finally {
      item.busy = false
      changed()
    }
  }
  function render() {
    // Keep a single framebuffer size throughout pointer down, movement and release.
    // At typical desktop sizes share one backing store across the entire trip.
    // Resizing the WebGL canvas at the cut forces a synchronous GPU flush.
    const budget = 2600000
    const dpr = Math.min(
      Math.max(1.25, devicePixelRatio),
      1.45,
      Math.sqrt(budget / (width * height)),
    )

    const shown = new Set<HTMLButtonElement>()
    const drawn: { x: number; y: number; w: number; h: number }[] = []
    const hud = host.parentElement?.parentElement
      ?.querySelector('.terra-hud .terra-glass')
      ?.getBoundingClientRect()
    const rect = host.getBoundingClientRect()
    projectWorld()
    const related = new Set([selected])
    if (clay && grove)
      for (const { source, target } of paths) {
        if (source === selected) related.add(target)
        if (target === selected) related.add(source)
      }
    let routeCount = 0
    for (const { edge, line, lit, follow } of roads) {
      const focus = edge.source === selected || edge.target === selected
      if (outer) {
        line.visible = selected ? focus : routeCount++ < Math.min(5, items.length)
        if (line.visible) follow()
      }
      if (focus) {
        related.add(edge.source)
        related.add(edge.target)
      }
      line.material.color.set(
        focus
          ? edge.target === selected
            ? '#ffd886'
            : '#72ffdf'
          : outer
            ? lit
              ? '#45ffd7'
              : edge.recommended
                ? '#ffce77'
                : '#5cc5ff'
            : lit
              ? '#6eebbd'
              : edge.recommended
                ? '#ffda87'
                : '#8ebbd4',
      )
      line.material.opacity = focus
        ? 0.99
        : selected
          ? 0.1
          : outer
            ? 0.93
            : lit || edge.recommended
              ? 0.86
              : 0.36
    }
    const active = items
      .slice()
      .sort(
        (a, b) =>
          Number(b.site.id === selected) - Number(a.site.id === selected) ||
          Number(b.site.next) - Number(a.site.next),
      )
    const labelledClearings = new Set<number>()
    let pending = 0
    for (const item of active) {
      const { site, root } = item
      const label = labels.get(site.id)
      const focus = selected === site.id
      const extent =
        (outer
          ? lens.position.distanceTo(controls.target) /
            Math.max(1, -point.copy(root.position).applyMatrix4(lens.matrixWorldInverse).z)
          : 1) *
        scale *
        camera.zoom *
        (site.terrain && !clay ? 8.7 * root.scale.x : district?.region !== undefined || district?.island.clusterSizes ? 1.62 : 3.6)
      point.copy(root.position).project(viewCamera)
      const x = ((1 + point.x) * width) / 2
      const center = ((1 - point.y) * height) / 2
      const visible = x > -extent && x < width + extent && center > -extent && center < height + extent
      root.visible = visible

      if (!visible) continue
      // The atlas always uses the compact baked silhouette. Detailed terrain
      // belongs to loadGround() after entry, never to the end of a drag.
      const detail: Detail = site.island ? 'far' : detailAt(extent, item.detail)
      const far = site.island
        ? true
        : (width < 640 && items.length > 2) || extent < (item.quality ? 416 : 385)
      const needs = site.island ? item.detail !== detail : item.quality !== far
      if (!clay && !item.failed && needs) {
        if (!item.busy && items.filter((it) => it.busy).length < 4) void populate(item, far, detail)
        if (!site.island || item.detail !== detail) pending++
      }
      if (!outer)
        root.scale.setScalar(
          (realm ? (site.gateway && items.length===1 ? 1.46 : 1) : site.gateway ? 1.23 : district?.region !== undefined ? 0.45 : district?.island.clusterSizes ? .52 : 1) * (focus && !site.island ? 1.044 : 1),
        )
      if (clay && grove) {
        const core = root.children[0]?.children[1]
        if (core instanceof T.Mesh) {
          const phase = (clock?.value ?? 0) * 1.37 + root.position.x
          core.position.y = .16 + (focus ? .12 : 0) + (reduce.matches ? 0 : .047*Math.sin(phase))
          core.rotation.y = reduce.matches ? 0 : .105*Math.sin(phase*.73)
          if(site.portal && core.name===site.portal){
            const t=clock?.value ?? 0
            const fast=site.portal==='G03'||site.portal==='G05'
            // One authored shape per entrance. No extra draw or per-frame geometry rebuild.
            const frame=root.children[0].children[0] as T.Mesh
            const pose=frame.morphTargetInfluences ?? core.morphTargetInfluences
            if(pose){
              const speed=site.portal==='G01' ? 6.3 : fast ? 3.2 : site.portal==='G10' ? .89 : 1.64
              const wave=.5+.5*Math.sin(speed*t+root.position.x)
              pose[0]=reduce.matches ? 0 : site.portal==='G01' ? wave**3 : wave
            }
            const swing=site.portal==='G06'
            core.position.y=swing ? 0 : (focus ? .1 : 0)+(reduce.matches ? 0 : .068*Math.sin(phase*(fast ? 1.63 : 1)))
            core.rotation.z=reduce.matches ? 0 : (site.portal==='G07' ? .11 : fast ? .07 : swing ? .08 : .031)*Math.sin(t*1.52)
            if(swing)core.position.x=2.08*Math.sin(core.rotation.z)
            if(site.portal==='G12'||site.portal==='G02'||site.portal==='G10')
              core.rotation.y=reduce.matches?0:t*.41
          }
          const m = core.material
          m.userData.base ??= m.emissiveIntensity
          m.emissiveIntensity = m.userData.base + (focus ? 0.22 : related.has(site.id) ? 0.085 : 0)
        }
      }
      if (!visible || !label || (clay && !marked)) continue
      // A cluster gets one caption at overview zoom. Pointer focus or the
      // recommended stop wins; zooming in restores the individual labels.
      const cluster = site.district?.island.clusterSizes && extent < 96
        ? clearingFor(site.district.island, site.district.index).slot : undefined
      if (cluster !== undefined && labelledClearings.has(cluster)) continue
      const routeWidth = (site.studyStep ? 22 : 0) + (site.parallel ? 34 : 0)
      const w = clay
        ? Math.min(
            width - 12,
            Math.max(
              80,
              site.title.length * 12 + routeWidth +
                (site.gateway ? 98 : site.terrain ? 62 : 28) +
                (site.status === 'complete' ? 18 : 0) +
                (site.next ? site.district ? 52 : 22 : 0) +
                (label.dataset.located ? 19 : 0) + (site.weakCount ? 32 : 0),
            ),
          )
        : Math.min(
            width - 12,
            site.terrain ? 238 : 176,
            Math.max(
              84,
              site.island
                ? site.title.length * 12 + routeWidth +
                    (site.next ? 102 : 58) +
                    (selected && related.has(site.id) && !focus ? 38 : 0)
                : Math.max(extent * 1.08,site.title.length*12+routeWidth+(site.next ? 72 : 28)),
            ),
          )
      const h = focus ? 50 : 34
      const anchorX =
        district?.region !== undefined && items.length > 2 && width < 640
          ? x < width / 2
            ? width * 0.25
            : width * 0.75
          : site.island && width < 640 && items.length > 2
            ? x < width / 2
              ? width * 0.25
              : width * 0.75
            : clay && width < 640 && site.title.length > 7 && (site.district?.index === 3 || !site.district)
              ? x - w * 0.33
              : x
      let left = Math.max(6, Math.min(width - w - 6, anchorX - w / 2))
      const y = realm ? center + extent*.54 :
        district?.region !== undefined
          ? (items.length > 2 ? site.district!.index >= 2 : site.district!.index % 2 === 1)
            ? center - extent * 0.76 - h
            : center + extent * 0.32
          : clay && grove
            ? width < 640 &&
              (site.district
                ? clearingFor(site.district.island,site.district.index).slot === 0
                : site.id === 'traversal-pre')
              ? center - extent * 0.72 - h - 8
              : center + (cluster !== undefined ? extent * .61 : Math.min(34, extent * 0.18))
            : clay
              ? center - h / 2
              : center + extent * (site.island && width >= 800
                  ? (immersive() ? .244 : .294) + .064 * T.MathUtils.smoothstep(center / height, .4, .65)
                  : site.terrain ? .399 : .322)
      let top = Math.max(4, Math.min(height - h - (immersive() ? 25 : 6), y))
      // Reserve both controls even when a foreground coast extends out of frame.
      if (outer && top + h > height - 158) left = Math.max(6, Math.min(left, width - w - 74))
      if (outer && left < 210) top = Math.min(top, height - h - 66)
      const overlaps = (t: number) =>
        drawn.some((r) => left < r.x + r.w + 4 && left + w + 4 > r.x && t < r.y + r.h + 4 && t + h + 4 > r.y)
      if ((site.island || site.district) && overlaps(top)) {
        const other = [center - extent * (clay ? 0.73 : 0.4) - h, top + 39, top - 39].find(
          (t) =>
            t >= 4 &&
            t + h < height - 6 &&
            !overlaps(t) &&
            !(hud && t < hud.bottom - rect.top + 5 && left < hud.right - rect.left + 6),
        )
        if (other !== undefined) top = other
      }
      if (
        !focus &&
        (x < 0 ||
          x > width ||
          center < 0 ||
          center > height ||
          (!site.island && !site.district && top < y - 12) ||
          (hud && top < hud.bottom - rect.top + 5 && left < hud.right - rect.left + 6) ||
          overlaps(top))
      )
        continue
      if (cluster !== undefined) labelledClearings.add(cluster)
      drawn.push({ x: left, y: top, w, h })
      label.style.width = w + 'px'
      label.style.transform = 'translate3d(' + Math.round(left) + 'px,' + Math.round(top) + 'px,0)'
      label.style.pointerEvents = passage ? 'none' : ''
      label.style.opacity = passage ? '0' : selected && !related.has(site.id) ? '.49' : '1'
      label.style.zIndex = focus ? '4' : '1'
      if (label.hidden) label.hidden = false
      shown.add(label)
    }
    for (const button of labels.values()) if (!button.hidden && !shown.has(button)) button.hidden = true
    if (showcase) {
      const level = showcase.frame(
        scale * (arrival?.target.zoom ?? flight?.to.zoom ?? camera.zoom) * 6,
        clock?.value ?? 0,
        reduce.matches,
      )
      host.dataset.landmark = level
      if (level === 'loading') pending++
    }
    // Keep the previous complete frame while the next ground is in transit.
    if (
      !waitingForGround && !(arrival && pending) &&
      !(outer && pending && items.some((it) => it.root.visible && it.quality === undefined && !it.failed))
    ) {
      if (renderer.getPixelRatio() !== dpr) renderer.setPixelRatio(dpr)
      renderer.render(scene, viewCamera)
      // Count presented draws only, never a callback waiting on a GLB.
      host.dataset.frames = String(renderer.info.render.frame)
      if (passage?.depart && handoff && !reduce.matches && !blend) {
        // Copy exactly once, while the drawing buffer is still valid.
        blend = document.createElement('canvas')
        blend.width = canvas.width
        blend.height = canvas.height
        blend.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'
        blend.setAttribute('aria-hidden','true')
        blend.getContext('2d')?.drawImage(canvas,0,0)
        host.appendChild(blend)
        if(passage.inner){
          // Compositor motion spans the React handoff, even on the first cold entry.
          blend.animate([
            {opacity:1,transform:'scale(1)'},
            {opacity:1,transform:passage.forward?'scale(1.055)':'scale(.967)',offset:.16},
            {opacity:0,transform:passage.forward?'scale(1.32)':'scale(.81)'}
          ],{duration:365,easing:'ease-out',fill:'forwards'})
        }
      }
      if (handoff) {
        const done = handoff
        handoff = undefined
        done()
      }
      if (arrival && !pending && !flight) {
        land()
        if (reduce.matches) queueMicrotask(changed)
      }
    }
    // Pause only the infinite pan. CSS transitions must reach the new sky colour.
    if (skyDrift) {
      const pause = !outer || reduce.matches || dialogOpen || document.hidden
      if (pause && skyDrift.playState === 'running') skyDrift.pause()
      else if (!pause && skyDrift.playState === 'paused') skyDrift.play()
    }
    host.dataset.detail = items
      .filter((it) => it.site.island)
      .map((it) => (it.root.visible ? it.detail : 'off'))
      .join('/')
    host.dataset.angles = outer ? items.map((i) => i.root.rotation.y.toFixed(3)).join('/') : ''
    host.dataset.lens = viewCamera===lens ? 'perspective' : 'orthographic'
    host.dataset.renderedMap = map
    host.dataset.landscape = district?.island.relief ?? district?.island.climate ?? (outer ? 'archipelago' : 'legacy')
    host.dataset.phase = pending || passage || flight || waitingForGround ? 'loading' : 'ready'
    host.dataset.orbit = [controls.getAzimuthalAngle(), controls.getPolarAngle()]
      .map((v) => v.toFixed(3))
      .join('/')
    host.dataset.pose = [controls.target.x, controls.target.z, camera.zoom].map((v) => v.toFixed(3)).join('/')
    host.dataset.routes = String(roads.filter((r) => r.line.visible).length)
    host.dataset.triangles = String(renderer.info.render.triangles)
    host.dataset.draws = String(renderer.info.render.calls)
    host.dataset.resources = [
      renderer.info.memory.geometries,
      renderer.info.memory.textures,
      renderer.info.render.triangles,
    ].join('/')
  }
  function zoomed(id: string, amount: number) {
    const target = items.find((i) => i.site.id === id)?.root.position.clone() ?? controls.target.clone()
    const eye = camera.position.clone().sub(controls.target).add(target)
    return { target, eye, zoom: Math.min(controls.maxZoom, camera.zoom * amount) }
  }
  function finishPassage(focus?: string) {
    blend?.remove()
    blend = undefined
    horizon = 0
    handoff = undefined
    passage = arrival = null
    locked = false
    controls.enabled = true
    dropSamples()
    navigating(null)
    if (focus) {
      hover(focus)
      requestAnimationFrame(() => {
        if (!disposed && !passage) labels.get(focus)?.focus({preventScroll:true})
      })
    }
    changed()
  }
  function land() {
    const {target,focus} = arrival!
    arrival = null
    tween(target, passage?.direct ? 470 : passage?.inner ? 590 : 640, () => finishPassage(focus))
  }
  function cancelTravel() {
    if (!passage?.depart) return
    const {original,source} = passage
    const previous = horizon
    flight = null
    finishPassage(source)
    horizon = previous
    tween(original, 340, () => { horizon = 0 })
  }
  function escapeFlight(e: KeyboardEvent) {
    if (locked && flight && !passage && !dialogOpen && e.key==='Enter') {
      e.preventDefault()
      flight.elapsed=flight.duration
      request()
      return
    }
    if (e.key === 'Escape' && !dialogOpen && !e.defaultPrevented) cancelTravel()
  }
  function depart(source: string, title: string, target: CameraPose, urls: string[], done: () => void, direct?:string, destination?:TravelAssets, targetMap?:string) {
    gesture.cancel()
    locked = true
    const inner = direct !== undefined || (source ? !!items.find(i=>i.site.id===source)?.site.gateway : !!realm)
    const trip = passage = {original:pose(), source, direct, inner, altitude:items.find(i=>i.site.id===source)?.root.position.y ?? 0, forward:!!source || !!direct, depart:true}
    remember(map,trip.original)
    if(source)via.set(map,source)
    navigating(title)
    const assets: Promise<unknown>[] = urls.map(prepare)
    const island = items.find(i=>i.site.id===source)?.site.island
    if(destination && targetMap && !bare)assets.push(warmDestination(trip,destination,targetMap))
    else if (island && !bare) assets.push(warmCoast(island,trip,urls[0]))
    else if (source && !bare) assets.push(loadCrystals())
    else if (!source && district && urls.length) assets.push(warmReturn(district.island,trip))
    const approach = new Promise<void>(resolve => tween(target, direct ? 350 : inner ? (source ? 760 : 510) : source ? 740 : 480,resolve))
    Promise.all([...assets,approach]).then(() => {
      if (disposed || passage !== trip) return
      controls.enabled = false
      navigating(null)
      handoff = done
      changed()
    }, () => {
      if (disposed || passage !== trip) return
      cancelTravel()
      if (source) host.dataset.assetError = source
    })
  }
  function gatewayPose(item:Item, base:CameraPose):CameraPose{
    const target=item.root.position.clone()
    const size=item.site.realm && items.length===1 ? 1.46 : item.site.realm ? 1 : 1.23
    target.y+=size*(item.site.gateway==='region'?1.24:1.42)
    const orbit=new T.Spherical().setFromVector3(base.eye.clone().sub(base.target))
    orbit.phi=T.MathUtils.lerp(orbit.phi,1.14,.82)
    const eye=new T.Vector3().setFromSpherical(orbit).add(target)
    const zoom=Math.min(controls.maxZoom,Math.max(base.zoom,Math.min(width,height)/(3.65*size*scale)))
    return {target,eye,zoom}
  }
  function travel(id: string) {
    const item = items.find(i=>i.site.id===id)
    if (locked || passage || !item || dialogOpen) return
    const {site,root} = item
    if (site.terrain) {
      const island = site.island ?? site.district?.island
      const urls: string[] = []
      if (island && !site.gateway) {
        urls.push(island.relief ? surfaceModels[island.relief] : terrainURL(island.climate,island.landmark))
        if (island.landmark) urls.push(studies[island.landmark][width<640 ? 1 : 0])
      }
      if (outer && island) parentModels.set(island.id,items.flatMap(i=>
        i.site.island ? [overviewModels[i.site.island.relief ?? i.site.island.landmark ?? i.site.island.climate]] : []))
      const approach = site.gateway ? gatewayPose(item,pose()) : zoomed(id, 1.65)
      if (outer) {
        // Aim just above the shore, along the user's current meridian.
        const localScale = overviewScale * root.scale.x
        const fit = Math.min((width-32)/(island?.relief==='spine' ? 35 : 30),(height-155)/24)/scale
        approach.zoom = T.MathUtils.clamp(.83*fit/localScale,controls.minZoom,controls.maxZoom)
        const off = approach.eye.clone().sub(approach.target)
        const orbit = new T.Spherical().setFromVector3(off)
        approach.target.y += .65*localScale
        orbit.phi = T.MathUtils.lerp(orbit.phi,.86,.45)
        approach.eye.copy(approach.target).add(off.setFromSpherical(orbit))
      }
      depart(id,site.title,approach,urls,()=>activate(id))
      return
    }
    locked = true
    const original = pose()
    tween(zoomed(id, 1.42), 310, () => {
      apply(original)
      locked = false
      labels.get(id)?.focus({preventScroll:true})
      activate(id)
    })
  }
  function teleport(path:string[], id:string, title:string, arrive:()=>void, assets:TravelAssets) {
    if(disposed || locked || passage || !path.length)return false
    gesture.cancel()
    if(path.at(-1)===map){
      if(!items.some(item=>item.site.id===id))return false
      locked=true
      viewChanged=true
      tween(destinationPose(id),360,()=>{
        locked=false
        hover(id)
        labels.get(id)?.focus({preventScroll:true})
        arrive()
      })
      return true
    }
    // One cut across arbitrary depth. Keep breadcrumbs and return gates, not intermediate scenes.
    const lift=pose()
    lift.zoom=Math.max(controls.minZoom,lift.zoom*.81)
    depart('',title,lift,[],()=>{
      for(let i=1;i<path.length;i++)via.set(path[i-1],'map:'+path[i].split('::zone:')[0])
      arrive()
    },id,assets,path.at(-1))
    return true
  }
  function destinationPose(id:string){
    const base=home()
    const site=items.find(item=>item.site.id===id)
    if(!site)return base
    const center=site.root.position.clone()
    center.y+=realm ? .63 : .35
    base.eye.sub(base.target).add(center)
    base.target.copy(center)
    base.zoom=Math.min(controls.maxZoom,base.zoom*(realm ? 1.12 : 1.32))
    return base
  }
  function ascend(done: () => void) {
    if (passage?.depart) { cancelTravel(); return }
    const interrupted = passage ? arrival?.target ?? flight?.to : undefined
    if (passage) {
      flight = null
      finishPassage()
    }
    if (locked) return
    const layer = district?.island
    const urls = layer && district?.region === undefined ? parentModels.get(layer.id) ?? [] : []
    const target = home()
    target.eye.copy(camera.position).sub(controls.target).add(target.target)
    target.zoom = realm ? camera.zoom*.66 : target.zoom*(district?.region === undefined ? .83 : .62)
    depart('', '上层地图', target, urls, done)
    if (interrupted) remember(map,interrupted)
  }
  let paths: Atlas3DEdgeInput[] = []
  // One batch for the rock spines and plank trails. Never imply a prerequisite
  // across a gap without a corresponding edge, or run a bridge through a third site.
  let ground = ''
  function trails() {
    freeInstance(bridges)
    bridges.clear()
    const deck = new Parts()
    let spans = 0
    for (const { line } of roads) {
      scene.remove(line)
      line.geometry.dispose()
      line.material.dispose()
    }
    roads = []
    if (clay) return
    const byId = new Map(items.map((item) => [item.site.id, item]))
    const routes = outer ? [...paths].sort((a, b) => Number(b.recommended) - Number(a.recommended)) : paths
    for (const edge of routes) {
      const start = byId.get(edge.source),
        end = byId.get(edge.target)
      if (!start || !end) continue
      const a = start.root.position.clone(),
        b = end.root.position.clone()
      const mid = a.clone().lerp(b, 0.5)
      mid.x += 0.71
      mid.y = -0.52
      if (outer) {
        const dx = b.x - a.x,
          dz = b.z - a.z
        mid.set((a.x + b.x) * 0.5 - dz * 0.16, (a.y + b.y) * 0.5 + 0.37, (a.z + b.z) * 0.5 + dx * 0.16)
      }
      const curve = new T.QuadraticBezierCurve3(a, mid, b)
      const length = a.distanceTo(b)
      if (
        !start.site.terrain &&
        !end.site.terrain &&
        length > 3 &&
        length < 12 &&
        spans < 32 &&
        !items.some(
          (other) =>
            other !== start &&
            other !== end &&
            new T.Line3(a, b)
              .closestPointToPoint(other.root.position, true, point)
              .distanceTo(other.root.position) < 2.2,
        )
      ) {
        spans++
        const steps = Math.ceil(length / 0.28)
        for (let k = 0; k < steps; k++) {
          const t = (k + 0.5) / steps
          const v = curve.getPoint(t),
            d = curve.getTangent(t)
          if (v.distanceTo(a) < 1.45 || v.distanceTo(b) < 1.45) continue
          const yaw = Math.atan2(d.x, d.z)
          deck.box([v.x, v.y - 0.085, v.z], [0.68, 0.1, 0.255], k % 2 ? '#c48c58' : '#dfb178', yaw)
          if (k % 2 === 0) {
            const radius = 0.7 + 0.15 * Math.cos(t * 12)
            deck.column([v.x, v.y - 0.26, v.z], radius * 0.85, radius, 0.25, ground, 8)
            deck.rock(
              [v.x, v.y - 0.93, v.z],
              [radius * 0.8, 0.57 + 0.17 * Math.sin(k * 8), radius * 0.78],
              k % 4 ? '#625d78' : '#474e68',
              yaw,
            )
          }
        }
      }
      const lift = new T.Vector2()
      const line = outer
        ? seaCurrent(
            curve,
            lift,
            overviewClock,
            items.map(({ root }) => ({ center: root.position, radius: 4.12 * root.scale.x })),
            width < 640,
            (start.site.island?.ecology?.stage ?? 0) >= 2 ? 1.38 : 1,
          )
        : new T.Line(
            new T.BufferGeometry().setFromPoints(curve.getPoints(40)),
            new T.LineDashedMaterial({ transparent: true, dashSize: 0.36, gapSize: 0.21 }),
          ).computeLineDistances()
      scene.add(line)
      // Only the endpoint heights change. Keep the route mesh on the GPU.
      roads.push({
        follow() {
          lift.set(start.root.position.y - a.y, end.root.position.y - b.y)
        },
        edge,
        line,
        curve,
        lit:
          start.site.status === 'complete' ||
          start.site.status === 'explored' ||
          !!start.site.island?.progress?.some(Boolean),
      })
    }
    if (spans) {
      const mesh = deck.finish()
      mesh.userData.unique = true
      bridges.add(mesh)
    }
  }
  let signature = ''
  function setWorld(id: string, sites: Site[], edges: Atlas3DEdgeInput[], tone: string) {
    const next = JSON.stringify([id, sites, edges, tone])
    if (signature === next) {
      changed()
      return
    }
    gesture.cancel()
    signature = next
    const same = map === id
    const former = map,
      from = pose(),
      fromDistrict = district
    const entering = outer ? items.find((i) => i.site.id === 'map:' + id.split('::zone:')[0] && i.site.island)?.root : undefined
    host.dataset.phase = 'loading'
    const restore = same ? pose() : recall(id)
    if (!same) {
      flight = null
      controls.enabled = true
      locked = false
    }
    gained =
      same &&
      sites.some(
        (s) =>
          s.status === 'complete' && items.some((i) => i.site.id === s.id && i.site.status !== 'complete'),
      )
    if (!same) bursts.clear()
    if (same && !reduce.matches) {
      for (const site of sites) {
        const island = site.island ?? site.district?.island
        if (!island?.ecology) continue
        const old = items.find((i) => i.site.id === site.id)?.site
        if (old?.district && site.district && reward(old.status, site.status)) {
          const key = 'site:' + site.id
          bursts.set(key, { value: 0, fog: !lit(old.status) || bursts.get(key)?.fog })
        }
        const prior = old?.island ?? old?.district?.island
        if (!prior?.ecology || prior.id !== island.id) continue
        if (
          (prior.ecology.stage < 4 && island.ecology.stage === 4) ||
          (prior.ecology.mastery < 1 && island.ecology.mastery === 1)
        ) {
          bursts.set(island.id, { value: 0 })
        }
      }
    }
    map = id
    epoch++
    if (!same) selected = null
    release(incoming)
    incoming=sites[0]?.realm ? lastShell : undefined
    if(incoming)lastShell=undefined
    clean()
    ground = tone
    district = sites[0]?.district
    realm = sites[0]?.realm
    host.style.background=""
    delete host.dataset.theme
    host.dataset.realm = realm ?? (district ? "continent" : "world")
    outer = sites.some((s) => s.island) && sites.every((s) => s.terrain)
    const profile = district?.island
    host.dataset.wonders = (profile ? [profile] : sites.map(s => s.island))
      .map(i => i?.wonder ?? 'original').join('/')
    host.dataset.habitats = (profile ? [profile] : sites.map(s => s.island))
      .map(i => i?.habitat ?? 'original').join('/')
    host.dataset.coasts = (profile ? [profile] : sites.map(s => s.island))
      .map(i => i?.relief ?? i?.landmark ?? i?.climate ?? '').join('/')
    host.dataset.ecology = (profile ? [profile] : sites.map((s) => s.island))
      .map((i) => (i?.ecology ? i.ecology.stage + (i.ecology.mastery === 1 ? '*' : '') : ''))
      .join('/')
    variant = profile ? (profile.climate === 'grove' ? null : profile.climate) : previewVariant
    study = profile ? (profile.landmark ?? null) : previewStudy
    grove = !!profile || previewGrove
    meadow = !!profile || previewMeadow
    marked = profile ? !bare && query.get('markers') !== '0' : previewMarked
    clay =
      !!profile ||
      (clayMode &&
        id === query.get('map') &&
        sites.length === valley.anchors.length &&
        sites.every((site) => !site.terrain && clearings.has(site.id)))
    renderer.toneMapping = (meadow && clay) || outer ? T.NeutralToneMapping : T.AgXToneMapping
    renderer.toneMappingExposure = (meadow && clay) || outer ? 0.87 : 1.31
    controls.minPolarAngle = outer ? 0.25 : clay ? 0.001 : 0.53
    controls.maxPolarAngle = outer ? 1.31 : 1.15
    scene.fog = outer && query.get('weather') !== 'off' ? air : null
    dial.visible = outer && query.get('weather') !== 'off'
    if (clouds) clouds.group.visible = false
    if ((outer || profile) && query.get('weather') !== 'off') {
      const seed = profile?.seed ?? sites.find((s) => s.island)?.island?.seed ?? 0
      if (outer && query.get('clouds') !== 'off') {
        if (!clouds || clouds.seed !== seed) {
          clouds?.dispose()
          clouds = cloudSea(seed)
          scene.add(clouds.group)
        }
        clouds.group.visible = true
      }
      if (!sky || seed !== skySeed) {
        sky?.remove()
        sky = skyRiver(seed)
        skySeed = seed
        host.prepend(sky)
        skyDrift = sky.animate([{ transform: 'translate3d(-2%,1%,0)' }, { transform: 'translate3d(2%,-1%,0)' }], {
          duration: 21000,
          iterations: Infinity,
          direction: 'alternate',
          easing: 'ease-in-out',
        })
      }
    }
    if (sky) {
      if (!outer) {
        sky.style.translate = ''
        sky.style.scale = ''
      }
      sky.style.transition = reduce.matches ? '' : 'opacity 680ms ease, filter 680ms ease, scale 680ms ease'
      sky.hidden = !outer && !profile
      sky.style.opacity = outer ? '1' : realm ? '.66' : '.37'
      sky.style.filter = outer ? 'brightness(.62) saturate(.86)' : realm==='sanctuary' ? 'hue-rotate(54deg)' : realm ? 'hue-rotate(-30deg)' : ''
    }

    if (clay) void loadGround(epoch)
    paths = clay && !grove ? [] : edges
    for (const site of sites) {
      const root = new T.Group()
      root.position.set(site.x, 0, site.z)
      if (outer) root.rotation.y = orientations.get(site.id) ?? 0
      if (!clay && !site.terrain) root.add(shelf(site, tone))
      scene.add(root)
      const item = { site, root }
      items.push(item)
    }
    arrange()
    trails()
    const target = passage?.direct && !same ? destinationPose(passage.direct) : restore ? { ...restore, eye: restore.eye.clone() } : home()
    if (entering && district && !restore) {
      target.eye
        .copy(from.eye)
        .sub(from.target)
        .applyAxisAngle(upAxis, -entering.rotation.y)
        .add(target.target)
    } else if (!restore && (entering || fromDistrict) && district && !realm) {
      target.eye.copy(from.eye).sub(from.target).add(target.target)
    }
    controls.minZoom = Math.min(0.25, home().zoom * 0.6)
    controls.maxZoom = Math.max(7, target.zoom * 1.5)
    if (!same) {
      // Keep the same point under the lens when switching coordinate systems.
      const leaving =
        outer && fromDistrict
          ? items.find((i) => i.site.id === 'map:' + fromDistrict.island.id)?.root
          : undefined
      let initialPose = { ...target, zoom: target.zoom * 0.81 }
      if (entering && district) {
        const ratio = overviewScale * entering.scale.x
        const local = from.target
          .clone()
          .sub(entering.position)
          .applyAxisAngle(upAxis, -entering.rotation.y)
          .divideScalar(ratio)
        initialPose = {
          target: local,
          eye: from.eye.clone().sub(from.target).applyAxisAngle(upAxis, -entering.rotation.y).add(local),
          zoom: from.zoom * ratio,
        }
      } else if (leaving) {
        floats.get(leaving)?.(reduce.matches || query.get('float') === 'off' || query.get('weather') === 'off' ? null : performance.now()/1000)
        const ratio = overviewScale * leaving.scale.x
        const global = from.target
          .clone()
          .multiplyScalar(ratio)
          .applyAxisAngle(upAxis, leaving.rotation.y)
          .add(leaving.position)
        initialPose = {
          target: global,
          eye: from.eye.clone().sub(from.target).applyAxisAngle(upAxis, leaving.rotation.y).add(global),
          zoom: from.zoom / ratio,
        }
      } else if (former && fromDistrict && district && !realm && fromDistrict.region === undefined) initialPose = from
      const backTo=via.get(id) ?? 'map:' + (outer ? fromDistrict?.island.id : former)
      if(passage?.inner && !outer){
        const gate=items.find(i=>i.site.id===backTo && i.site.gateway)
        if(passage.forward){
          const start=target.target.clone()
          start.y+=1.25
          const orbit=new T.Spherical().setFromVector3(target.eye.clone().sub(target.target))
          orbit.phi=Math.min(1.13,orbit.phi+.21)
          initialPose={target:start,eye:new T.Vector3().setFromSpherical(orbit).add(start),zoom:target.zoom*.69}
        }else if(gate)initialPose=gatewayPose(gate,target)
      }
      apply(initialPose)
      if (passage) {
        passage.depart = false
        controls.enabled = false
        locked = true
        horizon = outer && !reduce.matches ? 1 : 0
        arrival = { target, focus: passage.direct ?? (passage.forward ? undefined : backTo) }
      } else tween(target, 400)
    } else if (!flight) apply(target)
    viewChanged = !!restore || !!passage?.direct
    changed()
  }
  function at(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect()
    const pointer = new T.Vector2(
      ((e.clientX - rect.left) / width) * 2 - 1,
      1 - ((e.clientY - rect.top) / height) * 2,
    )
    const hits: T.Intersection[] = []
    for (const { root, site } of items) {
      if (!root.visible) continue
      ray.setFromCamera(pointer, viewCamera)
      if (site.island && ray.ray.distanceSqToPoint(root.position) > (6 * root.scale.x) ** 2) continue
      ray.intersectObject(root, true, hits)
    }
    const hit = hits.find((v) => v.object.visible && !v.object.userData.action)
    if (!hit) return null
    let o = hit.object
    while (o.parent && o.parent !== scene) o = o.parent
    return items.find((i) => i.root === o)?.site.id ?? null
  }
  function hover(id: string | null) {
    if (id !== selected) {
      selected = id
      inspect(id)
      changed()
    }
  }
  function down(e: PointerEvent) {
    previousPoint = e.isPrimary && e.button === 0 ? e : null
  }
  let sampled = -Infinity
  function move(e: PointerEvent) {
    if (gesture.active || passage || flight || e.buttons || e.pointerType === 'touch') return
    if (e.timeStamp - sampled < 26 && Math.abs(e.movementX) + Math.abs(e.movementY) > 4) return
    sampled = e.timeStamp

    const id = at(e)
    canvas.style.cursor = id ? 'pointer' : 'grab'
    hover(id)
  }
  function leave(event: PointerEvent) {
    // The button sits above the canvas. A late pointerleave must not clear
    // the selection that the button has just acquired.
    if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-site]')) return
    hover(null)
  }
  function click(e: PointerEvent) {
    const p = previousPoint
    previousPoint = null
    if (!p || p.pointerId !== e.pointerId || Math.hypot(e.clientX - p.clientX, e.clientY - p.clientY) > 5)
      return
    const id = at(e)
    if (id) travel(id)
  }
  const gesture = worldLook(
    canvas,
    camera,
    controls.target,
    (e) => {
      if (!outer || locked || flight || !controls.enabled || viewCamera !== lens) return undefined
      previousPoint = null
      const id = e.shiftKey ? at(e) : null
      hover(null)
      return items.find((it) => it.site.id === id)?.root ?? null
    },
    (root) => {
      if (root) {
        const item = items.find((it) => it.root === root)
        if (item) orientations.set(item.site.id, root.rotation.y)
      } else controls.update()
      moved()
    },
  )
  // The reader lives inside the workspace, while sheets are portalled to body.
  // Closing the last one must also wake an in-flight camera transition.
  const dialogSelector = '[role="dialog"],[role="alertdialog"]'
  const hasDialog = () => document.querySelector(dialogSelector) !== null
  const touchesDialog = (node: Node) => node instanceof Element &&
    (node.matches(dialogSelector) || node.querySelector(dialogSelector) !== null)
  let dialogOpen = hasDialog()
  const dialogs = new MutationObserver(records => {
    if (!records.some(record =>
      Array.from(record.addedNodes).some(touchesDialog) || Array.from(record.removedNodes).some(touchesDialog)
    )) return
    const open = hasDialog()
    if (open === dialogOpen) return
    dialogOpen = open
    changed()
  })
  dialogs.observe(document.body, { childList: true, subtree: true })
  const observer = new ResizeObserver(adjust)
  observer.observe(host)
  controls.addEventListener('change', changed)
  controls.addEventListener('start', moved)
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointerup', click)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerleave', leave)
  const lost = () => fail('graphics')
  canvas.addEventListener('webglcontextlost', lost)
  window.addEventListener('keydown', escapeFlight)
  document.addEventListener('visibilitychange', changed)
  reduce.addEventListener('change', changed)
  adjust()
  return {
    setWorld,
    hover,
    travel,
    teleport,
    prefetchZone,
    changeZone(commit:()=>void) {
      if (disposed || locked || passage) return
      gesture.cancel()
      remember(map,pose())
      commit()
    },
    ascend,
    cancelTravel,
    zoom(factor: number) {
      if (!locked && !passage) {
        viewChanged = true
        tween(
          { ...pose(), zoom: T.MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom) },
          210,
        )
      }
    },
    overview() {
      if (!locked && !passage) {
        viewChanged = true
        tween(home(true), 440)
      }
    },
    reset() {
      if (!locked && !passage) {
        gesture.cancel()
        if (outer) {
          orientations.clear()
          for (const item of items) item.root.rotation.y = 0
        }
        viewChanged = false
        tween(home(), 380)
      }
    },
    dispose() {
      if(!passage && !flight && !locked && viewChanged)remember(map,pose())
      disposed = true
      prefetch.abort()
      blend?.remove()
      dropSamples()
      window.removeEventListener("keydown", escapeFlight)
      gesture.dispose()
      epoch++
      window.clearTimeout(ambient)
      cancelAnimationFrame(raf)
      dialogs.disconnect()
      observer.disconnect()
      controls.dispose()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerup', click)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('webglcontextlost', lost)
      document.removeEventListener('visibilitychange', changed)
      reduce.removeEventListener('change', changed)
      clean()
      release(lastShell)
      release(incoming)
      lastShell=incoming=undefined
      wildlife.dispose()
      clouds?.dispose()
      dial.geometry.dispose()
      dial.material.dispose()
      lib.dispose()
      renderer.dispose()

      sky?.remove()
      canvas.remove()
    },
  }
}
