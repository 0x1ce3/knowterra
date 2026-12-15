"""Blender 4.5 LTS: blender -b -t 6 -P sculpt.py -- <output> [A01 D01 ...].

Coordinates below are right, towards the viewer, up.  Convert to Blender at
mesh creation. Keep layers independently editable in the native gallery.
"""
import json
import bpy
import bmesh
import sys
import random
from math import sin, cos, pi, tau, atan2, sqrt, exp, hypot
from mathutils import Vector as V, geometry
from mathutils.bvhtree import BVHTree
from pathlib import Path
from functools import lru_cache

args = sys.argv[sys.argv.index('--')+1:]
out = Path(args[0]).resolve()
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
U = random.uniform
pick = random.choice
Z = V((0,0,1))
Y = V((0,1,0))
X = V((1,0,0))
O = V((0,0,0))
gold, honey, dark, beam, wood, cream, jade, blue = (
    'f6be55','b96a2c','282c44','573031','99502d','ffebbe','197b7c','17344a')
ice='7ffff0'
layers={}
surfaces={}

@lru_cache(None)
def rgb(c):
    return tuple((int(c[j:j+2],16)/255)**2.2 for j in (0,2,4))

def tint(c,f):
    return tuple(a*f for a in (rgb(c) if isinstance(c,str) else c))

def pol(a,r=1,h=0):
    return V((sin(a)*r,cos(a)*r,h))

def orient(p):
    return V((p[0],-p[1],p[2]))

class Layer:
    def __init__(self,name,mat,pivot):
        self.name,self.mat,self.pivot=name,mat,V(pivot)
        self.points=[]
        self.colors=[]
        self.faces=[]
    def add(self,vs,faces,c):
        offset=len(self.points)
        self.points.extend(V(p) for p in vs)
        self.faces.extend(tuple(k+offset for k in f) for f in faces)
        colors=c if isinstance(c,list) else [c]*len(vs)
        self.colors.extend(rgb(col) if isinstance(col,str) else col for col in colors)

    def create(self):
        mesh=bpy.data.meshes.new(self.name)
        mesh.from_pydata([orient(p-self.pivot) for p in self.points],[],self.faces)
        mesh.validate()
        bm=bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        # Smooth weathered rock, turned brass and rounded foliage, retaining
        # sharp silhouettes on masonry joints, timber and cut gemstones.
        if self.mat != 'Jewel':
            limit = 1.13 if self.name.startswith(('Keel','Cliffs','Garden','Canopy')) else .74
            for face in bm.faces:
                face.smooth = True
            for edge in bm.edges:
                edge.smooth = edge.is_manifold and edge.calc_face_angle() < limit
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        attr=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
        attr.data.foreach_set('color',[x for c in self.colors for x in (*c,1.0)])
        if self.mat not in surfaces:
            m=bpy.data.materials.new(self.mat)
            m.use_nodes=True
            tree=m.node_tree
            shader=tree.nodes.get('Principled BSDF')
            node=tree.nodes.new('ShaderNodeVertexColor')
            node.layer_name='Color'
            node.location=(-480,240)
            tree.links.new(node.outputs[0],shader.inputs['Base Color'])
            shader.inputs['Roughness'].default_value={'Brass':.31,'Jewel':.18,'Glass':.22}.get(self.mat,.82)
            shader.inputs['Metallic'].default_value=.34 if self.mat=='Brass' else 0
            surfaces[self.mat]=m
        if self.name == 'Meadow':
            ground=bmesh.new()
            ground.from_mesh(mesh)
            bmesh.ops.subdivide_edges(ground,edges=list(ground.edges),cuts=4,use_grid_fill=True)
            ground.to_mesh(mesh)
            ground.free()
            mesh.update()
        mesh.materials.append(surfaces[self.mat])
        obj=bpy.data.objects.new(self.name,mesh)
        obj.location=orient(self.pivot)
        collection.objects.link(obj)
        return obj

def layer(name,mat='Pigment',pivot=O):
    global M
    if name not in layers:
        layers[name]=Layer(name,mat,pivot)
    M=layers[name]

def frame(n):
    n=V(n).normalized()
    u=n.cross(Y if abs(n.y)<.8 else X).normalized()
    return u,n.cross(u),n

def surface(rows,c,closed=True,ends=True):
    n=len(rows[0])
    vs=[p for row in rows for p in row]
    fs=[]
    for j in range(len(rows)-1):
        for i in range(n if closed else n-1):
            a=j*n+i
            b=j*n+(i+1)%n
            fs.append((a,b,b+n,a+n))
    if ends:
        fs.extend([tuple(reversed(range(n))),tuple(range(len(vs)-n,len(vs)))])
    M.add(vs,fs,c)

def lathe(p,profile,c,n=24,axis=Z,phase=0):
    u,v,w=frame(axis)
    dirs=[u*cos(phase+i*tau/n)+v*sin(phase+i*tau/n) for i in range(n)]
    rows=[[V(p)+w*h+d*r for d in dirs] for h,r in profile]
    surface(rows,[k for k in c for _ in dirs] if isinstance(c,list) else c)

def rod(a,b,r,c,r2=None,n=8):
    d=V(b)-V(a)
    lathe(a,[(0,r),(d.length,r if r2 is None else r2)],c,n,d)

def drum(z,r,h,c,n=32,p=O,edge=.012):
    e=min(edge,h*.32,r*.25)
    lathe(p,[(z-h/2,r-e),(z-h/2+e,r),(z+h/2-e,r),(z+h/2,r-e)],c,n)

def box(p,size,c,a=0,bevel=.0,axes=None):
    x,y,z=(k*.5 for k in size)
    u,v,w=axes or (pol(a+pi/2),pol(a),Z)
    b=min(.48*x,.48*y,.48*z,bevel)
    rows=[]
    for h,e in ([(-z,b),(-z+b,0),(z-b,0),(z,b)] if b else [(-z,0),(z,0)]):
        rx,ry=x-e,y-e
        k=b*.68 if e else b
        points=[(rx,ry-k),(rx-k,ry),(-rx+k,ry),(-rx,ry-k),(-rx,-ry+k),(-rx+k,-ry),(rx-k,-ry),(rx,-ry+k)] if b else [(rx,ry),(-rx,ry),(-rx,-ry),(rx,-ry)]
        rows.append([V(p)+u*s+v*t+w*h for s,t in points])
    surface(rows,c)

def loop(p,r,t,c,n=36,axis=Z,start=0,end=tau):
    u,v,w=frame(axis)
    rows=[]
    for i in range(n+1):
        a=start+(end-start)*i/n
        d=u*cos(a)+v*sin(a)
        rows.append([V(p)+d*(r+t*cos(j*tau/6))+w*(t*sin(j*tau/6)) for j in range(6)])
    surface(rows,c)

def path(points,r,c,n=6):
    for a,b in zip(points,points[1:]):
        rod(a,b,r,c,n=n)

def bez(a,b,c,d,r,tone,count=12,end=None):
    pts=geometry.interpolate_bezier(V(a),V(b),V(c),V(d),count)
    for i,(s,t) in enumerate(zip(pts,pts[1:])):
        k=((end or r)-r)/(count-1)
        rod(s,t,r+i*k,tone,r+(i+1)*k,6)

@lru_cache(None)
def ico(sub):
    bm=bmesh.new()
    bmesh.ops.create_icosphere(bm,subdivisions=sub,radius=1)
    bm.verts.index_update()
    vs=[v.co.copy() for v in bm.verts]
    fs=[tuple(v.index for v in f.verts) for f in bm.faces]
    bm.free()
    return vs,fs

def puff(p,size,c,sub=1,wobble=0):
    vs,fs=ico(sub)
    M.add([V(p)+(v*V(size))*U(1-wobble,1+wobble) for v in vs],fs,
          [tint(c,.84+.26*v.z) for v in vs])

def star(p,r,c,normal=Y,points=4):
    u,v,w=frame(normal)
    vs=[V(p)+w*r*.22,V(p)-w*r*.22]
    fs=[]
    for k in range(points*2):
        a=pi*k/points
        vs.append(V(p)+(u*cos(a)+v*sin(a))*r*(.35 if k%2 else 1))
        fs.extend([(j,2+k,2+(k+1)%(points*2)) for j in range(2)])
    M.add(vs,fs,c)

def leaf(p,d,width,c,normal=Y):
    w=V(d).cross(normal).normalized()*width
    q=V(p)+V(d)*.43
    M.add([p,q+w,V(p)+V(d),q-w,q+normal*width*.63],
          [(0,1,4),(1,2,4),(2,3,4),(3,0,4),(0,3,2,1)],
          [tint(c,.48),c,tint(c,1.35),c,tint(c,1.15)])

