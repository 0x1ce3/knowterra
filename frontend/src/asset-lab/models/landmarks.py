"""Two Atlas studies. Blender 4.5 -b -P landmarks.py -- <output-directory>.
Author in Three's coordinates (y up, +z facing the reader), one batch per pivot.
"""
import bpy
import sys
from mathutils import Vector
from pathlib import Path
from math import sin, cos, pi

out=Path(sys.argv[sys.argv.index('--')+1])
tau=2*pi
points,faces,colors=[],[],[]


def add(p,c):
    x,y,z=p
    points.append((x,-z,y))
    colors.append(tuple((int(c[i:i+2],16)/255)**2.2 for i in (0,2,4))+(1,))
    return len(points)-1


def patch(poly,c):
    faces.append(tuple(add(p,c) for p in poly))


def quad(a,b,c,d,tone):
    patch([a,b,c],tone)
    patch([c,d,a],tone)


def strip(a,b,tone,closed=False):
    for j in range(0 if closed else 1,len(a)):
        quad(a[j-1],b[j-1],b[j],a[j],tone(j) if callable(tone) else tone)


def path(pts,r,c,n=6):
    if not near:n=4
    prev=None
    for i,p in enumerate(pts):
        v=(Vector(pts[min(i+1,len(pts)-1)])-Vector(pts[max(0,i-1)])).normalized()
        x=v.cross(Vector((0,1,0) if abs(v.y)<.91 else (1,0,0))).normalized()
        y=x.cross(v)
        row=[Vector(p)+r*(cos(tau*j/n)*x+sin(tau*j/n)*y) for j in range(n)]
        if prev:strip(prev,row,c,True)
        prev=row


def oval(p,size,tone,n=12,m=7):
    if not near:n,m=max(5,n//2),max(3,m//2)
    x,y,z=p
    a,b,c=size
    prev=None
    for j in range(m+1):
        t=pi*(.001+.998*j/m)
        row=[(x+a*cos(tau*i/n)*sin(t),y+b*cos(t),z+c*sin(tau*i/n)*sin(t)) for i in range(n)]
        if prev:strip(prev,row,tone,True)
        prev=row


def ribbon(centers,tone,n=8):
    prev=None
    for x,y,z,w,h in centers:
        row=[(x+cos(tau*j/n)*w,y+sin(tau*j/n)*h,z) for j in range(n)]
        if prev:strip(prev,row,tone,True)
        prev=row


def batch(name):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(points,[],faces)
    assert not mesh.validate()
    attr=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    for slot,c in zip(attr.data,colors):slot.color=c
    mesh.materials.append(material)
    ob=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(ob)
    points.clear()
    faces.clear()
    colors.clear()


def begin():
    global material
    bpy.ops.wm.read_factory_settings(use_empty=True)
    material=bpy.data.materials.new('Pigment')
    material.use_nodes=True
    nodes=material.node_tree.nodes
    color=nodes.new('ShaderNodeVertexColor')
    color.layer_name='Color'
    material.node_tree.links.new(color.outputs[0],nodes.get('Principled BSDF').inputs['Base Color'])


def save(name):
    bpy.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_format='GLB',
        export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)


ivory='fff3cd'
gold='eba83a'
ink='102541'


def diamond(p,s):
    x,y,z=p
    for a in [-1,1]:
        for b in [-1,1]:
            patch([(x+s*a,y,z),(x,y+.045,z),(x+s*.24*a,y,z+s*.24*b)],ivory)
            patch([(x,y,z+s*b),(x,y+.045,z),(x+s*.24*a,y,z+s*.24*b)],'ffcf59')


