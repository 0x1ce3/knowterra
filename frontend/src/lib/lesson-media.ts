import type { FramePhase, TraversalPhase } from './binary-traversal'

function sourceLines(text: string) {
  return text.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
    .split('\n').map(line => line.replace(/\/\/.*$/, '').trim())
}

function unique(lines: string[], pattern: RegExp) {
  const index = lines.findIndex(line => pattern.test(line))
  if (index < 0 || lines.slice(index + 1).some(line => pattern.test(line))) return undefined
  return index + 1
}

export function traversalLines(text: string, mode: string, order: string,
  supplied?: Partial<Record<TraversalPhase, number>> | null): Partial<Record<FramePhase, number>> {
  const lines = sourceLines(text)
  const match = (pattern: RegExp) => unique(lines, pattern)
  const output = match(/\b(?:printf?|visit)\s*\(/i)
  if (mode === 'orders' && (order === 'in' || order === 'post')) {
    // A unique pair of calls must use the same routine and the same parent.
    const call = /^\s*(\w+)\s*\(\s*(\w+)\s*->\s*(left|right)\s*\)\s*;$/i
    const calls = lines.flatMap((line, i) => {
      const m = line.match(call)
      return m ? [{ name:m[1], parent:m[2], side:m[3].toLowerCase(), line:i+1 }] : []
    })
    const [left, right] = calls
    if (!output || calls.length !== 2 || left.name !== right.name || left.parent !== right.parent ||
        left.side !== 'left' || right.side !== 'right' || !lines[output-1].includes(left.parent + '->')) return {}
    if (order === 'in' && left.line < output && output < right.line) return { after_left: output }
    if (order === 'post' && left.line < right.line && right.line < output) return { finish: output }
    return {}
  }
  if (mode === 'stack' && order === 'in') {
    const pushed = match(/\bpush\s*\(/i)
    const left = match(/\b(\w+)\s*=\s*\1\s*->\s*left\b/i)
    const popped = match(/=\s*pop\s*\(/i)
    const right = match(/\b(\w+)\s*=\s*\1\s*->\s*right\b/i)
    if (!pushed || !left || !popped || !output || !right ||
        !(pushed < left && left < popped && popped < output && output < right)) return {}
    return { pushed, left, popped, processed: output, right }
  }
  if (mode === 'queue') {
    const pushed = match(/\bAddQ\s*\(\s*\w+\s*,\s*\w+\s*\)/i)
    const popped = match(/=\s*DeleteQ\s*\(/i)
    const enqueueLeft = match(/\bAddQ\s*\(.*->\s*left\b/i)
    const processed = match(/\bAddQ\s*\(.*->\s*right\b/i)
    if (!pushed || !popped || !output || !enqueueLeft || !processed ||
        !(pushed < popped && popped < output && output < enqueueLeft && enqueueLeft < processed)) return {}
    return { pushed, popped, printQueue: output, enqueueLeft, processed }
  }
  const result: Partial<Record<FramePhase, number>> = Object.fromEntries(Object.entries(supplied ?? {}).filter(([, n]) => lines[n - 1]))
  if (mode === 'leaves') {
    result.check = match(/if\s*\(.*left.*&&.*right/i)
    result.printLeaf = output && result.check && output > result.check ? output : undefined
  }
  return result
}

export function searchLines(text: string) {
  const lines = sourceLines(text)
  const match = (pattern: RegExp) => unique(lines, pattern)
  if (!match(/\bleft\s*=\s*1\s*;/) || !match(/\bleft\s*<=\s*right\b/)) return {}
  return {
    smaller: match(/\bright\s*=\s*mid\s*-\s*1\b/),
    larger: match(/\bleft\s*=\s*mid\s*\+\s*1\b/),
    found: match(/\breturn\s+mid\s*;/),
    missing: match(/\breturn\s+(?:NotFound|-1)\s*;/i),
  }
}

export function lineLabel(line: number, first?: number | null) {
  return first ? '原页文本第 ' + (first + line - 1) + ' 行' : '片段第 ' + line + ' 行'
}
