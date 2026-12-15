import * as THREE from 'three'
import type { AtlasBiome } from './atlas-biomes'
import { assignMapRecipes, buildModularContinent, KIT_PALETTES, type ContinentRecipe } from './continent-kit'

export type Atlas3DStatus = 'unseen' | 'active' | 'explored' | 'complete'

export interface Atlas3DSiteInput {
  id: string
  title: string
  terrain: boolean
  biome: AtlasBiome
  status: Atlas3DStatus
  next: boolean
  weakCount: number
  percent: number
  countText: string
  guide?: string
  recipe?: Partial<ContinentRecipe>
  x: number
  z: number
}

export interface Atlas3DEdgeInput {
  id: string
  source: string
  target: string
  recommended: boolean
}

export interface ProjectedLabel {
  id: string
  x: number
  y: number
  scale: number
  visible: boolean
  spotlight: 'focus' | 'neighbor' | 'dimmed' | null
}

interface BiomeSkyPalette {
  zenith: number
  midSky: number
  horizon: number
  nadir: number
  sunColor: number
  cloudA: number
  cloudB: number
}

// Teyvat Dawn / Golden-Hour luminous atmospheric palettes per biome
const SKY_PALETTES: Record<AtlasBiome, BiomeSkyPalette> = {
  anemo: {
    zenith: 0x164e78,
    midSky: 0x3b8eb5,
    horizon: 0xf4cfa0,
    nadir: 0x1a4a63,
    sunColor: 0xfff0c8,
    cloudA: 0x2c6f8c,
    cloudB: 0xfbe5c0,
  },
  geo: {
    zenith: 0x234470,
    midSky: 0x5c85ad,
    horizon: 0xf7c582,
    nadir: 0x2a3d59,
    sunColor: 0xffe4a8,
    cloudA: 0x4b6482,
    cloudB: 0xffdfa8,
  },
  electro: {
    zenith: 0x252d6b,
    midSky: 0x585ca6,
    horizon: 0xebb8b2,
    nadir: 0x212754,
    sunColor: 0xffe2d6,
    cloudA: 0x3e4178,
    cloudB: 0xf5d0cc,
  },
  hydro: {
    zenith: 0x12487f,
    midSky: 0x3689c4,
    horizon: 0xecd9b2,
    nadir: 0x143e69,
    sunColor: 0xfff5d6,
    cloudA: 0x246599,
    cloudB: 0xf7ecd2,
  },
  pyro: {
    zenith: 0x2d3566,
    midSky: 0x6e6494,
    horizon: 0xf7b07e,
    nadir: 0x2e294a,
    sunColor: 0xffd7a3,
    cloudA: 0x57486e,
    cloudB: 0xffcfa3,
  },
  astral: {
    zenith: 0x183f73,
    midSky: 0x3d7fb8,
    horizon: 0xf2cca0,
    nadir: 0x1a3860,
    sunColor: 0xffefc9,
    cloudA: 0x2b5d8f,
    cloudB: 0xfbe3be,
  },
}

const TEYVAT_SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const TEYVAT_SKY_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uZenith;
  uniform vec3 uMidSky;
  uniform vec3 uHorizon;
  uniform vec3 uNadir;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  varying vec3 vDir;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
          mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
          mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.54;
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p = p * 2.06 + vec3(0.17, -0.11, 0.23);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);
    vec3 sun = normalize(uSunDir);
    float y = d.y;

    // 1. Painterly 4-zone vertical atmospheric gradient (calibrated for 48-deg aerial camera)
    // Smoothly shifts from luminous ocean-azure nadir -> warm golden-peach horizon -> airy midSky -> cerulean zenith
    vec3 lowerCol = mix(uNadir, mix(uMidSky, uHorizon, 0.58), smoothstep(-0.82, -0.14, y));
    vec3 upperCol = mix(uMidSky, uZenith, smoothstep(0.06, 0.68, y));
    vec3 sky = mix(lowerCol, upperCol, smoothstep(-0.18, 0.18, y));

    // Warm golden-hour horizon bloom band (sits right at the upper horizon when viewing islands)
    float horizonBand = exp(-pow((y + 0.05) * 4.2, 2.0));
    sky = mix(sky, uHorizon, horizonBand * 0.72);

    // 2. Directional sun scattering & golden-hour atmospheric halo
    float sunDot = max(dot(d, sun), 0.0);
    float sunHalo = pow(sunDot, 5.0) * 0.36 + pow(sunDot, 28.0) * 0.42;
    float sunDisk = smoothstep(0.9965, 0.9992, sunDot) * 0.85;
    sky += uSunColor * (sunHalo * (0.45 + horizonBand * 0.75) + sunDisk);

    // 3. High-altitude painted cirrus & distant cloud-bank veil
    vec3 cirrusPos = vec3(d.x * 2.6, d.y * 6.5, d.z * 2.6) + vec3(uTime * 0.008, 0.0, -uTime * 0.005);
    float cirrusN = fbm3(cirrusPos);
    float cirrusMask = smoothstep(0.46, 0.82, cirrusN) * smoothstep(-0.34, -0.02, y) * (1.0 - smoothstep(0.18, 0.62, y));
    vec3 cirrusTint = mix(mix(uMidSky, vec3(0.96, 0.97, 1.0), 0.55), uSunColor, 0.38 + pow(sunDot, 3.0) * 0.45);
    sky = mix(sky, cirrusTint, cirrusMask * 0.46);

    // 4. Lower-hemisphere sunlit cloud-abyss depth (eliminates flat void beneath islands)
    vec3 abyssPos = vec3(d.x * 3.4, d.y * 2.2, d.z * 3.4) + vec3(-uTime * 0.006, 0.0, uTime * 0.005);
    float abyssN = fbm3(abyssPos);
    float abyssMask = smoothstep(-0.10, -0.58, y);
    vec3 abyssHighlight = mix(uMidSky, uHorizon, 0.22 + pow(sunDot, 2.0) * 0.25);
    sky = mix(sky, abyssHighlight, smoothstep(0.42, 0.84, abyssN) * abyssMask * 0.30);

    // 5. Subtle sky-ribbon glow (soft dawn light-veil sweeping across upper sky)
    float ribbon = exp(-abs(d.y * 3.2 - sin(d.x * 2.4 + d.z * 1.8) * 0.28 - 0.16) * 4.5);
    sky += mix(uHorizon, uSunColor, 0.5) * ribbon * smoothstep(0.38, 0.80, cirrusN) * 0.14;

    gl_FragColor = vec4(sky, 1.0);
  }
`

const CLOUD_SEA_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const CLOUD_SEA_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCloudA;
  uniform vec3 uCloudB;
  uniform float uScale;
  uniform float uSpeed;
  uniform float uOpacity;
  uniform float uFadeStart;
  uniform float uFadeEnd;
  varying vec3 vWorldPos;

  float hash2(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash2(i);
    float b = hash2(i + vec2(1.0, 0.0));
    float c = hash2(i + vec2(0.0, 1.0));
    float d = hash2(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = p * 2.04 + vec2(3.1, 7.4);
      a *= 0.48;
    }
    return v;
  }

  float cloudHeight(vec2 p) {
    vec2 warp = vec2(fbm4(p * 0.65 + vec2(1.3, 4.2)), fbm4(p * 0.65 + vec2(6.7, 2.1)));
    return fbm4(p + warp * 0.85);
  }

  void main() {
    vec2 pos = vWorldPos.xz;
    float dist = length(pos);
    float radialFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, dist);
    if (radialFade <= 0.004) discard;

    vec2 flow = pos * uScale + vec2(uTime * uSpeed, -uTime * uSpeed * 0.62);
    float h = cloudHeight(flow);
    // Directional sunlight shading along sun direction (+x, -z) for billowy cumulus volume
    float hSun = cloudHeight(flow + vec2(0.24, -0.32));
    float lit = clamp((h - hSun) * 3.4 + 0.55, 0.0, 1.0);

    float density = smoothstep(0.36, 0.78, h);
    if (density <= 0.005) discard;

    // Painterly Teyvat cloud shading: cool azure-lavender shadow -> warm sunlit champagne-cream crest
    vec3 shadowCol = uCloudA;
    vec3 midCol = mix(uCloudA, uCloudB, 0.55);
    vec3 crestCol = mix(uCloudB, vec3(1.0, 0.97, 0.90), 0.38);
    vec3 col = mix(shadowCol, midCol, smoothstep(0.15, 0.65, h));
    col = mix(col, crestCol, lit * smoothstep(0.42, 0.86, h));

    float alpha = density * uOpacity * radialFade * radialFade;
    gl_FragColor = vec4(col, alpha);
  }
`

