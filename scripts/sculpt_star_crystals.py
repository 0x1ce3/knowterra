"""Blender 4.5: blender -b -t 2 -P scripts/sculpt_star_crystals.py
One vertex-colour mesh per specimen, no lights, texture maps or animation clips.
Author in viewer axes (Y up, +Z towards the reader), then convert to Blender.
"""
import bpy
import bmesh
from math import cos, sin, pi, tau
from mathutils import Vector
from pathlib import Path

bpy.ops.wm.read_factory_settings(use_empty=True)
verts, faces, colors = [], [], []
gold, sun, umber, enamel = 'ffc968', 'fff5bd', 'bd6826', '153755'
amber = ['8f1b48','ec4627','ff8619','ffca39','ffeda0','fffee2']
mint = ['063052','006b79','00b799','26ebbd','9cfff0','efffff']
iris = ['281766','5224bc','8943ee','ba84ff','ebc7ff','fff5ff']
blue = ['141e68','1246ad','188ee9','42dfff','a5ffff','ffffff']
rose = ['640c56','b81d6b','f14086','ff87ac','ffcfb8','ffffee']


def vertex(p):
    x,y,z = p
    verts.append((x,-z,y))
    return len(verts)-1


def face(ids, color):
    faces.append(ids)
    colors.append(color)


def bridge(a,b,tones):
    n=len(a)
    for i in range(n):
        j=(i+1)%n
        face([a[i],a[j],b[j]],tones[i%len(tones)])
        face([a[i],b[j],b[i]],tones[(i+1)%len(tones)])


def jewel(p,r,h,pal,lean=0,n=7):
    # Offset crown and pavilion facets, narrow girdle, tiny star-cut table.
    x,y,z=p
    rings=[]
    for k,(v,w,t) in enumerate([(-.52,.022,0),(-.1,.92,.39),(.025,1,.39),(.23,.79,0),(.5,.036,.22)]):
        ring=[]
        for i in range(n):
            a=tau*i/n+t
            ring.append(vertex((x+lean*v+r*w*sin(a),y+h*v,z+.83*r*w*cos(a))))
        if rings:
            band=[(0,2,1,3),(2,3,4,1),(2,4,3,1),(4,3,5,2)][k-1]
            bridge(rings[-1],ring,[pal[q] for q in band])
        rings.append(ring)
    face(rings[0],pal[0])
    face(rings[-1],pal[-1])


def wire(points,r,tone=gold,sides=5):
    pts=list(map(Vector,points))
    normal=Vector((0,0,1))
    prev=None
    for i,p in enumerate(pts):
        tangent=(pts[min(i+1,len(pts)-1)]-pts[max(i-1,0)]).normalized()
        axis=tangent.cross(normal)
        if axis.length<.001:
            axis=tangent.orthogonal()
        axis.normalize()
        normal=axis.cross(tangent).normalized()
        ring=[vertex(p+(normal*cos(tau*j/sides)+axis*sin(tau*j/sides))*r) for j in range(sides)]
        if prev:
            bridge(prev,ring,[tone])
        else:
            face(ring,tone)
        prev=ring
    face(prev,tone)


def arc(fn,a,b,r,tone=gold,n=18):
    wire([fn(a+(b-a)*i/n) for i in range(n+1)],r,tone)


def feather(start,end,width,pal,bow=0):
    a,b=Vector(start),Vector(end)
    d=b-a
    side=Vector((-d.y,d.x,0)).normalized()
    left=a+d*.38+side*(width+bow)
    right=a+d*.38-side*(width-bow)
    middle=a+d*.42+side*bow
    border=list(map(vertex,[a,left,b,right]))
    for sign in (-1,1):
        tip=vertex(middle+Vector((0,0,width*.8*sign)))
        for i,j in enumerate([1,4,3,0]):
            face([border[i],border[(i+1)%4],tip],pal[j])
    wire([a,left,b],.021,gold,4)


def sparkle(x,y,z,r):
    for s in (-1,1):
        feather((x,y,z),(x,y+s*r,z),r*.17,[gold]*3+[sun]*3)
    jewel((x,y,z),r*.69,r*.48,[gold,sun]*3,n=4)


def finish(name):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(verts,[],faces)
    attr=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='CORNER')
    for poly,tone in zip(mesh.polygons,colors):
        col=[int(tone[i:i+2],16)/255 for i in (0,2,4)]+[1]
        for idx in poly.loop_indices:
            attr.data[idx].color_srgb=col
    bm=bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    mesh.calc_loop_triangles()
    print(name,len(mesh.loop_triangles),'triangles')
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    verts.clear()
    faces.clear()
    colors.clear()


# Branch: stag antlers ending in crystal fruit, buds on each fork.
for s in (-1,1):
    wire([(0,.44,0),(.48*s,1.08,0),(.78*s,1.37,-.1),(.83*s,1.94,-.2)],.083,gold)
    wire([(.78*s,1.37,-.1),(1.11*s,1.63,0),(1.2*s,1.92,.05)],.046)
    jewel((.82*s,2.1,-.18),.24,.71,mint,-.22*s)
    jewel((1.18*s,2,.05),.118,.37,amber)
    feather((.36*s,1,.12),(.96*s,1.18,.38),.2,mint)
jewel((0,1.4,0),.46,1.97,mint)
sparkle(0,2.6,0,.21)
finish('K01')

