import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluatePrediction, inspectEvidence, isInteractionBlock, isInteractionSource, observeRange, readingDifference } from '../src/lib/interaction.ts'
import { guidance, initialAttempt, readSession, saveSession, sessionKey, updateAttempt } from '../src/lib/interaction-guidance.ts'

const range = {
  type: 'lab', title: '阶梯电费', view: 'interaction', version: 2, goal: '比较分界两侧的电费。',
  sources: [{ id: 'rate', material_id: 'rates', page: 1, quote: '前 100 度每度 0.50 元，超出部分每度 0.80 元。' }],
  activity: {
    kind: 'range', input_label: '用电量', input_unit: '度', output_label: '电费', output_unit: '元',
    initial: 0, target: 2, values: [['99', '49.50'], ['100', '50.00'], ['101', '50.80']],
  },
  checkpoint: {
    question: '用电量从 99 度变为 101 度，按显示精度，电费会怎样变化？',
    options: [{ id: 'decrease', label: '减小' }, { id: 'equal', label: '不变' }, { id: 'increase', label: '增大' }],
    correct_id: 'increase', explanation: '电费从 49.50 元变为 50.80 元，显示值增大。',
  },
}

const compare = {
  type: 'lab', title: '对照实验', view: 'interaction', version: 2, goal: '找出只有一个条件变化的实验。',
  sources: [
    { id: 'one', material_id: 'notes-a', page: 4, quote: '改变光照强度和温度，保持水量不变。' },
    { id: 'two', material_id: 'notes-b', page: 4, quote: '只改变光照强度，保持温度和水量不变。' },
  ],
  activity: { kind: 'compare', highlight: '只改变光照强度' },
  checkpoint: {
    question: '哪段材料明确写出了「只改变光照强度」？',
    options: [{ id: 'two', label: '材料乙' }, { id: 'one', label: '材料甲' }],
    correct_id: 'two', explanation: '在材料乙中可以直接找到「只改变光照强度」。请对照另一段的条件。',
  },
}

const relation = {
  type: 'lab', title: '调用关系', view: 'interaction', version: 2, goal: '区分调用者与被调用者。',
  sources: [{ id: 'trace', material_id: 'tree', page: 6, quote: 'K 返回 S。S 直接调用 P。' }],
  activity: { kind: 'relation', highlight: 'S 直接调用 P', focus: 'node_P', verb: '调用', direction: 'incoming' },
  checkpoint: {
    question: '哪个对象直接调用「P」？',
    options: [{ id: 'node_K', label: 'K' }, { id: 'node_S', label: 'S' }, { id: 'node_P', label: 'P' }],
    correct_id: 'node_S', explanation: '沿原文所示方向看，「S」直接调用「P」。',
  },
}

function assertRejected(lab) {
  assert.equal(isInteractionBlock(lab), false, `Accepted invalid lab: ${JSON.stringify(lab)?.slice(0, 700)}`)
  assert.equal(evaluatePrediction(lab, lab?.checkpoint?.correct_id), null)
  assert.equal(evaluatePrediction(lab, null), null)
}

const coached = {
  ...compare,
  teaching: {
    why: '只能改变一个条件，另一个条件也变了就无法判断光照的影响。',
    hints: { one: '数一数材料甲改变了几个条件？' },
    transfer: '换一个条件试试。',
  },
  variant: {
    ...compare, title: '独立试一题', goal: '检查温度是否也随光照变化。',
    activity: { kind: 'compare', highlight: '改变光照强度和温度' },
    checkpoint: {
      ...compare.checkpoint, correct_id: 'one',
      question: '哪段材料明确写出了「改变光照强度和温度」？',
      explanation: '在材料甲中可以直接找到「改变光照强度和温度」。请对照另一段的条件。',
    },
  },
}

