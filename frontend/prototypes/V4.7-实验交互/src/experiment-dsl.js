import schema from '../experiment-dsl.schema.json'
import examples from './experiments.json'
import { isInteractionBlock } from '@/lib/interaction'
import { traceTree } from './experiment-runtime'

// Only the small keyword subset used in the bundled schema is supported.
// Never resolve refs from user input or interpret user-supplied expressions.
function validate(rule,value) {
  if (rule.$ref) return validate(schema.$defs[rule.$ref.split('/').pop()],value)
  if (rule.oneOf) return rule.oneOf.filter(choice=>validate(choice,value)).length===1
  if (rule.enum) return rule.enum.includes(value)
  if ('const' in rule) return rule.const===value
  switch(rule.type) {
    case 'object': return value!==null && typeof value==='object' && !Array.isArray(value)
      && rule.required.every(k=>Object.hasOwn(value,k))
      && Object.keys(value).every(k=>Object.hasOwn(rule.properties,k) && validate(rule.properties[k],value[k]))
    case 'array': return Array.isArray(value) && value.length >= (rule.minItems??0)
      && value.length <= (rule.maxItems??Infinity) && value.every(v=>validate(rule.items,v))
    case 'string': return typeof value==='string' && new RegExp(rule.pattern).test(value)
    case 'integer': if(!Number.isSafeInteger(value)) return false
      // fall through
    case 'number': return Number.isFinite(value) && value >= (rule.minimum??-Infinity)
      && value <= (rule.maximum??Infinity) && (!rule.multipleOf || Number.isInteger(value/rule.multipleOf))
    default: return false
  }
}
function distinct(items,key) {
  const keys=items.map(item=>item[key].trim())
  if(new Set(keys).size!==keys.length) throw Error('重复的标识或名称 ' + key)
}

function fromLegacy(value) {
  if (!isInteractionBlock(value)) throw Error('原有交互块的证据、题目或数据不一致')
  const blocks = value.variant ? [value,value.variant] : [value]
  // Keep variant readings and their checkpoint together. Never use the
  // base task's correct_id or hints with a transfer question.
  return {
    id:'interaction-v2',title:value.title,goal:value.goal,
    models:blocks.map(b=>b.activity),
    sources:blocks.map(b=>({material:b.sources.map(s=>s.material_id).join(' · '),pages:b.sources.map(s=>s.page)})),
    blocks,taskModels:blocks.map((_,i)=>i),
    steps:blocks.map((b,i)=>({heading:i?'换个条件再判断':'从材料找依据',body:(i?value.teaching?.transfer:b.teaching?.why)||b.sources.map(s=>s.quote).join('　')})),
    tasks:blocks.map((b,i)=>({
      id:'task'+i,question:b.checkpoint.question,answer:b.checkpoint.correct_id,
      explanation:b.checkpoint.explanation,
      options:b.checkpoint.options.map(o=>({...o,hint:b.teaching?.hints?.[o.id]}))
    }))
  }
}

// File-size protection is separate from the amount of teaching content per page.
export const maxImportBytes = 512*1024
function checkInspection(inspect,model){
  if(!inspect)return
  const controls=controlDefs(model)
  distinct(inspect,'name')
  for(const {name,value} of inspect){
    if(!Object.hasOwn(controls,name)) throw Error('提示引用不存在的控件')
    const [min,max,step]=controls[name]
    if(value<min || value>max || !Number.isInteger((value-min)/step))throw Error('提示的观察值超出实验范围')
  }
}

export function compileExperiment(value) {
  if(value?.version===2) return fromLegacy(value)
  if(!validate(schema,value)) throw Error('请检查版本、来源、模型字段、参数范围和步长。只接受实验 JSON。')
  const models=[value.model], taskModels=[]
  for(const step of value.steps)checkInspection(step.inspect,value.model)
  distinct(value.tasks,'id')
  for(const t of value.tasks) {
    distinct(t.options,'id')
    distinct(t.options,'label')
    // A new case can have a different tree, domain or observation window.
    // Tasks without an override keep the current teaching experiment in place.
    taskModels.push(t.model ? models.push(t.model)-1 : 0)
    for(const o of t.options)checkInspection(o.inspect,t.model??value.model)
    if(!t.options.some(o=>o.id===t.answer)||t.options.some(o=>o.id!==t.answer&&!o.hint))
      throw Error('题目缺少有效答案或针对错项的提示')
  }
  for(const model of models)if(model.kind==='binary'){
    distinct(model.nodes,'id')
    distinct(model.nodes,'label')
    traceTree(model,0)
  }
  return {...value,models,taskModels,sources:[value.source]}
}

export function controlDefs(model) {
  // kind is bound to its own controls. The content author supplies values,
  // never a second competing list of control names, ranges or units.
  switch(model.kind) {
    case 'binary': return {order:[0,2,1,model.order??0],cursor:[0,model.nodes.length*3-1,1,0]}
    case 'triangle-series': return {terms:[1,16,1,model.terms],halfPeriod:[1,4,.25,model.halfPeriod]}
    case 'sine-state': return {endpointPercent:[0,100,1,model.endpointPercent],mode:[1,6,1,model.mode],width:[1,4,.25,model.width]}
    case 'range': return {index:[0,model.values.length-1,1,model.initial]}
    default: return {}
  }
}
export const exampleLabs = examples.map(compileExperiment)
export const initialLab = () => {
  const id=new URLSearchParams(location.search).get('lab')
  return exampleLabs.some(l=>l.id===id)?id:null
}
