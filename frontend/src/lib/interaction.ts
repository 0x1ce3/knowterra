export interface InteractionSource {
  id: string
  material_id: string
  page: number
  quote: string
}

export interface RangeActivity {
  kind: 'range'
  input_label: string
  output_label: string
  input_unit: string
  output_unit: string
  initial: number
  target: number
  boundaries?: number[]
  observe?: 'increments'
  values: [string, string][]
}

interface InteractionTask {
  type: 'lab'
  title: string
  view: 'interaction'
  version: 2
  goal: string
  sources: InteractionSource[]
  checkpoint: {
    question: string
    options: { id: string; label: string }[]
    correct_id: string
    explanation: string
  }
  activity: RangeActivity | { kind: 'compare'; highlight: string; criterion?: string; contrast?: string }
    | { kind: 'relation'; highlight: string; focus: string; direction: 'incoming' | 'outgoing'; verb: string }
}

export interface InteractionBlock extends InteractionTask {
  teaching?: { why: string; hints: Record<string, string>; transfer?: string }
  variant?: InteractionTask
}

type Checkpoint = InteractionBlock['checkpoint']

// Only the compiled, public protocol is meaningful in the reader.
function fields(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

// Pydantic limits count Unicode code points, not UTF-16 code units.
function text(value: unknown, limit: number, allowEmpty = false): value is string {
  return typeof value === 'string' && value.length <= limit * 2 && Array.from(value).length <= limit
    && value === value.trim() && (allowEmpty || value.length > 0)
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(value)
}

export function isInteractionSource(raw: unknown): raw is InteractionSource {
  return fields(raw, 'id', 'material_id', 'page', 'quote')
    && identifier(raw.id) && typeof raw.material_id === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/.test(raw.material_id)
    && text(raw.quote, 600) && typeof raw.page === 'number' && Number.isInteger(raw.page) && raw.page >= 1 && raw.page <= 200
}

function isCheckpoint(raw: unknown): raw is Checkpoint {
  // The longest generated prompt and explanation wrap a 600-character comparison phrase.
  if (!fields(raw, 'question', 'options', 'correct_id', 'explanation')
    || !text(raw.question, 600 + 12) || !text(raw.explanation, 2 * 600 + 24) || !identifier(raw.correct_id)) return false
  const { options } = raw
  if (!Array.isArray(options) || options.length < 2 || options.length > 6) return false
  const ids = new Set<string>()
  const labels = new Set<string>()
  for (const option of options) {
    if (!fields(option, 'id', 'label') || !identifier(option.id) || !text(option.label, 80)) return false
    ids.add(option.id)
    labels.add(option.label)
  }
  return ids.size === options.length && labels.size === options.length && ids.has(raw.correct_id)
}

const changes = new Map([['increase', '增大'], ['decrease', '减小'], ['equal', '不变']])
const decimal = /^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/

function isDecimal(value: unknown): value is string {
  return typeof value === 'string' && decimal.test(value) && !/^-0(?:\.0+)?$/.test(value)
}

// Keep every displayed digit. Adjacent ticks can differ below Number precision.
function scaled(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(12, '0'))
}

/** Difference of the displayed readings, preserving decimal scale without a float conversion. */
export function readingDifference(from: string, to: string) {
  const diff = scaled(to) - scaled(from)
  const precision = to.split('.')[1]?.length ?? 0
  const digits = (diff < 0n ? -diff : diff).toString().padStart(13, '0')
  const sign = diff < 0n ? '−' : diff > 0n ? '+' : ''
  return sign + digits.slice(0, -12) + (precision ? '.' + digits.slice(-12).slice(0, precision) : '')
}

function validIndex(index: unknown, length: number): index is number {
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < length
}

/** Only for validated public tasks. Work on displayed decimals, including equal
 * rounded readings. Never extrapolate a formula or equate amounts with changes. */
