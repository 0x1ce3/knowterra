import * as THREE from 'three'
import type { AtlasBiome } from './atlas-biomes'

export type BaseStyle = 'tapered_crag' | 'basalt_columns' | 'twin_spire_root' | 'crystal_root' | 'ancient_arch_root' | 'tiered_slate'
export type TerrainStyle = 'rolling_hills' | 'stepped_mesa' | 'mirror_lagoon' | 'twin_peaks' | 'observatory_dais' | 'volcanic_caldera'
export type LandmarkStyle = 'windmill_tower' | 'eastern_pavilion' | 'armillary_sphere' | 'crystal_lighthouse' | 'obelisk_monolith' | 'ancient_archway' | 'observatory_dome'
export type FloraStyle = 'pine_grove' | 'ginkgo_trees' | 'sakura_trees' | 'crystal_clusters' | 'ruin_columns' | 'stone_lanterns'
export type FeatureStyle = 'cliff_waterfall' | 'glowing_pool' | 'golden_veins' | 'ember_fissure' | 'stone_bridges' | 'serene_mist'
export type OrbitStyle = 'brass_astrolabe_ring' | 'floating_islets' | 'twin_star_rings' | 'drifting_clouds' | 'orbiting_lanterns' | 'soft_halo'

export interface ContinentRecipe {
  base: BaseStyle
  terrain: TerrainStyle
  landmark: LandmarkStyle
  flora: FloraStyle
  feature: FeatureStyle
  orbit: OrbitStyle
}

export interface KitPalette {
  coast: number
  mid: number
  peak: number
  cliff: number
  accent: number
  metal: number
  foliage: number
  water: number
}

export const KIT_PALETTES: Record<AtlasBiome, KitPalette> = {
  anemo: {
    coast: 0x3f9686, mid: 0x265e57, peak: 0x91cfc4, cliff: 0x24333d,
    accent: 0x5eead4, metal: 0xdec895, foliage: 0x3ca88c, water: 0x52b2d4,
  },
  geo: {
    coast: 0xc28e48, mid: 0x805529, peak: 0xdec082, cliff: 0x3a2a1e,
    accent: 0xefb856, metal: 0xe6c882, foliage: 0xd99c38, water: 0x4f9ba6,
  },
  electro: {
    coast: 0x735ca8, mid: 0x412e6e, peak: 0xb19ee0, cliff: 0x221a3a,
    accent: 0xbba0fa, metal: 0xd2c2ed, foliage: 0xc286d4, water: 0x6270c4,
  },
  hydro: {
    coast: 0x4089b5, mid: 0x1e507a, peak: 0xa2d2ed, cliff: 0x1c2e45,
    accent: 0x6cc9f2, metal: 0xe3d4ad, foliage: 0x3e9996, water: 0x42aee0,
  },
  pyro: {
    coast: 0xa64e52, mid: 0x612933, peak: 0xd19284, cliff: 0x2c1a21,
    accent: 0xe88651, metal: 0xdcae77, foliage: 0xcf6e4e, water: 0xe0703b,
  },
  astral: {
    coast: 0x728cb3, mid: 0x354969, peak: 0xc4d4e8, cliff: 0x1c273b,
    accent: 0x96c3ed, metal: 0xdec992, foliage: 0x6e98ba, water: 0x5c91c7,
  },
}

export const ALL_BASES: readonly BaseStyle[] = ['tapered_crag', 'basalt_columns', 'twin_spire_root', 'crystal_root', 'ancient_arch_root', 'tiered_slate']
export const ALL_TERRAINS: readonly TerrainStyle[] = ['rolling_hills', 'stepped_mesa', 'mirror_lagoon', 'twin_peaks', 'observatory_dais', 'volcanic_caldera']
export const ALL_LANDMARKS: readonly LandmarkStyle[] = ['windmill_tower', 'eastern_pavilion', 'armillary_sphere', 'crystal_lighthouse', 'obelisk_monolith', 'ancient_archway', 'observatory_dome']
export const ALL_FLORAS: readonly FloraStyle[] = ['pine_grove', 'ginkgo_trees', 'sakura_trees', 'crystal_clusters', 'ruin_columns', 'stone_lanterns']
export const ALL_FEATURES: readonly FeatureStyle[] = ['cliff_waterfall', 'glowing_pool', 'golden_veins', 'ember_fissure', 'stone_bridges', 'serene_mist']
export const ALL_ORBITS: readonly OrbitStyle[] = ['brass_astrolabe_ring', 'floating_islets', 'twin_star_rings', 'drifting_clouds', 'orbiting_lanterns', 'soft_halo']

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