# Seed inside a folded water lily.
for i in range(8):
    a=i*tau/8
    feather((0,.47,0),(sin(a)*1.04,1.12+.53*(i%2),cos(a)*1.04),.29,rose if i%2 else mint)
jewel((0,1.64,0),.52,1.41,amber)
sparkle(0,2.52,0,.19)
finish('K02')

# Three moments of a traversal, read from crown to roots.
# Preorder: a sun-crowned bird with a swept flight feather fan.
for s in (-1,1):
    for j in range(4):
        feather((s*.23,1.13+j*.12,.21-j*.1),
                (s*(.99+.15*j),1.19+j*.405,.28-j*.19),.175,amber if j<2 else blue,s*.1)
    feather((0,1.2,0),(.53*s,.46,.18),.17,amber)
arc(lambda a:(.53*cos(a),2.01+.53*sin(a),-.14),0,tau,.045,gold,28)
jewel((0,1.27,.19),.374,1.45,blue)
jewel((0,2.15,.2),.406,.95,amber)
sparkle(0,2.86,.18,.21)
finish('K03pre')

# Inorder: two crescent blades cupping the same suspended seed.
for s in (-1,1):
    def curve(a):
        return (s*(.91*cos(a)-.3*sin(a)),1.57+1.04*sin(a),.36*s*sin(a))
    arc(curve,-1.71,1.68,.072,gold,24)
    # Continuous polished jade ribbon with one gold lip.
    for j in range(12):
        a=-1.69+j*.277
        b=a+.277
        def inner(t):
            x,y,z=curve(t)
            return (x*.72,1.57+(y-1.57)*.81,z+.07)
        face([vertex(curve(a)),vertex(inner(a)),vertex(inner(b)),vertex(curve(b))],mint[2 if j<6 else 3])
    arc(inner,-1.69,1.634,.036,sun,16)
    jewel(curve(1.69),.163,.49,amber)
jewel((0,1.61,.08),.53,1.35,mint)
arc(lambda a:(.777*cos(a),1.6+.148*cos(a),.647*sin(a)),0,tau,.033,sun,24)
sparkle(0,1.6,.7,.16)
finish('K03in')

# Postorder: a lavender jellyfish, filigree falling to a single drop.
cap = []
for h,r in [(1.79,1.04),(2.14,.93),(2.46,.63),(2.64,.25),(2.68,0)]:
    row=[vertex((r*cos(i*tau/14),h+.072*(i%2),r*.84*sin(i*tau/14))) for i in range(14)]
    if cap:
        bridge(cap,row,[iris[2 if h<2.3 else 3],iris[3 if h<2.3 else 4],iris[2],iris[4]])
    cap=row
for i in range(7):
    a=i*tau/7
    x,z=cos(a),sin(a)
    jewel((x*1.025,1.78,z*.867),.105,.23,amber,n=5)
    wire([(x,1.79,z*.82),(.91*x,1.36,.72*z),(.55*x,1.04+.19*(i%2),z*.41)],.029)
    jewel((.55*x,1.04+.19*(i%2),z*.41),.106,.34,blue)
sparkle(0,2.76,0,.18)
arc(lambda a:(1.02*cos(a),1.81+.042*sin(a*7),.84*sin(a)),0,tau,.043,gold,35)
jewel((0,.99,0),.398,1.06,rose)
sparkle(0,.53,.4,.18)
finish('K03post')

# General processes: a tilted pair of comet tails.
for s in (-1,1):
    def orbit(a):
        return (1.12*cos(a),1.56+.63*s*cos(a)+.31*sin(a),.84*sin(a))
    arc(orbit,.31,5.85,.049,gold,26)
    jewel(orbit(5.85),.19,.43,amber)
jewel((0,1.57,0),.58,2.2,blue)
finish('K03')

# Derivation: a floating stair of cut square tablets.
for i in range(4):
    y=.7+.4*i
    r=.76+.08*i
    jewel((0,y,0),r,.48,blue if i%2 else iris,n=4)
    arc(lambda a:(r*sin(a),y+.01,r*.83*cos(a)),.39,tau+.39,.037,gold,4)
jewel((0,2.51,0),.33,.76,amber)
finish('K04')

# Comparison: two interlocking fins, warm and cool.
for s,pal in [(-1,blue),(1,rose)]:
    jewel((.46*s,1.54,.05),.445,1.67,pal,.32*s)
    arc(lambda a:(s*(.21+.9*cos(a)),1.59+.99*sin(a),s*.37*sin(a)), -1.78,1.79,.056,gold)
    jewel((.88*s,1.01,.27),.178,.42,amber)
finish('K05')

# Transfer: a door onto a tiny landscape with a rising moon.
for s in (-1,1):
    wire([(s*.81,.54,0),(s*.86,1.83,0),(0,2.79,0)],.119,enamel)
    wire([(s*.79,.54,.11),(s*.83,1.81,.11),(0,2.74,.11)],.042)
    jewel((s*.83,1.68,.13),.19,.57,blue)
    feather((0,.57,0),(.41*s,1.38+.36*s,0),.42,mint)
jewel((0,.61,0),.95,.52,blue)
jewel((-.29,1.84,0),.25,.5,amber)
sparkle(0,2.68,.15,.27)
finish('K06')

bpy.ops.export_scene.gltf(filepath=str(Path(__file__).resolve().parents[1]/
    'frontend/src/asset-lab/models/star-crystals.glb'),export_format='GLB',
    export_materials='NONE',export_vertex_color='ACTIVE',export_normals=False,
    export_animations=False,export_yup=True)
