"""KnowTerra UI-8.1 | Blender 4.5 -b -t 4 -P landforms.py
Coordinates are east, south, elevation. Both LODs sample the same signed
coast and height functions. The walk graph excludes water and steep rock.
"""
import bpy, bmesh, json, heapq
from math import sin, cos, pi, hypot, exp, atan2
from random import Random
from pathlib import Path
from mathutils import Vector

out = Path(__file__).parent
tau = 2*pi
# Four teaching terraces, a reserved landmark and six layers from keel to crown.
profiles = {
 'crescent': ([(7,-3.6),(-1,-5.7),(-7,-1.9),(-7,4.6)],(-5,-4.9),
              '202046 254869 388696 89dcc5 ffe5b4 5ecc94'),
 'caldera': ([(7,-2.9),(6.4,3.6),(-6,2),(.1,6.6)],(-6,-3.5),
             '1d1230 382141 662f46 bc4b39 eb7651 723444'),
 'lagoon': ([(6,-3.8),(7.4,3.1),(-7.2,-2),(-3.2,5.8)],(.3,-5.9),
            '182942 275073 399f98 a4dd94 c8ed7d 52b766'),
 'spine': ([(9,-1.1),(3,2),(-9,2.6),(-3.4,2.8)],(.8,-1.25),
           '201839 363563 5f6998 a0bbcf ffe8be 79afbf'),
 'bloom': ([(6.5,-2.7),(4.35,5.45),(-6.4,-2.2),(-4.45,5.6)],(0,-.7),
           '291842 57375d 91537a e1919e ffe4a2 e1819b')
}

def fade(a,b,x):
    t=max(0,min(1,(x-a)/(b-a)))
    return t*t*(3-2*t)

def rgb(code):
    return Vector([(int(code[i:i+2],16)/255)**2.2 for i in (0,2,4)])

