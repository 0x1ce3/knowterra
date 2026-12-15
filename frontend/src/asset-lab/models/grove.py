"""Blender 4.5. Bake paths and a ford into the opt-in traversal valley."""
from pathlib import Path
from math import exp, hypot, sin
from heapq import heappop, heappush
from random import Random
import runpy
import bpy
from mathutils import Vector

base=runpy.run_path(str(Path(__file__).with_name('meadow.py')))
mesh,colors,clearings,valley,water,level,ground,stone,finish,pigment,out,smooth=(
    base[k] for k in 'mesh colors clearings valley water level ground stone finish pigment out smooth'.split())
verts={i for f in valley['surf'] for i in f.vertices}
xy={i:Vector((mesh.vertices[i].co.x,-mesh.vertices[i].co.y)) for i in verts}
height={i:mesh.vertices[i].co.z for i in verts}
links={i:set() for i in verts}
for f in valley['surf']:
    for a,b in f.edge_keys:
        links[a].add(b)
        links[b].add(a)

tree=(.42,-1.36)
trees=base['trees']
def cost(i):
    x,y=xy[i]
    bank=abs(x-water(y))
    return (1+9*smooth(1.06,.57,bank)
            +25*smooth(1.65,.8,hypot(x-tree[0],y-tree[1]))
            +max(12*smooth(h*.58,h*.22,hypot(x-a,y-b)) for a,b,h in trees))

costs={i:cost(i) for i in verts}
def segment(a,b):
    start,end=[min(verts,key=lambda i:(xy[i]-Vector(p)).length) for p in (a,b)]
    dist={start:0}
    parent={}
    todo=[(0,start)]
    while todo:
        _,i=heappop(todo)
        if i==end:break
        for j in sorted(links[i]):
            d=xy[j]-xy[i]
            slope=abs(height[j]-height[i])/d.length
            if slope>.79:continue
            bend=0 if i==start else 1-d.normalized().dot((xy[i]-xy[parent[i]]).normalized())
            weight=d.length*(costs[j]+3*slope*slope+1.1*bend)
            total=dist[i]+weight
            if total>=dist.get(j,float('inf')):continue
            parent[j]=i
            dist[j]=total
            heappush(todo,(total+(xy[j]-xy[end]).length,j))
    path=[end]
    while path[-1]!=start:path.append(parent[path[-1]])
    return [xy[i] for i in reversed(path)]


hub=(2.6,1.6)
pre,mid,post,entry=[(x,y) for x,y,z in clearings]
ford=water(.38)
routes=[[pre,(3.55,-1.85),(3.76,-.3),hub],[mid,(4.4,2.98),hub],
        [entry,(.48,3.18),hub],[post,(-5.7,-.15),(ford-1.03,.38)],
        [(ford+1.03,.38),(.25,.55),hub]]
paths=[]
for route in routes:
    line=[]
    for a,b in zip(route,route[1:]):
        line.extend(segment(a,b)[1 if line else 0:])
    for _ in range(3):
        line=[line[0]]+[(a+2*b+c)/4 for a,b,c in zip(line,line[1:],line[2:])]+[line[-1]]
    paths.extend(line)

rng=Random(672)
for i in sorted(verts):
    x,y=xy[i]
    dist=min((p-xy[i]).length for p in paths)
    edge=abs(x-water(y))
    c=Vector(colors.data[i].color[:3])
    if edge>.64:
        wear=smooth(.84+.095*sin(x*3+y*4),.18,dist)
        c=c.lerp(pigment('e7be78')*rng.uniform(.62,.87),wear)
    for a,b,size in [(*tree,1.56)]+[(a,b,.99) for a,b,_ in clearings]:
        c*=1-.85*exp(-((x-a-.22)**2+(y-b+.04)**2)/size**2)
    colors.data[i].color=(*c,1)

for i,p in enumerate(paths):
    x,y=p
    if i%3 or abs(x-water(y))<.94:continue
    for _ in range(2):
        a,b=x+rng.uniform(-.25,.25),y+rng.uniform(-.19,.19)
        r=rng.uniform(.06,.18)
        stone(a,b,ground(a,b),r,r*.75,.044,pigment('d4b891'))
for i in range(-3,4):
    x,y=ford+i*.35,.38+.071*sin(i*2)
    stone(x,y,max(level(y)+.022,ground(x,y)),.211,.26,.12,pigment('b09b77'))
finish('Ford')
print('Junction and ford',len(paths),ground(*tree))
bpy.ops.export_scene.gltf(filepath=str(out/'grove.glb'),export_format='GLB',
    export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)
