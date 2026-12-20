const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {buildSync}=require('../../node_modules/esbuild')
const raw=require('./src/experiments.json')
const {outputFiles}=buildSync({
  stdin:{contents:"export * from './src/experiment-runtime';export * from './src/experiment-dsl';export * from './src/experiment-state'",resolveDir:__dirname},
  bundle:true,platform:'node',write:false,format:'cjs',alias:{'@':path.resolve('../../src')}
})
// Compile the same source as the page, never code from a course file.
const engine=new (require('node:module').Module)('experiment')
engine._compile(outputFiles[0].text,'experiment.cjs')
const {compileExperiment:compile,traceTree,probability,waveAt,partialSum,triangle,stateKey,restore}=engine.exports
const copy=i=>structuredClone(raw[i])
const near=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<tol,a+' != '+b)
const output=(model,i)=>traceTree(model,i).events.at(-1).output.join('')
const [tree,series,wave]=raw.map(compile)
assert.deepEqual([0,1,2].map(i=>output(tree.model,i)),['ABDFECGHI','DBEFAGHCI','DEFBHGICA'])
const events=traceTree(tree.model,0).events
assert.equal(events.length,27)
assert.equal(events[5].output.join(''),'ABD')
assert.equal(events[5].id,'B')
assert.equal(events[6].output.join(''),'ABDF')
const fresh=copy(0)
fresh.model={kind:'binary',root:'X',nodes:[{id:'X',label:'甲',right:'Y'},{id:'Z',label:'丙'},{id:'Y',label:'乙',left:'Z'}]}
fresh.tasks=[]
fresh.steps=[{heading:'新课',body:'长说明。'.repeat(5000)}]
assert.equal(output(compile(fresh).model,1),'XZY')
assert.equal(compile(fresh).steps[0].body.length,20000)
assert.equal(output(tree.models[tree.taskModels[1]],1),'XZY')
assert.equal(series.models[series.taskModels[1]].halfPeriod,3)
assert.equal(wave.models[wave.taskModels[1]].side,'right')
console.log('PASS original traversals, left/right, return vs output, new asymmetric tree, unabridged text')
for(const n of [1,3,7,16]){
  let expected=2.5
  for(let k=1;k<2*n;k+=2)expected-=4/(k*Math.PI)**2
  near(partialSum(0,series.model,1,n),expected)
  near(partialSum(.5,series.model,1,n),2.5)
  near(partialSum(1,series.model,1,n),5-expected)
}
for(const L of [1,1.25,3,4]){
  near(triangle(L,series.model,L),3)
  near(triangle(2*L,series.model,L),2)
  near(partialSum(.235,series.model,L,7),partialSum(.235+2*L,series.model,L,7))
}
const other=copy(1)
other.model={...other.model,offset:5,amplitude:3}
near(partialSum(1,compile(other).model,2,2),6.5)
console.log('PASS 1/3/7/16 nonzero terms, peaks, corners, period and changed amplitude')
for(const width of [1,1.75,2,4])for(let mode=1;mode<=6;mode++)for(const end of [0,25,37,50,100]){
  let total=0
  for(let i=0;i<4000;i++){
    const dx=width*end/400000
    const sample=waveAt((i+.5)*dx,width,mode)
    near(sample.psi**2,sample.density)
    total+=sample.density*dx
  }
  near(total,probability(mode,end),1e-7)
}
assert(waveAt(1.5,2,2).psi<0)
near(probability(1,25),.25-1/(2*Math.PI))
near(probability(1,50),.5)
console.log('PASS 120 independent numerical integrals vs analytic probabilities and sign change')
for(const [i,mutate] of [
  [0,t=>t.model.nodes[1].left='missing'],[0,t=>t.model.nodes[0].left='A'],
  [0,t=>t.model.nodes[3].right='D'],[0,t=>t.model.nodes.pop()],
  [0,t=>t.model.nodes[1].id='A'],[0,t=>delete t.model.nodes[0].right],
  [0,t=>t.tasks[0].answer='missing'],[0,t=>delete t.tasks[0].options[0].hint],
  [1,t=>t.model.terms=0],[1,t=>t.model.halfPeriod=1.02],[1,t=>t.model.kind='binary'],
  [1,t=>t.model.terms=Infinity],[1,t=>t.model.expression='alert(1)'],[1,t=>t.source.pages=[0]],
  [2,t=>t.model.mode=1.5],[2,t=>t.model.width=0],[2,t=>t.tasks[0].options[0].inspect[0].value=9],
  [0,t=>t.steps[0].inspect[1].value=30],[2,t=>t.tasks[1].model.side='bottom'],[0,t=>t.tasks[1].model.order=3],
  [2,t=>t.tasks[0].options[0].inspect[0].name='constructor'],[2,t=>t.version=9],
]){
  const x=copy(i);mutate(x);assert.throws(()=>compile(x));compile(copy(i))
}
const scope={project:'新课',learner:'甲',node:'单元',origin:'file'}
const key=stateKey(tree,scope).key
for(const property of Object.keys(scope))assert.notEqual(key,stateKey(tree,{...scope,[property]:'乙'}).key)
assert.notEqual(key,stateKey({...tree,title:'更新'},scope).key)
const saved=restore(tree,{controls:[{cursor:5,order:-1}],answers:[{first:'b',last:'f'},{first:'X',last:'xzy'}],page:5,task:0})
assert.deepEqual(saved,{page:0,task:0,controls:[{cursor:5,order:0},{cursor:0,order:1}],answers:[{first:'b',last:'f'},null]})
console.log('PASS 22 invalid/valid pairs, state isolation, invalid storage recovery')
const sample=require('./example-reading.json')
const {readingScale}=engine.exports
assert.deepEqual(readingScale([['0','-3.0'],['1','-1.0'],['2','-2.0']]).points,[0,1,.5])
assert.deepEqual(readingScale([['0','0'],['1','0']]).points,[.5,.5])
assert.deepEqual(readingScale([['0','999999999999.00000000'],['1','999999999999.00000001']]).points,[0,1])
compile(sample)
const bad=structuredClone(sample);bad.checkpoint.correct_id='equal'
assert.throws(()=>compile(bad))
const history='../../../.data/ab/teaching-1.2/replay.json'
if(fs.existsSync(history)){
  const samples=JSON.parse(fs.readFileSync(history,'utf8')).blocks
  let total=0
  for(const b of samples){
    try{compile(b);total++}catch{console.log('Rejected history:',b.title)}
  }
  console.log('History v2 accepted',total,'/',samples.length)
  assert.equal(total,samples.length)
}
console.log('PASS v2 range and inconsistent answer rejection')