test('reopening the same exercise restores both attempts, scoped to learner, version and content', () => {
  const scope = ['student-A', 'project', 'node', 'delivery-1', 'page']
  const keyFor = (fields, lab) => sessionKey(JSON.stringify(fields), JSON.stringify(lab))
  const key = keyFor(scope, coached)
  const store = new Map()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  const initial = readSession(null, coached)
  try {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
      getItem: id => store.get(id), setItem: (id, value) => store.set(id, value),
    } })
    const state = { practice: true,
      main: { phase: 'resolved', first: 'one', selected: 'two' },
      extra: { phase: 'reconsider', first: 'two', selected: 'two', clue: true } }
    saveSession(null, coached, state)
    assert.equal(store.size, 0)
    saveSession(key, coached, state)
    assert.deepEqual(JSON.parse(JSON.stringify(readSession(key, coached))), state)
    assert.doesNotMatch(key + store.get(key), /student-A|原文|光照|材料|one|two|correct_id/)
    for (let i = 0; i < scope.length; i++) {
      const other = scope.map((s, j) => i === j ? s + '-new' : s)
      assert.deepEqual(readSession(keyFor(other, coached), coached), initial)
    }
    assert.deepEqual(readSession(keyFor(scope, { ...coached, goal: '新目标' }), coached), initial)
    const saved = JSON.parse(store.get(key))
    for (const bad of ['{', 'null', 'z'.repeat(513),
      ...[{ selected: 42 }, { first: -1 }, { phase: 'predict' }, { selected: 1, phase: 'reconsider' }]
        .map(patch => JSON.stringify({ ...saved, main: { ...saved.main, ...patch } }))]) {
      store.set(key, bad)
      assert.deepEqual(readSession(key, coached), initial)
    }
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw Error('blocked') } })
    assert.doesNotThrow(() => saveSession(key, coached, state))
    assert.deepEqual(readSession(key, coached), initial)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else delete globalThis.sessionStorage
  }
})

test('coaching accepts only wrong-option hint IDs and one fully verified same-kind follow-up', () => {
  assert.equal(isInteractionBlock(coached), true)
  for (const variant of [range, coached, { ...coached.variant, teaching: coached.teaching },
    { ...coached.variant, checkpoint: compare.checkpoint }]) assertRejected({ ...coached, variant })
  for (const hints of [{ two: '错误位置' }, { missing: '找不到选项' }, { one: 123 }, null]) {
    assertRejected({ ...coached, teaching: { ...coached.teaching, hints } })
  }
})

test('wrong prediction, second clue and correction preserve the first choice without exposing a solution', () => {
  assert.equal(guidance(coached, initialAttempt), undefined)
  assert.equal(updateAttempt(coached, initialAttempt, { type: 'reveal' }), initialAttempt)
  assert.equal(updateAttempt(coached, initialAttempt, { type: 'choose', id: 'unknown' }), initialAttempt)
  const wrong = updateAttempt(coached, initialAttempt, { type: 'choose', id: 'one' })
  assert.deepEqual(wrong, { phase: 'reconsider', first: 'one', selected: 'one' })
  assert.equal(guidance(coached, wrong), coached.teaching.hints.one)
  assert.equal(updateAttempt(coached, wrong, { type: 'choose', id: 'two' }), wrong)
  const clue = updateAttempt(coached, wrong, { type: 'clue' })
  assert.notEqual(guidance(coached, clue), guidance(coached, wrong))
  assert.doesNotMatch(guidance(coached, clue), /材料乙|只改变光照强度/)
  const retry = updateAttempt(coached, clue, { type: 'retry' })
  assert.deepEqual(retry, { phase: 'predict', first: 'one' })
  const right = updateAttempt(coached, retry, { type: 'choose', id: 'two' })
  assert.deepEqual(right, { phase: 'resolved', first: 'one', selected: 'two' })
  assert.equal(updateAttempt(coached, right, { type: 'retry' }).first, 'one')
  const independent = updateAttempt(coached.variant, initialAttempt, { type: 'choose', id: 'one' })
  assert.deepEqual(independent, { phase: 'resolved', first: 'one', selected: 'one' })
  assert.equal(right.selected, 'two')
})

