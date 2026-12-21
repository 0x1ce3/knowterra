export interface LandscapeRenderer {
  height(x: number, y: number): number
  setExploration(stops: number[][], segments: number[][]): void
  save(): object
  restore(snapshot: object): void
  setPaused(paused: boolean): void
  setNight(night: boolean): void
  focus(pos: readonly number[], angle: number, near?: boolean): void
  frame(center: readonly number[], span: number): void
  zoom(scale: number): void
  reset(): void
  refresh(directoryVisible: boolean): void
  dispose(): void
}
export type TerrainProfile = {kind: 'basin' | 'sound' | 'highlands' | 'valley' | 'cities' | 'isles', phase: number, scale:number, radius:number}
export function expand(profile:TerrainProfile, previous?: {scale:number;radius:number}): TerrainProfile
export function terrainFor(project: {format: string, id: string, atlas_world?: {seed: string} | null}, override?: string | null, lessonCount?: number): TerrainProfile
export function world(canvas: HTMLCanvasElement, night?: boolean, onNavigate?: (span: number, x: number, y: number, zoom: boolean) => void, terrain?: TerrainProfile): LandscapeRenderer
