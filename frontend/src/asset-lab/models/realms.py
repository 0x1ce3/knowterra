"""Blender 4.5 -b --factory-startup -P realms.py. +Y is upstage, Z=0 is the landing plane."""
import bpy
from math import tau,pi,sin,cos,exp
from mathutils import Vector as V
from pathlib import Path
from random import Random

out=Path(__file__).parent
gold,light,ink='ffbc51','fff1ac','191738'
def vertex(p,c):
    pts.append(tuple(p))
    colors.append(bytes.fromhex(c))
    return len(pts)-1

def loft(rows,cap=True,loop=True):
    last=None
    for row in rows:
        if last:
            for i in range(0 if loop else 1,len(row)):
                faces.append((last[i-1],last[i],row[i],row[i-1]))
        elif cap: faces.append(tuple(reversed(row)))
        last=row
    if cap:faces.append(tuple(last))

def ring(p,r,z,c,n=16,ry=1):
    return [vertex(V(p)+V((r*cos(a*tau/n),r*ry*sin(a*tau/n),z)),c) for a in range(n)]

def spin(p,rings,n=12,ry=1):
    loft(ring(p,r,z,c,n,ry) for z,r,c in rings)

def gem(p,r,c,s=(1,1,1),n=7):
    spin(p,[(r*h*s[2],r*w*s[0],c) for h,w in [(-1,.16),(-.25,1),(.55,.85),(1,.21)]],n,s[1]/s[0])

def pipe(path,r,c,n=5):
    path=list(map(V,path))
    rows=[]
    for i,p in enumerate(path):
        a=i/(len(path)-1)
        t=(path[min(i+1,len(path)-1)]-path[max(i-1,0)]).normalized()
        u=(u-t*u.dot(t)).normalized() if i else t.orthogonal().normalized()
        v=t.cross(u)
        w=r(a) if callable(r) else r
        rows.append([vertex(p+w*(u*cos(j*tau/n)+v*sin(j*tau/n)),c(a) if callable(c) else c) for j in range(n)])
    loft(rows)

def arc(x,y,z,r,d,a=0,b=tau,n=52):
    return [(x+r*cos(t),y+d*sin(t),z) for t in (a+(b-a)*i/n for i in range(n+1))]

def petal(p,axis,width,arch,dark,tint):
    p,v=V(p),V(axis)
    u=V((-v.y,v.x,0)).normalized()
    rows=[]
    for i in range(11):
        t=i/10
        w=sin(pi*t)**(.53 if name=='seed' else .78)+.008
        center=p+v*t+V((0,0,arch*sin(pi*t)))
        rows.append([vertex(center+width*w*(k*u+V((0,0,h))),color) for k,h,color in [
            (-1,0,tint),(0,-.18,dark),(1,0,tint),(.45,.14,tint),(0,.34,light),(-.45,.14,dark)]])
    loft(rows)

def bake_shade(mesh,tint):
    # Short-range sky occlusion, no runtime shadow maps.
    from mathutils.bvhtree import BVHTree
    tree=BVHTree.FromPolygons(pts,faces)
    rays=[V((cos(i*2.4),sin(i*2.4),.25+i*.16)).normalized() for i in range(12)]
    mesh.update()
    for v,col,c in zip(mesh.vertices,tint.data,colors):
        occ=0
        for ray in rays:
            distance=tree.ray_cast(v.co+ray*.013,ray,1.12)[3]
            if distance is not None:occ+=1-distance/1.12
        strength=min(.31,.038*occ)
        col.color_srgb=(*[(channel/255)**.94*(1-strength*t) for channel,t in zip(c,(1,.94,.71))],1)

def batch(name):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(pts,[],faces)
    mesh.validate()
    tint=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    bake_shade(mesh,tint)
    mesh.materials.append(mat)
    bpy.context.collection.objects.link(bpy.data.objects.new(name,mesh))
    pts.clear()
    colors.clear()
    faces.clear()

