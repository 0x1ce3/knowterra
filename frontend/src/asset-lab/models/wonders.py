"""Blender 4.5 background export. Local Y points away from the viewer."""
import bpy
from math import sin, cos, pi, tau
from pathlib import Path
from mathutils import Vector as V

out = Path(__file__).parent
gold, honey, navy, ivory = 'ffd073', 'bd6234', '203452', 'fff2c4'

def vertex(p, color):
    pts.append(p)
    colors.append(tuple((int(color[i:i+2],16)/255)**2.2 for i in (0,2,4)))
    return len(pts)-1

def join(a,b):
    for i in range(len(a)):
        faces.append((a[i-1],a[i],b[i],b[i-1]))

def lathe(center, rings, n=12, stretch=(1,1,1)):
    last=[]
    for h,r,col in rings:
        row=[vertex(center+V((r*cos(i*tau/n)*stretch[0],r*sin(i*tau/n)*stretch[1],h*stretch[2])),col) for i in range(n)]
        if last:join(last,row)
        else:faces.append(tuple(reversed(row)))
        last=row
    faces.append(tuple(last))

def bead(center,r,color,scale=(1,1,1)):
    lathe(center,[(-r,.23*r,color),(-.2*r,r,color),(.58*r,.8*r,color),(r,.24*r,color)],5 if far else 7,scale)

def cord(path,r,col,n=5):
    last=[]
    for i,p in enumerate(path):
        tangent=(path[min(i+1,len(path)-1)]-path[max(i-1,0)]).normalized()
        u=tangent.orthogonal().normalized() if not last else (u-tangent*u.dot(tangent)).normalized()
        v=tangent.cross(u)
        row=[vertex(p+r*(u*cos(tau*j/n)+v*sin(tau*j/n)),col) for j in range(n)]
        if last:join(last,row)
        last=row

def garden():
    # Half-twist around a vertical oval. The two edges form one closed circuit.
    def band(t,w):
        a=cos(t/2+.52)*w
        return V(((1.97+a)*cos(t),.58*sin(2*t)+w*sin(t/2+.52),2.62+(1.89+a)*sin(t)))
    count=42 if far else 96
    last=[]
    for i in range(count+1):
        t=tau*i/count
        row=[vertex(band(t,w),c) for w,c in zip([-.55,-.39,0,.39,.55],['086361','12b893','a1ee79','24b793','086361'])]
        if last:
            for j in range(4):faces.append((last[j],row[j],row[j+1],last[j+1]))
        last=row
    cord([band(tau*i/count,.55) for i in range(2*count+1)],.058,gold)
    for i in range(7):
        t=i*tau/7+.19+.16*sin(i*2.38)
        p=band(t,-.44 if i%2 else .46)
        size=.82+.24*sin(i*1.73)
        for j in range(5):
            a=tau*j/5
            bead(p+V((cos(a)*.186*size,-.105,sin(a)*.186*size)),.143*size,'ff5186' if i%2 else 'ff9362',(1,.68,1))
        bead(p+V((0,-.22,0)),.128,ivory)
        if not far:
            for j in range(4):
                bead(band(t+.135+j*.084,.36*sin(i+j)) + V((0,-.035,0)),.085,ivory)
    if not far:
        for t,length in [(.56,.84),(2.86,1.14),(3.34,.74),(5.94,.51)]:
            tip=band(t,.5)
            vine=[tip+V((.13*sin(j*.5),-.06*j,-length*j/12)) for j in range(13)]
            cord(vine,.024,'11765a')
            for j in [3,6,9,12]:
                bead(vine[j]+V((.066*(-1)**j,0,0)),.096,'7abc36' if j%2 else 'ccf276',(1.26,.59,1))
    for side in [-1,1]:
        root=V((side*.39,0,.29))
        tip=band(-pi/2+side*.57,0)
        cord([root.lerp(tip,i/10)+V((0,0,-.16*sin(pi*i/10))) for i in range(11)],.11,'107164')
    # Suspended seed with a crown of leaves.
    cord([band(pi/2,0),V((0,0,3.16))],.022,gold)
    lathe(V((0,0,2.65)),[(-.69,.02,'087b8c'),(-.12,.39,'11b5be'),(.2,.32,'5dfff5'),(.56,.018,ivory)],7)
    for j in range(6):
        t=tau*j/6
        bead(V((.69*cos(t),.65*sin(t),.55)),.32,'6ccb48',(.83,.86,1.55))

