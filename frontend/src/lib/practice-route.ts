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
