import test from 'node:test'
import assert from 'node:assert/strict'
import {placeSites} from '../prototypes/V4.7-实验交互/src/marker-layout.js'

const site = (x,y,priority=0) => ({x,y,priority,width:240,height:36,wasFull:false})
test('a pinned index occludes a site instead of pushing it to the edge',()=>{
  const sites = [site(110,210),site(367,200),site(-5,300),site(245,340,5)]
  placeSites(sites,1440,900,[{left:16,top:72,right:336,bottom:632}])
  assert.deepEqual(sites.map(s=>[s.x,s.span]),[[245,0],[110,0],[367,36],[-5,0]])
})
test('keyboard focus gets first choice and falls back to a short name on mobile',()=>{
  const sites = [site(108,300),site(100,300,5),site(165,480),site(150,640)]
  placeSites(sites,390,844,[])
  assert.deepEqual(sites.map(s=>s.span),[164,0,240,36])
})
test('ordinary labels keep adjacent icons available across a full pan',()=>{
  for(let dx=-600;dx<600;dx+=3){
    const sites=Array.from({length:28},(_,i)=>site(dx+i*64,250+Math.sin(i)*26))
    placeSites(sites,1440,900,[])
    assert.ok(sites.filter(s=>s.span>36).length<=4)
    for(const [i,s] of sites.entries()){
      assert.equal(s.x,dx+i*64)
      assert.equal(s.span>0,s.x>=24&&s.x<=1416)
      if(s.span)for(const t of sites.slice(i+1))if(t.span)
        assert.ok(Math.abs(s.y-t.y)>=42 || Math.abs(s.x-t.x)>=(s.span+t.span)/2+6)
    }
  }
})