def folio():
    # Two sewn signatures, with a softened fold and a turned outer corner.
    for s in (-1,1):
        def page(x,y,z=0):
            return V((x*s,y,z+.48*(max(0,x-4)/3)**2-.32*exp(-x*4)+.27*max(y-3,0)**2/4))
        for z,c,d,w in [(-1.31,'561d38','b63442',7.55),(-1.1,'9f4139',gold,7.52),
                         (-1,'8c572e','eaba71',7.26),(-.78,'b06a38','ffdf93',7.19),
                         (-.56,'a97640','ffe4a2',7.12),(-.32,'cb8d4e','ffedb3',7.05),
                         (-.15,'cfa667','fff2c2',7)]:
            rows=[]
            for i in range(27):
                x=i*w/26
                y=4.9+.24*(w-7)-.07*x
                rows.append([vertex(page(x,a*y,h+z),col) for a,h,col in [(-1,0,c),(1,0,c),(1,.16,d),(.56,.16,d),(-.56,.16,d),(-1,.16,d)]])
            loft(rows)
        for a in (0,.11):
            pipe([page(i/4,-4.55+.07*i/4+a,.041) for i in range(2,27)],.022,'d59548')
            pipe([page(6.55-a,y,.05) for y in range(-4,5)],.026,'cc873f')
        for j in range(8):
            y=-3.1+j*.83
            for i in range(3):
                x=5.06+.32*i
                pipe([page(x,y+.13*i,.04),page(x+.22,y+.13*i,.04)],.025,'ba7752')
        for k in range(4):
            x=1.38+k*1.38
            pipe([page(x-.48,-4.02+.08*x,.05),page(x,-3.78+.08*x,.05),page(x+.48,-4.02+.08*x,.05)],.024,'c18639')
        for j in range(5):
            x=1.65+j*1.19
            y=4.11-.18*j
            h=([1.55,2.66,4.45,2.54,1.52] if s<0 else [1.3,2.3,1.65,3.55,1.92])[j]
            loft([[vertex(V((s*(x+cos(a)*r+.24*t),y+sin(a)*r*.76,t*h+.14)),c)
                  for a in [k*tau/8 for k in range(8)]] for t,r,c in [(-.04,1.31,'173852'),(.36,1.1,'25697d'),(.68,.56,'5bbaa7'),(.72,.51,'d2fff1'),(1,.04,'fffaec')]])
        for j in range(13):
            x=4.88+rng.random()*1.6
            y=-2.6+rng.random()*5.6
            h=.48+.82*rng.random()
            p=page(x,y)
            spin(p,[(.01,.23,'945b31'),(.08,.32,'bb8641'),(.12,.06,'75442e'),(.3,.05,'764734')],7)
            for k in range(3):
                spin(p,[(.21+h*k*.2,.31-.05*k,'164957'),(.33+h*k*.2,.29-.05*k,'258779'),(.24+h*(.55+k*.21),.02,'9dd992')],7)
    # Silk bookmark and a brass compass hanging below the spine.
    pipe([(0,4,-.21),(0,-4.86,-.21),(0,-5.22,-.64),(0,-5.48,-1.59)],.22,'c83539',8)
    for r in (.39,.28):
        pipe([(r*cos(a*.2),-5.55,-1.86+r*sin(a*.2)) for a in range(33)],.045,gold)
    gem((0,-5.57,-1.87),.17,'5de7dc',(1,.7,1.8))
    for s in (-1,1):
        for k in range(3):
            pipe([page(.3+i*.115,2.93-.14*k+.21*sin(i*.21),.049) for i in range(42)],.016,'c69b52')
        for j in range(3):
            pipe([page(1.74+1.57*cos(t),1.68*sin(t),.044) for t in [j*1.8+i*.081 for i in range(16)]],.017,'ce994e')
        for i in range(17):
            x=1.2+i*.21
            y=1.64*sin(i*.34+.66*s)
            gem(page(x,y,.058),.042,'ba753a',(1,1,.5),5)
        for x,y in [(3.86,-2.65),(5.99,-3.32)]:
            for a in range(4):
                pipe([page(x+.37*cos(a*pi/2),y+.37*sin(a*pi/2),.061),page(x,y,.06)],.027,'be723f')
            gem(page(x,y,.072),.13,'299585',(1,1,.36))
    batch('GiltAtlas')
    for i in range(12):
        a=i*2.4
        p=V((5.64*cos(a),2.6+sin(a)*1.75,2.24+1.57*rng.random()))
        u=V((cos(a),sin(a),.47))*.38
        v=V((-sin(a),cos(a),.37))*.35
        loft([[vertex(p+u*k+v*j+V((0,0,.12*k*k)),light if j>0 else 'ffe1a1') for j in (-1,1)] for k in (-1,0,1)],False,False)
        for j in [-.48,-.09,.3]:
            pipe([p+u*k+v*j+V((0,0,.12*abs(k)+.015)) for k in (-.56,0,.56)],.012,'a8572d')
    batch('Drift')
