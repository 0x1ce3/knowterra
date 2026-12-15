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

# C.3 local deformation targets are authored in Blender. They share a draw.
def pose(label,start,move):
    poses.setdefault(label,{}).update({i:move(*pts[i]) for i in range(start,len(pts))})

def cushion(radius,aspect,palette,scallops,lobe):
    # Domed rim with a shallow quilted colour gradient across the learning area.
    rows=[]
    for r,h,c in palette:
        row=[]
        for i in range(96):
            a=tau*i/96
            q=sin(a*scallops+.21)+.46*cos(3*a)
            d=r*(1+lobe*q*(r/radius)**3)
            row.append(vertex((d*cos(a),aspect*d*sin(a),h),c))
        rows.append(row)
    loft(rows)

def cloud_bank(x,y,z,w,c):
    for a,b,r in [(-.79,0,.56),(-.32,.19,.75),(.24,.26,.84),(.79,.01,.53)]:
        puff((x+w*a,y,z+w*b),r*w,c,(1.1,.87,.91),8)

def batch(name):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(pts,[],faces)
    mesh.validate()
    tint=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    bake_shade(mesh,tint)
    mesh.materials.append(mat)
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    if soft:
        for face in mesh.polygons:face.use_smooth=True
    if poses:
        obj.shape_key_add(name='Basis')
        for label,changes in poses.items():
            key=obj.shape_key_add(name=label)
            for i,p in changes.items():key.data[i].co=p
        poses.clear()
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

# C.3: rounded silhouettes with a single animated focal point.
peach,cream,rose,plum='ffae74','fff4cf','fa7892','482751'
def puff(p,r,c,s=(1,1,1),n=10):
    spin(p,[(sin(t)*r*s[2],max(.005,cos(t))*r*s[0],c)
         for t in [-1.56,-1.09,-.59,0,.59,1.09,1.56]],n,s[1]/s[0])

def smile(p,k,asleep=False):
    def f(x,z):return V(p)+V((x,-.025,z))*k
    for s in (-1,1):
        if asleep:pipe([f(s*(.2+.29*t),.032-.073*sin(t*pi)) for t in [i/8 for i in range(9)]],k*.031,plum)
        else:
            mark=len(pts)
            puff(f(.34*s,0),.098*k,plum,(.83,.84,1.25),8)
            gem(f(.34*s-.021,.05)+V((0,-.086*k,0)),.029*k,'ffffff')
            pose('Blink',mark,lambda x,y,z:(x,y,p[2]+.09*(z-p[2])))
        puff(f(.55*s,-.13),.126*k,rose,(1,.43,.51),7)
        pipe([f(s*i*.019,-.118-.054*sin(i*pi/8)) for i in range(9)],k*.018,plum)
    gem(f(0,-.072),.055*k,'a04f44',(1,.8,.69))

def blossom(p,r,c):
    for j in range(5):
        a=tau*j/5
        gem(V(p)+V((cos(a),sin(a),.2))*r*.62,.48*r,c,(1,1,.67),6)
    gem(V(p)+V((0,0,.31*r)),.38*r,gold)

