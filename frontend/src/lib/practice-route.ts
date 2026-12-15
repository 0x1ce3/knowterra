import type { NodeProgress, PracticeFeedback } from './api'

export function newMastery(previous: NodeProgress | undefined, current: NodeProgress | undefined) {
  return Boolean(current?.mastered && !previous?.mastered && !previous?.historical_mastered)
}

export function practiceStart(assessment?: NodeProgress['assessment']) {
  const states = assessment?.group_states
  if (!states) return 0
  const missed = states.indexOf('review')
  return missed >= 0 ? missed : Math.max(0, states.indexOf('unseen'))
}

export function corrections(results: PracticeFeedback[]) {
  return {
    indices: results.flatMap((item, i) => item.correct ? [] : [i]),
    choices: results.map(item => item.correct ? item.selected_option : -1),
  }
}

export function feedbackDetails(item: PracticeFeedback) {
  const shown = [item.explanation, item.evidence].filter((line): line is string => Boolean(line))
  const details: string[] = []
  for (const line of [item.hint, item.basis, item.supplement]) {
    if (!line?.trim() || [...shown, ...details].some(text => text.includes(line) || line.endsWith(text))) continue
    details.push(line)
  }
  return details
}

interface PracticeDraft {
  choices: number[]
  retry: number[] | null
}

const drafts = new Map<string, string>()

export function readDraft(scope: string | undefined, questions: { options: string[] }[]): PracticeDraft | null {
  if (!scope) return null
  const key = 'knowterra:practice:' + scope
  let raw = drafts.get(key)
  try { raw ??= sessionStorage.getItem(key) ?? undefined } catch { /* storage disabled */ }
  if (!raw) return null
  try {
    const { choices, retry } = JSON.parse(raw)
    if (!Array.isArray(choices) || choices.length !== questions.length ||
        choices.some((v, i) => !Number.isInteger(v) || v < -1 || v >= questions[i].options.length)) return null
    if (retry !== null && (!Array.isArray(retry) || !retry.length || new Set(retry).size !== retry.length ||
        retry.some(i => !Number.isInteger(i) || i < 0 || i >= questions.length) ||
        choices.some((v, i) => v < 0 && !retry.includes(i)))) return null
    return { choices, retry }
  } catch {
    return null
  }
}

export function saveDraft(scope: string | undefined, value: PracticeDraft | null) {
  if (!scope) return
  const key = 'knowterra:practice:' + scope
  if (value) drafts.set(key, JSON.stringify(value))
  else drafts.delete(key)
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value))
    else sessionStorage.removeItem(key)
  } catch { /* fall back to tab memory */ }
}
