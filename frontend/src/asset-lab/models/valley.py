"""UI-5.1 | Blender 4.5: blender -b -t 4 -P valley.py -- <output-directory>
A continuous walkable catchment. xyz below = east, towards viewer, elevation.
No road, pedestal or prop contributes to the connectivity proof.
"""
import bpy
import bmesh
import json
import random
import sys
from math import cos, sin, exp, hypot, sqrt, tan, radians, pi
from pathlib import Path
from mathutils import Vector, geometry
from mathutils.bvhtree import BVHTree

out = Path(sys.argv[sys.argv.index('--') + 1])
bpy.ops.wm.read_factory_settings(use_empty=True)
rng = random.Random(509)
u = rng.uniform
# Clockwise in the displayed map. A cove at the valley mouth and an inset
# at the eastern pass counterbalance the long, folded western headland.
outline = [
    (-12,-3),(-11,-6.8),(-8,-6.8),(-6,-9.4),(-3,-9.7),(-1,-8.8),
    (2,-9.7),(5,-8.8),(6.4,-7.1),(9.6,-6.5),(11.7,-4.6),(12.3,-1.9),
    (10.46,.3),(12.8,2.3),(11.8,4.5),(9.4,5.3),(8.1,7.4),(4.8,8.6),
    (2.4,6.62),(.7,8.5),(-2.4,8.6),(-4.37,7.3),(-6.9,8),(-9.7,6.2),
    (-10.55,4.45),(-12.9,3.45),(-13.6,.4),(-12.8,-1.5)
]
# Four clearings in route order. W = 2 Blender units.
clearings = [(5.2,-2.9,2.14),(6.2,3.2,.71),(-7.5,.7,1.03),(-.9,4.7,.38)]
W = 2.0


def smooth(a,b,x):
    t=max(0,min(1,(x-a)/(b-a)))
    return t*t*(3-2*t)


def water(y):
    return -3.8 + 1.34*sin(.69*y+.4) + .29*sin(1.16*y-.5)


channel_profile = globals().get('channel_profile')

def height(x,y):
    def hill(a,b,w,d):
        return exp(-((x-a)/w)**2-((y-b)/d)**2)
    def peak(a,b,w,d,h):
        radius=hypot((x-a)/w,(y-b)/d)
        return h*max(0,1-radius)**1.36
    # Soft basin, three overlapping cirques and a shelf on the sunny side.
    h=.17+.042*(6-y)+.10*cos(x*.85+y*.42)+.07*sin(y*1.27)
    h+=.96*hill(-9,-3,4,5)+1.78*hill(7,-4,5.1,4.3)+.57*hill(8,4,4,4)
    h+=smooth(.35,.74,hill(7,-3,5.7,4.5))*.62
    ridge=peak(-5.9,-6.4,5.6,4.9,5.6)+peak(-9.1,-4.6,3.6,4,2.75)
    ridge+=peak(-2.3,-7,4.4,3.9,3.4)+peak(.4,-7.4,3.1,4,2.95)
    ridge+=peak(3.7,-7.2,4.8,3.3,2.45)+peak(10,-3.9,3.8,4.3,2.55)
    ridge+=peak(-11.5,.55,3.4,3.9,2.7)+peak(10,3.3,2.9,3,1.57)
    ridge+=peak(-8,5.5,3.5,2.8,1.76)+peak(3.9,6.8,3,2.5,1.0)
    h+=ridge*(1+.053*sin(x*3.1+y*1.6)+.045*cos(x*1.2-y*3.7))
    # Meandering channel widens downstream and carves into the valley floor.
    d=abs(x-water(y))
    channel=1-smooth(.28,1.36+.023*y,d)
    h-=channel*(.29+.08*hill(-4,3,2,2))*smooth(-5,-2,y)
    h+=.095*sin(x*1.07-y*.46)*cos(x*.61+y*1.24)
    for cx,cy,z in clearings:
        t=smooth(1.45,3.95,hypot(x-cx,y-cy))
        h=z+(h-z)*t
    # Grade the inner basin continuously into the high rim. A wide apron
    # links the sunny shoulder and the floodplain without a stair or neck.
    low=.64+.045*(-y)+1.62*hill(5.9,-3.5,5.2,4.4)+.32*hill(-8,0,3.5,4)
    low-=channel*.30
    low+=.08*sin(.9*x+.6*y)
    for cx,cy,z in clearings:
        low=z+(low-z)*smooth(1.06,3.7,hypot(x-cx,y-cy))
    basin=max(smooth(8.1,11.5,abs(x)),smooth(3.2,6.9,-y),smooth(4.9,7.7,y))
    # A broken line of exposed strata above the gentler walkable bowl.
    ledge = smooth(2.7,3.9,-y) * hill(-4,-5.4,6,2.5)
    fold = .13*sin(2.36*x+.84*y)+.18*cos(x-2*y)
    shoulder = smooth(7,9,x+.35*y) + smooth(8.1,10,-x-.29*y)
    z=low+(h-low)*basin
    upper= .40*smooth(.3,.7,ledge)+.64*ledge+min(1.0,shoulder)*(.67+fold)
    z+=upper+ridge*.24*basin
    q=z+fold+.18*y
    t=smooth(.28,.9,upper)*.65
    z+=t*(smooth(.38,.63,q%1)-q%1)
    for cx,cy,a in clearings:
        z=a+(z-a)*smooth(1.22,3.36,hypot(x-cx,y-cy))
    return channel_profile(x,y,z,d,smooth) if channel_profile else z