export function observeRange(activity: RangeActivity, index: number, reference = activity.initial) {
  const { values, input_label: x, output_label: y, initial, input_unit, output_unit } = activity
  if (!validIndex(index, values.length) || !validIndex(reference, values.length)) return null
  const point = (i: number) => [values[i][0], input_unit].filter(Boolean).join(' ')
  const units = (value: string) => [value, output_unit].filter(Boolean).join(' ')
  const value = (i: number) => scaled(values[i][1])
  const change = (a: number, b: number) => units(readingDifference(values[a][1], values[b][1]))
  const term = (i: number) => values[i][1].startsWith('-') ? '(' + values[i][1] + ')' : values[i][1]
  const step = (a: number, b: number) => ({
    label: point(a) + ' → ' + point(b),
    calculation: term(b) + ' − ' + term(a) + ' = ' + change(a, b),
  })
  const steps = []
  if (index > 0) steps.push(step(index - 1, index))
  if (index + 1 < values.length) steps.push(step(index, index + 1))
  const difference = value(index) - value(reference)
  const anchor = (reference === initial ? '原题起点 ' : '参照点 ') + point(reference)
  const total = index === reference ? '当前位于' + anchor + '。' :
    '相对' + anchor + '，' + y + (difference === 0n ? '的显示值相同。' : '变化 ' + change(reference, index) + '。')
  const boundary = activity.boundaries?.includes(index)
  let observation: string
  if (steps.length === 2) {
    const left = value(index) - value(index - 1)
    const right = value(index + 1) - value(index)
    const comparison = right === left ? '两步的增量相同' : '第二步的增量比第一步' + (right > left ? '大' : '小')
    observation = '以 ' + point(index) + ' 为' + (boundary ? '分界' : '中间点') + '，' +
      x + '每次增加一格。按显示读数，' + comparison + '。'
  } else if (values.length === 2) {
    observation = '只有两个刻度。可以求出一步的变化量，无法比较两步的增量。'
  } else {
    observation = '这里只能计算' + (index === 0 ? '右边' : '左边') + '的一步。把滑块移到中间的刻度，再比较相邻两步。'
  }
  return { total, observation, steps, reference: point(reference), current: point(index),
    comparison: reference === initial || reference === index ? null : step(reference, index) }
}

/** The selected option is a hypothesis, never evidence. On a fresh attempt
 * only show the task's known endpoint. Reveal a pair solely from a verified task. */
export function inspectEvidence(lab: InteractionBlock, selected: string | undefined, resolved: boolean) {
  const { activity, checkpoint, sources } = lab
  const name = (id: string) => checkpoint.options.find(o => o.id === id)?.label
  const chosen = resolved ? checkpoint.correct_id : selected
  if (activity.kind === 'relation') {
    const focus = name(activity.focus)
    const other = chosen ? name(chosen) : '？'
    const incoming = activity.direction === 'incoming'
    return { from: incoming ? other : focus, to: incoming ? focus : other, verb: activity.verb,
      note: incoming ? '从接收方往前找，原句中谁发起了这个动作？' : '从发起方只走一步，原句中的动作落到谁身上？' }
  }
  if (activity.kind !== 'compare') return
  const id = selected ?? checkpoint.correct_id
  if (!resolved || !sources.some(source => source.id === id)) return
  const matches = id === checkpoint.correct_id
  return { label: name(id), quote: matches ? activity.highlight : activity.contrast,
    note: matches ? '这段材料给出了所需的依据。' : '这段中找不到同一句依据。再核对两段的具体措辞。' }
}