def jewel(p,axis,r,scheme=0):
    u,v,w=frame(axis)
    palettes=[['0c284b','067294','28dfcc','dffffa'],['273478','6058cf','61cafa','e4ffff'],['793857','fa7474','ffcc73','fff6ae']]
    cols=palettes[scheme]
    rows=[]
    colors=[]
    for f,k,shift,c in [(0,.045,0,0),(.23,.91,0,1),(.32,1,.16,2),(.75,.89,.32,1),(.83,.72,.42,2),(1,.014,.4,3)]:
        row=[]
        for i in range(7):
            a=tau*i/7+shift
            row.append(V(p)+V(axis)*f+(u*cos(a)+v*sin(a))*r*k)
            colors.append(tint(cols[c],[1,.54,1.38,.86,.5,1.24,.95][i]))
        rows.append(row)
    surface(rows,colors)

def landforms(code):
    def oval(x,y,a,b,n,dist=.05):
        return [V((x+a*sin(t)*(1+dist*sin(4*t)+U(-.028,.028)),
                   y+b*cos(t)*(1+dist*sin(3*t)+U(-.03,.03)))) for t in (i*tau/n for i in range(n))]
    if code=='A02':
        return [([oval(-2,0,2.26,2.32,35)],(-2,0),1),([oval(2.69,-.1,1.61,1.87,27)],(2.69,-.1),.78)]
    if code=='A03':
        return [([oval(0,0,4,3.27,52),oval(.95,.17,1.29,1.49,30,.02)],(-1.8,-.24),1)]
    if code=='A04':
        # Long windward ridge with a raised tail in plan.
        return [([[V((4.55*sin(t),1.68*cos(t)-.69*sin(t)*sin(t)+.29*sin(t*3)))
                   for t in (tau*j/52 for j in range(52))]],(-.45,0),1)]
    if code=='A05':
        return [([[V((sin(t)*3.56*(1+.23*cos(3*t)),cos(t)*2.82*(1+.24*cos(3*t))))
                   for t in (tau*j/54 for j in range(54))]],(0,0),1)]
    if code=='A06':
        return [([oval(-1.35,.12,2.72,2.52,38)],(-1.35,.12),1),
                ([oval(2.75,-1.48,1.12,1.07,18)],(2.75,-1.48),.46),
                ([oval(2.41,1.09,.67,.86,15)],(2.41,1.09),.35),
                ([oval(3.81,.53,.38,.39,11)],(3.81,.53),.23)]
    if code=='A07':
        corners=[(-3.7,2),(-3.7,-1.55),(-1.3,-1.55),(-1.3,-2.78),(1.47,-2.78),
                 (1.47,-1.78),(3.71,-1.78),(3.71,.69),(1.58,.69),(1.58,1.93),
                 (-.6,1.93),(-.6,2.87),(-2.1,2.87),(-2.1,2)]
        rim=[]
        for i,b in enumerate(corners):
            a=V(corners[i-1])
            count=max(2,round((a-V(b)).length/.52))
            rim.extend(a.lerp(V(b),j/count) for j in range(count))
        return [([rim],(-1.95,.06),1)]
    if code=='A08':
        return [([[V((sin(t)*3.54*(1+.208*cos(6*t)),cos(t)*3*(1+.208*cos(6*t))))
                   for t in (tau*j/72 for j in range(72))]],(0,0),1)]
    pts=[(-4,.06),(-3.82,-.93),(-3.55,-1.61),(-3.15,-1.98),(-2.79,-2.48),(-1.94,-2.89),
         (-1.12,-2.86),(-.29,-3.05),(.43,-2.91),(1.35,-2.64),(1.93,-2.53),(2.6,-2.16),
         (3.25,-1.46),(3.56,-1.18),(3.92,-.17),(3.68,.85),(3.38,1.47),(2.74,2.02),
         (2.17,2.22),(1.98,2.08),(2.26,1.45),(2.25,.72),(1.98,.24),(1.39,-.18),
         (.86,-.22),(.23,.04),(-.15,.51),(-.51,1.04),(-.54,1.81),(-.23,2.18),
         (.29,2.58),(-.36,2.75),(-1.16,2.55),(-1.7,2.61),(-2.56,2.13),(-3.27,1.7),(-3.64,1.15)]
    return [([[V(p) for p in pts]],(-1.65,-.48),1)]

