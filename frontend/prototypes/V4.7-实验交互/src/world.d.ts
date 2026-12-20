export interface LandscapeRenderer {
  height(x: number, y: number): number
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
export function world(canvas: HTMLCanvasElement, night?: boolean, onNavigate?: (span: number, x: number, y: number, zoom: boolean) => void): LandscapeRenderer