def dial():
    cushion(7,.76,[(1,-2.4,'704967'),(5.5,-1.6,'ac657e'),(6.7,-1.07,'cf8694'),
        (7,-.68,'ffc18c'),(7.05,-.32,'ffddb3'),(6.92,-.13,'fff2d4'),(6.69,-.06,'c98177'),
        (6.58,0,'ffcd93'),(5.6,.006,'f8b981'),(4.25,.009,'fccda7'),(2,.012,'ffe7bd'),(.5,.014,'d68c70')],12,.012)
    for j in range(16):
        a=tau*j/16
        p=(6.43*cos(a),4.91*sin(a),-.63)
        puff(p,.81,'ffcba5' if j%3 else 'ffe0b7',(1.22,1,.61))
    for s in [-1,1]:
        cloud_bank(s*4,3.56,.75,1.06,'ffc7b4')
        cloud_bank(s*3.03,4.27,1.24,.76,'ffe5bd')
    for i in range(4):
        a=i*pi/2
        for r in (2.17,2.39):
            pipe(arc(0,0,.043,r,r*.78,a+.18,a+1.39,15),.014,cream)
        gem((2.26*cos(a),1.77*sin(a),.05),.16,cream,(1,1,.37))
    for r,c in [(6.52,'af5656'),(5.64,cream),(5.48,'bc6560'),(4.52,'ffd595')]:
        pipe(arc(0,0,.027,r,r*.76),.027,c)
    for i in range(60):
        a=tau*i/60
        def point(r,h):return (r*cos(a),r*.76*sin(a),h)
        pipe([point(5.7,.04),point(6.41 if i%5==0 else 6.07,.04)],.051 if i%5==0 else .023,'9c4250')
        if i%5==0:gem(point(6.41,.084),.117,cream)
    for s in (-1,1):
        for j in range(8):
            p=(s*(5.3+.66*sin(j*.86)),3.41-j*.78,0)
            puff(p,.57+rng.random()*.42,rng.choice(['f4a358','ffcb82','f28b65']),(1.18,1,.36+.5*rng.random()),9)
            if j%3==0:
                for k in range(3):
                    q=V(p)+V((.45*(k-1),.13,.16))
                    h=.61+.73*sin(j*2+k+.4)**2
                    puff(q+V((0,0,h*.59)),.32,'4bb2a0',(.85,.83,h*2.55))
                    blossom(q+V((0,0,h*1.38)),.18,rose)
    for j in range(2):
        # Paired copper supports on either side of the amber stream.
        s=2*j-1
        pipe([(s*(1.38+.51*sin(i*pi/24)),4.05,.31+i*.139) for i in range(25)],.133,'ae4959',9)
        for z in [.44,3.56]:puff((s*1.43,4.05,z),.22,gold)
    spin((0,4,0),[(0,1.65,'aa4d45'),(.19,1.78,gold),(.36,1.51,cream),(.48,1.33,'b45545'),
         (.69,1.21,'fecc74'),(1.45,.54,peach),(1.96,.1,light),(2.55,.51,'ffbc48'),(3.33,1.28,cream),
         (3.48,1.65,gold),(3.58,1.61,'b9503c')],32)
    for j in range(9):
        a=j*tau/9
        pipe([(r*cos(a),4+r*sin(a),z) for r,z in [(1.32,.51),(1.01,1.18),(.22,1.92),(.87,2.79),(1.38,3.36)]],.018,light)
    batch('ReverseDial')
    mark=len(pts)
    pipe([(1.16+.068*i,4.12,3.99-1.22*sin(i*.18)) for i in range(29)],.196,peach,10)
    puff((3.07,4.12,5.14),.28,cream)
    pose('Tail',mark,lambda x,y,z:(x-.47*max(0,x-1.16)**2/4,y+.29*(x-1.16),z-.29*(x-1.16)))
    puff((0,4,4.1),1.4,peach,(1.19,.81,.74),22)
    for s in (-1,1):
        for offset,c,r in [(0,peach,.59),(-.325,rose,.35)]:
            spin((s*1.03,4+offset,4.36),[(0,r,c),(.32,r*.85,c),(.99,r*.19,c),(1.03,.043,c)],10)
        puff((s*.88,3.06,3.55),.37,cream,(1,.91,.73))
    puff((0,3.11,4.12),1.1,cream,(1.1,.43,.69),20)
    smile((0,2.66,4.37),1.39)
    for i in range(3):puff(((i-1)*.33,3.32,4.92),.13,'c96b41',(1,.82,1.6))
    batch('Keeper')
    for i in range(48):
        t=i*tau/48
        gem((2.38*cos(2*t),3.8+1.27*sin(2*t),2+1.64*sin(t)),.031+.049*rng.random(),light)
    batch('Sand')