def incubator():
    # Broken porcelain petals surround the orbit without intersecting it.
    for j in range(7):
        t=tau*j/7
        height=1.37+.53*sin(t)+.24*cos(3*t)
        rows=[]
        for k in range(7):
            u=k/6
            a=t+.27*u
            radius=.42+1.47*sin(u*1.43)
            w=.39*(1-u**3)+.015
            ring=[]
            for v in [-1,-.55,0,.55,1]:
                r=radius+.18*(1-v*v)*sin(pi*u)
                h=.33+height*u+.14*(1-abs(v))*u
                ring.append(vertex(V((r*cos(a+w*v),r*sin(a+w*v),h)),gold if abs(v)==1 else ('32558c' if j%2 else '6d54ab')))
            if rows:
                for l in range(4):faces.append((rows[-1][l],ring[l],ring[l+1],rows[-1][l+1]))
            rows.append(ring)
        back=[]
        for row in rows:
            inner=[vertex(pts[k]-V((.105*cos(t),.105*sin(t),.05)),'362569') for k in row]
            if back:
                for l in range(4):faces.append((back[-1][l+1],inner[l+1],inner[l],back[-1][l]))
            back.append(inner)
        for i in range(6):
            for l in [0,4]:faces.append((rows[i][l],rows[i+1][l],back[i+1][l],back[i][l]))
        for i in [0,6]:
            for l in range(4):faces.append((rows[i][l],back[i][l],back[i][l+1],rows[i][l+1]))
        cord([pts[row[2]] for row in rows],.045,ivory)
        if not far:
            for k in [0,4]:cord([pts[row[k]] for row in rows],.027,gold)
        bead(pts[rows[-1][2]],.115,'ffbf55')
    lathe(V((0,0,0)),[(.45,.66,navy),(.84,1.12,'04bfc8'),(.97,1.04,'96fff1'),(1,.87,ivory)])
    for i in range(3):
        lathe(V((0,0,1.03+i*.115)),[(0,.77-.14*i,gold),(.073,.7-.14*i,'2eeddd')])
    save_mesh('Cradle')
    c=V((0,0,2.89))
    n=16 if far else 32
    rows=[]
    for k in range(n//2+1):
        a=pi*(k/n*2-.5)
        col=['30276a','5647b7','4379e6','71e5e9','ffe6a9','f98973','df4374','8840b6','523395'][round(8*k/(n//2))]
        row=[]
        for j in range(n):
            t=tau*j/n
            b=a+.135*sin(3*t+4*a)*cos(a)
            p=V((cos(t)*cos(b),sin(t)*cos(b),sin(b)))
            p.rotate(tilt)
            row.append(vertex(c+p*1.12,col))
        if rows:join(rows[-1],row)
        rows.append(row)
    def orbit(a,r):
        p=V((r*cos(a),r*sin(a),0))
        p.rotate(tilt)
        return c+p
    for r,w,col in [(1.52,.086,gold),(1.76,.023,ivory)]:
        cord([orbit(i*tau/48,r) for i in range(49)],w,col)
    bead(orbit(3.48,1.76),.253,'ff9454')
    bead(orbit(.6,1.76),.115,ivory)
    if not far:
        for i in range(14):bead(orbit(1.1+i*.125,1.76),.046,gold)

def radial(a,r,z):
    return V((r*cos(a),r*sin(a),z))

def jelly():
    # Inverted scalloped bell, pearl fringe, and upward curling feeding arms.
    n=32 if far else 64
    last=[]
    for z,r,c in [(.37,.23,'182158'),(.74,.88,'44219e'),(1.29,1.41,'9b4bf7'),
                  (1.82,1.64,'fd8ede'),(1.93,1.63,'fff1c2'),(1.83,1.42,'3de1d4'),
                  (1.45,.83,'1563aa'),(1.33,.04,'443499')]:
        row=[]
        for i in range(n):
            a=i*tau/n
            row.append(vertex(radial(a,r+.045*cos(8*a),z+.16*cos(8*a)*(r/1.65)**3),c))
        if last:join(last,row)
        last=row
    for i in range(8):
        a=i*tau/8
        bead(radial(a,1.63,2.04),.105,ivory)
        path=[radial(a,.28,.38),radial(a,.94,.78),radial(a,1.47,1.36),radial(a,1.65,2.04)]
        cord(path,.036,'87fffd')
        if not far:
            t=a+pi/8
            cord([radial(t,1.57,1.69),radial(t,1.61,1.1)],.019,gold)
            bead(radial(t,1.61,1.04),.103,'49fff7',(1,1,1.8))
    lathe(V((0,0,1.5)),[(0,.6,'174d98'),(.43,.65,'41f6f9'),(.88,.39,'fffcbb'),(1.21,.03,'fffad5')],9)
    save_mesh('Bell')
    for i in range(9):
        a=tau*i/9
        h=2.18+.55*sin(2*a+.6)+.51*sin(a)
        steps=11 if far else 22
        path=[]
        for j in range(steps+1):
            u=j/steps
            path.append(radial(a+.54*sin(u*4+i*.34),.68+.97*u+.47*sin(5*u+a),1.53+h*u))
        cord(path,.079 if i%2 else .055,'53faff' if i%2 else 'f6baff')
        bead(path[-1],.149,ivory if i%2 else 'fd89ee',(1,1,1.43))
        if not far:
            for j in [8,12,16]:bead(path[j],.096,'ffb8f1')

def chrono():
    # A cut fruit with an inset dial, a winding stem and a split amber rind.
    lathe(V((0,0,0)),[(.33,.72,navy),(.51,.86,'05766f'),(.69,.92,gold),(.75,.81,'0a9980')])
    center=V((0,0,2.28))
    def dial(a,r,y):
        return center+V((r*cos(a),y,r*sin(a)))
    bead(center,1.55,'9c273e',(1,.67,1.12))
    for j in range(8):
        a=tau*j/8
        rows=[]
        for i in range(13):
            u=i*pi/12
            row=[]
            for k in range(7):
                t=a+(k-3)*.124+.22*sin(u)
                r=(1.72+.1*sin(k*pi/6))*sin(u)
                row.append(vertex(center+radial(t,r,1.78*cos(u)),gold if k in [0,6] else ('e64628' if j%2 else 'ff8828')))
                pts[-1].y*=.7
            if rows:
                for k in range(6):faces.append((rows[-1][k],row[k],row[k+1],rows[-1][k+1]))
            rows.append(row)
    bead(center+V((0,-1.08,0)),1.38,navy,(1,.22,1))
    for r,y,w,c in [(1.34,-1.24,.102,gold),(1.07,-1.32,.03,'53eece')]:
        cord([dial(tau*i/48,r,y) for i in range(49)],w,c)
    for j in range(12):
        a=j*pi/6
        cord([dial(a,1.02,-1.38),dial(a,.78 if j%3==0 else .91,-1.38)],.047,ivory)
    cord([V((0,0,3.84)),V((.14,0,4.36)),V((.61,0,4.72))],.104,'633334')
    for side in [-1,1]:
        root=V((.16,0,4.34))
        tip=V((side*1.39,.1,4.56 if side==1 else 4.97))
        for sign in [-1,1]:
            mid=root.lerp(tip,.54)+V((0,-.35,sign*.41))
            faces.append(tuple(vertex(p,c) for p,c in [(root,'145c57'),(mid,'2dc995'),(tip,'d8fa62'),(root.lerp(tip,.48)+V((0,-.51,.09)),'77e55a')]))
    save_mesh('Rind')
    for a,r in [(1.27,.93),(2.77,.62)]:
        cord([dial(a,-.18,-1.53),dial(a,r,-1.53)],.064,gold if r>.8 else 'ff7392')
        bead(dial(a,r,-1.53),.113,'acffdf' if r>.8 else 'ff7392')
    bead(dial(0,0,-1.55),.21,'48efd3')

def frond(start,mid,end,width,light,dark):
    a,b,c=map(V,(start,mid,end))
    w=V(width)
    for sign in (-1,1):
        rim=b+w*sign
        ridge=b+V((0,-.09,.07))
        faces.append(tuple(vertex(p,col) for p,col in [(a,dark),(rim,light),(c,light),(ridge,dark)]))

def antlers():
    # A porcelain fawn carrying two flowering groves.
    lathe(V((0,0,0)),[(.32,.66,'146471'),(.75,.81,'138e8d'),(1.26,.41,gold),(1.57,.51,ivory)],10)
    bead(V((0,0,1.96)),.94,'ffdcab',(1,.94,1.06))
    bead(V((0,-.73,1.68)),.56,ivory,(1,.88,.78))
    bead(V((0,-1.17,1.82)),.18,navy,(1.25,.78,.72))
    for side in (-1,1):
        def at(x,y,z):return V((side*x,y,z))
        bead(at(.47,-.79,2.1),.153,'162239',(.82,.75,1.38))
        bead(at(.43,-.9,2.19),.047,'ffffff')
        frond(at(.54,0,2.23),at(1.01,-.17,2.52),at(1.56,.14,2.87),(0,.15,.32),'ffbd88','dd5563')
        path=[at(.46,.14,2.48),at(.68,.08,3.06),at(1.71,.06,3.38),at(2.01,.12,3.9),at(1.96,.19,4.42)]
        cord(path,.128,'905030')
        for j,(base,tip) in enumerate([(path[1],at(.52,.04,4.26)),(path[2],at(1.27,.31,4.72)),(path[3],at(2.33,-.14,4.1))]):
            cord([base,base.lerp(tip,.59)+at(-.11,0,.1),tip],.081,gold)
            bead(tip,.49 if j!=2 else .31,'128980',(1,1,.81))
            bead(tip+at(.11,-.05,.16),.39 if j!=2 else .27,'b4ea63' if j!=1 else '54d49b',(1,1,.83))
            if not far:
                for i in range(3):
                    bead(tip+at(.2*cos(i*2),-.3,.17*sin(i*2)+.11),.084,'ff7d89')
        cord([path[2],at(1.71,.06,2.67)],.023,gold)
        bead(at(1.71,.06,2.52),.143,'67ffff',(1,1,1.65))
    bead(V((0,-.79,2.48)),.14,'11a797',(1,.93,1.57))

def scroll():
    # A mountain painting unfolds into a physical cascade over the lower roller.
    def point(x,z):return V((x,.46*sin(1.69*x)+.24*(z-2.78),z+.12*sin(1.7*x)))
    for side in (-1,1):
        x=side*2
        cord([point(x,1.32),point(x,4.76)],.16,'973342',10)
        for z in (1.32,4.76):
            bead(point(x,z),.235,gold,(1,1,.82))
        cord([V((side*.59,0,.37)),point(x,1.56)],.107,'185466')
    for j in range(3):
        last=[]
        for i in range(33):
            x=i/8-2
            h=2.28+.38*j+.47*sin(x*3+j*2)+.17*sin(x*7+j)
            levels=[(1.54,gold),(1.66,'19536a'),(h-.23,['147e84','396b99','548eb4'][j]),(h,['8cc884','8de5ac','e1ffda'][j])]
            if j==2:levels.extend([(4.37,'ffdfa8'),(4.55,honey)])
            row=[vertex(point(x,z)+V((0,.11*j,0)),col) for z,col in levels]
            if last:
                for k in range(len(row)-1):faces.append((last[k],row[k],row[k+1],last[k+1]))
            last=row
    bead(point(-1.04,3.81)+V((0,.06,0)),.36,'ff572d',(1,.39,1))
    for i in range(5):
        bead(V((.58*(i-2),-.68,.65+.19*sin(2*i))),.52,'c2faff',(1.43,1,.67))
    save_mesh('Painting')
    # Joined cubic ribbons. Keep the lip pinned against the painted river.
    count=10 if far else 23
    for i in range(7 if far else 11):
        u=i/(6 if far else 10)-.5
        x=.88*u
        start=point(x,2.56+.1*cos(5*u))+V((0,-.072,0))
        end=V((1.45*x,-1.08+.13*cos(7*u),.58))
        a=start+V((.17,-.32,-.32))
        b=end+V((-.08,0,1.24))
        path=[]
        for k in range(count+1):
            t=k/count
            path.append(start*(1-t)**3+3*a*t*(1-t)**2+3*b*t*t*(1-t)+end*t**3)
        cord(path,.121 if far else .084,('55ebf1','26c1d6','64faff','bffaff')[i%4],4)
        if not far:
            bead(end+V((0,-.09,.21+.12*cos(i))),.14,'f7ffff',(1.12,1,.8))

def starflower():
    def stem(t):return V((.49*sin(t*tau),0,.33+t*1.94))
    cord([stem(i/18) for i in range(19)],.17,'166863')
    for side in (-1,1):
        frond(stem(.28),(.94*side,-.34,1.15),(1.84*side,.03,1.74),(.14,.49,.28),'7dec8f','087872')
    for j in range(2):
        for i in range(7):
            a=tau*(i+j*.5)/7
            last=[]
            for k in range(9):
                u=k/8
                r=.13+u*(1.96-.65*j)
                h=2.08+.39*sin(u*pi)+(.88+.78*j)*u**3
                w=.48*sin(u*pi)**.6
                row=[]
                for side in [-1,0,1]:
                    p=radial(a+.13*u,r,h+.23*abs(side)*sin(pi*u))+radial(a+pi/2,w*side,0)
                    col=gold if k==8 else (('fa589d','932ea3') if not j else ('ffe295','ff6a42'))[abs(side)]
                    row.append(vertex(p,col))
                if last:
                    for l in range(2):faces.append((last[l],row[l],row[l+1],last[l+1]))
                last=row
            bead(pts[row[1]],.104,ivory)
    save_mesh('Chalice')
    center=V((0,-.15,4.03))
    for i in range(10):
        def tip(j):
            a=j*pi/5+pi/2
            r=.86 if j%2==0 else .375
            return center+V((r*cos(a),0,r*sin(a)))
        for side in [-1,1]:
            faces.append((vertex(center+V((0,.37*side,0)),ivory),vertex(tip(i),'ffc532'),vertex(tip(i+1),'ff8419')))
    if not far:
        for i in range(8):bead(center+radial(i*tau/8,1,.44*sin(2*i)),.049,ivory)

def droplet():
    # Hollow azurite drop with an inverted forest trapped in its centre.
    for i in range(3):
        cord([radial(tau*j/32,1.27-i*.29,.42+i*.16) for j in range(33)],.069,'48bfe3')
    save_mesh('Ripples')
    def curve(a,r=1):
        return V((1.49*sin(a)*(1-.38*cos(a))*r,0,2.93+1.92*cos(a)))
    for r,c,w in [(1,'2076bd',.18),(.9,'6fffe9',.089),(1.13,gold,.042)]:
        cord([curve(tau*j/56,r) for j in range(57)],w,c,7)
    for j in range(6):
        a=tau*j/6+.21
        bead(curve(a,1.14),.119,ivory)
    # Open gaps between staggered crowns so the forest reads at world scale.
    lathe(V((0,0,3.34)),[(-.15,.86,'ffc367'),(-.06,1,'c7ff85'),(.10,.85,'38958c'),(.43,.29,'425a93')],10)
    for j,(x,y,h) in enumerate([(-.66,-.04,.72),(-.33,.3,1.0),(.03,-.18,1.36),(.38,.27,.74),(.68,-.07,.95)]):
        origin=V((x,y,3.23))
        lathe(origin,[(-.4,.05,'88472a'),(.01,.068,'ffdc8c')],5)
        for k in range(2):
            base=-.21-.31*k*h
            r=.235*(1-.19*k)
            lathe(origin,[(base-.51*h,.014,'cafffd'),(base-.08,r,('10c69b','47f3be','19bda5')[j%3]),(base,r*.66,'006e80')],6)
    bead(V((0,0,1.55)),.145,'ffca49')
    if not far:
        for j in range(10):bead(curve(.64+.073*j,.76)+V((0,-.14,0)),.054,'ffffff')

def save_mesh(label):
    mesh=bpy.data.meshes.new(label)
    mesh.from_pydata(pts,[],faces)
    color=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    for target,c in zip(color.data,colors):target.color=(*c,1)
    mesh.materials.append(mat)
    bpy.context.collection.objects.link(bpy.data.objects.new(label,mesh))
    pts.clear()
    colors.clear()
    faces.clear()

from mathutils import Euler
tilt=Euler((.06,-.43,0))
import sys
catalog=['mobius','planet','jelly','chrono','antlers','scroll','starflower','droplet']
for name in (sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else catalog):
    for far in [False,True]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        pts,colors,faces=[],[],[]
        mat=bpy.data.materials.new(name)
        mat.use_nodes=True
        nodes=mat.node_tree.nodes
        pigment=nodes.new('ShaderNodeVertexColor')
        pigment.layer_name='Color'
        mat.node_tree.links.new(pigment.outputs[0],nodes.get('Principled BSDF').inputs['Base Color'])
        # Low asymmetric contact skirt, batched into the static mesh.
        foliage=name in ('antlers','starflower','mobius','chrono')
        shade,light=('21645a','92d569') if foliage else ('346897','82ede8')
        lathe(V((0,0,0)),[(-.51,1.06,navy),(.02,1.21,shade),(.23,1.06,light),(.31,.88,gold),(.42,.71,shade)],13)
        for j in range(7 if far else 12):
            a=j*2.4
            r=.26+.13*sin(j*4.2)
            bead(radial(a,1.02+.09*cos(j),.09),r,shade if j%3 else light,(1.22,1,.83))
            if foliage and j%2==0:
                frond(radial(a,.73,.17),radial(a,1.12,.44),radial(a,1.49,.31+.22*sin(j)),(.15,.16,.2),light,shade)
        build,label={'planet':(incubator,'Orb'),'mobius':(garden,'Ribbon'),
                     'jelly':(jelly,'Tendrils'),'chrono':(chrono,'Hands'),
                     'antlers':(antlers,'GroveHorns'),'scroll':(scroll,'Inkfall'),
                     'starflower':(starflower,'Nova'),'droplet':(droplet,'Inversion')}[name]
        build()
        save_mesh(label)
        if not far:
            bpy.context.preferences.filepaths.save_version=0
            bpy.ops.wm.save_as_mainfile(filepath=str(out/(name+'.blend')),compress=True)
        stem=name+('-far' if far else '')
        bpy.ops.export_scene.gltf(filepath=str(out/(stem+'.glb')),export_format='GLB',
            export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)
