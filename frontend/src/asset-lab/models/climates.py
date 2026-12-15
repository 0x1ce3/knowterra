"""Blender 4.5: blender -b -P climates.py -- frontend/src/asset-lab/models
Build two closed, vertex-painted landscapes. XY in design space, height up.
"""
import bpy
import bmesh
import json
import sys
from random import Random
from pathlib import Path
from math import cos, sin, exp, hypot, pi, radians
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from heapq import heappush, heappop

out = Path(sys.argv[sys.argv.index('--')+1])
tau = 2*pi


def fade(a,b,t):
    v=max(0,min(1,(t-a)/(b-a)))
    return v*v*(3-2*v)


def rgb(code):
    return Vector([(int(code[i:i+2],16)/255)**2.2 for i in (0,2,4)])


def build(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    snow=name=='fjord'
    rng=Random(427 if snow else 901)
    u=rng.uniform
    anchors=([(5.3,-3,1.72),(6.5,3,.99),(-7.2,.16,1.46),(.25,4.44,.62)] if snow else
             [(5.7,-2.5,1.38),(7,3.64,.87),(-7.34,1.14,1.78),(-1.16,4.8,1.14)])

    def coast(a):
        if snow:
            r=1+.083*sin(5*a-.9)+.077*sin(9*a+.3)+.033*cos(15*a)
            r-=.29*exp(-((a-1.95)/.15)**2)
            return (12.18*r*cos(a),9.58*r*sin(a))
        r=1+.088*sin(3*a+1.1)+.046*cos(7*a)+.02*sin(14*a)
        return (12.74*r*cos(a)+1.2*sin(2*a),8.42*r*sin(a)-1.28*cos(2*a))

    def channel(y):
        return -3.45+.55*cos(.72*y)

    def bay(x,y):
        return abs(x-channel(y)+max(0,y-3.85)*.6)/(1.01+.159*y+.13*sin(2.41*y)) if y>-3.3 else 9

    def relief(x,y):
        def hill(a,b,w,d):
            return exp(-((x-a)/w)**2-((y-b)/d)**2)
        fold=.09*sin(3*x-y)+.06*cos(5*y+x)
        if snow:
            h=1.12-.105*y+.21*sin(.82*x+.37*y)+.13*sin(1.56*y)+.06*fold
            for a,b,w,d,z in [(-8,-5,4.5,4.4,5.15),(-10.7,-3,2.6,3.3,2.13),
                              (1.4,-6,4.1,4,6.21),(3.5,-6.7,2.89,2.5,2.8),
                              (10.4,-1,3.3,5,2.8),(-8.6,5.3,3.7,3.2,1.77)]:
                q=hypot((x-a)/w,(y-b)/d)
                h+=z*max(0,1-q)**1.18*(1+fold)
            h+=.44*hill(-6,3,3,4)
            cut=fade(-3.3,-.7,y)*fade(1.49,.88,bay(x,y))
            h=h*(1-cut)+cut*(.092+.012*sin(4*x))
        else:
            h=.83+.33*sin(.9*x+.66*y+.5*sin(y))+.16*cos(x*.6-1.33*y)
            h+=.14*sin(3*x+y)*sin(.3*y)+.34*hill(-6,3,2.6,4)
            for a,b,w,d,z in [(-8.4,-4.64,3.85,3.5,4.1),(-11,-1.9,3,3.7,1.8),
                              (8.7,-4.8,4.9,3.55,2.9),(10.56,1.32,3.67,2.84,1.73),
                              (2.55,7.4,3.33,2.52,1.32)]:
                q=(abs((x-a)/w)**3+abs((y-b)/d)**3)**(1/3)+fold*.38
                h+=z*(.24*fade(1.23,.94,q)+.39*fade(.91,.74,q)+.37*fade(.71,.58,q))
            h+=.58*hill(-.5,-4,5,2.7)
        for a,b,z in anchors:
            h=z+(h-z)*fade(1.31,3.23,hypot(x-a,y-b))
        return h

    vertices=[]
    faces=[]
    colors=[]
    def vertex(x,y,z,col):
        vertices.append((x,-y,z))
        colors.append(col)
        return len(vertices)-1

    def join(a,b):
        for i in range(len(a)):
            faces.extend([(a[i-1],b[i-1],b[i]),(a[i-1],b[i],a[i])])

    count=168
    top=vertex(0,0,relief(0,0),rgb("ffffff"))
    loop=[top]*count
    for j in range(1,41):
        ring=[]
        for i in range(count):
            a=tau*(i+u(-.18,.18))/count
            x,y=coast(a)
            r=(j+u(-.17,.17))/40
            x,y=x*r,y*r
            ring.append(vertex(x,y,relief(x,y),rgb("ffffff")))
        if j==1:
            faces.extend((0,ring[i-1],ring[i]) for i in range(count))
        else:join(loop,ring)
        loop=ring
    rim=loop
    surface=len(vertices)
    surface_faces=len(faces)
    bands=([(1,.23,'ebfafa'),(.996,.43,'98daf3'),(.981,.51,'388ac7'),(.992,.75,'57cfe1'),
            (.99,1.08,'339ac3'),(.986,1.14,'b3f5ff'),(.985,1.22,'409ec5'),(.987,1.93,'317cab'),(.95,2.18,'98e6ef'),(.94,2.36,'4385a9'),(.89,3.4,'2c608b'),
            (.71,4.15,'20335f'),(.39,5.61,'222550'),(.18,6.24,'111832')] if snow else
           [(1.003,.21,'efab55'),(.99,.36,'ba5529'),(.961,.55,'852f23'),(.968,.72,'e57f32'),
            (.97,1.34,'c54a21'),(.94,1.45,'812a20'),(.928,1.74,'e88739'),(.89,2.58,'a64028'),
            (.83,2.81,'632735'),(.68,4.38,'83303b'),(.43,5.48,'4c2137'),(.19,5.9,'321f39')])
    for radius,drop,tone in bands:
        ring=[]
        for i,k in enumerate(rim):
            x,y,h=vertices[k]
            a=tau*i/count
            wave=.38*cos(9*a)+.63*sin(4*a)+.25*cos(35*a)
            z=h*max(0,1-drop/2.54)-drop+min(drop*.31,1.3)*wave + (.09*sin(11*a+drop)*min(1,drop) if snow else 0)
            ring.append(vertex(x*radius,-y*radius,z,rgb(tone)*(.57+.21*cos(29*a)+.12*sin(6*a))))
        join(loop,ring)
        loop=ring
    tip=vertex(0,0,-6.75,rgb("211b33"))
    faces.extend((loop[i-1],loop[i],tip) for i in range(count))
    graph=[set() for i in range(surface)]
    for a,b,c in faces[:surface_faces]:
        for i,j in ((a,b),(b,c),(c,a)):
            graph[i].add(j)
            graph[j].add(i)
    def nearest(x,y):
        return min(range(surface),key=lambda i:hypot(vertices[i][0]-x,vertices[i][1]+y))

    # Actual shared edges, no decorative meshes in the walkability check.
    def route(start,end):
        cost={start:0}
        todo=[(0,start)]
        prev={}
        while todo:
            value,i=heappop(todo)
            if i==end:break
            if value>cost[i]:continue
            x,y,z=vertices[i]
            for k in sorted(graph[i]):
                a,b,h=vertices[k]
                length=hypot(x-a,y-b)
                grade=abs(z-h)/length
                if grade>.8:continue
                total=value+length*(1+grade*grade*4)
                if total<cost.get(k,1e9):
                    cost[k]=total
                    heappush(todo,(total,k))
                    prev[k]=i
        assert end in prev
        while end!=start:
            yield vertices[end]
            end=prev[end]
        yield vertices[start]

    hub=nearest(2.25,1.44)
    path=[]
    for i,(x,y,h) in enumerate(anchors):
        k=nearest(x,y)
        assert abs(vertices[k][2]-h)<.01
        via=[k,hub]
        if i==2 and snow:via=[k,nearest(-4,-2.95),nearest(-1.6,-2.41),hub]
        for a,b in zip(via,via[1:]):path.extend(route(a,b))
    print(name,'4/4 clearings connected, path samples',len(path),flush=True)
    bvh=BVHTree.FromPolygons(vertices,faces,all_triangles=True)
    crossings=[(a,b) for a,b in bvh.overlap(bvh) if a<b and not set(faces[a])&set(faces[b])]
    print('self intersections',len(crossings),flush=True)
    assert not crossings

    def floor(x,y):
        p,n,_,_=bvh.ray_cast((x,-y,18),(0,0,-1))
        return p.z if p else None

    def distance(x,y):
        return min(hypot(x-a,y+b) for a,b,_ in path)

    def paint(i):
        x,b,z=vertices[i]
        y=-b
        t=.49+.28*sin(.7*x+y*.52)+.18*cos(1.46*y+x)+u(-.045,.045)
        slope=max(abs(z-vertices[k][2])/hypot(x-vertices[k][0],b-vertices[k][1]) for k in graph[i])
        if snow:
            c=rgb("98c6e3").lerp(rgb("eff8ff"),t)*.54
            c=c.lerp(rgb("42578b"),fade(.59,1.53,slope)*fade(6.6,4.7,z))
            if z>5.75:c=c.lerp(rgb("e3faff")*.63,fade(5.75,6.6,z))
            if y>-3.3 and y<6.85:
                ice=rgb("086791").lerp(rgb("52f2fc"),fade(.2,1.12,bay(x,y)))
                c=c.lerp(ice,fade(.55,.136,z)*fade(1.56,1,bay(x,y)))
            road=rgb("688baf")*.64
        else:
            c=rgb("da7630").lerp(rgb("ffcd6b"),t)*.74
            ledge=rgb("8d2920").lerp(rgb("df6334"),.51+.38*sin(z*8.9))
            c=c.lerp(ledge,fade(.52,1.37,slope))
            road=rgb("ffe298")*.89
        c=c.lerp(road,.83*fade(.56,.1,distance(x,y)))
        shade=1
        for a,b,h in anchors:
            shade*=1-.83*exp(-((x-a-.12)**2+(y-b)**2))
        # Bake the relief shadow once instead of a shadow map per frame.
        cast=bvh.ray_cast((x,-y,z+.08),(-.81,.39,.78),7)[3]
        return c*shade*(.67 if cast else 1)
    for i in range(surface):colors[i]=paint(i)

    def stack(x,y,z,w,d,h,levels,n=9,lean=0):
        angle=u(0,tau)
        cross=[(cos(angle+tau*i/n)*u(.93,1.07),sin(angle+tau*i/n)*u(.93,1.07)) for i in range(n)]
        prev=None
        for t,r,hexcode in levels:
            row=[vertex(x+a*w*r+t*lean,y+b*d*r,z+h*t,rgb(hexcode)*u(.74,1)) for a,b in cross]
            if prev:join(prev,row)
            if not prev or t==levels[-1][0]:
                cap=vertex(x+t*lean,y,z+h*t,rgb(hexcode)*.94)
                faces.extend((row[i-1],row[i],cap) for i in range(n))
            prev=row

    if not snow:
        # Natural wind arch, cross sections follow an elliptical vault.
        prev=None
        for j in range(30):
            theta=pi*j/29
            r=.61+.56*abs(cos(theta))**3+.19*sin(7*theta)+.09*cos(13*theta)
            row=[]
            for k in range(10):
                a=tau*k/10
                x=-1.34+(3.25+cos(a)*r+.35*sin(2*theta))*cos(theta)+u(-.074,.074)
                y=-4.78+sin(a)*r*1.28+.36*sin(3*theta)
                z=.39+(4.84+r*cos(a)+.21*sin(5*theta))*sin(theta)+u(-.07,.07)
                # Shear one abutment, flatten the crown, erode horizontal strata.
                x+=.48*sin(theta)**3 + .11*sin(z*7+.6)
                z+=.47*cos(theta)*sin(theta)-.32*max(0,z-4.1)
                y+=.18*sin(z*6.4)*sin(a)
                c=rgb('97351e').lerp(rgb('f9903f'),.5+.46*cos(a))
                row.append(vertex(x,y,z,c*(.72+.26*sin(7*z))))
            if prev:join(prev,row)
            prev=row
        for x,y,h,w in [(-9,-4.5,2.45,1.21),(-7.25,-4,1.41,.58),(8.45,-5.41,2.72,1.76),
                         (10.33,-3,1.66,.89),(-11.3,-1.42,1.84,.84),(1,7.37,1.52,.95)]:
            z=floor(x,y)
            if z is None:continue
            stack(x,y,z-1,w,w*.71,h+1,[(-.3,1.18,'8c3526'),(.38,.8,'ac4121'),(.49,.68,'823222'),
                (.52,.66,'e37934'),(.78,.62,'a33e24'),(.86,.82,'ce5529'),(.97,.86,'ec8040'),(1,.69,'ffc468')])
    else:
        for i,k in enumerate(rim):
            x,b,z=vertices[k]
            if z>2.6 or i%12>6:continue
            h=u(.46,1.94)
            stack(x*1.002,-b*1.002,z-h-.24,.18,.17,h,[(0,.05,'5794bd'),(.73,.89,'83eaf6'),(1,1,'d1f6ff')],5)
        for i in range(47):
            y=u(-1.64,6.6)
            x=channel(y)-max(0,y-3.85)*.6+u(-1,1)*(.78+.108*y)
            z=floor(x,y)
            if z is not None and z<.24:
                r=u(.083,.39)
                stack(x,y,z-.036,r,r*.62,.09,[(0,1,'5acddf'),(.7,1,'83cfe2'),(1,.82,'defaff')],6)

    # Preserve the vegetation seed when adding wind debris or glacial shelves.
    state=rng.getstate()
    if snow:
        for i in range(32):
            y=u(-.7,5.3)
            x=channel(y)-max(0,y-3.85)*.6 + (-1 if i%2 else 1)*(.96+.14*y)
            z=floor(x,y)
            if z is None or z>.78:continue
            w=u(.13,.37)
            stack(x,y,z-.15,w,w*1.43,u(.24,.61),[(0,1,'178db8'),(.73,.83,'6cddf2'),(1,.69,'d0ffff')],5,.086)
    else:
        for x,y in [(-4.29,-4.3),(1.98,-4.77)]:
            for i in range(14):
                a,b=x+u(-1.26,1.26),y+u(-.6,1.48)
                z=floor(a,b)
                if z is None or distance(a,b)<1.02:continue
                w=u(.19,.62)
                stack(a,b,z-.27,w,w*.88,w*1.38,[(0,1,'902e21'),(.76,.79,'bd4c24'),(1,.59,'e68c45')],6)
    rng.setstate(state)
    forest=[]
    for j in range(560):
        x,y=u(-12,12),u(-7.7,7.76)
        z=floor(x,y)
        if z is None or z<.38 or z>3.52 or distance(x,y)<.88:continue
        if min(hypot(x-a,y-b) for a,b,_ in anchors)<1.98:continue
        if not snow and abs(x+1.4)<4.83 and y<-3.27:continue
        if abs(x)<7.96 and abs(y)<4.3 and j%7:continue
        if max(abs(relief(x+a,y+b)-z) for a,b in [(.24,0),(-.24,0),(0,.24),(0,-.24)])>.19:continue
        if j%3 or len(forest)>83:
            r=u(.047,.29)
            base,top=('6984ae','d7ecff') if snow else ('983d2b','e87b39')
            stack(x,y,z-.06,r,r*.73,r*1.18,[(0,1,base),(.52,.74,base),(1,.37,top)],6)
            continue
        if any(hypot(x-a,y-b)<.53 for a,b,h in forest):continue
        h=u(.62,1.69)
        forest.append((x,y,h))
        if snow:
            for k in range(3):
                r=h*(.284-k*.051)
                stack(x,y,z+h*(k*.21-.05),r,r,.54*h,[(0,1,'113963'),(.21,.87,'197384'),
                    (.31,.81,'a5d9f9'),(1,.026,'ffffff')],7)
        else:
            if j%2:
                for k in range(7):
                    a=tau*k/7
                    at=vertex(x,y,z-.052,rgb('114e52'))
                    pts=[vertex(x+.13*h*cos(a+b),y+.13*h*sin(a+b),z+.16*h,rgb('358779')) for b in (-.82,.82)]
                    tip=vertex(x+.39*h*cos(a),y+.39*h*sin(a),z+u(.18,.48)*h,rgb('a3c357'))
                    faces.extend([(at,pts[0],tip),(at,tip,pts[1])])
            else:
                for dx,l in [(0,1),(-.16,.57),(.14,.73)]:
                    stack(x+h*dx,y,z-.11,h*.11,h*.098,h*l,[(0,.78,'135451'),(.82,1,'418c59'),(1,.39,'a4c739')],7,h*dx*.5)
                stack(x,y,z+h-.12,.096,.096,.16,[(0,.38,'d3272b'),(1,1,'ff6535')],6)
    for i in range(surface):
        x,b,z=vertices[i]
        colors[i]*=min([1]+[1-.71*exp(-((x-a-.14*h)**2+(b+c)**2)/(.21*h*h)) for a,c,h in forest])

    m=bpy.data.meshes.new(name)
    m.from_pydata(vertices,[],faces)
    assert not m.validate()
    bm=bmesh.new()
    bm.from_mesh(m)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(m)
    bm.free()
    col=m.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    for slot,v in zip(col.data,colors):slot.color=(*v,1)
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    nodes=mat.node_tree.nodes
    color=nodes.new('ShaderNodeVertexColor')
    color.layer_name='Color'
    mat.node_tree.links.new(color.outputs[0],nodes.get('Principled BSDF').inputs['Base Color'])
    m.materials.append(mat)
    o=bpy.data.objects.new(name,m)
    bpy.context.collection.objects.link(o)
    bpy.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_format='GLB',
        export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)
    return [(x,z,y) for x,y,z in anchors]


data={name:build(name) for name in ['fjord','mesa']}
(out/'climates.json').write_text(json.dumps(data,indent=2)+'\n',encoding='utf8')