def gap(p,rings):
    d=100
    for ring in rings:
        inside=False
        for i,b in enumerate(ring):
            a=ring[i-1]
            if (a.y>p.y)!=(b.y>p.y) and p.x < (b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x:
                inside=not inside
            t=min(1,max(0,(p-a).dot(b-a)/(b-a).length_squared))
            d=min(d,(p-a.lerp(b,t)).length)
        if inside != (ring is rings[0]):
            return -1
    return d

def rock(p,r,h,c,lean,crag=0):
    n=6
    a=U(0,tau)
    ds=[pol(a+tau*i/n,U(.81,1.14)) for i in range(n)]
    rows=[]
    colors=[]
    for t,k,f in [(-.24,.53,1.27),(.06,1,1.07),(.49,.89,.91),(.8,.68,.79),(.93,.41,.69),(.975,.24,.66)]:
        rows.append([V(p)+lean*t+v*r*k-Z*h*(t+U(-.032,.032)) for v in ds])
        colors.extend(tint(c,f*U(.84,1.16)) for _ in ds)
    surface(rows,colors)

def moss(p,n,length):
    q=p.copy()
    for i in range(length):
        t=i/length
        b=q+V((U(-.042,.042),U(-.033,.033),-.112))
        rod(q,b,.016,'486648',n=5)
        leaf(q,(n*.081+V((n.y,-n.x,0))*(.125 if i%2 else -.125)-Z*.16)*(1-.36*t),
             .083*(1-.5*t),pick(['45a77b','6bb948','a5c548','158773']),n)
        q=b
    if length>7:
        puff(q-Z*.05,(.045,.045,.079),'ffcd63')

def pedestal(p,scale):
    # The lower stone keel transitions into a little suspended survey lantern.
    layer('Keel • bronze settings','Brass')
    for a in range(6):
        d=pol(a*tau/6)*scale
        path([p+d*.78+Z*.94*scale,p+d*.59+Z*.23*scale,p+d*.49,p+d*.24-Z*.42*scale],.04*scale,honey)
        leaf(p-Z*.38*scale,d*.61+Z*.91*scale,.182*scale,gold,d.normalized())
        leaf(p+d*.04-Z*.32*scale,d*.57+Z*.79*scale,.14*scale,jade,d.normalized())
    lathe(p,[(0,.48*scale),(.22*scale,.57*scale),(.69*scale,.74*scale)], [blue,jade,honey],24)
    for dz,r,b in [(.32,.605,.026),(.22,.568,.045),(0,.501,.046),(-.14,.43,.026),(-.33,.324,.032)]:
        loop(p+Z*dz*scale,r*scale,b*scale,gold,32)
    lathe(p,[(-.39*scale,.23*scale),(-.2*scale,.365*scale),(.1*scale,.47*scale)],[gold,blue,honey],12)
    for i in range(6):
        n=pol(tau*i/6)
        star(p+n*.53*scale+Z*.095*scale,.091*scale,gold,n)
        bez(p+n*.3*scale-Z*.32*scale,p+n*.42*scale-Z*.5*scale,
            p+n*.19*scale-Z*.83*scale,p-Z*1.13*scale,.022*scale,gold,8,.012)
    layer('Keel • aquamarine','Jewel')
    jewel(p-Z*.28*scale,-Z*1.23*scale,.328*scale)
    for j in range(8):
        n=pol(j*tau/8)
        star(p+n*.328*scale-Z*.754*scale,.076*scale,cream,n)
    for i in range(6):
        n=pol(tau*i/6)
        rod(p+n*.51*scale,p+n*.51*scale-Z*.41*scale,.012*scale,gold)
        jewel(p+n*.51*scale-Z*.39*scale,-Z*.264*scale,.069*scale,i%2)

def conifer(p,h):
    layer('Canopy • high pines')
    rod(p,p+Z*h*.87,.076*h,beam,.035*h)
    tones=pick([['16453c','14715c','2d9268','57ac60'],['1a4b4e','1b6d69','329987','79b768']])
    for i in range(4):
        r=h*(.27-.037*i)
        q=p+Z*h*(.19+.177*i)
        dirs=[pol(j*tau/12+i*.87) for j in range(12)]
        rows=[[q+d*r*(.76 if j%2 else 1)+Z*h*(.04 if j%2 else U(-.03,.0)) for j,d in enumerate(dirs)],
              [q+d*.57*r+Z*.116*h for d in dirs],[q+d*.049*r+Z*.362*h for d in dirs]]
        surface(rows,[tint(tones[i],f*U(.83,1.11)) for f in [.7,1,1.31] for _ in dirs])

def maple(p,h,warm):
    layer('Canopy • orchard')
    rod(p,p+Z*h*.76,.075*h,beam,.031*h)
    pal=pick([['a84926','e67626','ffad28','ffe071'],['b64938','f06a36','ff9651','ffd682']]) if warm else ['226049','539042','90b939','d0d954']
    for j in range(7):
        d=pol(j*2.4)
        q=p+Z*h*(.52+j*.062)+d*h*(.25-j*.03)
        rod(p+Z*h*(.24+.047*j),q,.036*h,wood,.019*h)
        r=h*U(.206,.288)
        puff(q,(r,r,r*.88),pal[j//2],2,.095)
        for k in range(3):
            puff(q+pol(k*2.1+j,.72*r,.48*r),(r*.47,)*3,pal[min(3,j//2+1)],1,.1)

def post(p,h=.61):
    layer('Trail • lamps')
    rod(p,p+Z*h,.053,beam,.04)
    q=p+Z*h
    box(q,(.162,.162,.221),'ffc55c',bevel=.02)
    for i in range(4):
        n=pol(pi/4+i*pi/2,.108)
        rod(q+n-Z*.11,q+n+Z*.11,.013,wood)
    lathe(q,[(-.15,.059),(-.103,.139)],honey,4,phase=pi/4)
    lathe(q,[(.096,.183),(.125,.19),(.23,.052)],blue,4,phase=pi/4)
    puff(q+Z*.243,(.038,)*3,gold)

def wilds(rings,anchor,code,grove):
    pts=[V((*p,0)) for p in [q for r in rings for q in r]]
    lo=[min(q[i] for q in pts) for i in range(2)]
    hi=[max(q[i] for q in pts) for i in range(2)]
    used=[]
    for j in range(428):
        p=V((U(lo[0],hi[0]),U(lo[1],hi[1])))
        r=U(.26,.445) if j<70 else U(.105,.24) if j<250 else .05
        if (p-anchor).length<1.29+r or abs(p.x-anchor.x)<.48+r and p.y>anchor.y: continue
        if code=='A02' and abs(p.y)<.56+r and -.96<p.x<2.31:continue
        if any((p-q).length<r+s for q,s in used) or gap(p,rings)<r*.77:continue
        # Leave a breathing space near the camera, paths and the tower.
        if j<70 and (p.y>.88 or (p.y>anchor.y and abs(p.x-anchor.x)<1.43)):continue
        if 70<=j<250 and j%3:continue
        used.append((p,r))
        pos=V((*p,0))
        if j<70:
            grove.append([round(v,4) for v in (*p,r,gap(p,rings))])
            if U(0,1)<.53: conifer(pos,r*3.6)
            else:maple(pos,r*2.85,U(0,1)<.78)
        elif j<250:
            layer('Garden • moss and river stones')
            if U(0,1)<.38:puff(pos,(r,r*.8,r*.82),pick(['90867b','afa584','746f6b']),1,.14)
            else:
                for i in range(4):
                    puff(pos+pol(i*2.38,r*.45,r*.13),(r*.68,)*3,pick(['467843','6a992f','a1bc37']),1,.09)
        else:
            layer('Garden • wildflowers')
            for i in range(3):
                d=pol(tau*i/3,.067,U(.08,.16))
                M.add([pos-pol(i,.024),pos+pol(i,.024),pos+d],[(0,1,2)],'94bf47')
            if j%3==0:
                puff(pos+Z*.13,(.058,.058,.06),pick(['ff7a3f','fff1c4','ffcb36','f65346']))

def terrain(code):
    anchor=V({'A01':(-1.33,-1.04),'A02':(-1.98,-.17),'A03':(-1.94,-.35),
              'A04':(-.45,0),'A05':(-.74,-.38),'A06':(-1.35,.12),
              'A07':(-1.95,.06),'A08':(-.78,-.25)}[code])
    sockets=[]
    grove=[]
    islands=[]
    for index,(rings,keel,scale) in enumerate(landforms(code)):
        if not index: assert gap(anchor,rings)>1.26
        root=V(keel)
        islands.append(dict(rings=[[[round(v,4) for v in p] for p in r] for r in rings],
                            keel=keel,scale=scale))
        layer('Escarpment • strata')
        # Constrained triangulation carves a continuous underside; identical boundary
        # vertices are reused for the cliff skirt, top cap and inner shaft.
        pts=[]
        edges=[]
        for ring in rings:
            offset=len(pts)
            for j,p in enumerate(ring):
                edges.append((offset+j,offset+(j+1)%len(ring)))
                pts.append(p)
        pts.append(root)
        for i in range(355):
            p=V((U(-4.3,4.3),U(-3.3,3.3)))
            if gap(p,rings)>.16 and min((p-q).length for q in pts)>.24:pts.append(p)
        vs,_,faces,*_=geometry.delaunay_2d_cdt(pts,edges,[],0,1e-5)
        fs=[f for f in faces if gap(sum((vs[i] for i in f),V((0,0)))/len(f),rings)>0]
        base=[]
        colors=[]
        for p in vs:
            dist=max(0,gap(p,rings))
            depth=0 if dist<.01 else (.60*sqrt(dist)+.95*exp(-.79*(p-root).length_squared)+U(-.12,.12))*scale
            base.append(V((*p,-.59-depth)))
            colors.append(tint(pick(['494063','414363','454f6a','504565']),1.07-.15*depth))
        M.add(base,fs,colors)
        layer('Meadow')
        M.add([V((*p,0)) for p in vs],fs,[pick(['7daf3d','93bc49','a1c74b','89b943']) for p in vs])
        layer('Escarpment • strata')
        for ring in rings:
            rows=[]
            cs=[]
            for y,k,c in [(-.59,0,'615360'),(-.39,.02,'936258'),(-.18,.043,'b37c4e'),(-.105,.057,'6a8b35'),(0,0,'abcd52')]:
                rows.append([V((*p,y))+V((*(p-root).normalized(),0))*k for p in ring])
                cs.extend([tint(c,U(.86,1.12)) for _ in ring])
            surface(rows,cs,ends=False)
        tree=BVHTree.FromPolygons(base,fs)
        tips=[]
        for j in range(185):
            p=pick(vs).lerp(pick(vs),U(.04,.96))
            d=gap(p,rings)
            if d<.08:continue
            hit=tree.ray_cast(V((*p,-6)),Z)[0]
            if hit is None:continue
            layer('Keel • fractured basalt')
            r=min(d*.92,U(.13,.56))
            col=pick(['495775','595476','373f60','586083','655774','625270'])
            dist=(root-p).length
            h=min(r*U(1.49,2.2),(.25+.74*max(0,dist-.44))*scale)
            sockets.append([round(t,4) for t in (*hit,r,h,index)])
            rock(hit+Z*min(.19,h*.35),r,h,col,V((*(root-p),0))*.07)
            if .54<d<1.16 and dist>1.29 and j%7==0 and all((p-k).length>2.33 for k in tips):
                tips.append(p)
                layer('Keel • geodes','Jewel')
                for k in range(3):
                    vec=pol(k*2.1,.265,-[.6,.81,.49][k])
                    jewel(hit,vec,.105,k%2)
        for ring in rings:
            for i,t in enumerate(ring):
                a=ring[i-1]
                n=V((t.y-a.y,a.x-t.x,0)).normalized()
                if gap((a+t)*.5+n.xy*.045,rings)>0:n=-n
                p=V((*(a+t)*.5,-.36))
                layer('Cliffs • slate ledges')
                r=min(.47,(a-t).length*.64)
                rock(p-n*.075,r,U(.48,.81),pick(['805765','846260','79637a','76575a']),-n*.31)
                for j in range(3):
                    q=V((*a.lerp(t,j/3),-.083))
                    puff(q,(r*.5,r*.47,U(.075,.17)),pick(['769a32','4b8a3a','97b736']))
                if i%6==1:
                    layer('Cliffs • trailing ivy')
                    for k in range(2):moss(p+n*(r*.82)+pol(i+k*2,.086,.18),n,random.randint(4,11))
        pedestal(V((*root,-1.99*scale-.65)),scale)
        wilds(rings,anchor,code,grove)
        if not index:
            layer('Trail • sandstone')
            for j in range(16):
                pos=anchor+V((.12*sin(j*.78),1.21+j*.19))
                if gap(pos,rings)<.255:break
                puff(V((*pos,.004)),(.27,.14,.038),pick(['dfbd83','f6d294','edc48a']),2,.077)
            for sign in [-1,1]:
                q=V((*anchor,0))+V((sign*.53,1.32,0))
                if gap(q.xy,rings)>.14:post(q,.47)
    if code=='A02':
        layer('Bridge • cedar span')
        def deck(i,y,h=0):return V((-.37+i*.115,y,.04+.22*sin(pi*i/17)+h))
        for i in range(18):
            box(deck(i,0),(.112,.83,.087),pick(['ba7744','c9814d','e5a761']),bevel=.012)
            for sign in [-1,1]:
                q=deck(i,sign*.355)
                if i in [0,4,8,12,17]:
                    rod(q-Z*.086,q+Z*.412,.052,beam)
                    puff(q+Z*.425,(.064,)*3,gold)
                if i:
                    for dz,c in [(-.06,beam),(.32,honey)]:
                        rod(deck(i-1,sign*.355,dz),q+Z*dz,.023 if dz>0 else .046,c)

    (out/(code+'.json')).write_text(json.dumps(dict(anchor=list(anchor),islands=islands,sockets=sockets,grove=grove),
                                               separators=(',',':')),encoding='utf8')

def arcstone(r,a,z,w,h,d,c):
    box(pol(a,r,z),(w,d,h),c,a,.013)

def foundation():
    layer('Porch • carved stone')
    drum(.043,1.245,.086,'786363')
    drum(.105,1.173,.081,'c79872')
    drum(.168,1.06,.089,'f4dba6')
    for i in range(34):
        a=i*tau/34
        arcstone(1.14,a,.102,.201,.115,.15,pick(['c79c79','dcb992','e4c99f']))
    for i in range(3):
        box((0,1.185-i*.118,.037+i*.059),(.729-.048*i,.168,.078),'ffdfa8',bevel=.027)

def arch(a,r,z,w,h,entrance=False):
    n=pol(a)
    u=pol(a+pi/2)
    p=n*r+Z*z
    def P(x,y,t=0):return p+u*x+Z*y+n*t
    def plate(w,d,c):
        shape=[(-w,0),(w,0)]+[(cos(t*pi/16)*w,h+sin(t*pi/16)*w) for t in range(17)]
        surface([[P(x,y,k) for x,y in shape] for k in [d-.095,d]],c)
    layer('Joinery • arched openings')
    plate(w+.05,.015,beam)
    plate(w+.023,.033,gold if not entrance else wood)
    plate(w,.048,jade if entrance else '203c51')
    if entrance:
        for i in range(-3,4):
            x=i*w/3.8
            arc=sqrt(max(0,w*w-x*x))
            rod(P(x,0,.048),P(x,h+arc,.048),.006,'0a5558')
        for y in [.113,h-.065]:
            box(P(-.157,y,.062),(.161,.033,.032),beam,a)
            puff(P(-.09,y,.087),(.019,)*3,gold)
        loop(P(.124,.304,.09),.041,.01,gold,16,n)
        star(P(0,h+.063,.062),.102,gold,n)
    else:
        plate(w*.83,.055,'ffcb70')
        rod(P(0,0,.065),P(0,h+.88*w,.065),.017,beam)
        rod(P(-w,h*.64,.065),P(w,h*.64,.065),.016,beam)
        box(P(0,.006,.066),(2*w+.204,.195,.064),wood,a,.014)
        if h>.21:
            box(P(0,-.055,.124),(w*2+.105,.153,.127),'b8673a',a,.018)
            for i in range(7):
                s=P((i-3)*.048,.041,.177)
                puff(s,(.062,.042,.055),'6da834')
                puff(s+Z*U(.036,.081),(.039,)*3,pick(['fc6359','fff7cd','ffc347']))

def balcony(y,r):
    layer('Gallery • radial braces')
    drum(y,r,.094,beam)
    drum(y+.029,r+.018,.029,'c58042')
    for i in range(32):
        a=i*tau/32
        arcstone(r-.124,a,y+.064,tau*(r-.112)/32*.94,.036,.29,pick(['b67942','d18d4b']))
        rod(pol(a,r-.04,y+.07),pol(a,r-.04,y+.355),.017,wood)
        if i%4==0:
            rod(pol(a,.64,y-.32),pol(a,r-.063,y-.03),.045,wood)
            rod(pol(a,r-.04,y+.04),pol(a,r-.04,y+.402),.036,beam)
            puff(pol(a,r-.04,y+.418),(.05,)*3,gold)
    loop(Z*(y+.36),r-.04,.027,beam,48)
    loop(Z*(y+.197),r-.04,.011,gold,48)

def windmill():
    foundation()
    layer('Mill • stucco')
    lathe(O,[(.16,.866),(1.31,.733),(1.45,.721),(2.7,.59)],cream,24)
    for j in range(3):
        for i in range(24):
            a=(i+(j%2)*.5)*tau/24
            if min(a,tau-a)>.4:
                arcstone(.84-.013*j,a,.265+j*.106,.204,.099,.064,pick(['d69c6e','bb7c59','e9b788']))
    for i in range(8):
        a=i*tau/8
        arch(a,.836,.187 if not i else .675,.249 if not i else .118,.569 if not i else .249,not i)
        if i%2:arch(a,.649,2.06,.131,.271)
    layer('Mill • timber frame')
    for i in range(16):
        a=(i+.5)*tau/16
        if i%2==0:
            a=(i//2+.5)*tau/8
            rod(pol(a,.87,.19),pol(a,.596,2.694),.048,beam,.039)
        a=i*tau/16
        rod(pol(a,.633,2.535),pol(a,.902,2.761),.037,wood)
        rod(pol(a,.694,1.529),pol(a+.19,.668,1.937),.023,wood)
        rod(pol(a+.19,.668,1.937),pol(a+.39,.694,1.529),.023,wood)
    for z in [1.18,1.45,1.97,2.61,2.689]:drum(z,.929-.109*z,.078,beam)
    balcony(1.302,1.008)
    for sign in [-1,1]:
        post(V((sign*.48,.846,.22)),.658)
    layer('Mill • overlapping ceramic scales')
    lathe(O,[(2.687,.96),(2.744,.98),(3.633,.122)],blue,40)
    loop(Z*2.736,.966,.032,gold,48)
    for j in range(7):
        count=28-j*3
        r=1-.122*j
        for i in range(count):
            a=tau*(i+.5*(j%2))/count
            tile=[]
            for k in range(6):
                t=a+(k/5-.5)*tau/count*.961
                l=sin(pi*k/5)
                tile.append((pol(t,r+.025*l,2.771+j*.123-.038*l),
                             pol(t,r-.155+.024*l,2.948+j*.123)))
            surface([[x[t] for x in tile] for t in [0,1]],pick(['23747a','225975','28797c','267175','338587']),False,False)
    layer('Mill • weathervane','Brass')
    lathe(O,[(3.58,.221),(3.64,.23),(3.735,.075),(4.154,.026)],gold,14)
    puff(Z*4.15,(.071,)*3,gold,2)
    surface([[V((j*.08,.072*sin(j),z-j*.013)) for j in range(8)] for z in [4.061,3.867]],'cc432f',False,False)
    hub=V((0,1.303,2.655))
    rod(hub-Y*.86,hub,.134,beam)
    layer('mill-sails','Pigment',hub)
    for i in range(4):
        a=i*pi/2
        u=X*cos(a)+Z*sin(a)
        w=-X*sin(a)+Z*cos(a)
        def pos(x,y,s=0):return hub+u*x+w*y+s*Y
        rod(pos(0,.056),pos(0,1.952),.067,beam,.028)
        rod(pos(.177,.43),pos(.47,1.901),.023,wood)
        for j in range(10):
            b=.43+j*.147
            r=.177+.0293*j
            s=[]
            for k in [0,1]:
                width=r+k*.0293
                s.append([pos(.015+width*f/4,b+k*.147,-.006+.017*sin(pi*f/4)) for f in range(5)])
            surface(s,'d75731' if j in [1,8] else pick(['fff0cd','ffe2a3','ffebb9']),False,False)
            rod(pos(-.027,b,.038),pos(r+.032,b,.038),.014,wood)
        rod(pos(-.065,1.91),pos(.514,1.91),.027,beam)
        puff(pos(.5,1.912),(.04,)*3,gold)
    lathe(hub,[(-.112,.194),(.058,.25),(.128,.211),(.166,.143)],[wood,gold,honey,blue],20,Y)
    star(hub+Y*.185,.142,gold,Y,6)

def observatory():
    foundation()
    layer('Orrery • sandstone')
    drum(.874,.941,1.384,'f2c692')
    for i in range(12):
        a=tau*i/12
        if i==0:arch(a,.944,.184,.228,.658,True)
        else:arch(a,.944,.59,.125,.469)
    layer('Orrery • colonnade')
    for i in range(12):
        a=tau*(i+.5)/12
        q=pol(a,.963)
        lathe(q,[(.211,.114),(.377,.105),(.425,.074),(1.202,.056),(1.26,.115),(1.419,.133)],
              [honey,gold,cream,cream,gold,honey],10)
    for z,r in [(1.365,1.034),(1.576,1.134),(1.82,1.087),(2.036,1.139)]:drum(z,r,.084,gold)
    balcony(1.48,1.265)
    layer('Orrery • zodiac')
    drum(1.804,1.056,.52,blue)
    for i in range(48):
        a=i*tau/48
        if i%4:arcstone(1.057,a,1.95,.013,.063,.014,gold)
        else:star(pol(a,1.073,1.909),.087,gold,pol(a))
    layer('Orrery • enamel panels')
    def pt(a,b,r=1.082):return pol(a,r*cos(b),2.04+r*sin(b))
    for i in range(18):
        a=i*(tau-.78)/18+.39
        s=(tau-.78)/18
        rows=[[pt(a+j*s/4,k*1.55/14) for j in range(5)] for k in range(15)]
        surface(rows,pick(['12616c','174963','124061','226373']),False,False)
        path([row[0] for row in rows],.024,gold)
        if i==17:path([row[-1] for row in rows],.032,gold)
        if i%2:
            b=.51 if i%3 else .77
            star(pt(a+s*.5,b,1.091),.062,gold,pt(a+s*.5,b)-Z*2.04)
        for j in range(3):puff(pt(a+s*.5,.134+j*.084,1.084),(.016,)*3,gold)
    layer('Orrery • meridian','Brass')
    loop(Z*2.286,1.063,.018,gold,56)
    for i in range(22):
        a=.434+(tau-.868)*i/21
        q=pt(a,.394,1.09)
        b=pt(a,.337,1.09)
        star(q,.047 if i%3 else .069,gold,q-Z*2.04)
        if i<21:rod(b,pt(a+(tau-.868)/21,.337,1.09),.006,gold,n=5)
    lathe(O,[(3.073,.191),(3.132,.193),(3.244,.061),(3.462,.034)],gold)
    loop(Z*3.573,.214,.019,gold,32,Y)
    loop(Z*3.573,.272,.012,gold,32,V((.36,.21,1)))
    puff(Z*3.573,(.116,)*3,'56dacf',2)
    star(Z*3.859,.099,gold)
    # Long, stepped optical barrel and bronze focusing wheels.
    q=Z*2.119
    n=V((0,.859,.512)).normalized()
    puff(q,(.797,)*3,blue,2)
    lathe(q,[(.486,.199),(.998,.231),(1.04,.248),(1.75,.319),(1.872,.317)],blue,32,n)
    for t,r in [(.9,.249),(1.09,.283),(1.23,.292),(1.43,.309),(1.76,.35),(1.851,.354)]:
        lathe(q,[(t-.042,r-.023),(t-.028,r),(t+.013,r),(t+.026,r-.02)],gold,32,n)
    for j in range(12):
        u,w,_=frame(n)
        e=u*cos(j*tau/12)+w*sin(j*tau/12)
        rod(q+n*1.44+e*.284,q+n*1.74+e*.312,.009,honey)
    layer('Orrery • lens','Glass')
    lathe(q,[(1.871,.296),(1.889,.23),(1.913,.119),(1.917,.021)],
          ['1a405d','1c94aa','46dde5','92ffef'],36,n)
    star(q+1.926*n+X*.055+Z*.055,.079,cream,n)
    for sign in [-1,1]:
        post(V((.514*sign,.991,.194)),.52)

def crystal(code):
    layer('Reliquary • plinth','Brass')
    lathe(O,[(.106,.858),(.128,1.026),(.178,1.072),(.232,1.065),(.28,1.011),(.398,.99),
             (.437,1.059),(.495,1.055),(.572,.907),(.61,.905)],
          [blue,honey,gold,blue,jade,blue,gold,honey,jade,gold],48)
    for j in range(8):
        a=j*tau/8
        q=pol(a,.833)
        lathe(q,[(0,.148),(.042,.163),(.135,.111),(.204,.14)],[wood,gold,honey,blue],8)
        star(pol(a,1.031,.348),.098,gold,pol(a))
        for i in range(1,6):
            puff(pol(a+i*tau/48,1.009,.348),(.021,)*3,ice)
    drum(.619,.886,.033,blue,48)
    for r in (.845,.661,.391):loop(Z*.645,r,.011,gold,48)
    for i in range(24):
        a=i*tau/24
        arcstone(.754,a,.645,.016,.016,.118 if i%3 else .17,gold)
        leaf(Z*.65,pol(a,.68 if i%3 else .83),.062,honey if i%3 else gold,Z)
    lathe(O,[(.654,.413),(.74,.384),(.82,.195),(1.01,.113)],[gold,blue,jade,gold],12)
    if code!='K01':return prism(code)
    layer('Boughs • scrollwork','Brass')
    stems=[(V((0,0,2.54)),1.16),(V((-1.056,.04,1.91)),.79),(V((1.041,-.06,2.222)),.738),
           (V((1.411,.14,1.486)),.468)]
    bez(Z*.779,(-.11,0,1.462),(.136,0,1.84),stems[0][0],.117,gold,22,.069)
    bez(Z*1.201,(-.45,0,1.438),(-.995,0,.972),stems[1][0],.083,gold,18,.044)
    bez(Z*1.579,(.338,0,1.799),(.976,-.06,1.392),stems[2][0],.076,gold,16,.046)
    bez((.81,-.036,1.764),(.935,.17,1.439),(1.14,.14,1.066),stems[3][0],.05,gold,14,.024)
    for turn,z,s in [(-1,1.27,.948),(1,1.658,.847),(-1,.816,.552),(1,.788,.48)]:
        p=V((0,.068,z))
        d=turn*X
        bez(p,p+d*.55*s+Z*.019,p+d*.17*s+Z*.521*s,p+d*.685*s+Z*.514*s,.033,gold,11,.01)
        for j in range(3):
            origin=p+d*(.24+j*.119)*s+Z*(.13+j*.154)*s
            leaf(origin,d*.26*s+Z*.07*s,.067*s,jade)
            leaf(origin,d*.054*s+Z*.267*s,.063*s,gold)
    for i,(p,s) in enumerate(stems):
        lathe(p,[(-.084*s,.069*s),(.058*s,.166*s),(.246*s,.313*s),(.29*s,.291*s)],
              [gold,honey,blue,gold],12)
        loop(p+Z*.244*s,.312*s,.021*s,gold,24)
        for j in range(7):
            a=j*tau/7
            leaf(p+pol(a,.165*s,.041*s),pol(a,.186*s,.46*s),.062*s,gold,pol(a))
            puff(p+pol(a,.314*s,.24*s),(.027*s,)*3,ice)
        layer('Boughs • mineral hearts','Jewel')
        jewel(p+Z*.075*s,Z*1.318*s,.309*s,i%2)
        layer('Boughs • scrollwork','Brass')
        loop(p+Z*.759*s-Y*.343*s,.706*s,.014*s,gold,56,Y)
        star(p+Z*1.521*s-Y*.343*s,.103*s,gold,Y)
        star(p+Z*.648*s+Y*.31*s,.093*s,cream,Y)
    for sign in (-1,1):
        # Tiny relief leaves on a second, winding stem.
        for j in range(5):
            t=j*.252
            q=V((sign*.145*cos(t*5),.125,1+t))
            rod(q,V((sign*.145*cos((t+.252)*5),.128,1.252+t)),.015,honey)
            leaf(q,V((sign*.196,.044,.108)),.048,jade)
        q=V((sign*.699,-.392,2.432))
        rod(q,q-Z*.512,.011,gold)
        star(q-Z*.548,.101,gold)
    loop((0,-.403,3.12),1.01,.022,gold,72,Y)
    for i in range(40):
        a=tau*i/40
        pos=V((cos(a),-.403,3.12+sin(a)))
        if i%5==0:
            star(pos,.138 if i%10==0 else .081,gold,Y)
        else:puff(pos,(.018,)*3,cream)
    for s in [-1,1]:
        p=V((s*.706,-.403,2.41))
        rod(p,p-Z*.31,.009,gold)
        jewel(p-Z*.266,-Z*.255,.068)

def finial(p,h=.58):
    rod(p,p+Z*h,.033,gold,.01)
    for t,r in [(0,.116),(.18,.081),(.35,.061),(.54,.038)]:
        puff(p+Z*h*t,(r,r,r),gold,2)
    star(p+Z*h,.136,gold,Y)

def prism(code):
    center=Z*2.468
    layer('Halo • lattice','Brass')
    gems=[]
    if code=='K02':
        for j in range(5):
            n=pol(j*tau/5)
            bez(Z*.86,n*1.04+Z*1.46,n*1.2+Z*2.5,n*.87+Z*3.19,.041,gold,12,.012)
            leaf(Z*.93+n*.16,n*.65+Z*.781,.18,jade,n)
            star(n*.87+Z*3.19,.124,gold,n)
        gems.append((Z*1.096,Z*2.957,.746,0))
        loop(center,.932,.033,gold,56)
        loop(center+Z*.104,.981,.016,honey,56)
        finial(Z*4.076,.324)
    elif code=='K03':
        for j,n in enumerate([Y,V((.64,.42,.6)),V((-.64,.42,.6))]):
            loop(center,1.421,.034,gold,64,n)
            u,v,_=frame(n)
            for i in range(24):
                d=u*cos(i*tau/24)+v*sin(i*tau/24)
                puff(center+d*1.42,(.062 if not i%6 else .025,)*3,ice if i%6 else gold)
            p=center+v*1.421
            gems.append((p-Z*.236,Z*.472,.145,j))
        for z in [1.034,3.89]:loop(Z*z,.202,.041,gold)
        gems.append((Z*1.45,Z*2.084,.457,1))
    elif code=='K04':
        for j in range(5):
            z=1.286+j*.55
            r=1.189-j*.164
            loop(Z*z,r,.042,gold,32)
            loop(Z*(z-.085),r*.93,.017,honey,32)
            for k in range(6):
                n=pol(k*tau/6+j*.12)
                star(Z*z+n*r,.102,gold,n)
                rod(Z*z+n*r,Z*(z-.28)+n*(r-.213),.031,jade)
            gems.append((Z*(z-.277),Z*.544,r*.804,j%2))
        finial(Z*3.765,.451)
    elif code=='K05':
        for sign in [-1,1]:
            q=X*.738*sign+Z*1.45
            bez(Z*.813,Z*1.22,q-Z*.309,q,.097,gold)
            loop(q+Z*1.029,.657,.032,gold,48,Y)
            for i in range(9):
                n=V((sin(pi*i/8)*sign,0,cos(pi*i/8)))
                leaf(q+Z*1.029+n*.657,n*.264,.08,gold,Y)
            gems.append((q,Z*2.14,.408,1 if sign>0 else 2))
            loop(q+Z*1.038,.47,.016,honey)
        star(Z*2.47,.319,gold)
        puff(Z*2.47+Y*.056,(.094,)*3,ice,2)
    elif code=='K06':
        for sign in [-1,1]:
            q=X*1.066*sign
            rod(Z*.739,q+Z*1.077,.066,gold)
            lathe(q,[(.58,.311),(.78,.284),(.932,.219),(2.779,.213),(2.924,.292),(3.04,.132)],
                  [honey,gold,blue,jade,gold,cream],8)
            for z in [1.034,1.188,2.644,2.777]:loop(q+Z*z,.235,.034,gold)
            gems.append((q+Z*2.948,Z*.683,.197,0))
        for radius in [1.068,1.282]:
            loop(Z*2.717,radius,.06,gold,40,Y,pi/2,pi*1.5)
        for i in range(13):
            a=i*pi/12
            n=V((cos(a),0,sin(a)))
            rod(Z*2.717+n*1.067,Z*2.717+n*1.297,.023,gold)
        gems.append((Z*1.367,Z*1.981,.445,0))
        star(Z*3.921,.335,gold)
    layer('Heart • faceted','Jewel')
    for spec in gems:jewel(*spec)

def books():
    foundation()
    layer('Archive • walnut shelves')
    drum(.69,.8,1,wood)
    for j in range(8):
        arch(j*pi/4,.793,.207 if not j else .49,.227 if not j else .125,.498 if not j else .326,j==0)
    layer('Archive • walnut shelves')
    for i,(z,r) in enumerate([(1.14,.926),(1.74,.85),(2.34,.793)]):
        drum(z,r,.124,beam)
        loop(Z*z,r,.017,gold)
        drum(z+.32,r-.198,.56,'3b2434')
        for j in range(10):
            a=j*tau/10
            rod(pol(a,r-.099,z+.024),pol(a,r-.093,z+.616),.034,wood)
            for k in range(4):
                b=a+.118+k*.126
                h=U(.297,.459)
                col=pick(['b34845','22837b','3a6487','dfa648','996077'])
                arcstone(r-.158,b,z+.06+h*.5,.083,h,.171,col)
                for y in [.12,h-.011]:arcstone(r-.068,b,z+y,.075,.016,.018,gold)
    layer('Archive • twisted copper cap')
    for i in range(6):
        z=2.92+i*.157
        r=.987-i*.144
        lathe(Z*z,[(0,r),(.055,r),(.217,r-.229)],['412644','994656','c55952'],20,phase=0)
        loop(Z*z,r,.017,honey,20)
    finial(Z*3.921,.43)
    # A little open folio above the door.
    for sign in [-1,1]:
        u=V((sign,0,.27)).normalized()
        for i,c in enumerate([jade,cream]):
            box(Y*(1.009+i*.044)+Z*1.265+u*.216,(.43,.066,.344-i*.041),c,bevel=.021,axes=(u,Y,u.cross(Y)))
        for k in range(3):
            rod(Y*1.09+u*.069+Z*(1.208+k*.057),Y*1.09+u*.34+Z*(1.208+k*.057),.009,honey)

def pagoda():
    foundation()
    for j in range(3):
        h=.21+j*1.032
        r=.74-j*.121
        layer('Pavilion • vermilion lattice')
        lathe(Z*h,[(0,r),(.76,r)],'832e34',8)
        for i in range(8):
            a=i*pi/4
            d=pol(a)
            u=pol(a+pi/2)
            p=d*(r+.037)+Z*h
            rod(p,p+Z*.795,.048,'bc422b')
            for dz in [.057,.626,.678]:drum(h+dz,.066,.046,gold,p=d*(r+.037),n=10)
            box(pol(a+pi/8,r*.94,h+.35),(r*.59,.028,.484),'ffd28b',a+pi/8)
            for k in range(-2,3):
                box(pol(a+pi/8,r*.97,h+.35)+pol(a+pi/8+pi/2,k*r*.103),(.016,.035,.503),beam,a+pi/8)
            for dz in [.209,.505]:
                box(pol(a+pi/8,r*.984,h+dz),(r*.64,.026,.025),beam,a+pi/8)
            box(p+Z*.706,(.172,.35,.086),honey,a,.02)
        if j==0:arch(0,r+.05,.213,.17,.471,True)
        layer('Pavilion • swept eaves')
        R=r+.49
        rows=[]
        for f,dz,bend in [(1,.692,.173),(1,.756,.183),(.75,.794,.072),(.47,.969,.017),(.045,1.197 if j<2 else 1.46,0)]:
            rows.append([pol(a,R*f,h+dz+bend*(.5+.5*cos(8*a))**4) for a in (k*tau/64 for k in range(64))])
        surface(rows,[c for c in ['553835','dd9b47','168481','22536b','1a334e'] for _ in range(64)])
        for k in range(0,64,2):
            path([row[k] for row in rows[1:]],.021 if k%8 else .031,'379c92' if k%8 else gold)
            if k%8==0:
                q=rows[0][k]
                puff(q+Z*.069,(.057,)*3,gold)
                rod(q,q-Z*.258,.009,gold)
                puff(q-Z*.156,(.062,.062,.087),'ff6340',2)
                puff(q-Z*.266,(.024,)*3,gold)
    finial(Z*3.717,.61)

def beacon():
    foundation()
    layer('Light • coral and limewash')
    for j in range(6):
        r=.702-j*.053
        lathe(Z*(.2+j*.392),[(0,r),(.398,r-.051)],'f1e3c8' if j%2 else 'c8443e',32)
        loop(Z*(.212+j*.392),r,.013,honey)
    arch(0,.655,.207,.196,.482,True)
    for i in range(6):arch(i*tau/6,.48,1.625,.087,.175)
    balcony(2.565,.817)
    layer('Light • lantern room')
    drum(2.76,.519,.256,blue)
    for i in range(10):
        p=pol(i*tau/10,.473,2.831)
        rod(p,p+Z*.664,.032,blue)
        puff(p+Z*.063,(.04,)*3,gold)
    lathe(Z*3.466,[(0,.68),(.071,.72),(.331,.314),(.379,.154)],['4e2b3e','aa3943','e76d4c','ffa86a'],20)
    for i in range(10):rod(pol(i*tau/10,.72,3.536),pol(i*tau/10,.28,3.816),.014,gold)
    finial(Z*3.829,.431)
    layer('Light • Fresnel lens','Glass')
    for i in range(7):drum(2.931+i*.073,.365-.013*abs(i-3),.068,'ffda6c',20)

def wisdom():
    foundation()
    layer('Heartwood • spiral trunk')
    for i in range(7):
        a=i*tau/7
        rows=[[pol(a+z*.64,r,z)+pol(tau*j/8,r2) for j in range(8)] for z,r,r2 in [(.19,.76,.202),(.37,.41,.204),(.81,.22,.198),(1.45,.1,.19),(2,.299,.135),(2.67,.757,.043)]]
        surface(rows,[c for c in ['613434','82442b','aa6940','815036','653543','c47c36'] for _ in range(8)])
        q=pol(a+1.05,.28,1.43)
        b=pol(a+1.47,1.015,2.26+.16*sin(a*3))
        bez(q,q+pol(a+1.47,.78),b-Z*.53,b,.123,wood,8,.047)
        for k in range(3):
            t=b+pol(a+k*2.094,.224,.213+.12*sin(a+k))
            rod(b,t,.051,beam,.021)
            puff(t,(.431,.401,.348),pick(['189b72','389e58','a5c839','68bc56']),2,.13)
            puff(t+Z*.18,(.28,.29,.261),'b9d93c',1,.14)
        rod(b,b-Z*.49,.009,gold)
        jewel(b-Z*.447,-Z*.231,.069)
        layer('Heartwood • upper canopy')
        s=pol(a,.63,3.16+.12*cos(a*4))
        rod(Z*1.91,s,.154,wood,.042)
        puff(s,(.69,.654,.532),pick(['468844','42a357','92c930']),2,.12)
        puff(s+Z*.304,(.442,.498,.353),'c6df41',2,.09)
        layer('Heartwood • spiral trunk')
    puff(Z*3.643,(.746,.76,.576),'9cce30',2,.13)
    puff(Z*3.978,(.453,.491,.322),'e8dd52',2,.132)
    for i in range(3):loop(Z*(.684+i*.08),.46,.017,gold)
    loop(Y*.451+Z*1.176,.262,.04,gold,32,Y)
    layer('Heartwood • seed','Jewel')
    jewel(Y*.48+Z*.931,Z*.498,.147)

def portal():
    foundation()
    layer('Threshold • runes')
    q=Z*1.708
    for r,t,c in [(1.198,.161,blue),(1.332,.034,honey),(1.072,.035,gold),(.967,.014,ice)]:
        loop(q,r,t,c,64,Y)
    for i in range(24):
        a=i*tau/24
        n=V((sin(a),0,cos(a)))
        b=q+n*1.19
        for sign in [-1,1]:
            p=b+Y*sign*.169
            star(p,.123 if i%3==0 else .054,gold,Y)
            if i%3==0:
                puff(p+Y*sign*.023,(.059,.032,.059),ice,2)
                rod(p+n*.155,p+n*.296,.015,honey)
                puff(p+n*.302,(.048,)*3,gold)
    for s in [-1,1]:
        p=X*.829*s
        lathe(p,[(.195,.246),(.337,.24),(.409,.197),(1.209,.147),(1.37,.202),(1.51,.044)],['665d76',gold,'d1a278',cream,honey,blue],8)
        loop(p+Z*1.245,.177,.025,gold,16)
        jewel(p+Z*1.405,Z*.446,.137)
    for j in range(3):box((0,.24-j*.132,.249+j*.097),(1.25-j*.11,.636,.112),cream,bevel=.031)
    layer('Threshold • star pool','Glass')
    lathe(q,[(-.061,.061),(-.02,1.047),(.021,1.047),(.064,.061)],['e7fbff','554ead','196dad','84faff'],48,Y)
    star(q+Y*.088,.443,ice,Y)
    jewel(q+Z*1.286,Z*.738,.189,1)

def clockwork():
    foundation()
    layer('Citadel • keep')
    box((0,0,1.227),(1.266,1.134,2.08),'785566',bevel=.081)
    for i in range(4):
        p=pol(i*pi/2+pi/4,.817)
        h=1.805 if p.y>0 else 2.633
        lathe(p,[(.173,.277),(.364,.303),(.482,.23),(h,.221),(h+.094,.317),(h+.312,.316)],
              [beam,honey,blue,'4c5463',gold,wood],12)
        for j in range(8):
            box(p+pol(j*pi/4,.254,h+.348),(.125,.106,.112),gold,j*pi/4,.01)
            box(p+pol(j*pi/4,.223,h-.294),(.055,.032,.236),'ffb341',j*pi/4)
        if p.y<0:
            lathe(p,[(h+.312,.32),(h+.865,.021)],blue,8)
            puff(p+Z*(h+.861),(.053,)*3,gold)
    arch(0,.58,.218,.161,.474,True)
    layer('Citadel • escapement')
    for z in [.869,1.161,2.14,2.253]:box((0,0,z),(1.368,1.255,.074),honey,bevel=.026)
    for i in range(4):
        a=i*pi/2
        n=pol(a)
        p=n*(.631 if i%2==0 else .687)+Z*1.658
        lathe(p,[(-.123,.398),(.05,.404),(.084,.331)],[wood,gold,cream],24,n)
        for k in range(12):
            d=Z*cos(k*pi/6)+pol(a+pi/2,sin(k*pi/6))
            rod(p+n*.089+d*.246,p+n*.089+d*.305,.017,beam)
            puff(p+d*.428,(.071,)*3,honey)
        rod(p+n*.096,p+n*.096+Z*.251,.018,beam)
        rod(p+n*.1,p+n*.1+pol(a+pi/2,.2,.054),.022,blue)
    lathe(O,[(2.259,.651),(2.439,.679),(2.682,.497),(3.038,.361),(3.39,.072)],['6a3541','be533d','d87837','914244',gold],8)
    for i in range(8):rod(pol(i*pi/4,.68,2.438),pol(i*pi/4,.076,3.39),.018,gold)
    finial(Z*3.406,.536)

def specimen(code):
    # Unit-height plants rooted at ground level, one shared mesh per family.
    layer('Grove '+code)
    if code=='E02':
        rod(O,Z*.85,.067,'69454a',.036)
        for j in range(4):
            q=Z*(.15+j*.19)
            r=.34-.052*j
            ds=[pol(t*tau/16+j*.55,r*(.87 if t%2 else 1),(.036 if t%2 else -.023)) for t in range(16)]
            rows=[[q+d*k+Z*h for d in ds] for k,h in [(.6,-.02),(1,0),(.88,.06),(.34,.28),(.02,.365)]]
            surface(rows,[tint(c,U(.92,1.08)) for c in ['133047','1a5666','337f90','568faa','95cedf'] for d in ds])
            surface([[q+d*k+Z*h for d in ds] for k,h in [(.71,.045),(.96,.052),(.91,.107),(.51,.22),(.072,.379)]],
                    [tint(c,U(.93,1.06)) for c in ['729ec7','c7e8ff','eafaff','fcffff','ffffff'] for d in ds])
    elif code=='E03':
        path([O,V((-.056,0,.29)),V((.026,0,.48)),Z*.77],.065,'593045')
        for j in range(7):
            n=pol(j*2.4)
            p=n*(.292-.044*j)+Z*(.49+.062*j)
            bez(Z*.27,p*.6,p-n*.13,p,.045,'78394a',5,.016)
            r=.205+.025*sin(j)
            puff(p,(r*1.13,r,.154),['df5679','ff819c','ffabb7','ffd0d3'][j//2],2,.14)
            for i in range(5):
                v=pol(i*tau/5+j,.145,.046)
                puff(p+v,(.099,.1,.088),pick(['fff4e8','ffb9cb','ff97b3','ffdbd6']),1,.17)
            for k in range(2):
                q=p+n*.116+pol(j+k,.073,-.081)
                rod(q,q-Z*.17,.009,'dc6c89')
                for i in range(4):puff(q-Z*.052*i,(.043-.007*i,)*3,'ffadbe')
    elif code=='E04':
        for j in range(3):
            n=pol(.65+j*pi)
            h=[.93,.68,.49][j]
            q=O if j==0 else n*.235+Z*(h-.21)
            if j:
                bez(Z*(h-.32),Z*(h-.32)+n*.14,q-Z*.146,q,.077,'3d9b78',5)
            r=.116 if not j else .077
            lathe(q,[(0,r*.8),(.09,r),(h-q.z-.035,r*.96),(h-q.z,r*.69),(h-q.z+.024,.012)],
                  ['236054','318369','49b77a','84d381','c0e88a'],10)
            for k in range(8):
                d=pol(k*tau/8,r*.94)
                rod(q+d+Z*.053,q+d+Z*(h-q.z-.033),.01,'99cf71',.008,5)
                for m in range(3):puff(q+d+Z*(.086+(h-q.z-.14)*m/3),(.012,)*3,'fff092')
            for k in range(5):puff(q.xy.to_3d()+Z*(h+.035)+pol(k*1.26,.036),(.034,.034,.05),'fa5262')
            puff(q.xy.to_3d()+Z*(h+.067),(.026,)*3,gold)
        for j in range(10):leaf(O,pol(j*2.4,.24,.14+.09*sin(j)),.057,'98ad53',Z)
    elif code=='E05':
        for j in range(7):
            n=pol(j*2.4)
            q=n*.14
            t=n*U(.18,.36)+Z*(.92-j*.09)
            rod(q,t,.061,'49344a',.036,6)
            for side in [-1,1]:
                p=q.lerp(t,.53)
                end=p+n*.093+V((n.y,-n.x,.85))*.105*side+Z*.088
                rod(p,end,.038,'632942',.019,6)
                jewel(end,Z*.124,.047,2)
            jewel(t-Z*.12,n*.056+Z*.232,.094,2)
        for j in range(5):puff(pol(j*1.26,.122,.05),(.14,.14,.14),'48273e')
    elif code=='E06':
        for j in range(3):
            h=[.77,.45,.28][j]
            r=h*.56
            q=O if j==0 else pol(j*2.46,.36)
            lathe(q,[(0,r*.4),(h*.19,r*.33),(h*.6,r*.17),(h,r*.26)],['534172','a26cac','ffd2cf','65efff'],10)
            top=q+Z*h
            lathe(top,[(-.06,r*.31),(-.018,r*.96),(.015,r),(.052,r*.97),(.28*h,r*.58),(.32*h,.04)],
                  ['41d9c9','a9fff2','5194cd','6151bc','b373d2','ffc1fa'],15)
            for i in range(10):
                puff(top+pol(i*tau/10,r*.78,h*.154),(.089*r,)*3,'bcffff')
                rod(top+pol(i*tau/10,r*.3,-.066),top+pol(i*tau/10,r*.89,-.021),.008,'b3fffa')
    elif code=='E07':
        bez(O,V((-.11,0,.32)),V((.016,0,.62)),Z*.86,.078,'995130',8,.044)
        for i in range(10):
            n=pol(i*2.4)
            a=Z*.85
            b=a+n*.226+Z*(.157-.008*i)
            c=a+n*.428-Z*(.135+.021*i)
            for k in range(7):
                t=k/7
                p=a.lerp(b,t).lerp(b.lerp(c,t),t)
                q=a.lerp(b,t+.145).lerp(b.lerp(c,t+.145),t+.145)
                rod(p,q,.015,'609338')
                for side in [-1,1]:
                    leaf(p,n*.12+V((n.y,-n.x,0))*(.104*side*sin(.35+t*2.6))-Z*.05,.036,
                         ['187955','50b854','aac843'][i%3],Z)
            if i%3==0:puff(Z*.788+n*.084,(.066,.066,.084),honey)
    elif code=='E08':
        for i in range(6):
            n=pol(i*2.4)
            q=n*.105
            d=n*.246+Z*(.94-i*.093)
            jewel(q,d,.115,1)
            loop(q+d*.39,.143,.011,gold,16,d)
            for j in range(4):
                p=q+d*(.26+j*.131)
                leaf(p,n*.125+Z*.154,.052,'94b6ef',n)
        for i in range(6):star(Z*.55+pol(i*tau/6,.23),.057,cream,pol(i*tau/6))
    else: raise ValueError(code)

def bake(objects):
    # Short-range ambient occlusion stored in vertex colours keeps the same
    # crevices shaded in Blender and the small WebGL preview.
    vs=[]
    fs=[]
    for o in objects:
        start=len(vs)
        vs.extend(v.co+o.location for v in o.data.vertices)
        fs.extend(tuple(i+start for i in f.vertices) for f in o.data.polygons)
    tree=BVHTree.FromPolygons(vs,fs)
    rays=[V((cos(i*2.4)*sqrt(1-z*z),sin(i*2.4)*sqrt(1-z*z),z)) for i in range(15) for z in [(i+.5)/7.5-1]]
    for o in objects:
        if o.data.materials[0].name in ('Glass','Jewel'):continue
        layer_data=o.data.color_attributes['Color'].data
        for v in o.data.vertices:
            n=v.normal
            meadow=o.name.startswith('Meadow')
            if meadow: n=Z
            origin=v.co+o.location+n*.009
            amount=0
            for d in rays:
                if d.dot(n)<.06:continue
                dist=tree.ray_cast(origin,d,.49)[3]
                if dist is not None: amount+=1-dist/.49
            a=max(.43,1-amount*.097)
            if meadow:
                # A broad penumbra projects away from the studio's key light.
                shade=0
                for ray in rays:
                    hit=tree.ray_cast(origin,V((-.5,-.7,1))+ray*.39,2.2)[3]
                    if hit is not None: shade+=1-hit/2.2
                a*=1-.034*shade
            col=layer_data[v.index]
            col.color=(*[c*a for c in col.color[:3]],1)

for idx,code in enumerate(args[1:] or [f'A{i:02}' for i in range(1,9)]+[f'D{i:02}' for i in range(1,9)]+[f'K{i:02}' for i in range(1,7)]+[f'E{i:02}' for i in range(2,9)]):
    print('Sculpting',code,flush=True)
    collection=bpy.data.collections.new(code)
    bpy.context.scene.collection.children.link(collection)
    random.seed(131+int(code[1:]))
    layers.clear()
    if code.startswith('A'): terrain(code)
    elif code.startswith('E'): specimen(code)
    elif code=='D01': windmill()
    elif code=='D02': observatory()
    elif code.startswith('D'):
        {'D03':books,'D04':pagoda,'D05':beacon,'D06':wisdom,'D07':portal,'D08':clockwork}[code]()
    elif code.startswith('K'): crystal(code)
    objects=[m.create() for m in layers.values()]
    bake(objects)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:o.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=str(out/(code+'.glb')),export_format='GLB',
        use_selection=True,export_materials='EXPORT',export_vertex_color='ACTIVE',
        export_animations=False,export_cameras=False,export_lights=False,export_yup=True)
    # Export a separate low-detail mesh, leaving the editable originals intact.
    if code.startswith(('A','D','E','K')):
        for o in objects:
            if o.name.startswith(('Escarpment','Bridge','Trail','Meadow','Keel • aquamarine','Archive • twisted')):continue
            m=o.modifiers.new('Distance','DECIMATE')
            m.ratio=.24 if o.name.startswith(('Cliffs','Keel','Canopy','Garden')) else .36
        bpy.ops.export_scene.gltf(filepath=str(out/(code+'-far.glb')),export_format='GLB',
            export_apply=True,use_selection=True,export_materials='EXPORT',export_vertex_color='ACTIVE',
            export_animations=False,export_cameras=False,export_lights=False,export_yup=True)
        for o in objects:o.modifiers.clear()
    print('EXPORTED',code,sum(len(o.data.vertices) for o in objects),'vertices',flush=True)
    for o in objects:o.location+=V((((idx%3)-1)*10,5-9*(idx//3),0))
if all((out/f'A{i:02}.json').exists() for i in range(1,9)):
    coasts={f'A{i:02}':json.loads((out/f'A{i:02}.json').read_text()) for i in range(1,9)}
    (out/'coasts.json').write_text(json.dumps(coasts,sort_keys=True,separators=(',',':'))+'\n',encoding='utf8')
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.overlay.show_overlays=False
        area.spaces.active.shading.color_type='VERTEX'
        area.spaces.active.region_3d.view_distance=26
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/'KnowTerra-UI4.blend'))