def whale():
    # A lagoon suspended inside the ribcage of an ancient leviathan.
    loft([[vertex((r*cos(a)*(1+.08*sin(5*a)*q),r*.69*sin(a)*(1+.08*cos(7*a)*q),z),c) for a in (i*tau/64 for i in range(64))]
        for z,r,c,q in [(-3.2,1,ink,1),(-2.25,4,'2a3064',1),(-1,6.6,'185787',1),(-.17,7.36,'40c4c7',1),
                        (0,7.22,'9bfbed',1),(.002,6.7,'26c7c9',1),(.007,5.6,'17739d',0),(.01,4.1,'234b84',0),(.013,1.6,'148ea6',0)]])
    for j in range(33):
        a=j*tau/33
        if sin(a)<-.63:continue
        p=V((6.83*cos(a),4.6*sin(a),-.3))
        gem(p,.6+rng.random()*.54,rng.choice(['16456e','365889','276584']),(1,.86,1.22))
        for k in range(4):
            o=p+V((.46*cos(k*2),.43*sin(k*2),.53))
            h=.56+.71*rng.random()
            spin(o,[(0,.13,'95405c'),(h*.86,.185,'fc716b'),(h,.165,'ffd299'),(h+.01,.11,'873b62')],6)
        for k in range(3):
            petal(p,(.65*cos(k*2),.65*sin(k*2),1.45*rng.random()+.45),.18,.4,'066f87','64f4cd')
    for s in (-1,1):
        for j in range(7):
            t=j/6
            x=s*(6.05-.76*cos(t*5))
            h=(1.7+1.85*sin(t*pi))*(.9 if s>0 else 1)
            pipe([(x+s*(.8*sin(k*pi)-1.2*k*k),-3.28+t*6.65-.4*k,h*k-.42) for k in [l/14 for l in range(15)]],
                 lambda u:.3*(1-u**1.8)+.014,lambda u:'c0916f' if u<.22 else 'ffefd0' if u<.83 else gold,9)
    for i in range(22):
        r=rng.uniform(4.2,6.75)
        a=rng.random()*tau
        pipe(arc(0,0,.026,r,r*.69,a,a+.12,5),.016,'89f8f2')
    batch('Reef')
    # Curved swimming spine with ventral pleats, pectorals, a luminous star map and twin flukes.
    def back(t):return V((-5.22+10*t,4.46+.3*sin(t*5),2.16+.86*sin(t*6)+2.25*t**6))
    def radius(t):return .17+.17*t**3+1.43*sin(t*pi)**.52*(1-t)**1.24*1.65
    def skin(t,a):
        r=radius(t)
        return back(t)+V((0,-r*cos(a),.85*r*sin(a)))
    loft([[vertex(skin(i/48,a),'c2fff6' if sin(a)<-.34 else '279fba' if sin(a)<.18 else '185689' if sin(a)<.74 else '337faf')
        for a in (j*tau/24 for j in range(24))] for i in range(49)])
    for j in range(5):pipe([skin(i/48,-.42-j*.18) for i in range(1,26)],.018,'4888a3')
    for s in (-1,1):
        p=back(.24)+V((0,s*radius(.24),.09))
        gem(p,.17,ink)
        gem(p+V((-.06,.13*s,.07)),.052,light)
        petal(back(.37),(1.96,2.83*s,-.74),.63,.34,'154a7b','42bbcd')
        petal(back(1),(1.64,s*1.78,.18),.66,.72,'174675','51c4da')
    petal(back(.49),(1.19,.1,1.78),.23,.44,'154a7b','61cee1')
    for i in range(35):
        gem(skin(rng.uniform(.07,.76),rng.uniform(.27,1.55)),rng.uniform(.023,.067),light,n=5)
    batch('Whale')
    for i in range(18):
        x=rng.choice([-1,1])*rng.uniform(3.6,6.95)
        p=V((x,rng.uniform(-4,-2),rng.uniform(.55,2)))
        gem(p,.116,gold,(2,1,1))
        gem(p+V((.23,0,0)),.094,'ff7651',(1,.5,1.63))
        gem(p+V((.13,0,.31)),.04,'cafdfd')
    batch('Drift')