def moon():
    cushion(6.24,.82,[(.34,-2.65,gold),(3.83,-2.09,'665c9b'),(5.81,-1.28,'6381a4'),
        (6.25,-.55,'69b5bb'),(6.06,-.11,'7abdab'),(5.35,0,'448f92'),(4.2,.009,'75c8bb'),
        (2.91,.014,'a8dbbe'),(1.53,.016,'bce1bc'),(.25,.018,'7db89c')],7,.052)
    for i in range(23):
        a=i*tau/23
        x,y=cos(a),sin(a)
        r=5.94+.36*sin(a*5)
        p=V((x*r,y*r*.8,-.39))
        puff(p,1.19,rng.choice(['79b8ad','6eaaa2','84be9b']),(1.32,1,1.03+.36*y),10)
        if i%3==0:
            puff(p+V((.75*x,.6*y,-.07)),.81,'a0d7b2',(1.13,1,.82))
        for j in range(2):
            blossom(p+V((.74*j-.36,.24*sin(i),1.1+.34*y)),rng.uniform(.36,.68),
                rng.choice(['ffb7ce','fff2e2','fd95bb','edace4']))
    for i in range(26):
        a=i*2.4
        r=3.1+1.46*rng.random()
        gem((r*cos(a),.78*r*sin(a),.044),.082,'ffe0de',(1.5,1,.31))
    for s in (-1,1):
        cloud_bank(s*3.6,3.82,.86,1.31,'edc2e5')
        cloud_bank(s*2.26,4.1,1.27,.81,'ffe6ef')
        for j in range(7):
            t=j/6
            x=s*(5.5-2.56*t*t)
            p=(x,3.46,1.05+2.55*t)
            if j:pipe([last,p],.048,'ffe1a2')
            last=p
            for k in (-1,1):
                petal(p,(s*k*.49,-.13,.48+.21*k),.26,.12,'639898','ddeb9e')
    # Soft bevel around the two horns.
    rows=[]
    for i in range(45):
        t=i/44
        a=-2.57+5.14*t
        x,z=2.73*sin(a),3.02-2.73*cos(a)
        b=sin(t*pi)**.74
        rows.append([vertex((x-k*sin(a),4.28+y*b,z+k*cos(a)),c)
            for k,y,c in [(0,0,'ffbc58'),(.16*b,-.45,'ffe39b'),(.83*b,-.56,'fffadd'),(1.16*b,0,light),(.68*b,.46,'ffe09d')]])
    loft(rows)
    batch('MoonGarden')
    puff((0,3.56,2.29),1.12,cream,(1.04,.84,.94),20)
    for s in (-1,1):
        mark=len(pts)
        p=V((s*.55,3.67,2.91))
        for offset,c,w in [(0,cream,.35),(-.24,'ffacb1',.19)]:
            pipe([p+V((s*.38*t,offset,1.64*t)) for t in [j/16 for j in range(17)]],
                 lambda t:w*(.09+sin(t*pi)**.54),c,12)
        pose('EarL' if s<0 else 'EarR',mark,lambda x,y,z:(x+s*.22*max(z-3,0)**2,y-.29*max(z-3,0),z+.32-.14*max(z-3,0)**2))
        puff((s*.64,2.96,1.62),.32,'ffe2ca')
    smile((0,2.69,2.44),1.13,True)
    blossom((.91,3.14,3.51),.32,rose)
    pts[:]=[(x,y,z+.32) for x,y,z in pts]
    batch('Bunny')
    for i in range(32):
        a=i*2.4
        gem((5.6*cos(a),1.22+3.6*sin(a),rng.uniform(.68,3.71)),.078,'ffcee1',(1.5,.89,.61))
    batch('Petals')