function shuffled<T>(arr: readonly T[], rng: () => number): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Assign non-repeating recipes across all continents visible on the same map */
export function assignMapRecipes(mapSeed: number, count: number): ContinentRecipe[] {
  const rng = mulberry32(mapSeed)
  const bases = shuffled(ALL_BASES, rng)
  const terrains = shuffled(ALL_TERRAINS, rng)
  const landmarks = shuffled(ALL_LANDMARKS, rng)
  const floras = shuffled(ALL_FLORAS, rng)
  const features = shuffled(ALL_FEATURES, rng)
  const orbits = shuffled(ALL_ORBITS, rng)
  return Array.from({ length: count }, (_, i) => ({
    base: bases[i % bases.length],
    terrain: terrains[i % terrains.length],
    landmark: landmarks[i % landmarks.length],
    flora: floras[i % floras.length],
    feature: features[i % features.length],
    orbit: orbits[i % orbits.length],
  }))
}

export function pickContinentRecipe(seed: number, override?: Partial<ContinentRecipe>): ContinentRecipe {
  const rng = mulberry32(seed)
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rng() * arr.length)]
  return {
    base: override?.base ?? pick(ALL_BASES),
    terrain: override?.terrain ?? pick(ALL_TERRAINS),
    landmark: override?.landmark ?? pick(ALL_LANDMARKS),
    flora: override?.flora ?? pick(ALL_FLORAS),
    feature: override?.feature ?? pick(ALL_FEATURES),
    orbit: override?.orbit ?? pick(ALL_ORBITS),
  }
}

export interface BuiltContinent {
  group: THREE.Group
  spinners: { obj: THREE.Object3D; axis: 'x' | 'y' | 'z'; speed: number }[]
  orbiters: { obj: THREE.Object3D; angle: number; radius: number; y: number; speed: number }[]
  recipe: ContinentRecipe
}