def coast():
    p=[Vector(v) for v in outline]
    for i,b in enumerate(p):
        a,c,d=p[i-1],p[(i+1)%len(p)],p[(i+2)%len(p)]
        n=round((c-b).length/.55)
        for j in range(n):
            t=j/n
            q=(2*b+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-a-3*c+d)*t*t*t)*.5
            yield q*(1+u(-.012,.012))


border=list(coast())
count=len(border)
rim=[(i,(i+1)%count) for i in range(count)]
points=border+[Vector((x,y)) for x,y,_ in clearings]
for j in range(-27,28):
    for i in range(-33,34):
        q=Vector(((i+.5*(j%2))*.44+u(-.125,.125),j*.381+u(-.11,.11)))
        if all((q-b).length>.34 for b in points[:count+4]):
            points.append(q)
verts,_,faces,*_=geometry.delaunay_2d_cdt(points,rim,[list(range(count))],1,.00001)
top=[(v.x,v.y,height(v.x,v.y)) for v in verts]
edge_index={tuple(v):i for i,v in enumerate(verts)}
loop=[edge_index[tuple(v)] for v in border]
triangles=[tuple(f) for f in faces]
assert all(len(f)==3 for f in triangles)
top_count=len(faces)
shades=[.55 for v in top]
# Erosion bands follow the entire coastline. Lower rings tuck into a single keel.
profiles=[(1.002,.18,.49),(1,.39,.31),(.987,.47,.18),(1.006,.63,.32),
          (1.001,1.4,.275),(.96,1.82,.22),(.94,2.04,.155),(.89,2.3,.235),
          (.80,3.5,.161),(.61,4.68,.135),(.38,5.6,.12),(.17,6.35,.115)]
for k,(r,drop,shade) in enumerate(profiles):
    below=[]
    for i,(x,y) in enumerate(border):
        theta=i*2*pi/count
        j=sin(8*theta+.3)+.4*cos(15*theta)+.3*sin(32*theta)
        f=sin(2*pi*i/count*19)+.59*cos(2*pi*i/count*41)
        radius=r+(min(k,6)*.002)*j+min(.006,k*.001)*f
        # Differential erosion: exposed shelves retreat into the cliff on
        # sheltered flanks. Keep layer depth strictly increasing at each sample.
        exposure=smooth(-.2,.86,cos(5*theta)+.52*sin(12*theta))
        if k<4:
            radius=1+(radius-1)*exposure-.004*k*(1-exposure)
            shade_here=shade*exposure+(.36-.025*k)*(1-exposure)
        else:
            shade_here=shade
        radius+=min(.034,k*.007)*sin(22*theta+.49)*min(1,(12-k)/4)
        depth=drop*(1+(.42*cos(4*theta)+.23*sin(13*theta))*exp(-drop*.42))
        z=height(x,y)*max(0,1-depth/3)-depth
        z+=min(.98,drop*.22)*j + min(.7,k*.057)*f
        z-=drop*.24*(.6+.38*sin(theta*3+.5))
        below.append(len(top))
        top.append((x*radius,y*radius,z))
        shades.append(shade_here*(1+.17*sin(i*1.17)+.18*cos(theta*22)))
    for i,j in rim:
        triangles.extend([(loop[i],below[i],below[j]),(loop[i],below[j],loop[j])])
    loop=below
tip=len(top)
top.append((0,0,-7.2))
shades.append(.10)
triangles.extend((loop[i],tip,loop[j]) for i,j in rim)

mesh=bpy.data.meshes.new('Valley')
mesh.from_pydata([(x,-y,z) for x,y,z in top],[],triangles)
bm=bmesh.new()
bm.from_mesh(mesh)
bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=.000001)
bmesh.ops.delete(bm,geom=[v for v in bm.verts if not v.link_faces],context='VERTS')
bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
assert all(e.is_manifold for e in bm.edges)
assert all(f.calc_area()>1e-7 for f in bm.faces)
bm.to_mesh(mesh)
bm.free()
mesh.update()
obj=bpy.data.objects.new('Valley',mesh)
bpy.context.collection.objects.link(obj)
# Validate the actual shared-edge graph before any extras or renders.
surf=list(mesh.polygons)[:top_count]
centers=[f.center.xy for f in surf]
walk={i for i,f in enumerate(surf) if f.normal.z>=cos(radians(39))}
adj=[set() for f in surf]
owners={}
for i,f in enumerate(surf):
    for e in f.edge_keys:
        if e in owners:
            j=owners[e]
            adj[i].add(j)
            adj[j].add(i)
        else:
            owners[e]=i
