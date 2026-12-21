// Public subset consumed by the production reader, limited to bundled models.
export type Series = { kind: 'triangle-series'; offset: number; amplitude: number; halfPeriod: number; terms: number }
export type Wave = { kind: 'sine-state'; width: number; mode: number; endpointPercent: number; side?: 'right' }
type Inspect = { name: string; value: number }[]
type Example = {
  id: string; title: string; goal: string; source: { material: string; pages: number[] }
  models: (Series | Wave | { kind: 'binary' })[]
  taskModels: number[]
  steps: { heading: string; body: string; inspect?: Inspect }[]
  tasks: { id: string; question: string; options: { id: string; label: string; hint?: string; inspect?: Inspect }[]
    answer: string; explanation: string }[]
}
export const exampleLabs: Example[]
export function controlDefs(model: Series | Wave): Record<string, [number, number, number, number]>
