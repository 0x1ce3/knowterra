import { sessionKey } from '@/lib/interaction-guidance'
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'

// A reader owns its own snapshots. Keep values, never DOM, timers or running players.
type Cells = Map<string, unknown>
type Slot = { cells: Cells; prefix: string; session?: string | null }
const Memory = createContext<Slot | null>(null)

export function ReadingMemory({ cells, children, session }: { cells: Cells; children: ReactNode; session?: string | null }) {
  return <Memory.Provider value={{ cells, session, prefix: '' }}>{children}</Memory.Provider>
}

export function ReadingPart({ id, children }: { id: string; children: ReactNode }) {
  const parent = useContext(Memory)
  if (!parent) return children
  return <Memory.Provider key={id} value={{ ...parent, prefix: parent.prefix + id + '/' }}>
    {children}
  </Memory.Provider>
}

// A browser tab may resume a validated control position. Never persist
// course content, free text, timers, solutions or authoritative progress.
export function useReadingParameters(defs: Record<string, [number, number, number, number]>) {
  const slot = useContext(Memory)
  const fields = Object.keys(defs)
  const key = sessionKey(slot?.session ?? null, (slot?.prefix ?? '') + JSON.stringify(defs))
  const defaults = Object.fromEntries(fields.map(k => [k, defs[k][3]]))
  const [values, set] = useReadingState<Record<string, number>>('parameters', () => {
    if (key) try {
      const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (Array.isArray(data) && data.length === fields.length && fields.every((k, i) => {
        const [min, max, step] = defs[k]
        const v = data[i]
        return Number.isFinite(v) && v >= min && v <= max && Number.isInteger((v - min) / step)
      })) return Object.fromEntries(fields.map((k,i) => [k, data[i]]))
    } catch { /* use declared defaults */ }
    return defaults
  })
  useLayoutEffect(() => {
    if (key) try {
      sessionStorage.setItem(key, JSON.stringify(Object.keys(defs).map(k => values[k])))
    } catch { /* in-memory only */ }
  }, [key, values, defs])
  return { values, set, defaults }
}

export function useReadingNumber(name: string, initial: number, min: number, max: number, step = 1) {
  const slot = useContext(Memory)
  const key = sessionKey(slot?.session ?? null, (slot?.prefix ?? '') + name)
  const valid = (n: number) => Number.isFinite(n) && n >= min && n <= max && Number.isInteger((n - min) / step)
  const [raw, set] = useReadingState(name, () => {
    if (key) try {
      const stored = sessionStorage.getItem(key)
      if (stored && String(Number(stored)) === stored && valid(Number(stored))) return Number(stored)
    } catch { /* private browsing */ }
    return initial
  })
  const value = valid(raw) ? raw : initial
  useLayoutEffect(() => {
    if (key) try {
      if (value === initial) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, String(value))
    } catch { /* mounted reader memory remains available */ }
  }, [key, value, initial])
  return [value, set] as const
}

// Outside a reader, e.g. the full document canvas, this is ordinary local state.
export function useReadingState<T>(name: string, initial: T | (() => T)) {
  const slot = useContext(Memory)
  const cells = slot?.cells
  const key = (slot?.prefix ?? '') + name
  const state = useState<T>(() => cells?.has(key) ? cells.get(key) as T
    : typeof initial === 'function' ? (initial as () => T)() : initial)
  const [value] = state
  useLayoutEffect(() => { cells?.set(key, value) }, [cells, key, value])
  return state
}