function hashSeed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619)
  return h >>> 0
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function createRadialGlowTexture(size = 128, innerAlpha = 0.85, midAlpha = 0.25): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  grad.addColorStop(0, `rgba(255,255,255,${innerAlpha})`)
  grad.addColorStop(0.4, `rgba(215,235,255,${midAlpha})`)
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

function createStarFlareTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const cx = 64, cy = 64
  // Soft central halo
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 48)
  g.addColorStop(0, 'rgba(255,255,255,0.92)')
  g.addColorStop(0.28, 'rgba(205,235,255,0.34)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  // Crisp 4-point cross starlight rays
  ctx.fillStyle = 'rgba(235,248,255,0.75)'
  ctx.beginPath()
  ctx.moveTo(cx, 6); ctx.lineTo(cx + 3.5, cy - 3.5); ctx.lineTo(122, cy)
  ctx.lineTo(cx + 3.5, cy + 3.5); ctx.lineTo(cx, 122); ctx.lineTo(cx - 3.5, cy + 3.5)
  ctx.lineTo(6, cy); ctx.lineTo(cx - 3.5, cy - 3.5); ctx.closePath()
  ctx.fill()
  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

function createSoftBeaconTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const hGrad = ctx.createLinearGradient(0, 0, 64, 0)
  hGrad.addColorStop(0, 'rgba(255,255,255,0)')
  hGrad.addColorStop(0.5, 'rgba(255,255,255,1)')
  hGrad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = hGrad
  ctx.fillRect(0, 0, 64, 256)

  ctx.globalCompositeOperation = 'destination-in'
  const vGrad = ctx.createLinearGradient(0, 0, 0, 256)
  vGrad.addColorStop(0, 'rgba(255,255,255,0)')
  vGrad.addColorStop(0.35, 'rgba(255,255,255,0.2)')
  vGrad.addColorStop(0.84, 'rgba(255,255,255,0.62)')
  vGrad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = vGrad
  ctx.fillRect(0, 0, 64, 256)

  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

function createCrescentMoonTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const cx = size / 2
  const cy = size / 2
  const r = size * 0.24

  // Soft outer atmospheric halo
  const halo = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, size * 0.48)
  halo.addColorStop(0, 'rgba(255, 246, 224, 0.34)')
  halo.addColorStop(0.5, 'rgba(195, 228, 255, 0.12)')
  halo.addColorStop(1, 'rgba(195, 228, 255, 0)')
  ctx.fillStyle = halo
  ctx.fillRect(0, 0, size, size)

  // Crescent body drawn on an offscreen canvas so shadow cutout is razor-clean
  const moonCanvas = document.createElement('canvas')
  moonCanvas.width = size
  moonCanvas.height = size
  const mctx = moonCanvas.getContext('2d')!
  const diskGrad = mctx.createRadialGradient(cx - r * 0.3, cy - r * 0.25, r * 0.1, cx, cy, r)
  diskGrad.addColorStop(0, 'rgba(255, 252, 240, 0.96)')
  diskGrad.addColorStop(0.7, 'rgba(235, 244, 255, 0.85)')
  diskGrad.addColorStop(1, 'rgba(198, 224, 252, 0.72)')
  mctx.fillStyle = diskGrad
  mctx.beginPath()
  mctx.arc(cx, cy, r, 0, Math.PI * 2)
  mctx.fill()

  mctx.globalCompositeOperation = 'destination-out'
  mctx.beginPath()
  mctx.arc(cx + r * 0.44, cy - r * 0.22, r * 0.88, 0, Math.PI * 2)
  mctx.fill()

  ctx.drawImage(moonCanvas, 0, 0)

  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

interface SiteObjectRecord {
  input: Atlas3DSiteInput
  root: THREE.Group
  visualGroup: THREE.Group
  hitMesh: THREE.Mesh
  spinners: { obj: THREE.Object3D; axis: 'x' | 'y' | 'z'; speed: number }[]
  orbiters: { obj: THREE.Object3D; angle: number; radius: number; y: number; speed: number }[]
  fogGroup?: THREE.Group
  beaconSprite?: THREE.Sprite
  phase: number
  labelOffsetY: number
  currentLift: number
  riseDelay: number
}

interface EdgeObjectRecord {
  input: Atlas3DEdgeInput
  curve: THREE.QuadraticBezierCurve3
  tubeMat: THREE.MeshBasicMaterial
  orbs: { mesh: THREE.Sprite; offset: number }[]
  baseOpacity: number
  currentOpacity: number
}

export class Atlas3DEngine {
  private container: HTMLElement
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private glowTex: THREE.CanvasTexture
  private haloTex: THREE.CanvasTexture
  private flareTex: THREE.CanvasTexture
  private cloudTex: THREE.CanvasTexture
  private beaconTex: THREE.CanvasTexture

  private nebulaMat: THREE.ShaderMaterial
  private cloudSeaMat: THREE.ShaderMaterial
  private deepCloudMat: THREE.ShaderMaterial
  private sitesGroup = new THREE.Group()
  private edgesGroup = new THREE.Group()
  private stardustPoints: THREE.Points | null = null
  private deepStars: THREE.Points | null = null
  private goldenMotes: THREE.Points | null = null
  private goldenMoteBaseY: Float32Array | null = null
  private goldenMotePhases: Float32Array | null = null
  private flareStarsMat: THREE.PointsMaterial | null = null
  private shootingStars: {
    line: THREE.Line
    mat: THREE.LineBasicMaterial
    start: THREE.Vector3
    dir: THREE.Vector3
    length: number
    age: number
    duration: number
    cooldown: number
  }[] = []
  private horizonCloudGroup: THREE.Group | null = null
  private armillaryGroup: THREE.Group | null = null
  private armillaryRings: { obj: THREE.Object3D; axis: 'y' | 'z'; speed: number }[] = []
  private constellationGroup: THREE.Group | null = null

  private siteRecords = new Map<string, SiteObjectRecord>()
  private edgeRecords: EdgeObjectRecord[] = []
  private hitMeshes: THREE.Mesh[] = []

  private panTarget = new THREE.Vector3(0, 0, 0)
  private panCurrent = new THREE.Vector3(0, 0, 0)
  private distanceTarget = 22
  private distanceCurrent = 22
  private azimuthTarget = 0
  private azimuthCurrent = 0
  private polarTarget = 0.84
  private polarCurrent = 0.84
  private defaultPan = new THREE.Vector3(0, 0, 0)
  private defaultDistance = 22

  private skyZenithCurrent = new THREE.Color(SKY_PALETTES.astral.zenith)
  private skyZenithTarget = new THREE.Color(SKY_PALETTES.astral.zenith)
  private skyMidCurrent = new THREE.Color(SKY_PALETTES.astral.midSky)
  private skyMidTarget = new THREE.Color(SKY_PALETTES.astral.midSky)
  private skyHorizonCurrent = new THREE.Color(SKY_PALETTES.astral.horizon)
  private skyHorizonTarget = new THREE.Color(SKY_PALETTES.astral.horizon)
  private skyNadirCurrent = new THREE.Color(SKY_PALETTES.astral.nadir)
  private skyNadirTarget = new THREE.Color(SKY_PALETTES.astral.nadir)
  private sunColorCurrent = new THREE.Color(SKY_PALETTES.astral.sunColor)
  private sunColorTarget = new THREE.Color(SKY_PALETTES.astral.sunColor)
  private cloudACurrent = new THREE.Color(SKY_PALETTES.astral.cloudA)
  private cloudATarget = new THREE.Color(SKY_PALETTES.astral.cloudA)
  private cloudBCurrent = new THREE.Color(SKY_PALETTES.astral.cloudB)
  private cloudBTarget = new THREE.Color(SKY_PALETTES.astral.cloudB)

  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2(-99, -99)
  private rayHoverId: string | null = null
  private externalHoverId: string | null = null
  private activeHoverId: string | null = null
  private connectedIds = new Set<string>()
  private connectedEdgeIds = new Set<string>()

