import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'

// A reader owns its own snapshots. Keep values, never DOM, timers or running players.
type Cells = Map<string, unknown>
type Slot = { cells: Cells; prefix: string }
const Memory = createContext<Slot | null>(null)

export function ReadingMemory({ cells, children }: { cells: Cells; children: ReactNode }) {
  return <Memory.Provider value={{ cells, prefix: '' }}>{children}</Memory.Provider>
}

export function ReadingPart({ id, children }: { id: string; children: ReactNode }) {
  const parent = useContext(Memory)
  if (!parent) return children
  return <Memory.Provider key={id} value={{ cells: parent.cells, prefix: parent.prefix + id + '/' }}>
    {children}
  </Memory.Provider>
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
