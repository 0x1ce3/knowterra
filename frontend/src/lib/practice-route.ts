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
  pending?: { submission_id: string; visited_pages: string[] }
}

// Local single-user bookmarks and drafts keep their pre-login keys.
export function learnerKey(key: string, learner: string) {
  return learner === 'default' ? key : JSON.stringify([learner, key])
}

const drafts = new Map<string, string>()

export function readDraft(scope: string | undefined, questions: { options: string[] }[]): PracticeDraft | null {
  if (!scope) return null
  const key = 'knowterra:practice:' + scope
  let raw = drafts.get(key)
  try { raw ??= sessionStorage.getItem(key) ?? undefined } catch { /* storage disabled */ }
  if (!raw) return null
  try {
    const { choices, retry, pending } = JSON.parse(raw)
    if (!Array.isArray(choices) || choices.length !== questions.length ||
        choices.some((v, i) => !Number.isInteger(v) || v < -1 || v >= questions[i].options.length)) return null
    if (retry !== null && (!Array.isArray(retry) || !retry.length || new Set(retry).size !== retry.length ||
        retry.some(i => !Number.isInteger(i) || i < 0 || i >= questions.length) ||
        choices.some((v, i) => v < 0 && !retry.includes(i)))) return null
    if (pending === undefined) return { choices, retry }
    if (typeof pending?.submission_id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(pending.submission_id) ||
        !Array.isArray(pending.visited_pages) || pending.visited_pages.some((page: unknown) => typeof page !== 'string')) return null
    return { choices, retry, pending: { submission_id: pending.submission_id, visited_pages: pending.visited_pages } }
  } catch {
    return null
  }
}

// The old key includes prompt and ordered options but no grading contract.
// Keep this style of tab draft read-only and outside the current form.
export function legacyChoices(learner: string, oldKey: string | undefined, questions: { options: string[] }[]) {
  if (learner !== 'default' || !oldKey) return null
  const choices = readDraft(oldKey, questions)?.choices
  return choices?.some(i => i >= 0) ? choices : null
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

export function prepareSubmission(
  learner: string, revision: string | undefined, questions: { options: string[] }[], draft: PracticeDraft,
  visited: ReadonlySet<string> = new Set(),
) {
  if (!revision) throw new Error('缺少题目版本，请刷新后重试。')
  const scope = learnerKey(revision, learner)
  const previous = readDraft(scope, questions)
  if (previous?.pending && previous.choices.every((option, i) => option === draft.choices[i])) {
    return { draft_key: revision, ...previous.pending }
  }
  // Persist before fetch. A lost reply must resend the original payload even after a reload or review.
  const submission_id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
  const pending = { submission_id, visited_pages: [...visited] }
  saveDraft(scope, { ...draft, pending })
  return { draft_key: revision, ...pending }
}

export function acknowledgeSubmission(
  learner: string, submission: { draft_key: string; submission_id: string }, questions: { options: string[] }[],
) {
  const scope = learnerKey(submission.draft_key, learner)
  // A late response must not erase a newer draft made after reopening the reader.
  if (readDraft(scope, questions)?.pending?.submission_id === submission.submission_id) saveDraft(scope, null)
}
