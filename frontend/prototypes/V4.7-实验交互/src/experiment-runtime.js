// Closed, deterministic calculators. UI text, slider labels and exercise IDs
// never select executable code. All plots and numerical readouts share the same model.
export const orders = ['先序','中序','后序']

export function traceTree({nodes,root}, order) {
  const byId = new Map(nodes.map(node => [node.id,node]))
  const points = [], events = [], output = [], seen = new Set()
  const visit = (id, parent, depth) => {
    if (!byId.has(id) || seen.has(id)) throw Error('树含缺失结点、环或共用子结点')
    seen.add(id)
    const {label,left,right} = byId.get(id)
    const emit = (phase) => {
      if (phase === order) output.push(id)
      const stage = ['进入','左侧处理完，回到','两侧处理完，离开'][phase]
      const action = phase === order ? '记下 ' + label : phase < order ? '暂不输出' : '已记过，跳过'
      const next = phase === 0 ? left : phase === 1 ? right : parent
      const direction = ['向左走到','向右走到','返回'][phase]
      const note = next ? direction + ' ' + byId.get(next)?.label : ['左侧为空','右侧为空','遍历结束'][phase]
      events.push({id,phase,output:[...output],text:stage + ' ' + label + '，' + action + '。' + note + '。'})
    }
    emit(0)
    if (left) visit(left,id,depth+1)
    // In-order placement preserves the side even for a single right child.
    points.push({id,label,parent,depth,index:points.length})
    emit(1)
    if (right) visit(right,id,depth+1)
    emit(2)
  }
  visit(root,null,0)
  if (seen.size !== nodes.length) throw Error('树存在不可达结点')
  return {points,events,byId}
}

export function triangle(x,{offset,amplitude},halfPeriod) {
  const t = x / halfPeriod
  return offset + amplitude * Math.abs(t - 2 * Math.round(t/2))
}

export function partialSum(x,{offset,amplitude},halfPeriod,terms) {
  let sum = 0
  for(let k=1;k<=terms;k++){
    const n = 2*k-1
    sum += Math.cos(n*Math.PI*x/halfPeriod)/(n*n)
  }
  return offset + amplitude*(.5 - 4*sum/(Math.PI*Math.PI))
}

export function waveAt(x,width,mode) {
  if(x<0 || x>width) return {psi:0,density:0}
  const psi = Math.sqrt(2/width)*Math.sin(mode*Math.PI*x/width)
  return {psi,density:psi*psi}
}
export function probability(mode,percent) {
  const r = percent/100, w = 2*mode*Math.PI
  return r - Math.sin(w*r)/w
}

// V2 validates uniform output precision. Subtract integer units first, so
// nearby large decimals never collapse when converting to a screen ratio.
export function readingScale(values) {
  const units=values.map(([,v])=>BigInt(v.replace('.','')))
  let lo=0,hi=0
  for(let i=1;i<units.length;i++){
    if(units[i]<units[lo])lo=i
    if(units[i]>units[hi])hi=i
  }
  const span=units[hi]-units[lo]
  return {min:values[lo][1],max:values[hi][1],
    points:units.map(y=>span?Number(y-units[lo])/Number(span):.5)}
}
