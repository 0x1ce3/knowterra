type Triangle = { offset: number; amplitude: number }
export function triangle(x: number, model: Triangle, halfPeriod: number): number
export function partialSum(x: number, model: Triangle, halfPeriod: number, terms: number): number
export function waveAt(x: number, width: number, mode: number): { psi: number; density: number }
export function probability(mode: number, percent: number): number
export function readingScale(values: [string,string][]): { min: string; max: string; points: number[] }
