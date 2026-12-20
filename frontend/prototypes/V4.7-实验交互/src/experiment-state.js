import { useLayoutEffect, useMemo, useState } from 'react'
import { controlDefs } from './experiment-dsl'

const memory = new Map()
const indexIn = (n,length) => Number.isInteger(n) && n>=0 && n<length ? n : 0

export function stateKey(lab,{project,learner,node,origin}) {
  // Retain the full identity in the saved record to reject even a hash collision.
  // Deliberately independent of page, theme and renderer instance.
  const identity=JSON.stringify([project,learner,node,origin,lab])
  let hash=2166136261
  for(let i=0;i<identity.length;i++) hash=Math.imul(hash^identity.charCodeAt(i),16777619)
  return {key:'knowterra.experiment.v47.'+(hash>>>0).toString(36),identity}
}

export function restore(lab,raw) {
  const controls = lab.models.map((model,i)=>Object.fromEntries(
    Object.entries(controlDefs(model)).map(([name,[min,max,step,initial]])=>{
      const v=raw?.controls?.[i]?.[name]
      return [name,Number.isFinite(v)&&v>=min&&v<=max&&Number.isInteger((v-min)/step)?v:initial]
    })
  ))
  const answers=lab.tasks.map((task,i)=>{
    const known=id=>task.options.some(o=>o.id===id)
    const a=raw?.answers?.[i]
    if(!known(a?.first)||!known(a?.last)) return null
    return {first:a.first,last:a.last}
  })
  return {controls,answers,page:indexIn(raw?.page,lab.steps.length),task:indexIn(raw?.task,lab.tasks.length)}
}
function read(lab,{key,identity}){
  let record=memory.get(key)
  try{record??=JSON.parse(localStorage.getItem(key))}catch{}
  return restore(lab,record?.identity===identity?record.state:null)
}
export function useExperimentState(lab,scope) {
  const storage=useMemo(()=>stateKey(lab,scope),[lab,scope])
  const [state,set]=useState(()=>read(lab,storage))
  const [temporary,warn]=useState(false)
  // Only the currently mounted instance owns the timer. Flush on unmount,
  // pagehide and tab hiding, including the very last drag position.
  useLayoutEffect(()=>{
    let dirty=false
    function flush(){
      if(!dirty)return
      dirty=false
      const record=memory.get(storage.key)
      try{localStorage.setItem(storage.key,JSON.stringify(record))}
      catch{warn(true)}
    }
    function hide(){if(document.hidden)flush()}
    const owner={change(next){
      memory.delete(storage.key)
      memory.set(storage.key,{identity:storage.identity,state:next})
      if(memory.size>40)memory.delete(memory.keys().next().value)
      dirty=true
      clearTimeout(owner.timer)
      owner.timer=setTimeout(flush,180)
    }}
    storage.owner=owner
    window.addEventListener('pagehide',flush)
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      clearTimeout(owner.timer)
      flush()
      window.removeEventListener('pagehide',flush)
      document.removeEventListener('visibilitychange',hide)
    }
  },[storage])
  useLayoutEffect(()=>{storage.owner.change(state)},[state,storage])
  return [state,set,temporary]
}
