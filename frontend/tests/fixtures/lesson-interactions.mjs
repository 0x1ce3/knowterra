export const range = {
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

export const compare = {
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

export const relation = {
  type: 'lab', title: '调用关系', view: 'interaction', version: 2, goal: '区分调用者与被调用者。',
  sources: [{ id: 'trace', material_id: 'tree', page: 6, quote: 'K 返回 S。S 直接调用 P。' }],
  activity: { kind: 'relation', highlight: 'S 直接调用 P', focus: 'node_P', verb: '调用', direction: 'incoming' },
  checkpoint: {
    question: '哪个对象直接调用「P」？',
    options: [{ id: 'node_K', label: 'K' }, { id: 'node_S', label: 'S' }, { id: 'node_P', label: 'P' }],
    correct_id: 'node_S', explanation: '沿原文所示方向看，「S」直接调用「P」。',
  },
}

export const coached = {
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