def whale(near):
    begin()
    # Sunken turquoise spring, concentric wake broken up on the rock side.
    oval((0,-.08,0),(2.07,.31,1.26),'146587',24)
    oval((0,.024,0),(1.92,.24,1.17),'28c8cd',24)
    for i in range(17):
        a=tau*i/17
        r=.22+.18*sin(i*4)**2
        oval((1.87*cos(a),-.028,1.18*sin(a)),(r,r*.81,r*.8),['387c71','2a5a74','6bac76'][i%3],7,4)
    for i in range(5):
        a=i*1.257
        path([(1.24*cos(a+j*.084),.213,.79*sin(a+j*.084)) for j in range(10)],.028,'b2ffff',4)
    batch('Pool')

    # Rounded forehead, belly and a narrow, sharply rising caudal peduncle.
    spine=[(-2.79,2.51,.56,.03,.03),(-2.68,2.56,.54,.51,.61),(-2.42,2.56,.48,.88,1),
           (-2.02,2.51,.4,1.12,1.26),(-1.46,2.43,.29,1.23,1.39),(-.81,2.38,.16,1.22,1.36),
           (-.18,2.34,.04,1.09,1.17),(.43,2.32,-.1,.88,.96),(1,2.38,-.22,.65,.71),
           (1.46,2.57,-.35,.46,.48),(1.81,2.96,-.48,.32,.35),(2.03,3.47,-.61,.25,.26),
           (2.14,3.9,-.76,.19,.24)]
    n=28 if near else 16
    def skin(i,a,extra=0):
        x,y,z,h,w=spine[i]
        return (x,y+(h+extra)*cos(a),z+(w+extra)*sin(a))
    def tone(j):
        t=abs(cos((j-.5)*tau/n/2))
        return ('fff1cf' if t<.55 else '73e4ea' if t<.61 else '104788' if t<.77
                else '1668b4' if t<.9 else '229ac5' if t<.99 else '45c8d6')
    for i in range(1,len(spine)):
        strip([skin(i-1,j*tau/n) for j in range(n)],[skin(i,j*tau/n) for j in range(n)],tone,True)
    for s in [-1,1]:
        eye=(-2.05,2.83,.4+s*1.206)
        oval(eye,(.172,.2,.096),ink,14,9)
        oval((-2.095,2.91,.4+s*1.291),(.06,.068,.044),'ffffff',8,5)
        oval((-1.84,2.69,.36+s*1.337),(.141,.052,.046),'ff9080',8,5)
        path([skin(i,s*(1.65+.083*i),.039) for i in range(5)],.028,ink)
        path([skin(i,s*1.05,.028) for i in range(6,12)],.026,gold)
        if near:
            for a in [2.31,2.55,2.8]:
                path([skin(i,a*s,.012) for i in range(1,8)],.011,'d09f67',4)
    # Wing-like tail fork, gold leading edges.
    for s in [-1,1]:
        row=[(2.1,3.85,-.7,.26,.21),(2.1,4.08,-.7+.4*s,.51,.19),
             (2.19,4.27,-.7+.83*s,.59,.147),(2.47,4.49,-.7+1.21*s,.41,.115),
             (2.47,5.12,-.7+1.51*s,.02,.018)]
        # Twist the flukes into view from the high three-quarter camera.
        row=[(x-.76*(z+.7),y+.32*(z+.7),z,w,h) for x,y,z,w,h in row]
        ribbon(row,lambda j:'279cc2' if j<=4 else '143e86')
        path([(x-w,y,z) for x,y,z,w,h in row],.041,gold)
    # Crown crescent and a trail of small studs on the back.
    path([skin(4,-1.02+j*.102,.04) for j in range(21)],.048,gold)
    diamond((-1.46,3.735,.29),.32)
    for i in range(5,10):
        diamond(skin(i,.18*(-1)**i,.046),.11 if i%2 else .18)
    batch('Whale')
    for s in [-1,1]:
        # Local pivot at the shoulder. Transform restored by the client.
        fin=[(0,0,0,.18,.14),(.12,.015,.42*s,.44,.17),(.42,.05,.94*s,.45,.145),
             (.86,.18,1.34*s,.31,.111),(1.32,.42,1.58*s,.01,.012)]
        ribbon(fin,lambda j:'1675b4' if j<=4 else 'd8fff4')
        path([(x-w,y,z) for x,y,z,w,h in fin],.038,'7bffff')
        batch('FinNear' if s==1 else 'FinFar')
    for i in [3,6,8,10,5,7,9,11]:
        for s in [-1,1]:
            oval(skin(i,s*(.58+.33*(i%2)),.036),(.072,.075,.071),ivory,7,4)
    batch('Starlight')
    for s in [-1,1]:
        path([(-.38+.35*cos(.33*j+s*pi/2),.19+.061*j,.24+.29*sin(.33*j+s*pi/2)) for j in range(15)],.084,'6eeafa')
    batch('Updraft')
    # Encode the droplet index as height so every vertex wraps in phase.
    for i in range(18 if near else 10):
        a=2.4*i
        r=.046+.046*sin(3*i)**2
        oval((-.33+.61*cos(a),i,.16+.44*sin(a)),(r,r*1.5,r),'c1ffff',6,4)
    batch('Droplets')
    save('L01'+('' if near else '-far'))