function validRange(raw: unknown, checkpoint: Checkpoint) {
  const keys = ['kind', 'input_label', 'output_label', 'input_unit', 'output_unit', 'values', 'initial', 'target']
  if (typeof raw === 'object' && raw && 'observe' in raw) {
    if (raw.observe !== 'increments') return false
    keys.push('observe')
  }
  if ((!fields(raw, ...keys) && !fields(raw, ...keys, 'boundaries'))
    || raw.kind !== 'range' || !text(raw.input_label, 80) || !text(raw.output_label, 80)
    || !text(raw.input_unit, 20, true) || !text(raw.output_unit, 20, true)) return false
  const { initial, target, values } = raw
  if (!Array.isArray(values) || values.length < 2 || values.length > 1001
    || !validIndex(initial, values.length) || !validIndex(target, values.length) || initial === target) return false
  if ('boundaries' in raw) {
    const cuts = raw.boundaries
    if (!Array.isArray(cuts) || cuts.length > 16 || !cuts.every((i, j) =>
      validIndex(i, values.length - 1) && i > 0 && (!j || i > cuts[j - 1]))) return false
  }

  let previous: bigint | undefined
  let step: bigint | undefined
  let precision: number | undefined
  for (const pair of values) {
    if (!Array.isArray(pair) || pair.length !== 2 || !isDecimal(pair[0]) || !isDecimal(pair[1])) return false
    const [x, y] = pair
    const digits = y.split('.')[1]?.length ?? 0
    if ((x.includes('.') && x.endsWith('0')) || digits > 8 || (precision !== undefined && digits !== precision)) return false
    const tick = scaled(x)
    if (previous !== undefined) {
      const distance = tick - previous
      if (distance <= 0n || (step !== undefined && distance !== step)) return false
      step = distance
    }
    previous = tick
    precision = digits
  }
  let delta = scaled(values[target][1]) - scaled(values[initial][1])
  const input = (i: number) => [values[i][0], raw.input_unit].filter(Boolean).join(' ')
  const output = (i: number) => [values[i][1], raw.output_unit].filter(Boolean).join(' ')
  let question = raw.input_label + '从 ' + input(initial) + ' 变为 ' + input(target)
    + '，按显示精度，' + raw.output_label + '会怎样变化？'
  let explanation = raw.output_label + '从 ' + output(initial) + ' 变为 ' + output(target)
    + '，显示值' + changes.get(checkpoint.correct_id) + '。'
  if (raw.observe === 'increments') {
    if (target !== initial + 2) return false
    const middle = initial + 1
    const change = (i: number) => [readingDifference(values[i][1], values[i + 1][1]), raw.output_unit].filter(Boolean).join(' ')
    delta = scaled(values[target][1]) - 2n * scaled(values[middle][1]) + scaled(values[initial][1])
    question = raw.input_label + '从 ' + input(initial) + ' 到 ' + input(middle) + '，再到 ' + input(target)
      + '。第二步和第一步相比，' + raw.output_label + '的增量会怎样变化？'
    explanation = '按显示读数，第一步' + raw.output_label + '变化 ' + change(initial) + '，第二步变化 ' + change(middle) + '。'
  }
  return checkpoint.options.length === changes.size
    && checkpoint.options.every(option => changes.get(option.id) === option.label)
    && checkpoint.correct_id === (delta > 0n ? 'increase' : delta < 0n ? 'decrease' : 'equal')
    && checkpoint.question.replaceAll(' ', '') === question.replaceAll(' ', '')
    && checkpoint.explanation.replaceAll(' ', '') === explanation.replaceAll(' ', '')
}

function validTeaching(value: unknown, checkpoint: Checkpoint) {
  if (!fields(value, 'why', 'hints') && !fields(value, 'why', 'hints', 'transfer')) return false
  const { hints } = value
  return text(value.why, 600) && (!('transfer' in value) || text(value.transfer, 600))
    && hints !== null && typeof hints === 'object' && !Array.isArray(hints)
    && Object.entries(hints).every(([id, hint]) =>
      id !== checkpoint.correct_id && checkpoint.options.some(option => option.id === id) && text(hint, 600))
}

export function isInteractionBlock(raw: unknown): raw is InteractionBlock {
  if (!validTask(raw, true)) return false
  if (!('variant' in raw)) return true
  const { variant } = raw
  return validTask(variant, false) && variant.activity.kind === raw.activity.kind
}

