// Run offline with Node after re-exporting terrain. No runtime raycasts.
import {readFileSync,writeFileSync} from 'node:fs'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {Raycaster,Vector3} from 'three'
const file = name => new URL(name,import.meta.url)
const json = name => JSON.parse(readFileSync(file(name+'.json')))
const forms=json('landforms'), old={grove:json('valley').anchors,...json('climates')}
const result={}
for(const key of [...Object.keys(old),...Object.keys(forms)]) {
  const {anchors,paths={},exclusion=[],landmark=[0,1,-1.3]}=forms[key]??{anchors:old[key]}
  const avoid=[...anchors.map(([x,,z])=>[x,z,2.44]),...exclusion.map(([x,z,r])=>[x,z,r+.55]),
    ...Object.values(paths).flat().map(([x,,z])=>[x,z,1.13]),[landmark[0],landmark[2],3.65]]
  const data=readFileSync(file(key+'.glb'))
  const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'')
  scene.updateMatrixWorld(true)
  const ray=new Raycaster(new Vector3(),new Vector3(0,-1,0))
  const sites=result[key]=[]
  for(let j=0;j<1400&&sites.length<24;j++){
    const a=j*2.39996323,r=6.2+((j*43)%103)*.065
    const x=r*Math.cos(a),z=r*.81*Math.sin(a)
    if(avoid.some(([u,v,d])=>Math.hypot(x-u,z-v)<d))continue
    if(key==='grove'&&Math.abs(x+3.8-1.34*Math.sin(.69*z+.4)-.29*Math.sin(1.16*z-.5))<1.24)continue
    ray.ray.origin.set(x,15,z)
    const hit=ray.intersectObject(scene.getObjectByName('Valley')??scene,true)[0]
    if(!hit||hit.point.y<-.15||hit.point.y>4.2||hit.face.normal.transformDirection(hit.object.matrixWorld).y<.83)continue
    const c=hit.object.geometry.attributes.color, i=hit.face.a
    if(c&&c.getZ(i)>c.getX(i)*1.6&&c.getY(i)>c.getX(i)*1.45&&key!=='fjord')continue
    sites.push(hit.point.toArray().map(v=>+v.toFixed(3)))
    avoid.push([x,z,sites.length<9?2.45:1.58])
  }
  console.log(key,sites.length)
}
writeFileSync(file('planting.json'),JSON.stringify(result)+'\n')
