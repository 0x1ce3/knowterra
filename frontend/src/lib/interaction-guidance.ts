import type { InteractionBlock } from './interaction'

// Local practice only. No quiz submissions, durable progress, or model requests.
export type Attempt = {
  phase: 'predict' | 'reconsider' | 'resolved'
  first?: string | null
  selected?: string
  clue?: boolean
}

type Action = { type: 'choose'; id: string } | { type: 'uncertain' | 'clue' | 'retry' | 'reveal' | 'skip' }

export const initialAttempt: Attempt = { phase: 'predict' }

export type InteractionSession = { practice: boolean; main: Attempt; extra: Attempt }
const initialSession: InteractionSession = { practice: false, main: initialAttempt, extra: initialAttempt }

/** A tab-local content fingerprint, not an authentication or grading token. */
export function sessionKey(scope: string | null, task: string) {
  if (!scope) return null
  const input = JSON.stringify([scope, task])
  let a = 0x811c9dc5
  let b = 5381
  for (let i = 0; i < input.length; ++i) {
    const c = input.charCodeAt(i)
    a = Math.imul(a ^ c, 16777619)
    b = Math.imul(b, 33) ^ c
  }
  return 'knowterra:interaction:1:' + (a >>> 0).toString(36) + ':' + (b >>> 0).toString(36)
}

// Only the learner's option positions are kept. No course text, option IDs,
// correct answers or explanations go to storage. Recheck against the live task.
function pack(task: InteractionBlock, attempt: Attempt) {
  const position = (id?: string | null) => id == null ? id : task.checkpoint.options.findIndex(o => o.id === id)
  return { phase: attempt.phase, first: position(attempt.first), selected: position(attempt.selected), clue: attempt.clue }
}

function unpack(task: InteractionBlock, value: unknown): Attempt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['phase', 'first', 'selected', 'clue'].includes(key))) return null
  const { phase, first, selected, clue } = value as Record<string, unknown>
  const options = task.checkpoint.options
  const valid = (i: unknown): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < options.length
  if ((phase !== 'predict' && phase !== 'reconsider' && phase !== 'resolved')
    || (first != null && !valid(first)) || (selected !== undefined && !valid(selected))
    || (clue !== undefined && clue !== true)) return null
  if (phase === 'predict' && (selected !== undefined || clue)) return null
  if (first === undefined && (phase === 'resolved' || selected !== undefined)) return null
  if (selected !== undefined && options[selected].id === task.checkpoint.correct_id
    && (phase !== 'resolved' || clue)) return null
  return { phase, first: first == null ? first : options[first].id,
    selected: selected === undefined ? undefined : options[selected].id, clue }
}

export function readSession(key: string | null, lab: InteractionBlock): InteractionSession {
  if (!key) return initialSession
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw || raw.length > 512) return initialSession
    const data = JSON.parse(raw)
    if (typeof data?.practice !== 'boolean' || Object.keys(data).some(k => !['practice', 'main', 'extra'].includes(k))
      || (!lab.variant && (data.practice || data.extra !== undefined))) return initialSession
    const main = unpack(lab, data.main)
    const extra = lab.variant ? unpack(lab.variant, data.extra) : initialAttempt
    if (!main || !extra || (data.practice && main.phase !== 'resolved')) return initialSession
    return { practice: data.practice, main, extra }
  } catch { return initialSession }
}

export function saveSession(key: string | null, lab: InteractionBlock, session: InteractionSession) {
  if (!key) return
  try {
    sessionStorage.setItem(key, JSON.stringify({
      practice: session.practice, main: pack(lab, session.main),
      extra: lab.variant ? pack(lab.variant, session.extra) : undefined,
    }))
  } catch { /* Disabled storage or quota reached. Keep working in the mounted lab. */ }
}

export function updateAttempt(lab: InteractionBlock, state: Attempt, action: Action): Attempt {
  const { phase, first } = state
  switch (action.type) {
    case 'choose':
      if (phase !== 'predict' || !lab.checkpoint.options.some(option => option.id === action.id)) return state
      return {
        phase: action.id === lab.checkpoint.correct_id ? 'resolved' : 'reconsider',
        first: first === undefined ? action.id : first, selected: action.id,
      }
    case 'skip':
      return phase === 'predict' ? { phase: 'resolved', first: first === undefined ? null : first } : state
    case 'uncertain':
      return phase === 'predict' ? { phase: 'reconsider', first } : state
    case 'clue':
      return phase === 'reconsider' ? { ...state, clue: true } : state
    case 'reveal':
      return phase === 'reconsider' ? { ...state, first: first === undefined ? null : first, phase: 'resolved' } : state
    case 'retry':
      return { phase: 'predict', first }
  }
}

function label(lab: InteractionBlock, id: string) {
  return lab.checkpoint.options.find(option => option.id === id)?.label
}

export function guidance(lab: InteractionBlock, state: Attempt) {
  if (state.phase !== 'reconsider') return
  const { activity, teaching } = lab
  const { selected, clue } = state
  if (!clue && selected && teaching && Object.hasOwn(teaching.hints, selected)) {
    const hint = teaching.hints[selected]
    // Reject explicit solutions accidentally supplied in the hint slot.
    if (!/正确答案|应选|答案[是为：:]|正确选项/.test(hint) && !hint.includes(lab.checkpoint.explanation)) return hint
  }

  if (activity.kind === 'range') {
    const { input_label: x, output_label: y, initial, target, values, input_unit, output_unit } = activity
    const point = (i: number) => [values[i][0], input_unit].filter(Boolean).join(' ')
    if (activity.observe === 'increments') {
      if (clue) return '先算第一步。' + x + '到 ' + point(initial + 1) + ' 时，' + y + '为 '
        + [values[initial + 1][1], output_unit].filter(Boolean).join(' ')
        + '。它减去起点读数是多少？再用同样的方法算第二步。'
      return '把两步分开看。先用中间值减去起点，再用终点减去中间值。你比较的是两个差值，还是两个总量？'
    }
    if (clue) {
      const cut = activity.boundaries?.find(i => (i - initial) * (i - target) < 0)
      return cut === undefined
        ? '先把 ' + point(target) + ' 代入材料里的条件，计算' + y + '。再与起点读数比较，记得用同样的单位和精度。'
        : '两点之间有一个分界 ' + point(cut) + '。分界两侧分别适用什么规则？'
    }
    const how = selected === 'equal' ? '相等' : selected === 'increase' ? '更大' : '更小'
    return selected ? '若按你的选择，终点的' + y + '应该与起点' + (selected === 'equal' ? how : '相比' + how)
      + '。沿着' + x + '的变化方向检查一次，证据支持这个判断吗？'
      : '先找出' + x + '和' + y + '各自的单位，再确认题目问的是哪个量的变化。'
  }

  if (activity.kind === 'compare') {
    if (clue) return '轮流遮住一段。分别找出能证明判断的原句，逐字检查两处条件的差异。'
    return selected ? '再读' + label(lab, selected) + '。哪几个字支持你的选择？另一段在同一位置写了什么？'
      : '两段材料说的事情相近。先去掉重复的部分，只读不同的几个词。'
  }

  const focus = label(lab, activity.focus)
  const incoming = activity.direction === 'incoming'
  if (clue) return '把关系写成“发起方 → 接收方”。把「' + focus + '」放在箭头'
    + (incoming ? '右边，从左边' : '左边，从右边') + '寻找另一端，只走一步。'
  return '在原句里找到“' + activity.verb + '”这个动作。题目给了「' + focus + '」，'
    + (incoming ? '需要找谁发起了这个动作？' : '它把动作直接传给了谁？')
}
