"""Morning meadow. Blender 4.5: blender -b -P meadow.py -- <output-directory>"""
from math import sin, cos, pi, exp, hypot
from pathlib import Path
import random
import runpy
import bpy
import bmesh
from mathutils import Vector


def level(y):
    return .43-.055*y


def riverbed(x,y,z,d,smooth):
    weight=smooth(-4.7,-2.85,y)*(1-smooth(.38,1.56,d))
    return z+weight*(level(y)-.151+.32*smooth(.21,1.04,d)-z)


valley=runpy.run_path(str(Path(__file__).with_name("valley.py")),dict(channel_profile=riverbed))
mesh,colors,mat,out,water,smooth,bvh,clearings,top_count=(
    valley[k] for k in 'mesh colors mat out water smooth bvh clearings top_count'.split())
rng=random.Random(312)
u=rng.uniform
pick=rng.choice


def pigment(hexcolor):
    return Vector([(int(hexcolor[i:i+2],16)/255)**2.2 for i in (0,2,4)])


def ground(x,y):
    p,n,_,_=bvh.ray_cast((x,-y,15),(0,0,-1))
    return p.z if p and n.z>.59 else None


# Merge decorative triangles by motion channel. Contact shadows live on the ground.
def emit(points,faces,color):
    start=len(pos)
    pos.extend((x,-y,z) for x,y,z in points)
    tris.extend(tuple(start+i for i in face) for face in faces)
    tint.extend(color if isinstance(color,list) else [color]*len(points))


pos,tris,tint=[],[],[]
def finish(name):
    m=bpy.data.meshes.new(name)
    m.from_pydata(pos,[],tris)
    c=m.color_attributes.new(name="Color",type="BYTE_COLOR",domain="POINT")
    for slot,v in zip(c.data,tint):
        slot.color=(*v,1)
    o=bpy.data.objects.new(name,m)
    bpy.context.collection.objects.link(o)
    m.materials.append(mat)
    print(name,len(tris),flush=True)
    pos.clear()
    tris.clear()
    tint.clear()


bm=bmesh.new()
bmesh.ops.create_icosphere(bm,subdivisions=1,radius=1)
bm.verts.index_update()
unit=[v.co.copy() for v in bm.verts]
shell=[tuple(v.index for v in reversed(f.verts[:])) for f in bm.faces]
bm.free()


def stone(x,y,z,w,d,h,col):
    angle=u(0,6.28)
    pts=[]
    for a,b,c in unit:
        r=u(.89,1.13)
        pts.append((x+w*r*(a*cos(angle)+b*sin(angle)),y+d*r*(b*cos(angle)-a*sin(angle)),z+c*h*r))
    emit(pts,shell,[col*(.77+.34*c) for a,b,c in unit])


def spire(x,y,z,w,h,col,n=7):
    off=u(0,6.28)
    pts=[(x+w*cos(off+i*2*pi/n),y+w*sin(off+i*2*pi/n),z+u(-.06,.06)*h) for i in range(n)]
    pts.extend([(x+.09*w,y,z+h),(x,y,z-.13*h)])
    emit(pts,[(i,n,(i+1)%n) for i in range(n)]+[(i,(i+1)%n,n+1) for i in range(n)],
         [col]*n+[col*1.36,col*.38])


trees=[]
for cx,cy,count,radius in [(-9,-2,19,2.2),(-6,-3.7,12,1.4),(-1.6,-4.3,19,2.6),
    (7.7,-5.6,14,2),(9,-.25,22,2.4),(9.4,4.6,9,1.8),(3.4,5.7,7,1.35),
    (-8.35,4.3,14,2.1),(-11.5,1.2,8,1.6),(-1.45,1.65,5,1.1)]:
    for j in range(count*4):
        if count<=0:break
        a=u(0,6.28)
        r=u(0,radius)
        x,y=cx+r*cos(a),cy+r*sin(a)
        h=u(.74,1.97)*(1-.38*r/radius)
        z=ground(x,y)
        if z is None or z>4.1 or abs(x-water(y))<1.03:continue
        if any(hypot(x-X,y-Y)<2.14 for X,Y,_ in clearings):continue
        if any(hypot(x-X,y-Y)<.31*(h+H) for X,Y,H in trees):continue
        trees.append((x,y,h))
        count-=1
        spire(x,y,z-.17,h*.085,h*.95,pigment("81442e"),5)
        if (cy<0 and u(0,1)<.84) or u(0,1)<.35:
            base=pigment(pick(["136754","136860","358142","29795c"]))
            for k in range(3):
                spire(x,y,z+h*(.18+k*.205),(.319-.059*k)*h,h*.49,
                      base.lerp(pigment("adc943"),.038*k*k)*(.57+.25*k))
        else:
            col=pigment(pick(["85ba31","589b31","a2c839","e2ae2d","489841"]))
            stone(x,y,z+h*.69,h*.43,h*.4,h*.49,col)
            stone(x-.28*h,y+.08*h,z+h*.59,h*.26,h*.29,h*.3,col*.86)


for j in range(196):
    y=u(-3.4,7.5)
    x=water(y)+pick([-1,1])*u(.51,1.06)
    if j>80:
        x,y=u(-12,12),u(-7.5,7.4)
        if abs(x)<8 and y>-3.8:continue
    z=ground(x,y)
    if z is None or any(hypot(x-X,y-Y)<1.65 for X,Y,_ in clearings):continue
    r=u(.061,.225) if j<=80 else u(.13,.48)
    stone(x,y,z,r,r*.81,r*.75,pigment(pick(["aba68c","868673","b29970","787b71"])))