def mirror():
    # Folding pearl mirrors above an opal pool.
    cushion(6.62,.8,[(1,-2.44,'493771'),(4.96,-1.51,'6063a9'),(6.41,-.93,'8f9ed5'),
        (6.79,-.5,'c3c1fb'),(6.78,-.18,'f4e0ff'),(6.6,-.06,'fff5cf'),(6.5,-.01,'948aca'),(6.12,.006,'b4d9f8'),
        (5.41,.011,'70b9df'),(4.55,.014,'869fe3'),(3.32,.018,'a8daf7'),(2.1,.023,'bddffd'),(.31,.026,'839ad3')],8,.043)
    for i in range(16):
        a=i*tau/16
        puff((6.13*cos(a),4.92*sin(a),-.63),.66,'d1e9ff',(1,1,1.3 if i%2 else .71))
    for s in [-1,0,1]:
        w=1.64 if s else 2.56
        z=2.07 if s else 2.47
        def oval(t,r,y=0):
            return (s*4.45+w*r*cos(t),4.56-abs(s)*1.53-s*r*cos(t)*1.06+y,z+z*r*sin(t))
        loft([[vertex(oval(i*tau/40,r,y),c) for i in range(40)] for r,y,c in [
            (.14,.5,'5563ae'),(.82,.35,'8869bd'),(1,0,'ede5ff'),(.94,-.18,'c2b8ff'),(.89,-.22,'ffeac1'),(.85,-.16,'4583ad'),(.58,-.14,'8bd9ef'),(.24,-.14,'adf5ff')]])
        for r,y,c in [(1,0,gold),(.86,-.22,cream)]:
            pipe([oval(i*tau/48,r,y) for i in range(49)],.055,c)
        for i in range(9):
            a=.13+i*.36
            gem(oval(a,1,-.05),.164,'fbf3ff',(1,1,1.5))
        for t in [-.36,.12,.31]:
            a=(.61-t*t)**.5
            pipe([(s*4.45+w*(t+u)*.707,4.36-abs(s)*1.53-s*(t+u)*.75,z+z*(u-t)*.707) for u in (-a,a)],.043 if t==.12 else .017,'ceffff')
    for s in (-1,1):
        for i in range(9):
            a=i*.31
            p=(s*(5.86+.48*cos(i)),1.65-i*.59,.01)
            puff(p,.61,'94bcf5',(1.2,1,1+.35*sin(a)))
            puff(V(p)+V((s*.56,0,.14)),.49,'dedbff')
    for s in (-1,1):
        for h in [1.72,2.63]:
            pipe([(s*2.32,4.53,h),(s*2.82,4.12,h),(s*3.28,3.73,h)],.104,gold,8)
            puff((s*2.82,4.12,h),.19,'e6acfa')
        for h,r in [(0,.93),(.16,.75),(.32,.54)]:
            spin((s*4.48,3.06,h),[(-.11,r,'5b6cb4'),(0,r+.06,gold),(.14,r,'bebdfa')],12,.68)
        for i in range(5):
            p=V((s*(5.04+i*.21),2.1-i*.43,.19))
            puff(p,.35,'fddeff',(1,1,.78))
        for j in range(5):
            a=-1.19+.6*j
            p=(s*4.45+.47*cos(a),2.71,1.95+.51*sin(a))
            gem(p,.09,cream,(1,.45,1.72))
    for r in (.87,1.23,4.53):
        pipe(arc(0,0,.033,r,r*.76),.021,'defdff')
    batch('Triptych')
    for s in (-1,1):
        p=V((s*1.21,3.64,1.88))
        puff(p,.71,'fff3f8',(1.19,.71,.74))
        for i in range(3):
            petal(p,(s*(1.03-i*.15),-.21,.69-.24*i),.25,-.23,'aca9fa','fff9ec')
        mark=len(pts)
        pipe([p+V((s*(-.67+.27*sin(t*tau)),0,t*1.34)) for t in [i/18 for i in range(19)]],.207,'fff6f4',10)
        puff((s*.54,3.64,3.25),.39,'fff8f1')
        puff((s*.19,3.56,3.19),.14,peach,(1.28,.82,.62))
        puff((s*.46,3.29,3.32),.065,plum)
        puff((s*.66,3.29,3.24),.074,rose,(1,.42,.65))
        pose('Nuzzle',mark,lambda x,y,z:(x+s*.21*max(0,z-2.1),y,z+.09*max(0,z-2.1)))
    batch('Swans')
    for i in range(7):
        gem((.52*sin(i*tau/7),3.41,4.26+.33*cos(i*tau/7)),.09,'ffaecc',(1,1,1.31))
    batch('Pearl')