def loop():
    spin((0,0,0),[(-3.06,.42,gold),(-2.48,1.3,'313569'),(-1.5,4.6,'322559'),(-1.22,4.8,gold),
        (-.98,5.66,'3b4972'),(-.33,6.34,'252053'),(-.24,6.4,gold),(-.06,6.35,'7292b6'),(0,6.17,'363373')],64,.83)
    for r in (1.28,1.44,4.72,5.05,5.82):
        pipe(arc(0,0,.034,r,r*.83),.027,gold)
    for i in range(36):
        a=i*tau/36
        x,y=cos(a),sin(a)*.83
        pipe([(x*5.11,y*5.11,.02),(x*5.76,y*5.76,.02)],.026,'a19edd')
        if i%3==0:gem((x*5.42,y*5.42,.06),.14,'72ffe8')
    # Ungrounded double-loop stair: the two crossings are separated in depth.
    def rail(a,w=0,d=0):
        return V((6.73*sin(a),4.52+1.4*cos(a)+w*cos(a/2)-d*sin(a/2),
            2.23+1.76*sin(2*a)+w*sin(a/2)+d*cos(a/2)))
    loft([[vertex(rail(i*tau/144,w,d),c) for w,d,c in [(-.61,-.22,gold),(0,-.22,'2378ad'),(.61,-.22,gold),
            (.61,.22,gold),(0,.22,'2378ad'),(-.61,.22,gold)]] for i in range(145)],False)
    for i in range(192):
        a=i*tau/96
        pipe([rail(a,-.58,.235),rail(a,.58,.235)],.016,'e5ffff')
    for s in (-1,1):
        def at(t,z):return (s*6.32*cos(t),4.96*sin(t),z)
        for i in range(7):
            a=-1.15+i*.361
            h=1.24+i*.31
            spin(at(a,0),[(-1.64,.16,gold),(-1,.41,'3b3970'),(.11,.45,'7c73bc'),(.19,.37,gold),(.31,.26,'ededff'),
                (h,.18,'9fb6ed'),(h+.1,.36,gold),(h+.28,.36,'878bda'),(h+.36,.21,light)],8)
            if i<6:
                for dz,r,c in [(0,.19,'8d86d1'),(.19,.052,gold)]:
                    pipe([at(a+.361*t,h+.31*t+.91*sin(t*pi)**.58+dz) for t in [j/16 for j in range(17)]],r,c,7)
        # Each gallery meets the ribbon at its extremum via a curved landing.
        for j in range(4):
            a=s*pi/2+(j-1.5)*.17
            x,y,z=rail(a)
            spin((x,y,0),[(-.84,.13,'513874'),(.09,.35,'8678bf'),(.2,.25,gold),
                (z*.54,.14,'bba8ec'),(z*.73,.27,'e4ccff'),(z*.82,.39,gold),(z,.44,'66539f')],10)
        stairs=[(s*(6.73+.73*sin(pi*i/13)),4.52-i*.65,2.21-i*.18) for i in range(14)]
        pipe([V(p)+V((0,0,-.25)) for p in stairs],.21,'8466b0',8)
        for p in stairs:
            spin(p,[(-.28,.5,'504085'),(-.06,.52,gold),(0,.51,'c0dfee')],8)
    for j in range(8):
        a=j*tau/8
        pipe([(r*cos(t),r*sin(t),.043) for r,t in [(1.25,a-.39),(.54,a),(1.25,a+.39)]],.018,'86eafa')
    for j in range(24):
        a=j*tau/24
        pipe([(1.43*cos(a),1.43*sin(a),.045),(1.7*cos(a),1.7*sin(a),.045)],.018,light)
    batch('Arcade')
    for i in range(18):
        a=i*tau/18
        gem((5.46*cos(a),4.54*sin(a),.42),.09,light,(1,1,1.9))
    batch('Orbit')