function validTask(raw: unknown, allowVariant: boolean): raw is InteractionBlock {
  const keys = ['type', 'title', 'view', 'version', 'goal', 'sources', 'checkpoint', 'activity']
  if (typeof raw === 'object' && raw) {
    if (allowVariant && 'teaching' in raw) keys.push('teaching')
    if (allowVariant && 'variant' in raw) keys.push('variant')
  }
  if (!fields(raw, ...keys)
    || raw.type !== 'lab' || raw.view !== 'interaction' || raw.version !== 2 || !text(raw.title, 80) || !text(raw.goal, 600)) return false
  const { sources, checkpoint, activity } = raw
  if (!Array.isArray(sources) || !sources.length || sources.length > 4 || !sources.every(isInteractionSource)
    || new Set(sources.map(item => item.id)).size !== sources.length || !isCheckpoint(checkpoint)) return false
  if ('teaching' in raw && !validTeaching(raw.teaching, checkpoint)) return false
  if (!fields(activity, 'kind', 'highlight') && !fields(activity, 'kind', 'highlight', 'criterion', 'contrast')
    && !fields(activity, 'kind', 'highlight', 'focus', 'direction', 'verb')) {
    return validRange(activity, checkpoint)
  }

  const { kind, highlight } = activity
  if (!text(highlight, 600)) return false
  const matches = sources.filter(item => item.quote.includes(highlight))
  const { options, correct_id } = checkpoint
  if (kind === 'relation') {
    const { direction, focus, verb } = activity
    if (!text(verb, 80) || (direction !== 'incoming' && direction !== 'outgoing')) return false
    const subject = options.find(item => item.id === focus)?.label
    const answer = options.find(item => item.id === correct_id)?.label
    if (!subject || !answer || subject === answer) return false
    const incoming = direction === 'incoming'
    const [a, b] = incoming ? [answer, subject] : [subject, answer]
    return matches.some(item => item.quote.split(/[。；;\n]/).some(clause => clause.trim() === highlight))
      && highlight.replace(/\s/g, '') === [a, '直接', verb, b].join('').replace(/\s/g, '')
      && checkpoint.question === (incoming ? '哪个对象直接' + verb + '「' + subject + '」？'
        : '「' + subject + '」直接' + verb + '哪个对象？')
      && checkpoint.explanation === '沿原文所示方向看，「' + a + '」直接' + verb + '「' + b + '」。'
  }
  if (kind !== 'compare' || sources.length !== 2 || options.length !== 2
    || matches.length !== 1 || matches[0].id !== correct_id) return false
  const labels = new Map(options.map(option => [option.id, option.label]))
  if (labels.get(sources[0].id) !== '材料甲' || labels.get(sources[1].id) !== '材料乙') return false
  const answer = labels.get(correct_id)
  if (fields(activity, 'kind', 'highlight')) {
    return checkpoint.question === '哪段材料明确写出了「' + highlight + '」？'
      && checkpoint.explanation === '在' + answer + '中可以直接找到「' + highlight + '」。请对照另一段的条件。'
  }
  const { criterion, contrast } = activity
  if (!text(criterion, 80) || !text(contrast, 600)) return false
  const others = sources.filter(item => item.quote.includes(contrast))
  return others.length === 1 && others[0].id !== correct_id
    && checkpoint.question === '哪段材料符合这一条件？' + criterion
    && checkpoint.explanation === answer + '写的是「' + highlight + '」，' + labels.get(others[0].id) + '写的是「' + contrast + '」。'
}

/** A skip reveals the evidence without a verdict. Invalid data never yields feedback. */
export function evaluatePrediction(lab: InteractionBlock, id: string | null) {
  if (!isInteractionBlock(lab)) return null
  const { options, correct_id } = lab.checkpoint
  const answer = options.find(option => option.id === correct_id)
  const selected = options.find(option => option.id === id)
  if (!answer || (id !== null && !selected)) return null
  return {
    result: id === null ? 'skipped' as const : id === correct_id ? 'correct' as const : 'incorrect' as const,
    selected: selected?.label ?? null,
    answer: answer.label,
  }
}
