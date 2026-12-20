export interface LandscapeRenderer {
  setPaused(paused: boolean): void
  setNight(night: boolean): void
  focus(pos: readonly number[], angle: number, near?: boolean): void
  frame(center: readonly number[], span: number): void
  zoom(scale: number): void
  reset(): void
  refresh(directoryVisible: boolean): void
  dispose(): void
}
export function world(canvas: HTMLCanvasElement, night?: boolean): LandscapeRenderer