  private dragging: 'pan' | 'orbit' | null = null
  private dragStartX = 0
  private dragStartY = 0
  private lastX = 0
  private lastY = 0
  private movedDistance = 0
  private transitioning = false
  private worldEnterTime = 0

  private rafId = 0
  private clock = new THREE.Clock()
  private disposed = false
  private reducedMotion = false
  private resizeObserver: ResizeObserver

  private onSelectSite: (id: string) => void
  private onProjectLabels: (labels: ProjectedLabel[]) => void

  constructor(
    container: HTMLElement,
    onSelectSite: (id: string) => void,
    onProjectLabels: (labels: ProjectedLabel[]) => void,
  ) {
    this.container = container
    this.onSelectSite = onSelectSite
    this.onProjectLabels = onProjectLabels
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    this.scene = new THREE.Scene()

    const width = Math.max(1, container.clientWidth)
    const height = Math.max(1, container.clientHeight)
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.2, 320)

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(width, height)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.04
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    container.appendChild(this.renderer.domElement)

    this.glowTex = createRadialGlowTexture(64, 0.9, 0.3)
    this.haloTex = createRadialGlowTexture(128, 0.42, 0.14)
    this.flareTex = createStarFlareTexture()
    this.cloudTex = createRadialGlowTexture(128, 0.45, 0.14)
    this.beaconTex = createSoftBeaconTexture()

    // Golden-hour Teyvat lighting (warm key sunlight + luminous sky hemisphere + cool azure rim)
    this.scene.add(new THREE.HemisphereLight(0xdceeff, 0x3f5e80, 1.05))
    const keyLight = new THREE.DirectionalLight(0xffecd0, 1.45)
    keyLight.position.set(18, 24, -18)
    this.scene.add(keyLight)
    const rimLight = new THREE.DirectionalLight(0x82c8ff, 0.72)
    rimLight.position.set(-18, 12, 16)
    this.scene.add(rimLight)