starts=[]
for x,y,z in clearings:
    p=Vector((x,-y))
    ring=[i for i,c in enumerate(centers) if (c-p).length<.9]
    assert ring and min(surf[i].normal.z for i in ring)>=cos(radians(15))
    starts.append(min(ring,key=lambda i:(centers[i]-p).length))


def reach(allowed):
    queue=[starts[0]]
    seen=set(queue)
    for i in queue:
        for j in adj[i]:
            if j in allowed and j not in seen:
                queue.append(j)
                seen.add(j)
    return len(set(starts)&allowed&seen)


# Erode from exterior and all steep-face boundaries, using projected distances
# to the actual boundary segments, plus a triangle radius for a conservative test.
segments=set()
for i in walk:
    for e in surf[i].edge_keys:
        if not any(j in walk and e in surf[j].edge_keys for j in adj[i]):
            segments.add(e)
safe=set(walk)
for a,b in segments:
    va,vb=mesh.vertices[a].co.xy,mesh.vertices[b].co.xy
    d=vb-va
    for i in list(safe):
        delta=centers[i]-va
        if abs(delta.x)>4 or abs(delta.y)>4:continue
        t=max(0,min(1,delta.dot(d)/d.length_squared))
        if (delta-d*t).length<.75*W+max((mesh.vertices[v].co.xy-centers[i]).length for v in surf[i].vertices):
            safe.remove(i)
print('LAND',top_count,len(walk),len(safe),reach(walk),reach(safe),flush=True)
print('anchors',[(tuple(centers[i]),i in safe) for i in starts], flush=True)
assert reach(walk)==reach(safe)==4
# Clay tonal variation and baked contact shading. No external texture.
bvh=BVHTree.FromPolygons([v.co for v in mesh.vertices],[p.vertices[:] for p in mesh.polygons])
crossings=[(a,b) for a,b in bvh.overlap(bvh) if a<b and not set(mesh.polygons[a].vertices)&set(mesh.polygons[b].vertices)]
print("Non-adjacent intersections:", len(crossings))
if crossings: print([(tuple(mesh.polygons[a].center),tuple(mesh.polygons[b].center)) for a,b in crossings][:4])
assert not crossings
colors=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
shade_map={tuple(Vector((x,-y,z))):s for (x,y,z),s in zip(top,shades)}
for v in mesh.vertices:
    x,y,z=v.co
    i=edge_index.get((x,-y))
    shade=shade_map[tuple(v.co)]
    if i is not None:
        slope=1-max(0,v.normal.z)
        shade=(.39+.029*z-.34*slope)*(.86+.14*cos(y*.7+x*.58))
        if y<3:shade-=.235*(1-smooth(.17,.65,abs(x-water(-y))))
    occlusion=0
    for k in range(20):
        h=(k+.5)/20
        r=sqrt(1-h*h)
        direction=Vector((cos(k*2.4)*r,sin(k*2.4)*r,h))
        if direction.dot(v.normal)<0:direction.negate()
        dist=bvh.ray_cast(v.co+v.normal*.014,direction,3.2)[3]
        if dist is not None:occlusion+=1-dist/3.2
    shade=max(.048,shade)*(1-.92*occlusion/20)
    if i is not None:
        ray=Vector((-.91,.22,.68)).normalized()
        light=0
        for j in range(12):
            vj=(ray+Vector((u(-.11,.11),u(-.095,.095),u(-.125,.125)))).normalized()
            light+=bvh.ray_cast(v.co+v.normal*.025,vj,13)[3] is None
        shade*=.49+.51*light/12
    colors.data[v.index].color=(shade,shade,shade,1)
mat=bpy.data.materials.new('Clay')
mat.use_nodes=True
nodes=mat.node_tree.nodes
node=nodes.new('ShaderNodeVertexColor')
node.layer_name='Color'
shader=nodes.get('Principled BSDF')
shader.inputs['Roughness'].default_value=.94
mat.node_tree.links.new(node.outputs[0],shader.inputs['Base Color'])
mesh.materials.append(mat)
if __name__ == '__main__':
    bpy.ops.export_scene.gltf(filepath=str(out/'valley.glb'),export_format='GLB',
                              export_vertex_color='ACTIVE',export_animations=False,export_yup=True)
    (out/'valley.json').write_text(json.dumps(dict(anchors=[(x,z,y) for x,y,z in clearings],
        faces=top_count,walkable=len(walk),eroded=len(safe),margin=.75*W,
        reached=[reach(walk),reach(safe)]),indent=2)+'\n',encoding='utf8')