test('uncertainty, explicit reveal and skip never invent a first answer', () => {
  const unsure = updateAttempt(relation, initialAttempt, { type: 'uncertain' })
  assert.equal(unsure.phase, 'reconsider')
  assert.match(guidance(relation, unsure), /调用/)
  const clue = updateAttempt(relation, unsure, { type: 'clue' })
  assert.match(guidance(relation, clue), /右边/)
  assert.equal(clue.first, undefined)
  for (const shown of [updateAttempt(relation, unsure, { type: 'reveal' }),
    updateAttempt(relation, initialAttempt, { type: 'skip' })]) {
    assert.equal(shown.phase, 'resolved')
    assert.equal(shown.first, null)
    assert.equal(shown.selected, undefined)
    const retry = updateAttempt(relation, shown, { type: 'retry' })
    assert.equal(updateAttempt(relation, retry, { type: 'choose', id: 'node_S' }).first, null)
  }
})

test('legacy labs offer task-specific clues and explicit answer leaks fall back to the same guidance', () => {
  const wrong = updateAttempt(compare, initialAttempt, { type: 'choose', id: 'one' })
  for (const one of ['正确答案为材料乙', compare.checkpoint.explanation]) {
    const unsafe = { ...compare, teaching: { why: '核查条件。', hints: { one } } }
    assert.equal(guidance(unsafe, wrong), guidance(compare, wrong))
  }
  const rates = { ...range, activity: { ...range.activity, boundaries: [1] } }
  const lower = updateAttempt(rates, initialAttempt, { type: 'choose', id: 'decrease' })
  const equal = updateAttempt(rates, initialAttempt, { type: 'choose', id: 'equal' })
  assert.match(guidance(rates, lower), /更小/)
  assert.match(guidance(rates, equal), /相等/)
  const clue = guidance(rates, updateAttempt(rates, lower, { type: 'clue' }))
  assert.match(clue, /100 度/)
  assert.doesNotMatch(clue, /50\.80|增大/)
})

test('step comparisons preserve signs and scale, and jumps must have two neighbors', () => {
  assert.equal(readingDifference('49.50', '50.00'), '+0.50')
  assert.equal(readingDifference('50.00', '50.80'), '+0.80')
  assert.equal(readingDifference('999999999999.99999999', '999999999999.99999998'), '−0.00000001')
  assert.equal(readingDifference('-1', '-1'), '0')
  assert.equal(readingDifference('-2.50', '0.10'), '+2.60')
  const jumps = boundaries => ({ ...range, activity: { ...range.activity, boundaries } })
  assert.equal(isInteractionBlock(jumps([1])), true)
  for (const invalid of [[0], [2], ['1'], [1, 1], [1.2], null]) assertRejected(jumps(invalid))
})

test('prediction uses stable option IDs, skip has no verdict, unknown choices yield no feedback', () => {
  assert.equal(isInteractionBlock(range), true)
  assert.deepEqual(evaluatePrediction(range, 'increase'), { result: 'correct', selected: '增大', answer: '增大' })
  assert.deepEqual(evaluatePrediction(range, 'equal'), { result: 'incorrect', selected: '不变', answer: '增大' })
  assert.deepEqual(evaluatePrediction(range, null), { result: 'skipped', selected: null, answer: '增大' })
  for (const id of ['增大', 'unknown', '', 0, undefined]) assert.equal(evaluatePrediction(range, id), null)
  assert.deepEqual(range.activity.values[1], ['100', '50.00'])
})

test('compare follows the matching quote across files on the same page and reordered options', () => {
  assert.deepEqual(evaluatePrediction(compare, 'one'), { result: 'incorrect', selected: '材料甲', answer: '材料乙' })
  const reordered = structuredClone(compare)
  reordered.checkpoint.options.reverse()
  assert.equal(evaluatePrediction(reordered, 'two').result, 'correct')
  assertRejected({ ...compare, sources: compare.sources.slice(1) })
  assertRejected({ ...compare, sources: [...compare.sources].reverse() })
  for (const highlight of ['光照强度', '材料以外的条件', ' ', '改变光照强度和温度']) {
    assertRejected({ ...compare, activity: { kind: 'compare', highlight } })
  }
})