    // Layer 1: 360° Teyvat Dawn / Golden-Hour Atmospheric Sky Dome
    this.nebulaMat = new THREE.ShaderMaterial({
      vertexShader: TEYVAT_SKY_VERT,
      fragmentShader: TEYVAT_SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uZenith: { value: this.skyZenithCurrent.clone() },
        uMidSky: { value: this.skyMidCurrent.clone() },
        uHorizon: { value: this.skyHorizonCurrent.clone() },
        uNadir: { value: this.skyNadirCurrent.clone() },
        uSunColor: { value: this.sunColorCurrent.clone() },
        uSunDir: { value: new THREE.Vector3(0.56, 0.14, -0.82).normalize() },
      },
    })
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(180, 48, 32), this.nebulaMat))

    // Layer 4A: Dual-Layer Sunlit Volumetric Teyvat Cloud Sea (Upper Billows + Deep Parallax Deck)
    this.cloudSeaMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_SEA_VERT,
      fragmentShader: CLOUD_SEA_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCloudA: { value: this.cloudACurrent.clone() },
        uCloudB: { value: this.cloudBCurrent.clone() },
        uScale: { value: 0.068 },
        uSpeed: { value: 0.024 },
        uOpacity: { value: 0.62 },
        uFadeStart: { value: 26.0 },
        uFadeEnd: { value: 102.0 },
      },
    })
    const cloudPlane = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), this.cloudSeaMat)
    cloudPlane.rotation.x = -Math.PI / 2
    cloudPlane.position.y = -4.6
    this.scene.add(cloudPlane)

    this.deepCloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_SEA_VERT,
      fragmentShader: CLOUD_SEA_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uCloudA: { value: this.skyNadirCurrent.clone() },
        uCloudB: { value: this.cloudACurrent.clone() },
        uScale: { value: 0.036 },
        uSpeed: { value: -0.011 },
        uOpacity: { value: 0.54 },
        uFadeStart: { value: 36.0 },
        uFadeEnd: { value: 122.0 },
      },
    })
    const deepCloudPlane = new THREE.Mesh(new THREE.PlaneGeometry(280, 280), this.deepCloudMat)
    deepCloudPlane.rotation.x = -Math.PI / 2
    deepCloudPlane.position.y = -9.4
    this.scene.add(deepCloudPlane)

    this.buildCelestialLandmarks()
    this.buildArmillaryAndConstellations()
    this.buildStarsAndDust()
    this.scene.add(this.edgesGroup)
    this.scene.add(this.sitesGroup)

    this.bindEvents()
    this.resizeObserver = new ResizeObserver(() => this.handleResize())
    this.resizeObserver.observe(container)

    this.animate()
  }

  private buildCelestialLandmarks() {
    // Layer 2: Soft Painterly Horizon Cloud-Bank Ring + Opposite-Sky Pale Crescent Moon (zero crude low-poly cones)
    const rng = mulberry32(0x9a3b17)
    const bankGroup = new THREE.Group()
    const cloudCount = 28
    for (let i = 0; i < cloudCount; i++) {
      const a = (i / cloudCount) * Math.PI * 2 + (rng() - 0.5) * 0.14
      const dist = 54 + rng() * 28
      const y = -4.5 + rng() * 7.5
      // Warmer cream-gold near sun (+x, -z), cooler pearlescent blue-white on opposite side
      const sunAlign = Math.max(0, Math.cos(a) * 0.56 - Math.sin(a) * 0.82)
      const col = new THREE.Color(0xc8ddf2).lerp(new THREE.Color(0xffe7c2), 0.35 + sunAlign * 0.65)
      const puff = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.cloudTex,
          color: col,
          transparent: true,
          opacity: 0.24 + rng() * 0.16,
          depthWrite: false,
        }),
      )
      const w = 22 + rng() * 22
      puff.position.set(Math.cos(a) * dist, y, Math.sin(a) * dist)
      puff.scale.set(w, w * (0.34 + rng() * 0.14), 1)
      bankGroup.add(puff)
    }
    this.horizonCloudGroup = bankGroup
    this.scene.add(bankGroup)

    // Opposite-sky pale crescent moon (soft poetic anchor when orbiting 180°)
    const moonTex = createCrescentMoonTexture(256)
    const moon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: moonTex,
        transparent: true,
        opacity: 0.84,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    moon.position.set(54, 24, 78)
    moon.scale.set(18, 18, 1)
    this.scene.add(moon)
  }

  private buildArmillaryAndConstellations() {
    // Layer 3: Grounded Gilded World Compass directly framing the continents (visible in default 48° view!)
    const armillary = new THREE.Group()
    armillary.position.y = -3.45

    // 1. Concentric Champagne-Gold & Ivory-Cyan World Compass Rings (r = 16.5, 24.5, 34.0)
    const compassGroup = new THREE.Group()
    const ringSpecs: { r: number; tube: number; color: number; opacity: number }[] = [
      { r: 16.5, tube: 0.06, color: 0xffe6b0, opacity: 0.34 },
      { r: 17.6, tube: 0.032, color: 0xd8f0ff, opacity: 0.22 },
      { r: 24.8, tube: 0.075, color: 0xffe4a8, opacity: 0.38 },
      { r: 26.1, tube: 0.035, color: 0xfff2d2, opacity: 0.24 },
      { r: 34.2, tube: 0.085, color: 0xffdea0, opacity: 0.30 },
    ]
    for (const rs of ringSpecs) {
      const mesh = new THREE.Mesh(
        new THREE.TorusGeometry(rs.r, rs.tube, 8, 128),
        new THREE.MeshBasicMaterial({
          color: rs.color,
          transparent: true,
          opacity: rs.opacity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      )
      mesh.rotation.x = Math.PI / 2
      compassGroup.add(mesh)
    }

    // 72 crisp radial degree tick marks between r = 24.8 and 26.1 + 8 cardinal compass rose rays
    const tickVerts: number[] = []
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2
      const isCardinal = i % 9 === 0
      const isMajor = i % 3 === 0
      const r0 = isCardinal ? 16.5 : isMajor ? 24.2 : 24.8
      const r1 = isCardinal ? 35.6 : isMajor ? 26.6 : 25.95
      tickVerts.push(Math.cos(a) * r0, 0, Math.sin(a) * r0, Math.cos(a) * r1, 0, Math.sin(a) * r1)
    }
    const tickGeo = new THREE.BufferGeometry()
    tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(tickVerts, 3))
    compassGroup.add(
      new THREE.LineSegments(
        tickGeo,
        new THREE.LineBasicMaterial({
          color: 0xffebc2,
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
    )

    // Ultra-delicate jewelry-grade gilded compass pips (single InstancedMesh)
    const diamondGeo = new THREE.OctahedronGeometry(0.18, 0)
    const diamondMat = new THREE.MeshBasicMaterial({
      color: 0xfff2cf,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const markers = new THREE.InstancedMesh(diamondGeo, diamondMat, 20)
    const dummy = new THREE.Object3D()
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const r = i % 2 === 0 ? 25.45 : 17.05
      dummy.position.set(Math.cos(a) * r, 0.04, Math.sin(a) * r)
      dummy.rotation.set(0, -a, 0)
      dummy.scale.set(i % 2 === 0 ? 2.0 : 1.3, 0.25, 0.55)
      dummy.updateMatrix()
      markers.setMatrixAt(i, dummy.matrix)
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      dummy.position.set(Math.cos(a) * 34.2, 0.03, Math.sin(a) * 34.2)
      dummy.rotation.set(0, -a, 0)
      dummy.scale.set(0.85, 0.9, 0.55)
      dummy.updateMatrix()
      markers.setMatrixAt(8 + i, dummy.matrix)
    }
    markers.instanceMatrix.needsUpdate = true
    compassGroup.add(markers)

    armillary.add(compassGroup)
    this.armillaryRings.push({ obj: compassGroup, axis: 'y', speed: 0.012 })

    // 2. Tilted Outer Meridian Rings framing the mid-far horizon (r = 39 & 46)
    const eclipticHolder = new THREE.Group()
    eclipticHolder.rotation.set(0.32, 0.42, -0.16)
    const eclipticRing = new THREE.Mesh(
      new THREE.TorusGeometry(39, 0.065, 8, 128),
      new THREE.MeshBasicMaterial({
        color: 0xc2e9ff,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    eclipticHolder.add(eclipticRing)
    armillary.add(eclipticHolder)
    this.armillaryRings.push({ obj: eclipticRing, axis: 'z', speed: -0.01 })

    const polarHolder = new THREE.Group()
    polarHolder.rotation.set(0.82, -0.58, 0.24)
    const polarRing = new THREE.Mesh(
      new THREE.TorusGeometry(46, 0.055, 8, 128),
      new THREE.MeshBasicMaterial({
        color: 0xffe0aa,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    polarHolder.add(polarRing)
    armillary.add(polarHolder)
    this.armillaryRings.push({ obj: polarRing, axis: 'z', speed: 0.007 })

    this.armillaryGroup = armillary
    this.scene.add(armillary)

    // 3. Faint Sky Constellation Patterns projected onto upper sky hemisphere (r = 112)
    const constGroup = new THREE.Group()
    type ConstellationDef = {
      az: number
      el: number
      scale: number
      stars: [number, number][]
      links: [number, number][]
    }
    const patterns: ConstellationDef[] = [
      {
        az: -2.4, el: 0.24, scale: 0.11,
        stars: [[0, 1], [0.7, 0.2], [0, -1], [-0.7, 0.2], [0, 0.15]],
        links: [[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [4, 2]],
      },
      {
        az: -0.95, el: 0.2, scale: 0.1,
        stars: [[-0.8, 0.7], [-0.2, 0.2], [0.4, 0.6], [0.7, -0.3], [0.05, -0.8], [-0.55, -0.4]],
        links: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 1]],
      },
      {
        az: 0.28, el: 0.22, scale: 0.105,
        stars: [[-1.1, 0.25], [-0.6, -0.25], [0, -0.45], [0.6, -0.22], [1.1, 0.3], [0, 0.35]],
        links: [[0, 1], [1, 2], [2, 3], [3, 4], [1, 5], [5, 3]],
      },
      {
        az: 1.52, el: 0.26, scale: 0.115,
        stars: [[0, 1.0], [0, 0.1], [0, -0.9], [-1.0, 0.25], [1.0, 0.25], [0.45, -0.45]],
        links: [[0, 1], [1, 2], [3, 1], [1, 4], [1, 5]],
      },
      {
        az: 2.65, el: 0.22, scale: 0.105,
        stars: [[0, 0.95], [0.65, 0.15], [0.25, -0.85], [-0.55, -0.45], [-0.7, 0.35]],
        links: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0], [1, 3]],
      },
      {
        az: -3.05, el: 0.3, scale: 0.095,
        stars: [[0, 0.85], [0.55, 0.25], [0.45, -0.55], [-0.45, -0.55], [-0.55, 0.25]],
        links: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]],
      },
    ]

    const lineCoords: number[] = []
    const starCoords: number[] = []
    const R = 112
    const up = new THREE.Vector3(0, 1, 0)

    for (const p of patterns) {
      const centerDir = new THREE.Vector3(
        Math.cos(p.el) * Math.sin(p.az),
        Math.sin(p.el),
        Math.cos(p.el) * Math.cos(p.az),
      ).normalize()
      const right = new THREE.Vector3().crossVectors(up, centerDir).normalize()
      const localUp = new THREE.Vector3().crossVectors(centerDir, right).normalize()

      const pts = p.stars.map(([u, v]) => {
        const dir = centerDir
          .clone()
          .addScaledVector(right, u * p.scale)
          .addScaledVector(localUp, v * p.scale)
          .normalize()
        return dir.multiplyScalar(R)
      })
      for (const pt of pts) starCoords.push(pt.x, pt.y, pt.z)
      for (const [a, b] of p.links) {
        lineCoords.push(pts[a].x, pts[a].y, pts[a].z, pts[b].x, pts[b].y, pts[b].z)
      }
    }

    const lineGeo = new THREE.BufferGeometry()
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lineCoords, 3))
    constGroup.add(
      new THREE.LineSegments(
        lineGeo,
        new THREE.LineBasicMaterial({
          color: 0xdcf0ff,
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
    )

    const ptGeo = new THREE.BufferGeometry()
    ptGeo.setAttribute('position', new THREE.Float32BufferAttribute(starCoords, 3))
    constGroup.add(
      new THREE.Points(
        ptGeo,
        new THREE.PointsMaterial({
          size: 2.5,
          map: this.flareTex,
          color: 0xfff5d6,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
    )

    this.constellationGroup = constGroup
    this.scene.add(constGroup)
  }

  private buildStarsAndDust() {
    // Layer 5: Layered Twinkling Stars + Drifting Golden Sunlit Motes + Occasional Shooting Stars
    const rng = mulberry32(0x71c33)
    const starCount = 1600
    const starPos = new Float32Array(starCount * 3)
    const starCol = new Float32Array(starCount * 3)
    const palette = [new THREE.Color(0xffffff), new THREE.Color(0xd0ecff), new THREE.Color(0xffefc2), new THREE.Color(0xf5e2ff)]
    for (let i = 0; i < starCount; i++) {
      const theta = rng() * 2 * Math.PI
      const phi = Math.acos(2 * rng() - 1)
      const r = 74 + rng() * 76
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta)
      starPos[i * 3 + 1] = r * Math.cos(phi)
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta)
      const c = palette[Math.floor(rng() * palette.length)]
      const b = 0.28 + rng() * 0.52
      starCol[i * 3] = c.r * b
      starCol[i * 3 + 1] = c.g * b
      starCol[i * 3 + 2] = c.b * b
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3))
    this.deepStars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        size: 0.42,
        map: this.glowTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    this.scene.add(this.deepStars)

    // 48 sparkling 4-point flare stars in the upper twilight dome
    const flareCount = 48
    const flarePos = new Float32Array(flareCount * 3)
    for (let i = 0; i < flareCount; i++) {
      const a = rng() * Math.PI * 2
      const el = 0.08 + rng() * 0.72
      const r = 95 + rng() * 35
      flarePos[i * 3] = Math.cos(el) * Math.cos(a) * r
      flarePos[i * 3 + 1] = Math.sin(el) * r
      flarePos[i * 3 + 2] = Math.cos(el) * Math.sin(a) * r
    }
    const flareGeo = new THREE.BufferGeometry()
    flareGeo.setAttribute('position', new THREE.BufferAttribute(flarePos, 3))
    this.flareStarsMat = new THREE.PointsMaterial({
      size: 2.0,
      map: this.flareTex,
      color: 0xfff5d8,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    this.scene.add(new THREE.Points(flareGeo, this.flareStarsMat))

    // Ambient cool stardust
    const dustCount = 160
    const dustPos = new Float32Array(dustCount * 3)
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (rng() - 0.5) * 52
      dustPos[i * 3 + 1] = -3.4 + rng() * 11
      dustPos[i * 3 + 2] = (rng() - 0.5) * 44
    }
    const dustGeo = new THREE.BufferGeometry()
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3))
    this.stardustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        size: 0.22,
        map: this.glowTex,
        color: 0xd8f0ff,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    this.scene.add(this.stardustPoints)

    // Warm sunlit golden motes (gently rising dandelion-like light particles across the world)
    const moteCount = 120
    const motePos = new Float32Array(moteCount * 3)
    const moteBaseY = new Float32Array(moteCount)
    const motePhases = new Float32Array(moteCount)
    for (let i = 0; i < moteCount; i++) {
      const a = rng() * Math.PI * 2
      const r = 4 + rng() * 34
      const y = -3.2 + rng() * 9.5
      motePos[i * 3] = Math.cos(a) * r
      motePos[i * 3 + 1] = y
      motePos[i * 3 + 2] = Math.sin(a) * r
      moteBaseY[i] = y
      motePhases[i] = rng() * Math.PI * 2
    }
    const moteGeo = new THREE.BufferGeometry()
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3))
    this.goldenMoteBaseY = moteBaseY
    this.goldenMotePhases = motePhases
    this.goldenMotes = new THREE.Points(
      moteGeo,
      new THREE.PointsMaterial({
        size: 0.36,
        map: this.glowTex,
        color: 0xffe8a8,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    this.scene.add(this.goldenMotes)

    // 2 occasional shooting stars streaking across the upper horizon
    for (let i = 0; i < 2; i++) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3))
      const mat = new THREE.LineBasicMaterial({
        color: i === 0 ? 0xfff3cc : 0xd6f0ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
      const line = new THREE.Line(geo, mat)
      this.scene.add(line)
      this.shootingStars.push({
        line,
        mat,
        start: new THREE.Vector3(),
        dir: new THREE.Vector3(1, -0.35, 0).normalize(),
        length: 9,
        age: 0,
        duration: 1.15,
        cooldown: 2.2 + i * 3.8,
      })
    }
  }

  public setWorld(
    biome: AtlasBiome,
    sites: Atlas3DSiteInput[],
    edges: Atlas3DEdgeInput[],
    transition: 'none' | 'dive' | 'ascend',
  ) {
    this.transitioning = false
    const pal = SKY_PALETTES[biome]
    this.skyZenithTarget.setHex(pal.zenith)
    this.skyMidTarget.setHex(pal.midSky)
    this.skyHorizonTarget.setHex(pal.horizon)
    this.skyNadirTarget.setHex(pal.nadir)
    this.sunColorTarget.setHex(pal.sunColor)
    this.cloudATarget.setHex(pal.cloudA)
    this.cloudBTarget.setHex(pal.cloudB)

    this.clearGroup(this.sitesGroup)
    this.clearGroup(this.edgesGroup)
    this.siteRecords.clear()
    this.edgeRecords = []
    this.hitMeshes = []
    this.rayHoverId = null
    this.externalHoverId = null
    this.syncHoverState()

    const continentIndices = sites.filter(s => s.terrain).length
    const uniqueRecipes = continentIndices > 0
      ? assignMapRecipes(hashSeed(sites.map(s => s.id).join('|') + ':' + biome), continentIndices)
      : []
    let continentCursor = 0

    sites.forEach((site, idx) => {
      const autoRecipe = site.terrain ? uniqueRecipes[continentCursor++] : undefined
      const record = site.terrain
        ? this.createModularContinentRecord(site, idx, autoRecipe)
        : this.createConstellationNodeRecord(site, idx)
      this.siteRecords.set(site.id, record)
      this.sitesGroup.add(record.root)
      this.hitMeshes.push(record.hitMesh)
    })

    for (const edge of edges) {
      const src = this.siteRecords.get(edge.source)
      const dst = this.siteRecords.get(edge.target)
      if (!src || !dst) continue
      this.edgeRecords.push(this.createEdgeRecord(edge, src.input, dst.input))
    }

    if (sites.length > 0) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
      for (const s of sites) {
        const pad = s.terrain ? 4.2 : 2.2
        minX = Math.min(minX, s.x - pad)
        maxX = Math.max(maxX, s.x + pad)
        minZ = Math.min(minZ, s.z - pad)
        maxZ = Math.max(maxZ, s.z + pad)
      }
      const cx = (minX + maxX) / 2
      const cz = (minZ + maxZ) / 2
      const spanX = Math.max(10, maxX - minX)
      const spanZ = Math.max(8, maxZ - minZ)
      const span = Math.max(spanX * 0.72, spanZ * 0.96)
      this.defaultPan.set(cx, 0, cz)
      this.defaultDistance = THREE.MathUtils.clamp(span * 1.24, 13.5, 31)

      if (transition !== 'none') {
        this.worldEnterTime = this.clock.elapsedTime
        this.panTarget.copy(this.defaultPan)
        this.panCurrent.copy(this.defaultPan)
        this.distanceTarget = this.defaultDistance
        this.azimuthTarget = 0
        this.polarTarget = 0.84
        this.distanceCurrent = transition === 'dive' ? this.defaultDistance * 1.32 : this.defaultDistance * 0.76
      }
    }
  }

  private createModularContinentRecord(site: Atlas3DSiteInput, index: number, autoRecipe?: ContinentRecipe): SiteObjectRecord {
    const seed = hashSeed(site.id + ':' + site.biome)
    const root = new THREE.Group()
    root.position.set(site.x, 0, site.z)

    const visualGroup = new THREE.Group()
    root.add(visualGroup)

    const mergedRecipe = autoRecipe ? { ...autoRecipe, ...site.recipe } : site.recipe
    const built = buildModularContinent(seed, site.biome, site.status, this.cloudTex, this.glowTex, mergedRecipe)
    visualGroup.add(built.group)

    let beaconSprite: THREE.Sprite | undefined
    if (site.next) {
      beaconSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.beaconTex,
        color: KIT_PALETTES[site.biome].accent,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }))
      beaconSprite.position.set(0, 3.8, 0)
      beaconSprite.scale.set(1.9, 5.2, 1)
      visualGroup.add(beaconSprite)
    }

    let fogGroup: THREE.Group | undefined
    if (site.status === 'unseen') {
      fogGroup = new THREE.Group()
      const rng = mulberry32(seed ^ 0x9999)
      for (let i = 0; i < 4; i++) {
        const angle = (i / 4) * Math.PI * 2 + rng() * 0.4
        const dist = 1.0 + rng() * 1.2
        const puff = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.cloudTex,
          color: 0xa2bddc,
          transparent: true,
          opacity: 0.26,
          depthWrite: false,
        }))
        puff.position.set(Math.cos(angle) * dist, 1.45 + rng() * 0.5, Math.sin(angle) * dist)
        const sc = 2.8 + rng() * 1.0
        puff.scale.set(sc, sc * 0.58, 1)
        fogGroup.add(puff)
      }
      visualGroup.add(fogGroup)
    }

    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(3.6, 3.0, 4.4, 16),
      new THREE.MeshBasicMaterial({ visible: false }),
    )
    hitMesh.position.y = 0.6
    hitMesh.userData.siteId = site.id
    root.add(hitMesh)

    return {
      input: site,
      root,
      visualGroup,
      hitMesh,
      spinners: built.spinners,
      orbiters: built.orbiters,
      fogGroup,
      beaconSprite,
      phase: (seed % 1000) / 100,
      labelOffsetY: -1.45,
      currentLift: 0,
      riseDelay: index * 0.045,
    }
  }

  /**
   * Precision Constellation Astrolabe Node (Honkai: Star Rail / Observatory aesthetic):
   * Warm restrained pearl star-core + ultra-fine horizontal metallic astrolabe rings with cardinal ticks.
   * ZERO overexposure, ZERO vertical clipping!
   */
  private createConstellationNodeRecord(site: Atlas3DSiteInput, index: number): SiteObjectRecord {
    const seed = hashSeed(site.id)
    const root = new THREE.Group()
    root.position.set(site.x, 0, site.z)

    const visualGroup = new THREE.Group()
    root.add(visualGroup)

    const coreColor = site.status === 'complete' ? 0x34d399
      : site.status === 'explored' ? 0x7dd3fc
      : site.status === 'active' ? 0x93c5fd
      : 0x94a8c4
    const metalColor = site.weakCount > 0 ? 0xeab354 : site.status === 'complete' ? 0x6ee7b7 : 0xd6c396

    // 1. Jewel-like dual-layer celestial star-core (inner faceted diamond + outer translucent crystal cage + 4-point star flare)
    const coreDiamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.32, 0),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: coreColor,
        emissiveIntensity: site.status === 'unseen' ? 0.35 : site.status === 'complete' ? 0.85 : 0.65,
        roughness: 0.14,
        metalness: 0.3,
        flatShading: true,
      }),
    )
    coreDiamond.scale.set(0.85, 1.25, 0.85)
    coreDiamond.position.y = 0.65
    visualGroup.add(coreDiamond)

    const crystalShell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.48, 0),
      new THREE.MeshStandardMaterial({
        color: coreColor,
        emissive: coreColor,
        emissiveIntensity: 0.2,
        roughness: 0.15,
        metalness: 0.5,
        transparent: true,
        opacity: 0.34,
        flatShading: true,
      }),
    )
    crystalShell.position.y = 0.65
    visualGroup.add(crystalShell)

    // Delicate 4-point cross starlight flare sprite
    const flare = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.flareTex,
      color: coreColor,
      transparent: true,
      opacity: site.status === 'unseen' ? 0.35 : 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }))
    flare.position.y = 0.65
    flare.scale.set(2.1, 2.1, 1)
    visualGroup.add(flare)

    // 2. Precision metallic astrolabe rings strictly in the horizontal XZ plane (rotate ONLY around Z!)
    const metalMat = new THREE.MeshStandardMaterial({
      color: metalColor,
      emissive: metalColor,
      emissiveIntensity: 0.16,
      roughness: 0.28,
      metalness: 0.85,
    })

    const innerRingGroup = new THREE.Group()
    innerRingGroup.position.y = 0.65
    innerRingGroup.rotation.x = Math.PI / 2
    innerRingGroup.add(new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.022, 8, 56), metalMat))
    // 4 precision cardinal dial ticks
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.02), metalMat)
      tick.position.set(Math.cos(a) * 0.82, Math.sin(a) * 0.82, 0)
      tick.rotation.z = a
      innerRingGroup.add(tick)
    }
    visualGroup.add(innerRingGroup)

    const outerRingGroup = new THREE.Group()
    outerRingGroup.position.y = 0.65
    outerRingGroup.rotation.x = Math.PI / 2
    outerRingGroup.add(new THREE.Mesh(
      new THREE.TorusGeometry(1.22, 0.016, 8, 64),
      new THREE.MeshBasicMaterial({
        color: site.weakCount > 0 ? 0xf59e0b : coreColor,
        transparent: true,
        opacity: site.status === 'unseen' ? 0.3 : 0.62,
      }),
    ))
    // 12 fine astronomical degree ticks around outer ring
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      const dot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.018, 0.015), metalMat)
      dot.position.set(Math.cos(a) * 1.22, Math.sin(a) * 1.22, 0)
      dot.rotation.z = a
      outerRingGroup.add(dot)
    }
    visualGroup.add(outerRingGroup)

    // Soft upward-feathered light-veil for recommended next stop (ZERO flat cut top)
    let beaconSprite: THREE.Sprite | undefined
    if (site.next) {
      beaconSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.beaconTex,
        color: 0x7dd3fc,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }))
      beaconSprite.position.set(0, 2.75, 0)
      beaconSprite.scale.set(1.3, 4.0, 1)
      visualGroup.add(beaconSprite)
    }

    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(1.45, 1.45, 2.4, 16),
      new THREE.MeshBasicMaterial({ visible: false }),
    )
    hitMesh.position.y = 0.7
    hitMesh.userData.siteId = site.id
    root.add(hitMesh)

    return {
      input: site,
      root,
      visualGroup,
      hitMesh,
      // Strictly rotate horizontal rings around their local Z axis + gently spin faceted star core
      spinners: [
        { obj: coreDiamond, axis: 'y', speed: 0.72 },
        { obj: crystalShell, axis: 'y', speed: -0.35 },
        { obj: innerRingGroup, axis: 'z', speed: 0.28 },
        { obj: outerRingGroup, axis: 'z', speed: -0.16 },
      ],
      orbiters: [],
      beaconSprite,
      phase: (seed % 1000) / 100,
      labelOffsetY: -0.45,
      currentLift: 0,
      riseDelay: index * 0.05,
    }
  }

  private createEdgeRecord(edge: Atlas3DEdgeInput, src: Atlas3DSiteInput, dst: Atlas3DSiteInput): EdgeObjectRecord {
    const start = new THREE.Vector3(src.x, src.terrain ? 0.35 : 0.65, src.z)
    const end = new THREE.Vector3(dst.x, dst.terrain ? 0.35 : 0.65, dst.z)
    const dist = start.distanceTo(end)
    const mid = start.clone().lerp(end, 0.5)
    mid.y += src.terrain ? Math.min(3.5, Math.max(1.2, dist * 0.2)) : Math.min(1.6, Math.max(0.45, dist * 0.1))

    const curve = new THREE.QuadraticBezierCurve3(start, mid, end)
    const tubeGeo = new THREE.TubeGeometry(curve, 36, edge.recommended ? 0.036 : 0.022, 6, false)
    const baseOpacity = edge.recommended ? 0.62 : 0.28
    const tubeMat = new THREE.MeshBasicMaterial({
      color: edge.recommended ? 0x93c5fd : 0x7292bf,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    this.edgesGroup.add(new THREE.Mesh(tubeGeo, tubeMat))

    const orbs: { mesh: THREE.Sprite; offset: number }[] = []
    const orbCount = edge.recommended ? 3 : 2
    for (let i = 0; i < orbCount; i++) {
      const orb = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.glowTex,
        color: edge.recommended ? 0xe0f2fe : 0x93c5fd,
        transparent: true,
        opacity: edge.recommended ? 0.85 : 0.6,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }))
      const sz = edge.recommended ? 0.38 : 0.28
      orb.scale.set(sz, sz, 1)
      this.edgesGroup.add(orb)
      orbs.push({ mesh: orb, offset: i / orbCount })
    }

    return { input: edge, curve, tubeMat, orbs, baseOpacity, currentOpacity: baseOpacity }
  }

  public setExternalHover(id: string | null) {
    if (this.externalHoverId === id) return
    this.externalHoverId = id
    this.syncHoverState()
  }

  private syncHoverState() {
    const nextHover = this.externalHoverId ?? this.rayHoverId
    if (nextHover === this.activeHoverId) return
    this.activeHoverId = nextHover
    this.connectedIds.clear()
    this.connectedEdgeIds.clear()
    if (nextHover) {
      for (const edge of this.edgeRecords) {
        if (edge.input.source === nextHover || edge.input.target === nextHover) {
          this.connectedIds.add(edge.input.source)
          this.connectedIds.add(edge.input.target)
          this.connectedEdgeIds.add(edge.input.id)
        }
      }
    }
    this.renderer.domElement.style.cursor = nextHover ? 'pointer' : 'grab'
  }

  public zoomBy(delta: number) {
    this.distanceTarget = THREE.MathUtils.clamp(this.distanceTarget + delta, 8.5, 42)
  }

  public resetView() {
    this.panTarget.copy(this.defaultPan)
    this.distanceTarget = this.defaultDistance
    this.azimuthTarget = 0
    this.polarTarget = 0.84
  }

  public diveToSite(id: string, onDone: () => void) {
    const rec = this.siteRecords.get(id)
    if (!rec || this.reducedMotion) {
      onDone()
      return
    }
    this.transitioning = true
    this.panTarget.set(rec.input.x, 0, rec.input.z)
    this.distanceTarget = Math.max(7.5, this.distanceCurrent * 0.48)
    window.setTimeout(() => {
      if (!this.disposed) {
        this.transitioning = false
        onDone()
      }
    }, 300)
  }

  public ascendTransition(onDone: () => void) {
    if (this.reducedMotion) {
      onDone()
      return
    }
    this.transitioning = true
    this.distanceTarget = Math.min(40, this.distanceCurrent * 1.44)
    window.setTimeout(() => {
      if (!this.disposed) {
        this.transitioning = false
        onDone()
      }
    }, 240)
  }

  public focusSite(id: string, onDone: () => void) {
    const rec = this.siteRecords.get(id)
    if (!rec || this.reducedMotion) {
      onDone()
      return
    }
    this.panTarget.set(rec.input.x, 0, rec.input.z)
    this.distanceTarget = Math.min(this.distanceTarget, 12.5)
    window.setTimeout(() => {
      if (!this.disposed) onDone()
    }, 150)
  }

  private updateRayHover(clientX: number, clientY: number) {
    if (this.dragging || this.transitioning) return
    const rect = this.renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false)
    this.rayHoverId = hits.length > 0 ? (hits[0].object.userData.siteId as string) : null
    this.syncHoverState()
  }

  private bindEvents() {
    const el = this.renderer.domElement

    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 2 || (e.button === 0 && e.shiftKey)) {
        this.dragging = 'orbit'
      } else if (e.button === 0) {
        this.dragging = 'pan'
      } else {
        return
      }
      el.setPointerCapture(e.pointerId)
      this.dragStartX = e.clientX
      this.dragStartY = e.clientY
      this.lastX = e.clientX
      this.lastY = e.clientY
      this.movedDistance = 0
      el.style.cursor = 'grabbing'
    }

    const onPointerMove = (e: PointerEvent) => {
      if (!this.dragging) {
        this.updateRayHover(e.clientX, e.clientY)
        return
      }
      const dx = e.clientX - this.lastX
      const dy = e.clientY - this.lastY
      this.lastX = e.clientX
      this.lastY = e.clientY
      this.movedDistance += Math.hypot(dx, dy)

      if (this.dragging === 'pan') {
        const panScale = this.distanceCurrent * 0.00145
        const cos = Math.cos(this.azimuthCurrent)
        const sin = Math.sin(this.azimuthCurrent)
        this.panTarget.x = THREE.MathUtils.clamp(this.panTarget.x + (-dx * cos - dy * sin) * panScale, -32, 32)
        this.panTarget.z = THREE.MathUtils.clamp(this.panTarget.z + (dx * sin - dy * cos) * panScale, -28, 28)
      } else if (this.dragging === 'orbit') {
        this.azimuthTarget -= dx * 0.006
        this.polarTarget = THREE.MathUtils.clamp(this.polarTarget - dy * 0.005, 0.45, 1.18)
      }
    }

    const onPointerUp = (e: PointerEvent) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      const wasClick = this.dragging === 'pan' && this.movedDistance < 6 && Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY) < 6
      this.dragging = null
      el.style.cursor = this.activeHoverId ? 'pointer' : 'grab'
      if (wasClick) {
        this.updateRayHover(e.clientX, e.clientY)
        if (this.activeHoverId) this.onSelectSite(this.activeHoverId)
      }
    }

    const onPointerLeave = () => {
      if (!this.dragging) {
        this.rayHoverId = null
        this.syncHoverState()
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const factor = Math.sign(e.deltaY) * Math.min(2.8, Math.abs(e.deltaY) * 0.012)
      this.zoomBy(factor)
    }

    const onContextMenu = (e: MouseEvent) => e.preventDefault()

    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', onPointerUp)
    el.addEventListener('pointercancel', onPointerUp)
    el.addEventListener('pointerleave', onPointerLeave)
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('contextmenu', onContextMenu)

    this.unbindEvents = () => {
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', onPointerUp)
      el.removeEventListener('pointercancel', onPointerUp)
      el.removeEventListener('pointerleave', onPointerLeave)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('contextmenu', onContextMenu)
    }
  }

  private unbindEvents: () => void = () => {}

  private handleResize() {
    if (this.disposed) return
    const w = Math.max(1, this.container.clientWidth)
    const h = Math.max(1, this.container.clientHeight)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
  }

  private animate = () => {
    if (this.disposed) return
    this.rafId = requestAnimationFrame(this.animate)

    const dt = Math.min(0.05, this.clock.getDelta())
    const t = this.clock.elapsedTime
    const damp = 1 - Math.exp(-8.5 * dt)

    this.panCurrent.lerp(this.panTarget, damp)
    this.distanceCurrent = THREE.MathUtils.lerp(this.distanceCurrent, this.distanceTarget, damp)
    this.azimuthCurrent = THREE.MathUtils.lerp(this.azimuthCurrent, this.azimuthTarget, damp)
    this.polarCurrent = THREE.MathUtils.lerp(this.polarCurrent, this.polarTarget, damp)

    const sinP = Math.sin(this.polarCurrent)
    const cosP = Math.cos(this.polarCurrent)
    this.camera.position.set(
      this.panCurrent.x + this.distanceCurrent * sinP * Math.sin(this.azimuthCurrent),
      this.panCurrent.y + this.distanceCurrent * cosP,
      this.panCurrent.z + this.distanceCurrent * sinP * Math.cos(this.azimuthCurrent),
    )
    this.camera.lookAt(this.panCurrent)

    const colorDamp = 1 - Math.exp(-3.2 * dt)
    this.skyZenithCurrent.lerp(this.skyZenithTarget, colorDamp)
    this.skyMidCurrent.lerp(this.skyMidTarget, colorDamp)
    this.skyHorizonCurrent.lerp(this.skyHorizonTarget, colorDamp)
    this.skyNadirCurrent.lerp(this.skyNadirTarget, colorDamp)
    this.sunColorCurrent.lerp(this.sunColorTarget, colorDamp)
    this.cloudACurrent.lerp(this.cloudATarget, colorDamp)
    this.cloudBCurrent.lerp(this.cloudBTarget, colorDamp)

    this.nebulaMat.uniforms.uTime.value = this.reducedMotion ? 0 : t
    this.nebulaMat.uniforms.uZenith.value.copy(this.skyZenithCurrent)
    this.nebulaMat.uniforms.uMidSky.value.copy(this.skyMidCurrent)
    this.nebulaMat.uniforms.uHorizon.value.copy(this.skyHorizonCurrent)
    this.nebulaMat.uniforms.uNadir.value.copy(this.skyNadirCurrent)
    this.nebulaMat.uniforms.uSunColor.value.copy(this.sunColorCurrent)

    this.cloudSeaMat.uniforms.uTime.value = this.reducedMotion ? 0 : t
    this.cloudSeaMat.uniforms.uCloudA.value.copy(this.cloudACurrent)
    this.cloudSeaMat.uniforms.uCloudB.value.copy(this.cloudBCurrent)

    this.deepCloudMat.uniforms.uTime.value = this.reducedMotion ? 0 : t
    this.deepCloudMat.uniforms.uCloudA.value.copy(this.skyNadirCurrent)
    this.deepCloudMat.uniforms.uCloudB.value.copy(this.cloudACurrent)

    if (!this.reducedMotion) {
      if (this.horizonCloudGroup) this.horizonCloudGroup.rotation.y = t * 0.004
      for (const r of this.armillaryRings) {
        r.obj.rotation[r.axis] += dt * r.speed
      }
      if (this.constellationGroup) this.constellationGroup.rotation.y = t * 0.0025
      if (this.deepStars) this.deepStars.rotation.y = t * 0.004
      if (this.stardustPoints) this.stardustPoints.rotation.y = -t * 0.011
      if (this.flareStarsMat) {
        this.flareStarsMat.opacity = 0.46 + Math.sin(t * 1.45) * 0.18
      }
      if (this.goldenMotes && this.goldenMoteBaseY && this.goldenMotePhases) {
        const posAttr = this.goldenMotes.geometry.getAttribute('position') as THREE.BufferAttribute
        const arr = posAttr.array as Float32Array
        for (let i = 0; i < this.goldenMoteBaseY.length; i++) {
          const ph = this.goldenMotePhases[i]
          const cycle = ((this.goldenMoteBaseY[i] + 3.2 + t * 0.34 + ph) % 9.8) - 3.2
          arr[i * 3 + 1] = cycle
        }
        posAttr.needsUpdate = true
        this.goldenMotes.rotation.y = t * 0.016
      }
      for (const ss of this.shootingStars) {
        if (ss.cooldown > 0) {
          ss.cooldown -= dt
          ss.mat.opacity = 0
          if (ss.cooldown <= 0) {
            const az = Math.random() * Math.PI * 2
            const r = 58 + Math.random() * 24
            ss.start.set(Math.cos(az) * r, 10 + Math.random() * 14, Math.sin(az) * r)
            ss.dir.set(-Math.sin(az) * 0.85, -0.32 - Math.random() * 0.22, Math.cos(az) * 0.85).normalize()
            ss.age = 0
            ss.duration = 0.95 + Math.random() * 0.45
          }
        } else {
          ss.age += dt
          const p = ss.age / ss.duration
          if (p >= 1) {
            ss.cooldown = 4.5 + Math.random() * 4.5
            ss.mat.opacity = 0
          } else {
            const headDist = p * 34
            const tailDist = Math.max(0, headDist - ss.length)
            const posAttr = ss.line.geometry.getAttribute('position') as THREE.BufferAttribute
            const arr = posAttr.array as Float32Array
            arr[0] = ss.start.x + ss.dir.x * tailDist
            arr[1] = ss.start.y + ss.dir.y * tailDist
            arr[2] = ss.start.z + ss.dir.z * tailDist
            arr[3] = ss.start.x + ss.dir.x * headDist
            arr[4] = ss.start.y + ss.dir.y * headDist
            arr[5] = ss.start.z + ss.dir.z * headDist
            posAttr.needsUpdate = true
            ss.mat.opacity = Math.sin(p * Math.PI) * 0.82
          }
        }
      }
    }

    const width = this.container.clientWidth
    const height = this.container.clientHeight
    const proj = new THREE.Vector3()
    const worldAnchor = new THREE.Vector3()
    const labels: ProjectedLabel[] = []
    const sinceEnter = t - this.worldEnterTime

    for (const rec of this.siteRecords.values()) {
      const isFocus = this.activeHoverId === rec.input.id
      const isNeighbor = this.activeHoverId !== null && this.connectedIds.has(rec.input.id)

      const rawRise = this.reducedMotion ? 1 : THREE.MathUtils.clamp((sinceEnter - rec.riseDelay) / 0.45, 0, 1)
      const riseEase = 1 - Math.pow(1 - rawRise, 3)
      const riseOffsetY = (1 - riseEase) * -2.2
      const riseScale = 0.76 + 0.24 * riseEase
      rec.visualGroup.scale.setScalar(riseScale)

      const targetLift = isFocus ? 0.52 : isNeighbor ? 0.16 : 0
      rec.currentLift = THREE.MathUtils.lerp(rec.currentLift, targetLift, damp)
      const bob = this.reducedMotion ? 0 : Math.sin(t * 0.9 + rec.phase) * (rec.input.terrain ? 0.12 : 0.14)
      rec.visualGroup.position.y = riseOffsetY + rec.currentLift + bob

      if (!this.reducedMotion) {
        for (const s of rec.spinners) s.obj.rotation[s.axis] += dt * s.speed
        for (const o of rec.orbiters) {
          const a = o.angle + t * o.speed
          o.obj.position.set(Math.cos(a) * o.radius, o.y + Math.sin(t * 1.1 + a) * 0.12, Math.sin(a) * o.radius)
        }
        if (rec.fogGroup) rec.fogGroup.rotation.y = t * 0.06 + rec.phase
      }
      if (rec.beaconSprite) {
        rec.beaconSprite.material.opacity = 0.3 + Math.sin(t * 2.0 + rec.phase) * 0.08
      }

      worldAnchor.set(rec.input.x, rec.labelOffsetY + rec.currentLift * 0.4 + riseOffsetY, rec.input.z + (rec.input.terrain ? 2.15 : 1.05))
      const camDist = this.camera.position.distanceTo(worldAnchor)
      const distScale = THREE.MathUtils.clamp(21 / Math.max(10, camDist), 0.78, 1.08)

      proj.copy(worldAnchor).project(this.camera)
      const visible = proj.z < 1 && proj.x > -1.2 && proj.x < 1.2 && proj.y > -1.2 && proj.y < 1.2
      labels.push({
        id: rec.input.id,
        x: (proj.x * 0.5 + 0.5) * width,
        y: (-proj.y * 0.5 + 0.5) * height,
        scale: distScale,
        visible: visible && riseEase > 0.2,
        spotlight: !this.activeHoverId ? null : isFocus ? 'focus' : isNeighbor ? 'neighbor' : 'dimmed',
      })
    }

    for (const edge of this.edgeRecords) {
      const isHot = this.activeHoverId !== null && this.connectedEdgeIds.has(edge.input.id)
      const isDim = this.activeHoverId !== null && !isHot
      const targetOp = isHot ? 0.88 : isDim ? 0.08 : edge.baseOpacity
      edge.currentOpacity = THREE.MathUtils.lerp(edge.currentOpacity, targetOp, damp)
      edge.tubeMat.opacity = edge.currentOpacity
      edge.tubeMat.color.setHex(isHot ? 0xe0f2fe : edge.input.recommended ? 0x93c5fd : 0x7292bf)

      const speed = isHot ? 0.4 : edge.input.recommended ? 0.25 : 0.14
      for (const orb of edge.orbs) {
        const u = (t * speed + orb.offset) % 1
        edge.curve.getPoint(u, orb.mesh.position)
        orb.mesh.visible = !isDim
      }
    }

    this.renderer.render(this.scene, this.camera)
    this.onProjectLabels(labels)
  }

  private clearGroup(group: THREE.Group) {
    while (group.children.length > 0) {
      const obj = group.children[0]
      group.remove(obj)
      obj.traverse(child => {
        if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points) {
          child.geometry?.dispose()
          const mats = Array.isArray(child.material) ? child.material : [child.material]
          for (const m of mats) m?.dispose()
        } else if (child instanceof THREE.Sprite) {
          child.material?.dispose()
        }
      })
    }
  }

  public dispose() {
    this.disposed = true
    cancelAnimationFrame(this.rafId)
    this.unbindEvents()
    this.resizeObserver.disconnect()
    this.clearGroup(this.sitesGroup)
    this.clearGroup(this.edgesGroup)
    this.nebulaMat.dispose()
    this.cloudSeaMat.dispose()
    this.deepStars?.geometry.dispose()
    ;(this.deepStars?.material as THREE.Material | undefined)?.dispose()
    this.stardustPoints?.geometry.dispose()
    ;(this.stardustPoints?.material as THREE.Material | undefined)?.dispose()
    this.glowTex.dispose()
    this.haloTex.dispose()
    this.flareTex.dispose()
    this.cloudTex.dispose()
    this.beaconTex.dispose()
    this.renderer.dispose()
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement)
    }
  }
}
