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
        t=i*tau/7+.19
        p=band(t,-.44 if i%2 else .46)
        for j in range(5):
            a=tau*j/5
            bead(p+V((cos(a)*.186,-.105,sin(a)*.186)),.143,'ff5186' if i%2 else 'ff9362',(1,.68,1))
        bead(p+V((0,-.22,0)),.128,ivory)
        if not far:
            for j in range(4):
                bead(band(t+.135+j*.084,.36*sin(i+j)) + V((0,-.035,0)),.085,ivory)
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
        cord([pts[row[2]] for row in rows],.045,ivory)
        bead(pts[rows[-1][2]],.115,'ffbf55')
    lathe(V((0,0,0)),[(.45,.66,navy),(.84,1.12,'04bfc8'),(.97,1.04,'96fff1'),(1,.87,ivory)])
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
for name in ['mobius','planet']:
    for far in [False,True]:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        pts,colors,faces=[],[],[]
        mat=bpy.data.materials.new(name)
        mat.use_nodes=True
        nodes=mat.node_tree.nodes
        pigment=nodes.new('ShaderNodeVertexColor')
        pigment.layer_name='Color'
        mat.node_tree.links.new(pigment.outputs[0],nodes.get('Principled BSDF').inputs['Base Color'])
        lathe(V((0,0,0)),[(-.48,.66,navy),(.03,1.08,navy),(.12,1.16,honey),(.18,1.17,gold),(.29,.95,navy),(.39,.94,gold),(.42,.8,navy)],16)
        if name=='planet':incubator()
        else:garden()
        save_mesh('Orb' if name=='planet' else 'Ribbon')
        if not far:
            bpy.context.preferences.filepaths.save_version=0
            bpy.ops.wm.save_as_mainfile(filepath=str(out/(name+'.blend')),compress=True)
        stem=name+('-far' if far else '')
        bpy.ops.export_scene.gltf(filepath=str(out/(stem+'.glb')),export_format='GLB',
            export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)