def seed():
    spin((0,0,0),[(-2.87,.7,'331f47'),(-2.1,3.6,'653555'),(-.8,5.67,'135754'),(-.3,5.41,'2c997c'),(-.04,5.26,'98da78'),(0,4.89,'16564c')],40,.88)
    for i in range(19):
        a=tau*i/19+rng.uniform(-.073,.073)
        p=(3.74*cos(a),3.28*sin(a),-.36)
        b=a+.19*sin(5*a)
        w=rng.uniform(.72,1.14)
        petal(p,(3.75*w*cos(b),2.64*w*sin(b),.48+.81*sin(7*a)),rng.uniform(.81,1.27),
              rng.uniform(.28,.72),'266768',rng.choice(['81d9a9','bcdb77','69cc9b','97de9a']))
        pipe([((4.8-3*u+.58*sin(a*4+u*6))*cos(a+u),(4.5-3*u)*sin(a+u),.08-3.43*u) for u in [j/20 for j in range(21)]],
            lambda t:.34*(1-t)+.018,lambda t:'b16c3b' if t<.58 else gold)
    for s in (-1,1):
        for j in range(4):
            pipe([(s*(.36+4.9*sin(t*2.44)+j*.38),3.83-7.88*t+j*.37,-.2+.39*sin(pi*t)+j*.035) for t in [k/28 for k in range(29)]],lambda t:.26*(1-t)+.035,'c88640' if j%2 else '764037',8)
        for i in range(7):
            a=-1+i*.32+rng.uniform(-.07,.07)
            p=V((s*5.5*cos(a),4.9*sin(a),.52))
            w=rng.uniform(.29,.61)
            for k in range(5):
                petal(p,(w*cos(tau*k/5),w*sin(tau*k/5),w*.6),.41*w,.075,'e44d72','ffad83')
            gem(p+V((0,0,.34)),.156,light)
    for i in range(13):
        a=tau*i/13
        petal((0,4,.07),(3.64*cos(a),1.62*sin(a),2.55+1.64*sin(a)),.86,-.32,'a6335e','ff8a70')
    for s in (-1,1):
        pipe([(s*(1.58+1.34*sin(4.18*t)+.46*t),4.78+.62*cos(t*6),.09+4.25*t) for t in [k/36 for k in range(37)]],lambda t:.17*(1-t)+.018,gold,8)
        for i in range(4):
            petal((s*2.33,4.1,1.31),(s*(1.2+.55*i),.23*i,3.33-.65*i),.55,.32,'137469','7fdb8f')
    for r,c in [(4.17,'6db384'),(4.04,'beab55')]:
        pipe(arc(0,0,.028,r,r*.84),.018,c)
    for j in range(9):
        a=j*tau/9
        petal((0,0,.032),(1.17*cos(a),1.17*sin(a),0),.14,.016,'187961','5db47a')
    batch('Calyx')
    spin((0,3.9,1.08),[(0,.19,'be4538'),(.67,1.09,'f17336'),(1.4,1.28,'ffbc42'),(2.09,1.03,'fff190'),(3.36,.035,'fffbe9')],16)
    for i in range(9):
        a=i*tau/9
        pipe([(r*cos(a+h*.5),3.9+r*sin(a+h*.5),1.08+h) for h,r in [(0,.2),(.67,1.12),(1.4,1.3),(2.09,1.065),(3.36,.07)]],.04,light)
    for s in (-1,1):petal((0,3.9,4.38),(s*1.36,.22,.65+s*.27),.52,.32,'67be66','d3f980')
    batch('Heart')

for name,make in [('folio',folio),('whale',whale),('loop',loop),('seed',seed)]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version=0
    pts,colors,faces=[],[],[]
    rng=Random(72)
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    nodes=mat.node_tree.nodes
    pigment=nodes.new('ShaderNodeVertexColor')
    pigment.layer_name='Color'
    mat.node_tree.links.new(pigment.outputs[0],nodes.get('Principled BSDF').inputs['Base Color'])
    make()
    base=out/('realm-'+name)
    bpy.ops.wm.save_as_mainfile(filepath=str(base.with_suffix('.blend')),compress=True)
    bpy.ops.export_scene.gltf(filepath=str(base.with_suffix('.glb')),export_format='GLB',
        export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)
