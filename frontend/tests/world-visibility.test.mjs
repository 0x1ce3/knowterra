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

test('distant crowns keep their vertex data, restore covered detail and respect world scale',()=>{
 const group=new T.Group()
 group.scale.set(1.5,1.5,1)
 const forest=new T.BufferGeometry()
 forest.setAttribute('position',new T.BufferAttribute(new Float32Array(36000*3),3))
 forest.userData.buried=[[0,3],[9,15],[35997,36000]]
 const mesh=new T.Mesh(forest,new T.MeshLambertMaterial())
 mesh.castShadow=true
 group.add(mesh)
 const camera=new T.OrthographicCamera(-40,40,40,-40,.1,100)
 camera.position.z=40
 camera.updateMatrixWorld()
 const update=prepareVisibility(group)
 const index=forest.index
 assert.equal(forest.groups[0].count,36000)
 update(camera,230)
 assert.equal(forest.groups[0].count,36000)
 update(camera,300)
 const {start,count}=forest.groups[0]
 assert.equal(count,35988)
 assert.deepEqual(Array.from(index.array.slice(start,start+7)),[3,4,5,6,7,8,15])
 assert.equal(index.array[start+count-1],35996)
 update(camera,230)
 assert.equal(forest.groups[0].count,count)
 update(camera,48)
 assert.equal(forest.groups[0].count,36000)
 assert.equal(forest.index,index)
})