def amber():
    # A drop of resin in a split bough, rings run beneath the learning sites.
    cushion(6.4,.81,[(1,-2.37,'624863'),(4.58,-1.75,'94526b'),(5.91,-1.11,'bb716f'),
        (6.36,-.79,'e18564'),(6.42,-.34,'faab6c'),(6.36,-.1,'ffda87'),(6.18,-.01,'f6be77'),
        (5.36,.001,'d78c67'),(4.25,.003,'f1ad77'),(2.64,.006,'ffcf8c'),(.34,.008,'ec986c')],9,.061)
    for j in range(18):
        a=j*tau/18
        puff((5.85*cos(a),4.76*sin(a),-.62),.81,'ffba6a',(1.1,1,1.58 if j%3==0 else .88))
    for j in range(6):
        r=.82+j*.61
        pipe([(.18*sin(j)+r*cos(a),.82*r*sin(a)+.16*sin(4*a),.016) for a in [i*tau/54 for i in range(55)]],.017,'e19564')
    for s in (-1,1):
        for j in range(3):
            pipe([(s*(5.69-3.93*t*t-j*.33+.78*sin(t*7+j*.16)),-1.61+6.66*t+.12*j,.01+4.09*t**3-.23*j) for t in [k/30 for k in range(31)]],
                lambda t:.47*(1-t)+.026,['754047','9d4c40','b65c4e'][j],9)
        for j in range(5):
            p=V((s*(2.21+.31*j),4.67-j*.38,3.92-.55*j))
            pipe([p,p+V((s*.46,0,.51)),p+V((s*.98,0,.67))],lambda t:.115-.09*t,'8e423a')
            for k in range(2):
                petal(p+V((s*.4,0,.43)),(s*(.44+.49*k),-.13,.91-.78*k),.29,.16,'ec6052','ffcb58')
            puff(p+V((s*.36,-.23,.28)),.18,'fc5955')
        for i in range(11):
            a=.15+i*.41
            p=(s*(5.37+.51*sin(a*4)),3.36-.65*i,.03)
            r=.53+.16*cos(i*3)
            h=.39+.97*sin(i*2)**2
            spin(p,[(-.84,r,'8a4443'),(h-.12,r,'f99537'),(h,r,'ffdc70'),(h+.024,r*.8,'fa9e2e')],6)
            if i%3==0:puff(V(p)+V((0,0,h+.12)),.18,cream)
            puff(V(p)+V((s*.52,.1,.24)),.71,'ff9981',(1,1,.9+.41*cos(a)))
            puff(V(p)+V((s*.89,-.25,.08)),.47,'ffc07b')
        cloud_bank(s*4.71,4.61,1.42,1.07,'ffad7e')
        cloud_bank(s*3.78,4.91,2.26,.87,'ffd593')
    spin((0,4.36,0),[(.01,.63,'743342'),(.61,1.69,'c44424'),(1.84,2.39,'fe7118'),(2.92,2.12,'ffb629'),(4.21,1.32,'ffdb65'),(5.21,.22,'fff6ae'),(5.27,.07,cream)],32,.58)
    for s in (-1,1):
        pipe([(s*r,4.36,z) for r,z in [(1.48,.55),(2.37,1.86),(2.17,2.88),(1.31,4.2),(.11,5.21)]],.071,light)
    for i in range(16):
        a=i*2.39
        gem((1.75*cos(a),3.84,2.42+1.54*sin(a)),.079,cream)
    for j in range(5):
        t=j*.19
        puff((-.54-t,3.52-t*.64,4.23-t*1.18),.095+.024*j,cream)
    batch('Honeycomb')
    puff((0,2.67,2.61),.83,'ffbd28',(1,.82,1.04),16)
    for z in [2.11,2.37]:
        r=(.83**2-(z-2.61)**2)**.5
        spin((0,2.67,z),[(-.08,r-.03,plum),(.06,r+.067,plum)],16,.84)
    puff((0,2.47,3.15),.79,'ffdb63',(1.04,.91,.86),16)
    smile((0,1.84,3.49),.97)
    for s in (-1,1):
        pipe([(s*.29,2.47,3.62),(s*.56,2.45,4.01)],.043,plum)
        puff((s*.56,2.45,4.01),.118,plum)
        mark=len(pts)
        for k in (0,1):
            puff((s*(1.05+.19*k),2.75,2.44+.78*k),.53,'d3faff' if k else 'f2ffd9',(1+.09*k,.37,.75))
        pose('Flutter',mark,lambda x,y,z:(x*.77,y+.85*(abs(x)-.46),z+.32*(abs(x)-.46)))
    batch('Bee')
    for i in range(24):
        a=i*2.4
        gem((4.83*cos(a),3.87*sin(a),rng.uniform(.34,1.61)),.079,light,(1,1,1.2))
    batch('Pollen')

# Gallery shares the active Blender mesh builder and per-export buffers.
gallery=out/'realm_gallery.py'
exec(compile(gallery.read_text(encoding='utf8'),str(gallery),'exec'))
import sys
for name,make in [('aurora',aurora),('engine',engine),('tea',tea),('archive',archive),('abyss',abyss),('paper',paper),('dial',dial),('moon',moon),('mirror',mirror),('amber',amber),('folio',folio),('whale',whale),('loop',loop),('seed',seed)]:
    if '--' in sys.argv and name not in sys.argv[sys.argv.index('--')+1:]:continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version=0
    pts,colors,faces=[],[],[]
    poses={}
    soft=name not in ('folio','whale','loop','seed')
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
        export_vertex_color='ACTIVE',export_normals=soft,export_morph_normal=False,export_animations=False,export_yup=True)