def build(name,far):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    pads,land,palette=profiles[name]
    idx=list(profiles).index(name)
    rng=Random(8140+idx)
    u=rng.uniform
    C=list(map(rgb,palette.split()))
    def oval(x,y,a,b,w,d):
        return (1-hypot((x-a)/w,(y-b)/d))*min(w,d)
    def shore(x,y):
        a=atan2(y,x)
        if name=='crescent':
            s=min(oval(x,y,0,0,12.2,10.5),-oval(x,y,3,3.7,9.5,7.35))
        elif name=='caldera':
            s=oval(x,y,0,0,10.55,9.55)+.65*cos(7*a)+.42*sin(12*a)
        elif name=='lagoon':
            s=max(oval(x,y,0,.2,9,7.7),*(oval(x,y,*p) for p in
                [(-8,-2,5,4),(-6,5.3,5,4.5),(1,-5,6.4,4.5),(7,1,5.35,6),(2.4,5,4,3.9),(7,-4,3.8,2.9)]))
            for p in [(-2,-9,1.15,4),(-11,2,4,1.2),(9,7,3,2.5),(0,9,1.2,3)]:
                s=min(s,-oval(x,y,*p))
        elif name=='spine':
            s=oval(x,y+.19*x+1.16*sin(.49*x),0,0,15.4,5.48)+.43*sin(1.6*x)*fade(14,11,abs(x))
        else:
            s=oval(x,y,0,0,8.8,8.8)+3.26*cos(5*(a+pi/2))+.53*sin(10*a+.7)
        s+=(.16*sin(3*x-1.3*y)+.19*cos(2.5*y+x)+.26*sin(1.1*x+y))*(fade(14,11,abs(x)) if name=='spine' else 1)
        return max(s,2.62-min(hypot(x-a,y-b) for a,b in pads+[land]))
    def water(x,y):
        if name=='caldera':
            return oval(x,y,0,-1.7,2.7,2.1)+.14*sin(3*y+x)
        if name=='lagoon':
            # Paired oxbows, split by silt tongues. Keep the teaching saddles dry.
            X=x+.23*sin(1.7*y+.43*x)
            Y=y+.24*sin(1.43*x+.7*y)
            basin=max(oval(X,Y,*p) for p in [
                (-3.26,-1.95,2.31,2.78),(-3.98,.63,1.32,1.97),(-1.48,-1.62,2.1,1.14),
                (3.5,1.62,2.32,2.87),(2.04,3.55,1.41,1.03),(5.57,.19,1.84,1.14),
                (-6.5,3.1,2.28,1.24),(-7.64,4.31,1.04,1.45),(3.5,-4.9,1.45,1.92),
                (.53,5.1,1.43,1.44),(8,-.58,1.97,1.23),(9.18,-1.63,1.22,1.12)])
            ridge=abs(y+4.04-.48*sin(.72*x))-.94
            return min(ridge,basin+.09*sin(4*y+x),hypot(x+3.8,y+1.3)-.48,
                       hypot(x-3.82,y-2.25)-.53,
                       min(hypot(x-a,y-b) for a,b in pads+[land])-1.98)
        return -9
    def elevation(x,y):
        a=atan2(y,x)
        grain=.11*sin(x*1.3+y)+.08*cos(2.1*y-.5*x)+.052*sin(3.4*x+y)
        if name=='crescent':
            h=.83+grain+.56*sin(.45*x-.4*y)+3.1*exp(-((x+8)/2.3)**2-((y+5)/2.6)**2)
        elif name=='caldera':
            r=hypot(x,(y+1.7)*1.19)+.13*sin(7*a)
            h=.75+grain+(3.35+.92*sin(5*a)+.54*cos(9*a)-1.6*sin(a))*fade(2.54,3.58,r)*fade(6.9,3.5,r)
            h=h*(1-fade(-.38,.04,water(x,y)))+.69*fade(-.38,.04,water(x,y))
        elif name=='lagoon':
            h=.64+grain+.24*cos(x*.75-y*.31)+1.34*exp(-((y+7)/2)**2)
            d=-water(x,y)
            h=.14+.17*fade(.08,.45,d)+(.18+.76*h)*fade(.48,1.36,d)
            h+=.38*fade(1.39,2.22,d)*fade(1,-4,y)
            h=h+(1.08-h)*fade(1.82,.46,abs(y+4.04-.48*sin(.72*x)))
        elif name=='spine':
            h=1.35+grain+.44*sin(.8*x)+3.65*exp(-((y+.19*x+1.16*sin(.49*x)+2.65)/1.42)**2)*(.67+.33*sin(2*x))
        else:
            h=.72+grain+.8*cos(5*(a+pi/2))*fade(3,9,hypot(x,y))+1.42*exp(-((y+7)/3)**2)
        return max(.15,h)
    heights=[elevation(x,y) for x,y in pads+[land]]
    def height(x,y):
        h=elevation(x,y)
        if name=='lagoon' and water(x,y)>0:return .035
        for (a,b),z in zip(pads+[land],heights):
            h+=(z-h)*fade(2.56,1.72,hypot(x-a,y-b))
        return h
    vertices=[]; colors=[]; faces=[]
    def v(x,y,z,color):
        vertices.append((x,-y,z))
        colors.append(color)
        return len(vertices)-1
    def stitch(a,b):
        for k in range(len(a)):
            faces.append((a[k-1],a[k],b[k],b[k-1]))
    def spire(x,y,z,w,d,h,layers,n=7,lean=0,dy=0,phase=0):
        rings=[]
        for f,r,col in layers:
            ring=[]
            for j in range(n):
                a=tau*j/n+phase
                ring.append(v(x+f*lean+w*r*cos(a),y+f*dy+d*r*sin(a),z+f*h,rgb(col)*(.91+.12*cos(a+.6))))
            if rings:stitch(rings[-1],ring)
            rings.append(ring)
        faces.extend([tuple(rings[0]),tuple(reversed(rings[-1]))])
    # Clip triangles against a continuous signed coastline. Each edge gets
    # one shared intersection, including the deep negative space of the bay.
    step=.305
    grid={}; points={}; boundary={}
    def sample(i,j):
        if (i,j) not in grid:
            x,y=i*step,j*step
            grid[i,j]=(x,y,shore(x,y))
        return grid[i,j]
    def point(key,x,y):
        if key not in points:
            z=height(x,y)
            margin=shore(x,y)
            color=C[5].lerp(C[4],.27+.19*sin(x*.62+y*.4)+.13*sin(y*1.23))
            if name=='caldera':
                color=color.lerp(rgb('35223f'),fade(1.3,3.4,z))
            if name=='caldera':
                # Thin seams of lava follow the flanks down from the rim.
                q=hypot(x,y+1.7)
                line=abs(sin(6*atan2(y+1.7,x)+.4*sin(q*2)))
                if 2.6<q<5.9:color=color.lerp(rgb('ff9732'),fade(.23,.005,line))
            if name=='spine':color=color.lerp(rgb('fff9df'),fade(2,4.1,z))
            if name=='bloom':color=color.lerp(rgb('ffd4d8'),fade(5,10,hypot(x,y)))
            color=color.lerp(C[4],.87*fade(1.13,.13,margin))
            w=water(x,y)
            if name=='lagoon':
                if w>0:
                    color=rgb('139984').lerp(rgb('064280'),fade(.06,1.16,w))
                    color=color.lerp(rgb('79fce5'),fade(.4,0,w))
                else:
                    color=color.lerp(rgb('5aa444'),fade(-1.2,-.55,w)).lerp(rgb('ffe198'),fade(-.51,-.12,w))
            elif w>-.27:
                deep,edge=('e02a12','ffda62') if name=='caldera' else ('10649f','89ffed')
                color=color.lerp(rgb(deep).lerp(rgb(edge),fade(.98,0,w)),fade(-.27,.12,w))
            points[key]=v(x,y,z,color*(.94+.074*cos(3*x+1.4*y)))
        return points[key]
    def triangle(tri):
        pts=[]
        for k,a in enumerate(tri):
            b=tri[k-1]
            x,y,s=sample(*a); X,Y,S=sample(*b)
            if (s>0)!=(S>0):
                t=s/(s-S)
                pts.append(point(tuple(sorted((a,b))),x+t*(X-x),y+t*(Y-y)))
            if s>0:pts.append(point(a,x,y))
        for j in range(2,len(pts)):
            face=(pts[0],pts[j-1],pts[j])
            faces.append(face)
            for k,m in enumerate(face):
                n=face[k-1]
                if (m,n) in boundary:del boundary[m,n]
                else:boundary[n,m]=True
    R=int(17/step)
    for i in range(-R,R):
        for j in range(-R,R):
            p,q,r,s=(i,j),(i+1,j),(i+1,j+1),(i,j+1)
            if (i+j)%2:triangle((p,q,s));triangle((q,r,s))
            else:triangle((p,q,r));triangle((p,r,s))
    top=len(vertices)
    topfaces=faces[:]
    # Require one continuous landmass before adding peripheral rocks.
    shoreline={i:j for i,j in boundary}
    start=next(iter(shoreline));i=start
    while i in shoreline:i=shoreline.pop(i)
    assert i==start and not shoreline,(name,len(shoreline))
    # Closed underside follows the local shelf; even a crescent retains its hollow.
    def keel(x,y):
        return -1.47-.46*shore(x,y)-1.98*exp(-((x-land[0])**2+(y-land[1])**2)/14)+.18*sin(x-y)
    for x,b,z in vertices[:top]:
        y=-b
        v(x,y,keel(x,y),C[0].lerp(C[1],.39+.28*sin(x*.7-y)))
    faces.extend(tuple(i+top for i in reversed(f)) for f in topfaces)
    rims={}
    for i,j in boundary:
        for k in (i,j):
            if k in rims:continue
            x,b,z=vertices[k]; y=-b
            z0=vertices[k+top][2]
            rims[k]=[k]+[v(x,y,z+(z0-z)*t,C[col]*(.88+.17*sin(x+y))) for t,col in
                [(.09,4),(.15,3),(.41,2),(.47,3),(.54,2),(.92,1)]]+[k+top]
        for a,b,c,d in zip(rims[i],rims[j],rims[j][1:],rims[i][1:]):faces.append((a,b,c,d))
    # Outcrops are grown from strata, with a different fracture rhythm per coast.
    strata=[(0,.12,palette.split()[0]),(.46,.67,palette.split()[1]),(.85,1,palette.split()[2]),(1,.82,palette.split()[3])]
    rim=list(rims)
    rng.shuffle(rim)
    placed=[]
    for k in rim:
        x,b,z=vertices[k];y=-b
        if any(hypot(x-X,y-Y)<.94 for X,Y in placed):continue
        placed.append((x,y))
        r=u(.39,.88)
        h=u(1.35,4.95)*(.72+.39*sin(1.6*x+y)**2)
        lean=u(-.22,.22)
        if idx==0:
            h=.94+1.36*(.5+.5*sin(.93*x+.51*y))
            rock=[(0,.57,'175575'),(.11,.86,'156789'),(.58,1,'25949c'),(.87,.89,'56beab'),(1,.78,'ffe8bc')]
        elif idx==1:
            rock=[(0,.52,'301433'),(.36,.72,'5f2240'),(.41,.79,'ff612c'),(.48,.94,'562332'),(.82,1,'803c42'),(1,.76,'bf533b')]
        elif idx==2:
            h=1.14+.93*(1+cos(.51*x-.6*y))
            rock=[(0,.31,'153756'),(.31,.92,'1d6274'),(.71,1,'398f76'),(1,.84,'93c860')]
        elif idx==4:
            h=1.48+(h-.8)*.64
            rock=[(0,.26,'572769'),(.27,.77,'903577'),(.71,1,'bd5887'),(.95,.93,'ee937e'),(1,.76,'ffdcaf')]
            lean=-x*.056
        else:rock=strata
        spire(x,y,z-h-.2,r,r*.82,h,rock,6,lean,.04,x)
    for k in range(55 if not far else 24):
        x,y=u(-12,12),u(-9,9)
        if shore(x,y)<1:continue
        h=u(1.8,4.6)
        spire(x,y,keel(x,y)-h*.74,u(.5,1.7),u(.5,1.4),h,strata,5,.2,.14,y)
    def shard(x,y,z,r,h,dx,dy,tone):
        dark,mid,hi=tone.split()
        spire(x,y,z,r,.79*r,h,[(0,.62,dark),(.28,1,dark),(.76,.67,mid),(1,.016,hi)],6,dx,dy,x)
    if name=='crescent':
        # Two split nacre horns cradle the empty bay like a breaking wave.
        for side,X,Y in [(1,-8.12,-5.28),(-1,10.1,-2.43)]:
            for k in range(6):
                x=X+.39*k*side;y=Y-.39*k
                if shore(x,y)<.18:continue
                shard(x,y,height(x,y)-.4,.94-.084*k,4.4-k*.48,side*(1.8-.16*k),-.28,'347588 7fe4ce fff7ce')
    if name=='caldera':
        for k in range(25):
            a=tau*k/25
            x,y=3.65*cos(a),-1.7+3.1*sin(a)
            if y>-.32:continue
            z=height(x,y)
            shard(x,y,z-.55,.63,u(1.15,2.6),.55*cos(a),.59*sin(a),'241633 652447 ff9150')
        # Broken, hovering core, cross-cut with two incandescent seams.
        spire(0,-1.7,1.48,.95,.95,4.67,[(0,.03,'ff982e'),(.44,1,'451c3b'),(.50,.84,'ff4719'),(.54,.9,'ffcf39'),(.60,1,'661535'),(.73,.81,'37203c'),(1,.06,'ffa431')],6)
        for i in range(8):
            a=i*tau/8
            shard(1.64*cos(a),-1.7+1.3*sin(a),1.8+.65*cos(2*a),.29,1.23,.18*cos(a),.18*sin(a),'b52d1c ff7725 ffe460')
    if name=='spine':
        # A folded fan of wind-scoured stone blades along the high ridge.
        for i in range(13):
            x=-11+i*1.79;y=-.19*x-1.16*sin(.49*x)-2.98
            if shore(x,y)<.3:continue
            h=1.15+4.05*exp(-((i-5)/3.2)**2)
            shard(x,y,height(x,y)-.67,1.12,h,-h*.64,-h*.17,'35446b 80bbe2 fffae5')
            shard(x+.54,y-.4,height(x,y)-.85,.55,h*.68,-h*.48,-.23,'234662 60acbc b0ffe1')
    if name=='bloom':
        # A crown of curved mineral petals with a gold seed at its centre.
        for i in range(10):
            a=tau*i/10
            d=1.4 if i%2 else .56
            spire(d*cos(a),d*sin(a)-.7,.36,.9,.84,3.65 if i%2 else 4.76,
                [(0,.26,'782954'),(.41,.79,'e83874'),(.72,1,'ff88ac'),(1,.018,'fff3d9')],7,d*cos(a),d*sin(a),a)
        shard(0,-.7,3.7,.72,2.59,0,0,'e87524 ffd85b fff7ca')
    if name=='crescent':
        # Fingers of surf spill over the lip into the central opening.
        for j in range(17):
            x=-4.38+.062*j
            y=max(t*.05 for t in range(-110,10) if shore(x,t*.05)>.06)
            h=height(x,y)
            spire(x,y+.18,-4-.58*sin(1.23*j),.085,.096,4+h+.58*sin(1.23*j),
                [(0,.11,'7dcfff'),(.38,.93,'2785d1'),(.89,1,'35ebe2'),(1,.84,'f0ffff')],4,0,-.17)
        for j in range(18):
            x=-4.5+.08*j
            y=max(t*.05 for t in range(-110,10) if shore(x,t*.05)>.06)
            spire(x,y+.18+.1*sin(j),-4.2+.22*cos(j),.041,.047,.29,
                [(0,.34,'60bffc'),(1,.94,'c7ffff')],4)
    if name=='lagoon':
        for a,b in [(-2.18,-2.33),(2.8,.98),(-6.78,3.45),(8,-.58)]:
            if water(a,b)<.46:continue
            for j in range(7):
                ang=j*tau/7
                shard(a+.42*cos(ang),b+.42*sin(ang),.042,.165,.13,.07,.08,'348357 63bf52 95e859')
                spire(a,b,.09,.13,.14,.29,[(0,.57,'d01661'),(.52,1,'fc448a'),(1,.01,'fff4bc')],4,.35*cos(ang),.35*sin(ang))
    # Habitat clusters, contact shadow baked into the ground vertices.
    planting=[]
    for k in range(580):
        x,y=u(-13,13),u(-10,10)
        if not 0.48<shore(x,y)<2.38 or water(x,y)>-.43:continue
        if min(hypot(x-a,y-b) for a,b in pads+[land])<2.24:continue
        if name=='lagoon':
            # Dense groves separated by open banks. Never ring the entire shore.
            if min(hypot(x-a,y-b)/r for a,b,r in [(-10,-3,2.14),(2.1,-7.5,2.7),
                (9.7,2.55,1.89),(-7,7,1.62)])>1:continue
            if any(hypot(x-a,y-b)<1.02+.21*h for a,b,h in planting):continue
        elif any(hypot(x-a,y-b)<1.21 for a,b,h in planting):continue
        if name=='spine' and y>2 or name=='caldera' and y>5:continue
        h=u(.7,2.12)*(1.26 if name=='lagoon' else 1)
        if name=='lagoon':h*=.62 if y>4 else .78+.35*cos(x-y)
        z=height(x,y)-.24
        planting.append((x,y,h))
        if name=='caldera' or name=='spine':
            tone='341b36 dd4032 ffd269' if name=='caldera' else '25416b 6baaaa ebffe5'
            shard(x,y,z,.29,h,.22,.12,tone)
            continue
        spire(x,y,z,.082*h,.073*h,h*.74,[(0,1,'402843'),(1,.56,'784441')],5)
        tone=['107262 44cc83 c7ef84','','11584d 2eb088 d7f156','','842964 dd5290 ffb580'][idx].split()
        for j in range(1 if far else 3):
            a=j*2.3+x
            r=h*(.36 if j==0 else .21)
            spire(x+.2*h*cos(a),y+.19*h*sin(a),z+h*(.56-.11*j),r,r,.98*r,
                [(0,.48,tone[0]),(.29,1,tone[0]),(.7,.89,tone[1]),(1,.33,tone[2])],6)
        if name=='lagoon' and not far:
            for j in range(6):
                a=j*tau/6
                spire(x+.29*h*cos(a),y+.29*h*sin(a),z+.29*h,.038,.038,.43*h,
                    [(0,.23,'4c9758'),(1,1,'a2da57')],4)
    if not far:
        for k in range(550):
            x,y=u(-13,13),u(-10,10)
            if shore(x,y)<.2:continue
            z=height(x,y)
            if name=='lagoon' and -.43<water(x,y)<-.08:
                # A few rush fans with honey-coloured cattails in the tidal band.
                for j in range(4):
                    a=j*2.4+k
                    spire(x,y,z-.1,.046,.042,.28+.12*j,[(0,1,'1d8860'),(.77,.78,'b8db39'),(1,.18,'ffcc43')],3,.22*cos(a),.21*sin(a))
            elif name=='lagoon' and water(x,y)>.21:
                spire(x,y,z+.02,.24,.18,.026,[(0,1,'1b8163'),(1,.97,'97d454')],7)
                if k%3==0:shard(x,y,z,.11,.28,0,0,'e85491 ffc5c5 fffac9')
            elif water(x,y)<-.24 and min(hypot(x-a,y-b) for a,b in pads)>1.68:
                col=['fffac4','ff9625','ffda52','d9fbff','fffadc'][idx]
                shard(x,y,z-.055,.078,u(.11,.31),.06,.01,palette.split()[2]+' '+palette.split()[3]+' '+col)
    for i in range(top):
        x,b,z=vertices[i]
        colors[i]*=1-.61*max((exp(-((x-a-.1*h)**2+(b+c)**2)/(.19*h*h)) for a,c,h in planting),default=0)
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    mesh.validate()
    bm=bmesh.new();bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(mesh);bm.free()
    cols=mesh.color_attributes.new(name='Color',type='BYTE_COLOR',domain='POINT')
    for slot,color in zip(cols.data,colors):slot.color=(*color,1)
    mat=bpy.data.materials.new(name);mat.use_nodes=True
    nodes=mat.node_tree.nodes
    pigment=nodes.new('ShaderNodeVertexColor');pigment.layer_name='Color'
    mat.node_tree.links.new(pigment.outputs[0],nodes.get('Principled BSDF').inputs['Base Color'])
    mesh.materials.append(mat)
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    if far:
        bpy.context.view_layer.objects.active=obj
        obj.select_set(True)
        mod=obj.modifiers.new('Distant coast','DECIMATE')
        mod.ratio=.265
        mod.use_collapse_triangulate=True
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.data.validate(clean_customdata=False)
        obj.data.update()
        assert not obj.data.validate(clean_customdata=False)
    stem=('atlas-' if far else '')+name
    bpy.ops.export_scene.gltf(filepath=str(out/(stem+'.glb')),export_format='GLB',
        export_vertex_color='ACTIVE',export_normals=False,export_animations=False,export_yup=True)
    if far:return
    graph={};watermesh=[];steep=[];walk=[];reserved=[]
    for f in topfaces:
        x,y,z=sum((Vector(vertices[i]) for i in f),Vector())/3
        if water(x,-y)>-.14:watermesh.append(f);continue
        a,b,c=[Vector(vertices[i]) for i in f]
        if abs((b-a).cross(c-a).normalized().z)<.72:steep.append(f);continue
        if any(hypot(x-X,y+Y)<.39*h for X,Y,h in planting) or (name=='bloom' and hypot(x,y-.7)<2):
            reserved.append(f);continue
        walk.append(f)
        for k,i in enumerate(f):
            graph.setdefault(i,set()).update(f)
    def closest(x,y):
        return min(graph,key=lambda i:hypot(vertices[i][0]-x,vertices[i][1]+y))
    anchors=[closest(*p) for p in pads]
    def web(i):
        x,b,z=vertices[i];return [round(v,3) for v in (x,z,-b)]
    routes={}
    for ai,start in enumerate(anchors):
        Q=[(0,start)];dist={start:0};prev={}
        while Q:
            cost,i=heapq.heappop(Q)
            if cost!=dist[i]:continue
            for j in graph[i]:
                v0,v1=Vector(vertices[i]),Vector(vertices[j])
                d=cost+(v1-v0).length+2*abs(v1.z-v0.z)
                if d<dist.get(j,1e6):
                    dist[j]=d;prev[j]=i;heapq.heappush(Q,(d,j))
        for bi,end in enumerate(anchors[:ai]):
            assert end in dist,(name,ai,bi,len(dist),len(graph),web(end),web(start))
            path=[end]
            while path[-1]!=start:path.append(prev[path[-1]])
            routes[f'{bi}-{ai}']=[web(i) for i in path]
    for n,fs in [('Walkable',walk),('Reserved',reserved),('Water',watermesh),('Steep',steep)]:
        if not fs:continue
        m=bpy.data.meshes.new(n);m.from_pydata(vertices[:top],[],fs)
        o=bpy.data.objects.new(n,m);bpy.context.collection.objects.link(o)
        o.hide_set(True);o.hide_render=True
    for j,i in enumerate(anchors+[closest(*land)]):
        marker=bpy.data.objects.new('Pad'+str(j) if j<4 else 'Landmark',None)
        marker.location=vertices[i];bpy.context.collection.objects.link(marker)
    camera=bpy.data.objects.new('Approach',bpy.data.cameras.new('Approach'))
    camera.location=(15,-85,77);camera.rotation_euler=(-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.type='ORTHO';camera.data.ortho_scale=37
    bpy.context.collection.objects.link(camera);bpy.context.scene.camera=camera
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(out/(name+'.blend')),compress=True)
    return dict(anchors=[web(i) for i in anchors],landmark=web(closest(*land)),paths=routes,
        exclusion=[[round(x,2),round(y,2),round(h*.39,2)] for x,y,h in planting],camera=[15,77,85])

if __name__=='__main__':
    import sys
    targets=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
    catalog=json.loads((out/'landforms.json').read_text()) if targets else {}
    for name in targets or profiles:
        catalog[name]=build(name,False)
        build(name,True)
        print('BAKED',name,flush=True)
    (out/'landforms.json').write_text(json.dumps(catalog,separators=(',',':'))+'\n')