test('relation reveals a literal passage and grades the selected node by ID', () => {
  assert.deepEqual(evaluatePrediction(relation, 'node_S'), { result: 'correct', selected: 'S', answer: 'S' })
  const missing = structuredClone(relation)
  missing.sources[0].quote = 'K 返回 S。K 直接调用 P。'
  assertRejected(missing)
  const invalid = structuredClone(relation)
  invalid.checkpoint.options[0].id = 'node K'
  assertRejected(invalid)
  assertRejected({ ...relation, activity: { ...relation.activity, direction: 'outgoing' } })
  assertRejected({ ...relation, checkpoint: { ...relation.checkpoint, correct_id: 'node_K' } })
  assertRejected({ ...relation, checkpoint: { ...relation.checkpoint, question: '哪个对象被直接调用？' } })
})

test('invalid or ambiguous source references cannot be graded', () => {
  const [source] = relation.sources
  assert.equal(isInteractionSource(source), true)
  for (const patch of [{ page: 0 }, { page: 1.5 }, { page: '6' }, { page: 2 ** 53 },
    { id: '' }, { material_id: null }, { quote: '  ' }, { extra: 1 }]) {
    assert.equal(isInteractionSource({ ...source, ...patch }), false)
    assertRejected({ ...relation, sources: [{ ...source, ...patch }] })
  }
  const sources = Array.from({ length: 5 }, (_, i) => ({ ...source, id: String(i), page: i + 1 }))
  assert.equal(isInteractionBlock({ ...relation, sources: sources.slice(0, 4) }), true)
  for (const invalid of [[], null, [source, source], sources]) assertRejected({ ...relation, sources: invalid })
})

test('source page and identifier limits match the compiled protocol', () => {
  const edge = { ...relation.sources[0], id: 'A' + '_'.repeat(47), material_id: 'a' + '-'.repeat(47), page: 200 }
  assert.equal(isInteractionBlock({ ...relation, sources: [edge] }), true)
  for (const patch of [{ page: 201 }, { id: '_invalid' }, { id: edge.id + '0' }, { material_id: 'ABC' },
    { material_id: '../notes' }, { material_id: edge.material_id + '0' }]) {
    assertRejected({ ...relation, sources: [{ ...edge, ...patch }] })
  }
  for (const id of ['-bad', '_hidden', 'z'.repeat(49)]) {
    const lab = structuredClone(relation)
    lab.checkpoint.options[0].id = id
    assertRejected(lab)
  }
})

test('unsupported protocols, uncompiled logic and ambiguous answers fail closed', () => {
  for (const value of [null, undefined, [], {}, { ...range, view: 'bfs' }, { ...range, version: 1 }, { ...range, goal: '' },
    { ...range, activity: { ...range.activity, expression: ['unknown', 'x', 1] } },
    { ...compare, activity: { ...compare.activity, kind: 'unknown' } }]) assertRejected(value)

  const { options } = relation.checkpoint
  for (const patch of [{ question: '' }, { explanation: null }, { correct_id: 'missing' },
    { options: [options[1]] }, { options: [...options, { id: 'node_S', label: 'Q' }] },
    { options: [...options, { id: 'node_Q', label: ' K ' }] }]) {
    assertRejected({ ...relation, checkpoint: { ...relation.checkpoint, ...patch } })
  }
})

function readings(values, initial, target, correct_id) {
  const [x1, y1] = values[initial]
  const [x2, y2] = values[target]
  const direction = range.checkpoint.options.find(option => option.id === correct_id).label
  return {
    ...range, title: '比较读数', goal: '判断相邻或相隔两处读数的变化方向。',
    sources: [{ id: 'table', material_id: 'samples', page: 1, quote: '横轴表示输入，纵轴表示读数。' }],
    activity: { kind: 'range', values, initial, target, input_label: '输入', output_label: '读数',
      input_unit: '', output_unit: '' },
    checkpoint: { options: range.checkpoint.options, correct_id,
      question: `输入从 ${x1} 变为 ${x2}，按显示精度，读数会怎样变化？`,
      explanation: `读数从 ${y1} 变为 ${y2}，显示值${direction}。` },
  }
}