export function buildModularContinent(
  seed: number,
  biome: AtlasBiome,
  status: 'unseen' | 'active' | 'explored' | 'complete',
  cloudTex: THREE.Texture,
  glowTex: THREE.Texture,
  override?: Partial<ContinentRecipe>,
): BuiltContinent {
  const recipe = pickContinentRecipe(seed, override)
  const pal = KIT_PALETTES[biome]
  const rng = mulberry32(seed ^ 0x31415)
  const group = new THREE.Group()
  const spinners: BuiltContinent['spinners'] = []
  const orbiters: BuiltContinent['orbiters'] = []

  // Higher-resolution chiseled terrain mesh (48 radial x 8 rings)
  const radialSegs = 48
  const rings = 8
  const baseRadius = 3.3
  const h1 = rng() * Math.PI * 2
  const h2 = rng() * Math.PI * 2
  const h3 = rng() * Math.PI * 2

  const radiusAt = (angle: number) => {
    const crag = 0.032 * Math.sin(angle * 7 + h3) + 0.02 * Math.cos(angle * 11 - h1)
    if (recipe.terrain === 'stepped_mesa') {
      return baseRadius * (1 + 0.09 * Math.cos(angle * 6 + h1) + 0.05 * Math.sin(angle * 2 + h2) + crag)
    }
    if (recipe.terrain === 'twin_peaks') {
      return baseRadius * (1 + 0.13 * Math.cos(angle * 2 + h1) + 0.07 * Math.sin(angle * 3 + h2) + crag)
    }
    return baseRadius * (1 + 0.1 * Math.sin(angle * 2 + h1) + 0.065 * Math.cos(angle * 3 + h2) + 0.035 * Math.sin(angle * 5 + h3) + crag)
  }

  const surfaceYAt = (x: number, z: number): number => {
    const angle = Math.atan2(z, x)
    const maxR = radiusAt(angle)
    const frac = Math.min(1, Math.hypot(x, z) / maxR)
    // Crisp plateau cliff-shoulder: stay flat/sculpted out to 0.93, then drop sharply into rock face (zero dome-brim!)
    const edgeBevel = frac > 0.93 ? Math.max(0.12, 1 - ((frac - 0.93) / 0.07) * 0.88) : 1
    const baseHeight = 0.34 * edgeBevel

    if (recipe.terrain === 'stepped_mesa') {
      const tier = frac < 0.34 ? 1.4 : frac < 0.62 ? 0.94 : frac < 0.86 ? 0.52 : 0.08
      return tier * edgeBevel + 0.04
    }
    if (recipe.terrain === 'observatory_dais') {
      const step = frac < 0.36 ? 1.28 : frac < 0.66 ? 0.8 : 0.4
      return step * edgeBevel + 0.04
    }
    if (recipe.terrain === 'mirror_lagoon') {
      const centerMount = frac < 0.28 ? 0.72 : 0
      const basin = frac >= 0.28 && frac < 0.58 ? 0.24 : 0
      const outerRidge = frac >= 0.58 ? (0.62 + Math.sin(angle * 3 + h2) * 0.12) * edgeBevel : 0
      return Math.max(0.06, centerMount + basin + outerRidge)
    }
    if (recipe.terrain === 'volcanic_caldera') {
      const rim = Math.exp(-Math.pow((frac - 0.48) / 0.2, 2)) * 1.38
      const centralIsland = frac < 0.26 ? 0.82 : 0.32
      return Math.max(0.06, (rim + centralIsland) * edgeBevel)
    }
    if (recipe.terrain === 'twin_peaks') {
      const peaks = Math.pow(Math.abs(Math.cos(angle - h1)), 1.6) * Math.exp(-Math.pow((frac - 0.44) / 0.22, 2)) * 1.48
      const centerPlateau = Math.exp(-Math.pow(frac / 0.3, 2)) * 0.95
      return Math.max(0.06, (baseHeight + peaks + centerPlateau) * edgeBevel)
    }
    const dome = Math.pow(1 - frac, 1.3) * 1.35
    const hills = (Math.sin(angle * 2 + h2) * 0.16 + Math.cos(angle * 3 - h1) * 0.1) * (1 - frac * 0.5)
    return Math.max(0.06, (baseHeight + dome + hills) * edgeBevel)
  }

  const cCoast = new THREE.Color(pal.coast)
  const cMid = new THREE.Color(pal.mid)
  const cPeak = new THREE.Color(pal.peak)
  const cCliff = new THREE.Color(pal.cliff)
  const cFogged = new THREE.Color(0x2c3b52)

  if (status === 'unseen') {
    cCoast.lerp(cFogged, 0.48)
    cMid.lerp(cFogged, 0.52)
    cPeak.lerp(cFogged, 0.45)
  } else if (status === 'complete') {
    cCoast.lerp(new THREE.Color(0x34d399), 0.22)
  }

  // --- SLOT 2: HIGH-DETAIL TERRAIN DECK ---
  const topPos: number[] = []
  const topCol: number[] = []
  const topIdx: number[] = []
  const rimPts: THREE.Vector3[] = []
  const tmp = new THREE.Color()

  const centerY = surfaceYAt(0, 0)
  topPos.push(0, centerY, 0)
  topCol.push(cPeak.r, cPeak.g, cPeak.b)

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings
    for (let s = 0; s < radialSegs; s++) {
      const angle = (s / radialSegs) * Math.PI * 2
      const rad = radiusAt(angle) * frac
      const x = Math.cos(angle) * rad
      const z = Math.sin(angle) * rad
      const micro = r < rings ? Math.sin(angle * 7 + r * 2.1) * 0.025 : 0
      const y = r === rings ? 0.0 : surfaceYAt(x, z) + micro
      topPos.push(x, y, z)
      if (r === rings) rimPts.push(new THREE.Vector3(x, 0.03, z))

      if (recipe.terrain === 'mirror_lagoon' && frac >= 0.28 && frac < 0.58) {
        tmp.setHex(pal.water)
      } else if (recipe.terrain === 'volcanic_caldera' && frac >= 0.24 && frac < 0.42) {
        tmp.setHex(0xc8572a)
      } else if (frac > 0.84) {
        tmp.copy(cMid).lerp(cCliff, ((frac - 0.84) / 0.16) * 0.55)
      } else if (y > 0.94) {
        tmp.copy(cMid).lerp(cPeak, Math.min(1, (y - 0.94) / 0.68))
      } else {
        tmp.copy(cMid).lerp(cCoast, Math.min(1, frac * 0.65))
      }
      topCol.push(tmp.r, tmp.g, tmp.b)
    }
  }

  for (let s = 0; s < radialSegs; s++) {
    const next = (s + 1) % radialSegs
    topIdx.push(0, 1 + next, 1 + s)
  }
  for (let r = 1; r < rings; r++) {
    const row = 1 + (r - 1) * radialSegs
    const nextRow = 1 + r * radialSegs
    for (let s = 0; s < radialSegs; s++) {
      const next = (s + 1) % radialSegs
      topIdx.push(row + s, row + next, nextRow + next, row + s, nextRow + next, nextRow + s)
    }
  }

  const topGeo = new THREE.BufferGeometry()
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3))
  topGeo.setAttribute('color', new THREE.Float32BufferAttribute(topCol, 3))
  topGeo.setIndex(topIdx)
  topGeo.computeVertexNormals()
  group.add(new THREE.Mesh(
    topGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.08, flatShading: true }),
  ))

  // --- SLOT 1: SCULPTED FLOATING CLIFF UNDERSIDE ---
  const cliffPos: number[] = []
  const cliffCol: number[] = []
  const cliffIdx: number[] = []
  const cCliffTop = cCliff.clone().lerp(cMid, 0.26)
  const cCliffBot = cCliff.clone().multiplyScalar(0.52)
  const cliffRings = 5
  const depthScale = recipe.base === 'tiered_slate' ? -2.35 : recipe.base === 'twin_spire_root' ? -3.35 : -2.95

  for (let r = 0; r < cliffRings; r++) {
    const frac = r / cliffRings
    const radScale = r === 0 ? 1.0
      : recipe.base === 'tiered_slate' ? (1 - frac * 0.76)
      : (1 - Math.pow(frac, 1.15) * 0.85)
    const yBase = r === 0 ? 0.0 : depthScale * Math.pow(frac, 0.9)
    for (let s = 0; s < radialSegs; s++) {
      const angle = (s / radialSegs) * Math.PI * 2
      const crag = r === 0 ? 1 : 0.9 + Math.sin(angle * 5 + r * 1.7) * 0.08 + (rng() - 0.5) * 0.1
      const rad = radiusAt(angle) * radScale * crag
      const yStep = r === 0 ? 0 : (rng() - 0.5) * 0.18
      cliffPos.push(Math.cos(angle) * rad, yBase + yStep, Math.sin(angle) * rad)
      tmp.copy(cCliffTop).lerp(cCliffBot, frac)
      cliffCol.push(tmp.r, tmp.g, tmp.b)
    }
  }
  const tipIdx = cliffRings * radialSegs
  cliffPos.push(0, depthScale * 1.08, 0)
  cliffCol.push(cCliffBot.r, cCliffBot.g, cCliffBot.b)

  for (let r = 0; r < cliffRings - 1; r++) {
    const row = r * radialSegs
    const nextRow = (r + 1) * radialSegs
    for (let s = 0; s < radialSegs; s++) {
      const next = (s + 1) % radialSegs
      cliffIdx.push(row + s, nextRow + s, nextRow + next, row + s, nextRow + next, row + next)
    }
  }
  const lastRow = (cliffRings - 1) * radialSegs
  for (let s = 0; s < radialSegs; s++) {
    const next = (s + 1) % radialSegs
    cliffIdx.push(lastRow + s, tipIdx, lastRow + next)
  }
  const cliffGeo = new THREE.BufferGeometry()
  cliffGeo.setAttribute('position', new THREE.Float32BufferAttribute(cliffPos, 3))
  cliffGeo.setAttribute('color', new THREE.Float32BufferAttribute(cliffCol, 3))
  cliffGeo.setIndex(cliffIdx)
  cliffGeo.computeVertexNormals()
  group.add(new THREE.Mesh(
    cliffGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.08, flatShading: true }),
  ))

  const rockMat = new THREE.MeshStandardMaterial({ color: pal.cliff, roughness: 0.84, metalness: 0.1, flatShading: true })
  const metalMat = new THREE.MeshStandardMaterial({ color: pal.metal, roughness: 0.28, metalness: 0.82 })
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xd2cbc0, roughness: 0.65, metalness: 0.08, flatShading: true })
  const darkStoneMat = new THREE.MeshStandardMaterial({ color: 0x7c766e, roughness: 0.78, metalness: 0.12, flatShading: true })
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4c35, roughness: 0.82, flatShading: true })
  const accentMat = new THREE.MeshStandardMaterial({
    color: pal.accent, emissive: pal.accent,
    emissiveIntensity: status === 'unseen' ? 0.18 : 0.45,
    roughness: 0.22, metalness: 0.28, flatShading: true,
  })

  if (recipe.base === 'basalt_columns') {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2
      const r = baseRadius * (0.45 + (i % 2) * 0.16)
      const h = 1.5 + rng() * 1.2
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, h, 6), rockMat)
      col.position.set(Math.cos(a) * r, -h * 0.55, Math.sin(a) * r)
      group.add(col)
    }
  } else if (recipe.base === 'crystal_root') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const shard = new THREE.Mesh(new THREE.ConeGeometry(0.18, 1.4 + rng() * 0.7, 5), accentMat)
      shard.rotation.x = Math.PI
      shard.rotation.z = (rng() - 0.5) * 0.2
      shard.position.set(Math.cos(a) * 1.05, -2.1 - rng() * 0.35, Math.sin(a) * 1.05)
      group.add(shard)
    }
  } else if (recipe.base === 'twin_spire_root') {
    for (const side of [-1, 1]) {
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.62, 2.2, 6), rockMat)
      spire.rotation.x = Math.PI
      spire.position.set(side * 1.15, -1.9, side * 0.38)
      group.add(spire)
    }
  } else if (recipe.base === 'ancient_arch_root') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.06, 8, 48), metalMat)
    ring.rotation.x = Math.PI / 2
    ring.position.y = -1.35
    group.add(ring)
  }

  // Replace harsh wireframe LineLoop with sculpted rim cliff boulders breaking up the silhouette naturally
  const rimRockCount = 14
  for (let i = 0; i < rimRockCount; i++) {
    const a = (i / rimRockCount) * Math.PI * 2 + (rng() - 0.5) * 0.18
    const r = radiusAt(a) * (0.93 + (rng() - 0.5) * 0.06)
    const bx = Math.cos(a) * r
    const bz = Math.sin(a) * r
    const sz = 0.16 + rng() * 0.18
    const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(sz, 0), rockMat)
    boulder.scale.set(1.35, 0.72 + rng() * 0.35, 1.15)
    boulder.rotation.set(rng() * 0.6, a, rng() * 0.6)
    boulder.position.set(bx, 0.06 + rng() * 0.08, bz)
    group.add(boulder)
  }
  void rimPts

  // --- SLOT 3: FINE ARCHITECTURAL SUMMIT LANDMARKS (7 detailed boutique miniatures!) ---
  const lm = new THREE.Group()
  lm.position.set(0, centerY - 0.04, 0)
  // Two-tier carved foundation plinth
  const plinth1 = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.96, 0.16, 12), darkStoneMat)
  plinth1.position.y = 0.08
  lm.add(plinth1)
  const plinth2 = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.76, 0.12, 12), stoneMat)
  plinth2.position.y = 0.22
  lm.add(plinth2)

  if (recipe.landmark === 'windmill_tower') {
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.45, 1.48, 12), stoneMat)
    tower.position.y = 1.0
    lm.add(tower)
    // Balcony walkway + railing ring
    const balcony = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.42, 0.07, 12), woodMat)
    balcony.position.y = 1.25
    lm.add(balcony)
    const rail = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.02, 6, 24), metalMat)
    rail.rotation.x = Math.PI / 2
    rail.position.y = 1.38
    lm.add(rail)
    // Arched door
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, 0.1), woodMat)
    door.position.set(0, 0.44, 0.4)
    lm.add(door)
    // Conical roof + spire finial
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.5, 12), accentMat)
    roof.position.y = 1.98
    lm.add(roof)
    const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.03, 0.24, 6), metalMat)
    finial.position.y = 2.32
    lm.add(finial)
    // 4 framed sail blades with wooden spars
    const hub = new THREE.Group()
    hub.position.set(0, 1.56, 0.34)
    hub.add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.12, 8), metalMat).rotateX(Math.PI / 2))
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Group()
      arm.rotation.z = (i * Math.PI) / 2
      const spar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.88, 0.03), woodMat)
      spar.position.y = 0.46
      arm.add(spar)
      const sail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.68, 0.015), stoneMat)
      sail.position.set(0.09, 0.52, 0.01)
      arm.add(sail)
      hub.add(arm)
    }
    lm.add(hub)
    spinners.push({ obj: hub, axis: 'z', speed: 0.72 })
  } else if (recipe.landmark === 'eastern_pavilion') {
    // 6-column hexagonal pagoda pavilion with upturned double eaves & steps
    const steps = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.32), stoneMat)
    steps.position.set(0, 0.14, 0.84)
    lm.add(steps)
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x9e3b33, roughness: 0.55 })
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.046, 0.76, 8), pillarMat)
      col.position.set(Math.cos(a) * 0.54, 0.64, Math.sin(a) * 0.54)
      lm.add(col)
    }
    // Lower hexagonal roof + upturned eaves rim
    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(0.96, 0.38, 6), accentMat)
    roof1.position.y = 1.18
    lm.add(roof1)
    const eave1 = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.026, 6, 6), metalMat)
    eave1.rotation.x = Math.PI / 2
    eave1.position.y = 1.0
    lm.add(eave1)
    // Upper tier + roof + golden finial
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.34, 6), stoneMat)
    upper.position.y = 1.46
    lm.add(upper)
    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.36, 6), metalMat)
    roof2.position.y = 1.78
    lm.add(roof2)
    const tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), metalMat)
    tip.position.y = 2.04
    lm.add(tip)
  } else if (recipe.landmark === 'armillary_sphere') {
    // Precision 4-strut cradle + 3-ring engraved armillary sphere
    const baseCol = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 0.52, 10), stoneMat)
    baseCol.position.y = 0.52
    lm.add(baseCol)
    const cradle = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.032, 8, 48, Math.PI), metalMat)
    cradle.rotation.z = Math.PI
    cradle.position.y = 1.5
    lm.add(cradle)
    const outer = new THREE.Group()
    outer.position.y = 1.5
    outer.rotation.x = 0.55
    outer.add(new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.028, 8, 56), metalMat))
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const tick = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.02), metalMat)
      tick.position.set(Math.cos(a) * 0.76, Math.sin(a) * 0.76, 0)
      tick.rotation.z = a
      outer.add(tick)
    }
    lm.add(outer)
    const inner = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.022, 8, 48), metalMat)
    inner.position.y = 1.5
    inner.rotation.y = 0.8
    lm.add(inner)
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), accentMat)
    core.position.y = 1.5
    lm.add(core)
    spinners.push({ obj: outer, axis: 'y', speed: 0.42 }, { obj: inner, axis: 'x', speed: -0.52 }, { obj: core, axis: 'y', speed: 0.8 })
  } else if (recipe.landmark === 'crystal_lighthouse') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.38, 1.48, 8), stoneMat)
    shaft.position.y = 1.0
    lm.add(shaft)
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.34, 0.09, 8), metalMat)
    gallery.position.y = 1.76
    lm.add(gallery)
    // 4 lantern cage mullions + inner glowing crystal
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.48, 6), metalMat)
      bar.position.set(Math.cos(a) * 0.24, 2.02, Math.sin(a) * 0.24)
      lm.add(bar)
    }
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), accentMat)
    core.scale.set(0.75, 1.3, 0.75)
    core.position.y = 2.02
    lm.add(core)
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.36, 8), metalMat)
    cap.position.y = 2.42
    lm.add(cap)
    spinners.push({ obj: core, axis: 'y', speed: 0.9 })
  } else if (recipe.landmark === 'obelisk_monolith') {
    const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.32, 1.75, 4), darkStoneMat)
    obelisk.position.y = 1.15
    lm.add(obelisk)
    // 2 engraved floating brass collars
    for (const y of [0.95, 1.55]) {
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.022, 8, 36), metalMat)
      collar.rotation.x = Math.PI / 2
      collar.position.y = y
      lm.add(collar)
      spinners.push({ obj: collar, axis: 'z', speed: y > 1.2 ? -0.45 : 0.38 })
    }
    const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), accentMat)
    crown.scale.set(0.75, 1.35, 0.75)
    crown.position.y = 2.34
    lm.add(crown)
    spinners.push({ obj: crown, axis: 'y', speed: 0.85 })
  } else if (recipe.landmark === 'ancient_archway') {
    // Detailed classical gateway with plinths, fluted columns, capitals & tiered cornice
    for (const side of [-0.54, 0.54]) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.26), darkStoneMat)
      base.position.set(side, 0.34, 0)
      lm.add(base)
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 1.15, 10), stoneMat)
      col.position.set(side, 0.96, 0)
      lm.add(col)
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.26), metalMat)
      cap.position.set(side, 1.58, 0)
      lm.add(cap)
    }
    const lintel1 = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.14, 0.28), stoneMat)
    lintel1.position.y = 1.7
    lm.add(lintel1)
    const lintel2 = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.09, 0.34), metalMat)
    lintel2.position.y = 1.82
    lm.add(lintel2)
    const prism = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), accentMat)
    prism.scale.set(0.75, 1.3, 0.75)
    prism.position.y = 1.05
    lm.add(prism)
    spinners.push({ obj: prism, axis: 'y', speed: 0.8 })
  } else {
    // observatory_dome: columned rotunda + ribbed brass dome + telescope barrel + equatorial ring
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.62, 0.62, 16), stoneMat)
    drum.position.y = 0.58
    lm.add(drum)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      const pilaster = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.62, 6), darkStoneMat)
      pilaster.position.set(Math.cos(a) * 0.59, 0.58, Math.sin(a) * 0.59)
      lm.add(pilaster)
    }
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.58, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), metalMat)
    dome.position.y = 0.88
    lm.add(dome)
    // Brass telescope barrel emerging from the dome
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.1, 0.75, 10), darkStoneMat)
    scope.position.set(0.24, 1.32, 0.24)
    scope.rotation.set(0.65, 0, -0.55)
    lm.add(scope)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.022, 8, 48), accentMat)
    ring.rotation.x = Math.PI / 2
    ring.position.y = 0.92
    lm.add(ring)
    spinners.push({ obj: ring, axis: 'z', speed: 0.32 })
  }
  group.add(lm)

  // --- SLOT 4: DETAILED MULTI-TIER FLORA & PROPS (seated flush at surfaceYAt!) ---
  const foliageMat = new THREE.MeshStandardMaterial({ color: pal.foliage, roughness: 0.74, flatShading: true })
  const propCount = 7
  for (let i = 0; i < propCount; i++) {
    const a = (i / propCount) * Math.PI * 2 + rng() * 0.32
    const r = 1.48 + rng() * 1.12
    const x = Math.cos(a) * r
    const z = Math.sin(a) * r
    const y = surfaceYAt(x, z) - 0.03

    if (recipe.flora === 'pine_grove') {
      // 3-tier sculpted evergreen pine tree
      const tree = new THREE.Group()
      tree.position.set(x, y, z)
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.055, 0.24, 6), woodMat)
      trunk.position.y = 0.12
      tree.add(trunk)
      const sc = 0.85 + rng() * 0.35
      for (let t = 0; t < 3; t++) {
        const bough = new THREE.Mesh(new THREE.ConeGeometry((0.26 - t * 0.06) * sc, (0.34 - t * 0.04) * sc, 7), foliageMat)
        bough.position.y = (0.3 + t * 0.2) * sc
        tree.add(bough)
      }
      group.add(tree)
    } else if (recipe.flora === 'ginkgo_trees' || recipe.flora === 'sakura_trees') {
      // Multi-cluster asymmetric bonsai canopy (zero single-ball lollipop!)
      const tree = new THREE.Group()
      tree.position.set(x, y, z)
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.065, 0.36, 6), woodMat)
      trunk.position.y = 0.18
      trunk.rotation.z = (rng() - 0.5) * 0.18
      tree.add(trunk)
      const leafMat = new THREE.MeshStandardMaterial({
        color: recipe.flora === 'ginkgo_trees' ? 0xdba03b : 0xcf8bc2,
        roughness: 0.72, flatShading: true,
      })
      const puffs = [[0, 0.46, 0, 0.24], [0.16, 0.38, 0.1, 0.17], [-0.15, 0.4, -0.08, 0.18]]
      for (const [px, py, pz, pr] of puffs) {
        const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(pr, 1), leafMat)
        puff.scale.set(1.15, 0.72, 1.1)
        puff.position.set(px, py, pz)
        tree.add(puff)
      }
      group.add(tree)
    } else if (recipe.flora === 'crystal_clusters') {
      // 3-shard crystalline bouquet
      const cluster = new THREE.Group()
      cluster.position.set(x, y, z)
      const shards = [[0, 0.24, 0, 0.1, 0.52, 0.05], [0.12, 0.16, 0.06, 0.075, 0.34, 0.32], [-0.1, 0.14, -0.05, 0.07, 0.3, -0.3]]
      for (const [sx, sy, sz, sr, sh, tilt] of shards) {
        const shard = new THREE.Mesh(new THREE.ConeGeometry(sr, sh, 5), accentMat)
        shard.position.set(sx, sy, sz)
        shard.rotation.z = tilt
        cluster.add(shard)
      }
      group.add(cluster)
    } else if (recipe.flora === 'ruin_columns') {
      const ruin = new THREE.Group()
      ruin.position.set(x, y, z)
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.22), darkStoneMat)
      base.position.y = 0.04
      ruin.add(base)
      const h = 0.28 + rng() * 0.42
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, h, 8), stoneMat)
      shaft.position.y = 0.08 + h / 2
      ruin.add(shaft)
      group.add(ruin)
    } else {
      // Toro-style carved stone lantern
      const lantern = new THREE.Group()
      lantern.position.set(x, y, z)
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.08, 6), darkStoneMat)
      base.position.y = 0.04
      lantern.add(base)
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.26, 6), stoneMat)
      post.position.y = 0.2
      lantern.add(post)
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), accentMat)
      box.position.y = 0.38
      lantern.add(box)
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.1, 6), darkStoneMat)
      cap.position.y = 0.48
      lantern.add(cap)
      group.add(lantern)
    }
  }

  // --- SLOT 5: ELEMENTAL FEATURE ---
  if (recipe.feature === 'cliff_waterfall') {
    const a = h1
    const edgeR = radiusAt(a) * 0.96
    const wf = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 2.2),
      new THREE.MeshBasicMaterial({ color: 0x9bdcf5, transparent: true, opacity: 0.52, side: THREE.DoubleSide }),
    )
    wf.position.set(Math.cos(a) * edgeR, -1.0, Math.sin(a) * edgeR)
    wf.rotation.y = -a + Math.PI / 2
    group.add(wf)
    const mist = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, color: 0xcbeeff, transparent: true, opacity: 0.32, depthWrite: false }))
    mist.position.set(Math.cos(a) * (edgeR + 0.1), -2.0, Math.sin(a) * (edgeR + 0.1))
    mist.scale.set(1.4, 0.9, 1)
    group.add(mist)
  } else if (recipe.feature === 'glowing_pool') {
    const pool = new THREE.Mesh(
      new THREE.RingGeometry(0.88, 1.38, 40),
      new THREE.MeshBasicMaterial({ color: pal.water, transparent: true, opacity: 0.45, side: THREE.DoubleSide }),
    )
    pool.rotation.x = -Math.PI / 2
    pool.position.y = surfaceYAt(1.08, 0) + 0.03
    group.add(pool)
  } else if (recipe.feature === 'golden_veins' || recipe.feature === 'ember_fissure') {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.15, 1.24, 36),
      new THREE.MeshBasicMaterial({ color: recipe.feature === 'golden_veins' ? 0xeab354 : 0xe87038, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.y = surfaceYAt(1.2, 0) + 0.04
    group.add(ring)
  } else if (recipe.feature === 'stone_bridges') {
    const br = new THREE.Group()
    br.position.set(0, surfaceYAt(0, 1.6) + 0.06, 1.65)
    br.add(new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.08, 1.25), stoneMat))
    for (const side of [-0.2, 0.2]) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 1.25), darkStoneMat)
      parapet.position.set(side, 0.08, 0)
      br.add(parapet)
    }
    group.add(br)
  }

  // --- SLOT 6: ORBITAL ATMOSPHERE ---
  if (recipe.orbit === 'brass_astrolabe_ring' || recipe.orbit === 'twin_star_rings') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(baseRadius + 0.58, 0.025, 8, 72), metalMat)
    ring.rotation.x = Math.PI / 2
    ring.position.y = 0.08
    group.add(ring)
    spinners.push({ obj: ring, axis: 'z', speed: 0.14 })
    if (recipe.orbit === 'twin_star_rings') {
      const r2 = new THREE.Mesh(
        new THREE.TorusGeometry(baseRadius + 0.96, 0.018, 8, 72),
        new THREE.MeshBasicMaterial({ color: pal.accent, transparent: true, opacity: 0.42 }),
      )
      r2.rotation.x = Math.PI / 2
      r2.position.y = -0.35
      group.add(r2)
      spinners.push({ obj: r2, axis: 'z', speed: -0.1 })
    }
  } else if (recipe.orbit === 'floating_islets') {
    for (let i = 0; i < 7; i++) {
      const angle = (i / 7) * Math.PI * 2 + rng() * 0.4
      const radius = baseRadius + 0.85 + rng() * 0.95
      const y = -0.6 + rng() * 1.1
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.2 + rng() * 0.22, 0), rockMat)
      rock.scale.set(1.2, 0.65, 1.1)
      rock.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius)
      group.add(rock)
      orbiters.push({ obj: rock, angle, radius, y, speed: (i % 2 === 0 ? 1 : -1) * (0.04 + rng() * 0.04) })
    }
  } else if (recipe.orbit === 'orbiting_lanterns') {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2
      const radius = baseRadius + 0.68
      const y = 0.5 + (i % 2) * 0.42
      const mote = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: pal.accent, transparent: true, opacity: 0.68, depthWrite: false, blending: THREE.AdditiveBlending,
      }))
      mote.scale.set(0.42, 0.42, 1)
      mote.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius)
      group.add(mote)
      orbiters.push({ obj: mote, angle, radius, y, speed: 0.13 })
    }
  } else if (recipe.orbit === 'drifting_clouds') {
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2
      const radius = baseRadius + 0.35
      const y = -0.8 + (i % 2) * 0.4
      const puff = new THREE.Sprite(new THREE.SpriteMaterial({
        map: cloudTex, color: 0xb9d0ea, transparent: true, opacity: 0.22, depthWrite: false,
      }))
      puff.scale.set(2.8, 1.5, 1)
      puff.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius)
      group.add(puff)
      orbiters.push({ obj: puff, angle, radius, y, speed: 0.05 })
    }
  }

  return { group, spinners, orbiters, recipe }
}