def book(near):
    begin()
    n=15 if near else 8

    def surface(x,z,h=0):
        return (x,.19+.218*abs(x)+.31*sin(abs(x)*1.22)+h,z)
    # Cutaway boards, coloured endpapers, deckle edges and two pearl inlays.
    for s in [-1,1]:
        for i,(w,d,h,thick,tone,edge) in enumerate([
            (2.84,1.86,-.17,.15,'572445','441836'),(2.83,1.84,-.02,.06,gold,'d9862f'),
            (2.8,1.81,.04,.06,'b14030','8e2631'),(2.65,1.66,.10,.25,'efba68','dfa354'),
            (2.68,1.68,.35,.058,'fff4c6','fff0ad')]):
            x=[s*w*j/n for j in range(n+1)]
            for side in [-1,1]:
                strip([surface(k,d*side,h) for k in x],[surface(k,d*side,h+thick) for k in x],edge)
            for xx in (x[0],x[-1]):
                quad(surface(xx,-d,h),surface(xx,d,h),surface(xx,d,h+thick),surface(xx,-d,h+thick),edge)
            for layer in ([h,h+thick] if i==0 else [h+thick]):
                strip([surface(k,d,layer) for k in x],[surface(k,-d,layer) for k in x],tone)
        if near:
            for side in [-1,1]:
                for h in [.169,.246,.309]:
                    path([surface(s*2.658*j/n,side*1.672,h) for j in range(n+1)],.012,'a56735',4)
        for side in [-1,1]:
            path([surface(s*2.04*j/n,side*1.48,.422) for j in range(n+1)],.017,'bc742c',4)
        path([surface(s*2.04,-1.48,.422),surface(s*2.04,1.48,.422)],.017,'bc742c',4)
        for j in range(4):
            path([surface(s*(1.27+.088*k),.69+j*.144,.421) for k in range(8)],.019,'b07749',4)
    for s in [-1,1]:
        path([(2.1*s,1.244,z) for z in (-1.56,1.56)],.067,'d98932')
    # Folded leather gussets hold the boards at the edge of the bank.
    for s in [-1,1]:
        for z in [-1.15,.94]:
            for i in range(3):
                oval((s*(1.42+.27*i),-.28+i*.15,z),(.56,.41,.43),['326154','487c53','90a849'][i],8,5)
    # Silk bookmark with a forked end folded over the spine.
    edge=[(0,.755,.26),(0,.755,1.77),(0,.60,2.03),(.09,.23,2.21),(.39,.12,2.6)]
    strip([(x-.195,y,z) for x,y,z in edge],[(x+.195,y,z) for x,y,z in edge],'c2213a')
    for s in [-1,1]:
        patch([(.39,.12,2.6),(.39+s*.195,-.09,2.6),(.46+s*.195,.08,2.9)],'c2213a')
    diamond((0,.78,1.25),.157)
    batch('Binding')
    # Pop-up peaks are pleated sheets, each fold has a matching snow cap.
    for x,z,h,w in [(-.98,-.5,3.6,.96),(1.03,-.48,2.82,.96)]:
        peak=(x+.19,h,z-.06)
        feet=[surface(x+w*cos(tau*i/10),z+.78*sin(tau*i/10),.395) for i in range(10)]
        snow=[Vector(peak).lerp(Vector(f),.22 if i%2 else .42) for i,f in enumerate(feet)]
        for j in range(10):
            patch([peak,snow[j-1],snow[j]],'fff7d9' if j%2 else 'a1dce4')
            quad(snow[j-1],snow[j],feet[j],feet[j-1],['114669','246885','34a49e','2e7a87'][j%4])
    for i in range(7 if near else 4):
        x=(-1 if i%2 else 1)*(.45+.425*(i//2))
        z=.78+.16*sin(i*1.75)
        y=surface(x,z,.4)[1]
        for k in range(2):
            p=[(x+.22*cos(tau*j/5),y+k*.24,z+.22*sin(tau*j/5)) for j in range(5)]
            for j in range(5):
                patch([p[j],p[j-1],(x,y+.56+k*.24,z)],'198769' if k else '0b574d')
    batch('Peaks')
    for s in [-1,1]:
        # Only the overhanging corners turn. The pop-up foundations stay fixed.
        row=[(s*.78*j/n,.052*sin(pi*j/n),0) for j in range(n+1)]
        strip([(x,y,-1.54) for x,y,z in row],[(x,y,1.54) for x,y,z in row],ivory)
        for side in [-1,1]:
            path([(x,y+.015,1.44*side) for x,y,z in row],.022,gold,4)
        batch('PageLeft' if s==-1 else 'PageRight')
    # Tiny paper birds rising from the folds.
    for x,y,z,w in [(1.61,3.49,.23,.71),(.7,3.94,-.11,.43),(-1.72,3.07,.47,.34)]:
        for s in [-1,1]:
            a=(x,y,z+w*.41)
            b=(x,y+.14,z-.41*w)
            c=(x+.43*s*w,y+.17,z)
            patch([a,b,c],'ffbc39')
            patch([c,b,(x+w*s,y+.57*w,z-.18)],'fff4b8')
            patch([a,c,(x+.14*s,y+.02,z+w*.79)],'fb742d')
    batch('Flight')
    save('L02'+('' if near else '-far'))


for near in [True,False]:
    whale(near)
    book(near)