test('direction compares the displayed decimals exactly, including tiny differences and reverse moves', () => {
  const low = ['999999999999.999999999998', '999999999999.99999998']
  const high = ['999999999999.999999999999', '999999999999.99999999']
  assert.equal(Number(low[0]), Number(high[0]))
  assert.equal(Number(low[1]), Number(high[1]))
  for (const [values, initial, target, correct_id] of [
    [[low, high], 0, 1, 'increase'],
    [[low, high], 1, 0, 'decrease'],
    [[['-0.1', '-0.01'], ['0', '0.00'], ['0.1', '-0.01']], 0, 2, 'equal'],
  ]) {
    const lab = readings(values, initial, target, correct_id)
    assert.equal(evaluatePrediction(lab, correct_id).result, 'correct')
    assertRejected({ ...lab, checkpoint: { ...lab.checkpoint, correct_id: correct_id === 'equal' ? 'increase' : 'equal' } })
  }
})

test('the range includes its last tick and rejects out-of-bounds, malformed or duplicate ticks', () => {
  const values = Array.from({ length: 1001 }, (_, i) => [String(i), String(i)])
  assert.equal(isInteractionBlock(readings(values, 0, 1000, 'increase')), true)
  for (const patch of [{ initial: -1 }, { target: 1.5 }, { target: 3 }, { target: 0 }, { input_label: ' ' },
    { output_unit: null }, { values: [...values, ['1001', '1001']] }]) {
    assertRejected({ ...range, activity: { ...range.activity, ...patch } })
  }
  const [first, , last] = range.activity.values
  for (const tick of [null, [], ['100'], first, last, ['98', '50.00'], ['100.0', '50.00'], ['1e2', '50.00'],
    ['100', 50], ['100', '-0.00'], ['100', '50.0'], ['100', '050.00'], ['100', 'NaN']]) {
    assertRejected({ ...range, activity: { ...range.activity, values: [first, tick, last] } })
  }
  assertRejected(readings([['0', '0.000000000'], ['1', '0.000000001']], 0, 1, 'increase'))
  assertRejected(readings([['0', '0'], ['0.0000000000001', '1']], 0, 1, 'increase'))
})

test('input steps must be uniform even when both endpoints and the direction are valid', () => {
  const lab = readings([['-0.3', '3'], ['-0.1', '1'], ['0.1', '1'], ['0.3', '3']], 0, 3, 'equal')
  assert.equal(isInteractionBlock(lab), true)
  lab.activity.values[1][0] = '-0.100000000001'
  assertRejected(lab)
})

test('equal gains are not a flat total, and prediction must compare two adjacent steps', () => {
  const lab = readings([['0', '1'], ['1', '3'], ['2', '5']], 0, 2, 'increase')
  assert.equal(evaluatePrediction(lab, 'increase').result, 'correct')
  lab.activity.observe = 'increments'
  assertRejected(lab)
  Object.assign(lab.checkpoint, {
    correct_id: 'equal', question: '输入从 0 到 1，再到 2。第二步和第一步相比，读数的增量会怎样变化？',
    explanation: '按显示读数，第一步读数变化 +2，第二步变化 +2。',
  })
  assert.equal(evaluatePrediction(lab, 'equal').result, 'correct')
  lab.activity.target = 1
  assertRejected(lab)
})

test('reordering direction options is safe but exchanging their labels invalidates grading', () => {
  assertRejected({ ...range, activity: { ...range.activity, input_unit: '千瓦' } })
  assertRejected({ ...range, checkpoint: { ...range.checkpoint, explanation: '电费为 50.08 元。' } })
  const lab = structuredClone(range)
  lab.checkpoint.options.reverse()
  assert.equal(evaluatePrediction(lab, 'increase').selected, '增大')
  lab.checkpoint.options[0].label = '减小'
  lab.checkpoint.options[2].label = '增大'
  assertRejected(lab)
})

