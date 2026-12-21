import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {prepareVisibility} from '../prototypes/V4.7-实验交互/src/visibility.js'

test('far and close surveys share vertex buffers and always restore full detail',()=>{
 const group=new T.Group()
 const grid=new T.PlaneGeometry(100,100,100,100)
 const light=new T.BufferAttribute(new Uint8Array(2*101*101),2,true)
 grid.setAttribute('discovery',light)
 const mesh=new T.Mesh(grid,new T.MeshLambertMaterial())
 group.add(mesh)
 const cam=new T.OrthographicCamera(-80,80,80,-80,.1,100)
 cam.position.set(0,0,50);cam.updateMatrixWorld()
 const update=prepareVisibility(group)
 const idx=grid.index
 for(let i=0;i<4;i++){
   update(cam,235);assert.equal(grid.groups[0].count,15000)
   update(cam,193);assert.equal(grid.groups[0].count,15000)
   update(cam,42);assert.equal(grid.groups[0].count,60000)
   assert.equal(grid.index,idx)
   assert.equal(grid.attributes.discovery,light)
 }
 cam.position.x=300;cam.updateMatrixWorld()
 update(cam,42)
 assert.equal(grid.groups.length,0)
})
