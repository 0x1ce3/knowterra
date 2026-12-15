import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {composeWorld,clearance,envelope,radius} from '../src/lib/world-recipe.ts'
import {mounts,wonders} from '../src/lib/island-plan.ts'

function course(n,dense=false){
  return new Map(Array.from({length:n},(_,i)=>['map-'+i,{
    id:'map-'+i,climate:'grove',coastSlot:i,seed:1,slots:[0,1,2,3],
    clusterSizes:dense?[3,3,3,3]:undefined,
  }]))
}
const land=i=>i.relief??i.climate
test('legacy courses remain intact and reseeding is independent of iteration order',()=>{
  const original=course(4)
  assert.deepEqual(composeWorld(original,'').islands,original)
  const result=composeWorld(original,'云海')
  assert.deepEqual(result,composeWorld(new Map([...original].reverse()),'云海'))
  assert.notDeepEqual(result,composeWorld(original,'云海2'))
  assert.deepEqual(original,course(4))
  assert.notDeepEqual(composeWorld(original,'🌙'),composeWorld(original,'🌍'))
  const missing=land(result.islands.get('map-0'))
  const recovered=composeWorld(original,'云海',new Set([missing]))
  assert.notEqual(land(recovered.islands.get('map-0')),missing)
  for(const [id,item] of result.islands) if(id!=='map-0') assert.deepEqual(recovered.islands.get(id),item)
})

test('100 seeds per scenario: island decisions, repeat = duplicate terrain or assigned hero',()=>{
  for(const [label,n,dense] of [['standard',4,false],['dense',8,true],['missing',4,false],['fallback',4,false],['exhausted',4,false]]){
    const original=course(n,dense)
    const stats={first:0,repair:0,fallback:0,failed:0,repeat:0}
    for(let i=0;i<100;i++){
      const code='W85-'+i
      const missing=new Set(label==='missing'?[composeWorld(original,code).islands.get('map-0').wonder]:
        label==='fallback'?Object.keys(wonders):label==='exhausted'?Object.keys(mounts):[])
      const {islands,audit}=composeWorld(original,code,missing)
      assert.deepEqual({islands,audit},composeWorld(original,code,missing))
      const forms=new Set(),heroes=new Set(),tones=new Set()
      for(const row of audit){
        stats[row.status]++
        if(row.status==='failed') continue
        const item=islands.get(row.id)
        assert.deepEqual(item.slots,original.get(row.id).slots)
        assert.deepEqual(item.clusterSizes,original.get(row.id).clusterSizes)
        assert.ok(!missing.has(land(item))&&!missing.has(item.wonder))
        if(forms.has(land(item)) || (item.wonder&&heroes.has(item.wonder))) stats.repeat++
        forms.add(land(item))
        if(!item.wonder)continue
        heroes.add(item.wonder)
        assert.ok(!tones.has(item.habitat))
        tones.add(item.habitat)
        assert.ok(item.wonderScale>=.58 && item.wonderScale<=clearance(land(item),item.wonder,item))
      }
      assert.ok([...islands.values()].filter(v=>v.vista==='falls').length<=1)
      if(label==='missing') for(const [id,item] of composeWorld(original,code).islands)
        if(id!=='map-0') assert.deepEqual(islands.get(id),item)
    }
    console.log(label,n*100,JSON.stringify(stats))
    assert.equal(stats.repeat,0)
    assert.equal(stats.failed,label==='exhausted'?400:0)
    if(label==='fallback') assert.equal(stats.fallback,400)
    if(['standard','dense','missing'].includes(label)) assert.equal(stats.fallback,0)
  }
})

test('asset bounds include terrain and landmark vertices at both LODs',async()=>{
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
  const {Vector3}=await import('three')
  for(const id of [...Object.keys(radius),...Object.keys(envelope)]) for(const far of [false,true]){
    const name=far?(id in radius?'atlas-'+id:id+'-far'):id
    const data=readFileSync(new URL('../src/asset-lab/models/'+name+'.glb',import.meta.url))
    const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'')
    scene.updateMatrixWorld(true)
    const point=new Vector3()
    scene.traverse(obj=>{
      if(!obj.isMesh)return
      const attr=obj.geometry.attributes.position
      for(let i=0;i<attr.count;i++){
        point.fromBufferAttribute(attr,i)
        point.applyMatrix4(obj.matrixWorld)
        assert.ok(Math.hypot(point.x,point.z)<=(radius[id]??envelope[id][point.y<.65?0:1]),name)
      }
    })
  }
})

test('course decisions survive reload, preview, invalid keys and a missing asset',()=>{
  const base=course(2)
  const entry=(terrain,wonder,habitat)=>({design:{reasons:[],applied:{
    terrain,wonder,habitat,wall:'roots',flora:habitat,air:habitat,vista:'none',
  }}})
  const atlas={edition:'atlas91-1',seed:'stable',by_map:{'map-0':'a','map-1':'b'},
    islands:{a:entry('lagoon','jelly','cloud'),b:entry('crescent','droplet','sakura')}}
  const load=(src,missing)=>composeWorld(base,'',missing,src).islands
  const result=load(atlas)
  assert.equal(land(result.get('map-0')),'lagoon')
  assert.equal(result.get('map-0').wonder,'jelly')
  assert.equal(result.get('map-1').wonder,'droplet')
  assert.deepEqual(load(JSON.parse(JSON.stringify(atlas))),result)
  assert.deepEqual(composeWorld(base,'preview',undefined,atlas),composeWorld(base,'preview'))
  assert.deepEqual(load({...atlas,edition:'older'}),base)
  const recovered=load(atlas,new Set(['jelly']))
  assert.notEqual(recovered.get('map-0').wonder,'jelly')
  assert.deepEqual(recovered.get('map-1'),result.get('map-1'))
  for(const invalid of ['constructor','https://example.invalid/a',['jelly']]){
    atlas.islands.a.design.applied.wonder=invalid
    const repaired=load(atlas)
    assert.ok(Object.hasOwn(wonders,repaired.get('map-0').wonder))
    assert.deepEqual(repaired.get('map-1'),result.get('map-1'))
  }
})