test('moving the cursor changes the local explanation, not the original checkpoint', () => {
  const a = { ...range.activity, boundaries: [1], values: [...range.activity.values, ['102', '51.60']] }
  const lab = { ...range, activity: a }
  assert.equal(isInteractionBlock(lab), true)
  const before = structuredClone(lab)
  const cut = observeRange(a, 1)
  assert.deepEqual(cut.steps.map(s => s.calculation), ['50.00 − 49.50 = +0.50 元', '50.80 − 50.00 = +0.80 元'])
  assert.match(cut.observation, /分界.*第二步的增量比第一步大/)
  const next = observeRange(a, 2)
  assert.match(next.total, /\+1\.30 元/)
  assert.match(next.observation, /两步的增量相同/)
  assert.deepEqual(lab, before)
  assert.equal(evaluatePrediction(lab, 'increase').result, 'correct')
})

test('pinning a comparison point changes only the signed total, not neighbors or the prediction', () => {
  const before = observeRange(range.activity, 1)
  const pinned = observeRange(range.activity, 1, 2)
  assert.match(pinned.total, /参照点 101 度.*−0\.80 元/)
  assert.equal(pinned.comparison.calculation, '50.00 − 50.80 = −0.80 元')
  assert.deepEqual(before.steps, pinned.steps)
  assert.equal(observeRange(range.activity, 1, 9), null)
  assert.deepEqual(observeRange(range.activity, 1), before)
  assert.equal(evaluatePrediction(range, 'increase').result, 'correct')
})

test('decimal observations compare signed displayed differences without floating point loss', () => {
  const a = { ...range.activity, values: [['1', '999999999999.99999999'], ['2', '999999999999.99999998'],
    ['3', '999999999999.99999996']] }
  assert.match(observeRange(a, 1).observation, /比第一步小/)
  assert.match(observeRange(a, 2).total, /−0\.00000003 元/)
  const negative = { ...a, values: [['1', '-3.0'], ['2', '-2.0'], ['3', '-3.0']] }
  assert.equal(observeRange(negative, 1).steps[0].calculation, '(-2.0) − (-3.0) = +1.0 元')
  assert.match(observeRange(negative, 2).total, /显示值相同/)
})

test('endpoints and two-point activities never manufacture a second change', () => {
  for (const i of [0, 2]) assert.equal(observeRange(range.activity, i).steps.length, 1)
  for (const i of [-1, 1.1, 3, NaN]) assert.equal(observeRange(range.activity, i), null)
  const a = { ...range.activity, target: 1, values: range.activity.values.slice(0, 2) }
  assert.match(observeRange(a, 1).observation, /无法比较/)
})

test('a wrong relation is a hypothesis, direction and endpoints come from the current task', () => {
  assert.equal(inspectEvidence(relation, undefined, false).from, '？')
  assert.equal(inspectEvidence(relation, 'node_K', false).from, 'K')
  assert.equal(inspectEvidence(relation, 'node_K', true).from, 'S')
  const outgoing = { ...relation, activity: { ...relation.activity, focus: 'node_S', direction: 'outgoing' },
    checkpoint: { ...relation.checkpoint, question:'「S」直接调用哪个对象？', correct_id:'node_P' } }
  assert.equal(isInteractionBlock(outgoing), true)
  assert.equal(inspectEvidence(outgoing, undefined, false).to, '？')
  assert.equal(inspectEvidence(outgoing, 'node_K', true).to, 'P')
})

test('evidence switching never discloses decisive wording before resolution or invents a contrast', () => {
  assert.equal(inspectEvidence(compare, 'one', false), undefined)
  assert.equal(inspectEvidence(compare, 'one', true).quote, undefined)
  assert.equal(inspectEvidence(compare, undefined, true).quote, compare.activity.highlight)
  const pair = { ...compare, activity: { ...compare.activity, contrast: '改变光照强度和温度', criterion: '只有光照变化' },
    checkpoint: { ...compare.checkpoint, question:'哪段材料符合这一条件？只有光照变化',
      explanation:'材料乙写的是「只改变光照强度」，材料甲写的是「改变光照强度和温度」。' } }
  assert.equal(isInteractionBlock(pair), true)
  assert.equal(inspectEvidence(pair, 'one', true).quote, pair.activity.contrast)
  assert.equal(inspectEvidence(pair, 'invalid', true), undefined)
  assert.equal(inspectEvidence(pair, 'two', true).label, '材料乙')
})