# Spring outcrop and hanging mats on occasional sheltered shelves.
for j in range(12):
    x,y=water(-3)+u(-.84,.84),u(-3.87,-3.1)
    z=ground(x,y)
    if z is not None:
        r=u(.18,.5)
        stone(x,y,z,r,r*.9,r*1.19,pigment("847a62"))
for j,(x,y) in enumerate(valley["border"]):
    if (sin(j*.43)+cos(j*1.19)<.9 or abs(water(y)-x)<1.36):continue
    z=valley["height"](x,y)
    for i in range(rng.randint(3,8)):
        t=i/7
        r=.23-.14*t
        stone(x*(1.005+.022*t),y*(1.005+.022*t),z-.159*i,r,r,r*1.16,
              pigment("5f9725").lerp(pigment("167057"),t))
finish("Woodland")

surface={i for f in list(mesh.polygons)[:top_count] for i in f.vertices}
for v in mesh.vertices:
    x,b,z=v.co
    y=-b
    ao=colors.data[v.index].color[0]
    noise=.5+.24*sin(1.76*x-.68*y)+.19*sin(y*2+x)+u(-.065,.065)
    if v.index in surface:
        dist=abs(x-water(y))
        meadow=pigment("519734").lerp(pigment("b4cb44"),noise)
        bank=smooth(-3.7,-2,y)*(1-smooth(.48,1.19,dist))
        meadow=meadow.lerp(pigment("e1c478"),bank)
        slope=max(smooth(.08,.36,1-v.normal.z),smooth(3.25,5.6,z))
        rock=pigment("6c6965").lerp(pigment("b19a79"),noise)
        rock=rock.lerp(pigment("f7f5e3"),smooth(5.55,6.72,z+noise*.66))
        col=meadow.lerp(rock,slope)
        shade=min([1]+[1-.79*exp(-((x-X-.2*H)**2+(y-Y+.04*H)**2)/(.28*H*H)) for X,Y,H in trees])
        col*=shade*min(1.1,ao*2.03+.094)
    else:
        depth=valley['height'](x,y)-z
        col=pigment("484260").lerp(pigment("947261"),smooth(-5,0,z))
        col=col.lerp(pigment("d49b63"),smooth(1.36,.34,depth))
        col=col.lerp(pigment("759835"),smooth(.42,.14,depth))
        col*=.34+ao*1.38
    colors.data[v.index].color=(*col,1)

for j in range(460):
    x,y=u(-11.6,11.5),u(-6,8.2)
    if abs(x-water(y))<1.04 or any(hypot(x-X,y-Y)<1.27 for X,Y,_ in clearings):continue
    flower=u(0,1)<.23
    petals=pigment(pick(["fffed6","ffb62d","fff9dc","ffa855"]))
    for k in range(3 if flower else 2):
        a,b=x+u(-.24,.24),y+u(-.16,.16)
        c=ground(a,b)
        if c is None or c>3.25:continue
        h=u(.094,.22)
        col=pigment(pick(["82ad2a","5d9622","c6d948"]))
        for t in [-1,1]:
            emit([(a-.045,b,c-.042),(a+.045,b,c-.042),(a+t*h*.62,b+.033,c+h)],
                [(0,1,2)],[col*.5,col*.5,col*1.2])
        if flower:stone(a,b,c+h,.064,.065,.052,petals)
finish("Breeze")

# Per-strip shading for the current, shallow banks and foaming lip.
def strip(rows):
    for prev,row in zip(rows,rows[1:]):
        for j in range(len(row)-1):
            corners=[prev[j],prev[j+1],row[j+1],row[j]]
            emit([p for p,c in corners],[(0,2,1),(0,3,2)],[c for p,c in corners])


rows=[]
for j in range(114):
    y=-4+j*.1
    width=.92+.054*sin(y*3)-.37*smooth(6.6,7.3,y)
    rows.append([((water(y)+width*f,y,level(y)+u(-.006,.006)),
        pigment("0078ae").lerp(pigment("37d8cc"),abs(f)**1.45)) for f in [-1,-.46,0,.46,1]])
strip(rows)
finish("Current")

for i in range(12):
    rows=[]
    h=u(4.7,5.9)
    for j in range(19):
        t=j/18
        z=level(7.3)-t*t*h
        y=7.3+t*1.46
        rows.append([((water(7.3)+(f/12-.5)*1.1*(1+t*.25),y,z),
            pigment("34c6ef" if i%3 else "9eeff9").lerp(pigment("e9fffc"),max(0,1-t*4))) for f in (i,i+1)])
    strip(rows)
finish("Cascade")
for j in range(27):
    y=u(7.21,7.49)
    stone(water(7.3)+u(-.57,.57),y,level(y),.108,.105,u(.045,.116),pigment("dcffff"))
finish("Mist")
for j in range(42):
    x,y=u(-9,9),u(-3,6.5)
    z=ground(x,y)
    if z is not None:
        r=u(.014,.041)
        emit([(x-r,y,z+.58),(x+r,y,z+.58),(x,y,z+.58+2*r)],[(0,1,2)],pigment("ffe996"))
finish("Seeds")
if __name__ == '__main__':
    bpy.ops.export_scene.gltf(filepath=str(out/'meadow.glb'),export_format='GLB',
        export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)
