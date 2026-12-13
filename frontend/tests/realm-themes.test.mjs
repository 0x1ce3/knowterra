import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chooseRealm, themes, themeBudget } from '../src/lib/realm-themes.ts'

test('realm choice is repeatable and preview is limited to the current catalogue',()=>{
  for(const kind of Object.keys(themes)){
    const pick=(habitat,id)=>chooseRealm(kind,'course','parent','map',habitat,id)
    for(const id of Object.keys(themes[kind])) assert.equal(pick('ember',id),id)
    for(const id of ['constructor','../x',kind==='region'?'seed':'whale'])
      assert.equal(pick('ember',id),pick('ember'))
    assert.ok(['forest','autumn','dream','sakura'].some(h=>pick(h)!==pick('ember')))
  }
})

for(const name of ['folio','whale','loop','seed','dial','moon','mirror','amber']){
  test(name+' fits the Blender scene budget',()=>{
    const file=ext=>readFileSync(new URL('../src/asset-lab/models/realm-'+name+'.'+ext,import.meta.url))
    assert.ok(file('blend').length>0)
    const glb=file('glb')
    const data=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)))
    const poses={dial:['Blink','Tail'],moon:['EarL','EarR'],amber:['Blink','Flutter'],mirror:['Nuzzle']}[name]
    if(poses){
      const animated=data.meshes.find(m=>m.extras?.targetNames)
      assert.deepEqual([...animated.extras.targetNames].sort(),poses)
      assert.equal(animated.primitives[0].targets.length,poses.length)
      assert.ok(data.meshes.every(m=>m.primitives.every(p=>p.attributes.NORMAL!==undefined)))
    }
    const parts=data.nodes.filter(n=>n.mesh!==undefined).flatMap(n=>data.meshes[n.mesh].primitives)
    const triangles=parts.reduce((sum,p)=>sum+data.accessors[p.indices].count/3,0)
    console.log(name,glb.length,triangles,parts.length)
    assert.ok(triangles>0 && triangles<=themeBudget.triangles)
    assert.ok(glb.length<=themeBudget.bytes && parts.length<=themeBudget.calls)
    assert.ok(parts.every(p=>p.attributes.COLOR_0!==undefined))
  })
}
