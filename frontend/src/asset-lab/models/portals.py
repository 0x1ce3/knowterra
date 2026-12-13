"""UI-9.2C.5. Blender 4.5 -b --factory-startup -P portals.py
Use the same vertex pigment and short-range occlusion as the realm gallery.
Each gate has one rooted silhouette and one floating focus, in two calls.
"""
from pathlib import Path
base=Path(__file__).with_name('realms.py')
exec(compile(base.read_text(encoding='utf8').split('import sys')[0],str(base),'exec'))
mint,sky,lilac,plum,snow='65edcf','6dbdfa','b498ff','583773','fff2da'
pink,lemon,teal='ff86ad','ffe196','267b87'

def foundation(dark,bright,n=28,w=.92):
    spin((0,0,0),[(-.19,.59,dark),(-.02,w*.95,dark),(.046,w,gold),(.11,w,bright),
        (.18,w*.91,snow),(.19,w*.81,dark),(.21,w*.63,bright)],n,.86)
    for j in range(9):
        a=pi*(j+1)/10
        puff((w*cos(a),-.85*w*sin(a),.11),.041,light,n=6)

def jewel(p,r,c):
    spin(p,[(-r,.012,c),(-.04,r*.64,c),(.19*r,r*.72,c),(.68*r,.32*r,snow),(r,.009,light)],7)
    pipe(arc(*p,r*.72,r*.72,n=16),.022,gold)

def sky_harp():
    foundation('4c477e','87d7cf',10)
    # Seven strings fan out from the resonator into the hooked soundboard.
    def neck(t):return (-.86+1.88*t,0,1.89+.37*t+.23*cos(t*tau))
    pipe([(-.68,0,.23),(-.96,0,.63),(-.99,0,1.41),(-.86,0,2.12)],.147,teal,9)
    pipe([neck(t) for t in samples(36)],.098,gold,9)
    pipe([(-.67,0,.3),(.32,0,.56),(1.02,0,2.44)],lambda t:.24-.14*t,'8e74c8',10)
    for i in range(7):
        u=(i+1)/9
        pipe([neck(u),(-.68+u*1.17,0,.27+u*.36)],.018,light)
        puff(V(neck(u))+V((0,-.091,0)),.047,snow,n=6)
    for i in range(5):
        petal((-.83,0,.56+i*.23),(-.59+i*.055,.24,.83),.13,.06,teal,mint)
    puff((1.02,0,2.47),.16,gold)
    batch('Frame')
    for x,z,r in [(-.27,1.09,.19),(.18,1.24,.145)]:
        puff((x,-.32,z),r,pink,(1,.77,.85))
        pipe([(x+r*.72,-.32,z),(x+r*.72,-.32,z+.47)],.036,gold)
    pipe([(-.14,-.32,1.56),(.29,-.32,1.71)],.061,gold)
    glint((.47,-.25,1.87),.15)

def rain():
    foundation('32356c','529bd9')
    for j in range(9):
        a=j*tau/9
        petal((0,0,.18),(.93*cos(a),.77*sin(a),.41+.2*sin(a)),.29,-.11,'3352a3','64ddd7')
    for s in [-1,1]:
        pipe([(s*(.58+.43*sin(t*pi)),.12,.33+1.41*t) for t in samples(20)],lambda t:.13*(1-t)+.019,mint)
        for j in range(3):puff((s*(.87+.18*sin(j)),.14,1.54+j*.29),.107-.016*j,sky)
    batch('Frame')
    spin((0,0,.68),[(0,.11,teal),(.23,.52,'3b83ea'),(.61,.63,'56cfea'),(.97,.46,mint),
        (1.44,.16,'bdfff3'),(1.91,.021,snow)],20)
    for i in range(2):puff((-.27+.15*i,-.46+.11*i,1.59+.19*i),.093-.04*i,snow)
    pipe([(cos(a)*.84,sin(a)*.59,1.13+cos(a)*.27) for a in [t*tau for t in samples(36)]],.025,gold)

def chime():
    foundation('4b3671','9b74ba',8)
    for s in (-1,1):
        pipe([(s*.79,0,.22),(s*.89,0,1.26),(s*.73,0,2.16)],.084,'964863',9)
        for z in [.53,1.8,2.1]:puff((s*.79,0,z),.127,gold)
        for j in range(3):petal((s*.76,0,.23),(s*(.27+.16*j),.24,.82-.21*j),.14,.12,plum,pink)
    for z,w in [(2.08,1.23),(2.29,.93)]:
        pipe([(w*t,0,z+.18*t*t) for t in [2*u-1 for u in samples(28)]],.095,'ae3c60',9)
        pipe([(w*t,-.03,z-.082+.18*t*t) for t in [2*u-1 for u in samples(28)]],.032,gold)
    for x in [-.46,0,.46]:
        pipe([(x,0,2.24),(x,0,1.91)],.024,gold)
    batch('Frame')
    for i,x in enumerate([-.46,0,.46]):
        h=[.43,.91,.64][i]
        spin((x,0,1.86),[(-h,.21,gold),(-h+.11,.19,'ffe1b3'),(-h+.18,.15,pink),
             (-.17,.146,'f28c9e'),(0,.079,cream)],12)
        pipe([(x,0,1.86-h),(x,0,1.62-h)],.014,gold)
        jewel((x,0,1.53-h),.118,mint)

def lens():
    # Lavender snail-shell telescope rising from a three-legged mount.
    foundation('343364','6671ad',12)
    for i in range(3):
        a=i*tau/3+.33
        pipe([(.69*cos(a),.63*sin(a),.19),(0,0,1.08)],.073,gold,8)
    puff((0,0,.94),.24,plum)
    for s in [-1,1]:
        pipe([(0,0,1),(s*.54,0,1.08),(s*.54,0,1.48)],.066,'c78960')
    start=len(pts)
    spin((0,0,0),[(-1.04,.13,plum),(-.86,.17,gold),(-.82,.24,sky),(-.54,.24,'34489d'),
        (-.48,.31,gold),(.19,.33,'7553a0'),(.26,.45,cream),(.94,.52,'425493'),(1.02,.57,gold),
        (1.13,.57,lemon),(1.14,.48,ink),(1.16,.43,'5fbcf0'),(1.24,.19,mint)],20)
    pts[start:]=[(.51*z+.86*x,-.61*z+.36*x+.71*y,1.34+.61*z-.36*x+.71*y) for x,y,z in pts[start:]]
    batch('Frame')
    for i in range(4):
        glint((-.84+.16*i,.03,1.54+.31*i),.18-.021*i,lemon)
    glint((.87,-.7,2.31),.26)

def loom():
    foundation('503768','d68abd')
    for s in (-1,1):
        for j in range(2):
            p=V((s*(.66+.13*j),0,1.04+.67*j))
            for r,c in [(1,plum),(.91,pink if j==0 else lilac),(.63,'ffcfdd')]:
                start=len(pts)
                puff((0,0,0),r*.53,c,(1,.32,1.31),12)
                pts[start:]=[tuple(p+V((x*s+z*s*(j-.38),y-.76*(1-r),z))) for x,y,z in pts[start:]]
            glint(p+V((0,-.42,0)),.15)
        pipe([(0,0,1.64),(s*.17,0,2.04),(s*.39,0,2.33)],.024,gold)
        puff((s*.39,0,2.33),.068,light)
        for i in range(5):puff((s*(.42+.12*i),-.18,.64+.061*i),.04,cream,n=6)
    batch('Frame')
    jewel((0,-.19,1.22),.49,'55eaca')
    for s in [-1,1]:pipe([(s*.14,-.18,.91),(s*.33,-.13,.39)],.028,gold)

def sprout():
    foundation('365866','71bd9a',9)
    # Branching canopy, a little suspended swing.
    for s in [-1,1]:
        pipe([(s*(.59+.16*sin(5*t)),.1,.19+1.79*t) for t in samples(16)],lambda t:.21-.13*t,'935443',8)
        for j in range(3):
            x=s*(.34+.33*j)
            pipe([(s*.65,.14,1.09),(x,.06,2.02-.21*j)],.088,'ad6946')
            puff((x,.03,2.14-.19*j),.51,['77c6aa','5ca997','82cf96'][j],(1.08,.94,.91))
            blossom((x,-.42,2.25-.19*j),.14,pink)
    puff((0,.07,2.34),.5,'bbe684')
    batch('Frame')
    for s in [-1,1]:
        pipe([(s*.29,-.16,2.08),(s*.29,-.16,.75)],.024,lemon)
        puff((s*.29,-.16,.8),.062,cream,n=8)
    puff((0,-.18,.78),.42,gold,(1,.61,.27))
    puff((0,-.21,1.03),.19,'ff837e')
    petal((0,-.18,1.13),(.23,0,.17),.12,.05,teal,mint)

def ferry():
    foundation('275680','75cde5')
    for i in range(4):
        pipe([(2.19*t-1.09,.37-.24*i,.38+.081*sin(9*t+i)+.21*(2*t-1)**4) for t in samples(25)],.097,'76d1e4' if i%2 else 'c5f7ef')
    batch('Frame')
    loft([[vertex((x,y*(1-x*x*.72),.6+z+.33*x*x),c) for y,z,c in [(-.42,.24,gold),(-.31,0,'c55c52'),
        (.31,0,'bc734d'),(.42,.24,gold),(.33,.31,cream),(-.33,.31,cream)]] for x in [t*2.34-1.17 for t in samples(22)]])
    pipe([(-.12,0,.87),(-.12,0,2.39)],.047,'8a5449')
    for s in [-1,1]:
        loft([[vertex((-.12+s*u*(1-t)*(.75 if s<0 else 1.11),-.29*sin(u*pi)*sin(t*pi),1.1+t*(1.19 if s>0 else .84)+.061*u),c)
            for u,c in [(0,cream),(.33,'ffd585'),(.72,'ff9890'),(1,'ec6179')]] for t in samples(12)],False,False)
    glint((-.12,0,2.37),.17)

def lock():
    foundation('624168','eb957c',12)
    for i in range(3):
        a=1.04-.12*i
        pipe([(a*cos(t),0,1.3+a*sin(t)) for t in [pi*(.38+1.24*u) for u in samples(29)]],.077,[gold,'88479e',pink][i])
    for i in range(8):
        a=pi*(.4+1.16*i/7)
        glint((1.16*cos(a),0,1.3+1.16*sin(a)),.081)
    batch('Frame')
    # Skeleton key, floating diagonally.
    start=len(pts)
    halo((0,0,.52),.43,.09,gold)
    for i in range(3):halo((.21*cos(i*tau/3),0,.52+.21*sin(i*tau/3)),.19,.041,cream)
    pipe([(0,0,.14),(0,0,-1.07)],.079,gold,8)
    for j in range(2):pipe([(0,0,-.94+j*.26),(.33-j*.12,0,-.94+j*.26)],.073,lemon)
    pts[start:]=[(.81*x+.58*z,y-.21,1.31+.81*z-.58*x) for x,y,z in pts[start:]]
    jewel((.3,-.21,1.74),.16,mint)

def kite():
    foundation('56437c','917ac8',16)
    for s in [-1,1]:
        cloud_bank(s*.72,.16,.31,.47,'ede0ff')
        pipe([(s*(.41+.51*sin(t*4)),0,.2+t*1.04) for t in samples(18)],.022,gold)
    batch('Frame')
    for i in range(10):
        a=i*tau/10
        x,y=.77*cos(a),.68*sin(a)
        loft([[vertex((r*.82*cos(a+d),r*.75*sin(a+d),z),c) for d in [0,.155,.31,.47,.628]]
            for z,r,c in [(1.21,.31,gold),(1.48,.85,peach if i%2 else '9d79cc'),(1.87,1,cream if i%2 else 'f1a2c2'),
                          (2.26,.81,cream if i%2 else lilac),(2.47,.44,light),(2.53,.01,gold)]],False,False)
        pipe([(x*.32,y*.32,1.21),(x*.25,y*.25,.88)],.012,gold)
    spin((0,0,.57),[(0,.18,'8c5049'),(.07,.22,gold),(.28,.24,'bc7651'),(.34,.26,lemon)],12)
    glint((0,-.25,.76),.107)
    puff((0,0,2.48),.14,gold)

def bloom():
    foundation('405476','457e91')
    for i in range(10):
        a=tau*i/10
        petal((0,0,.23),(1.17*cos(a),.87*sin(a),.23+.18*cos(a*3)),.34,.14,teal,mint)
    for k in range(2):
        for i in range(8):
            a=tau*(i+.5*k)/8
            r=1.25-.27*k
            start=len(pts)
            petal((0,0,.31),(r*cos(a),r*sin(a),.65+.68*k+.35*sin(a)),.51,-.09,'a14476','ff97bb' if k==0 else 'ffdab5')
            # Round the upper lobe of each cupped petal.
            for j in range(66):
                x,y,z=pts[start+j]
                t=(j//6)/10
                b=(sin(t*pi)**.45-sin(t*pi)**.78)*.51*[-1,0,1,.45,0,-.45][j%6]
                pts[start+j]=(x-b*sin(a),y+b*cos(a),z)
    batch('Frame')
    puff((0,0,1.63),.35,light,(1,1,1.11),16)
    for i in range(9):
        a=i*tau/9
        glint((.59*cos(a),.39*sin(a),1.53+.21*cos(2*a)),.085)
    glint((0,0,2.22),.22)

def inkstone():
    foundation('28435e','59aaac',8)
    for i in range(3):
        spin((0,0,.24+i*.11),[(0,.82-i*.06,'a45755'),(.07,.82-i*.06,cream),(.11,.81-i*.06,gold)],4,.83)
    spin((-.37,0,.51),[(0,.41,ink),(.26,.5,'63519f'),(.46,.42,'8c94dd'),(.53,.22,gold),(.66,.24,plum)],10)
    batch('Frame')
    pipe([(-.37,0,.85),(.66,.11,2.26)],.034,gold)
    for s in [-1,1]:
        for j in range(11):
            t=j/12
            p=(-.24+.96*t,.06*t,1.04+1.27*t)
            length=.12+.34*sin(pi*t)**.64
            petal(p,(s*length+.15,.1,.37-s*.14),.131,.08,'4776a9' if s<0 else teal,mint if j%3 else 'bcdaef')
    for i in range(4):glint((-.67+.12*i,-.11,1.31+i*.26),.079)

def prism():
    foundation('473261','bf91e8',6)
    for i in range(3):
        a=i*tau/3+pi/2
        for j in range(3):
            u=a+(j-1)*.049
            pipe([(1.31*cos(u+k*tau/3),.05*j,1.23+1.25*sin(u+k*tau/3)) for k in range(4)],.047,[lilac,cream,gold][j])
    for s in [-1,1]:
        for j in range(3):
            jewel((s*(.82+.19*j),0,.54+.16*j),.31-j*.034,[pink,lilac,mint][j])
    batch('Frame')
    jewel((0,-.19,1.1),.48,'7af5ff')
    for i in range(3):
        pipe([(r*cos(a),-.18+r*sin(a)*.65,1.1+r*sin(a)*.43) for r in [.61+.084*i] for a in [t*tau for t in samples(36)]],.022,[pink,gold,mint][i])

gates=[sky_harp,rain,chime,lens,loom,sprout,ferry,lock,kite,bloom,inkstone,prism]
for index,make in enumerate(gates,1):
    name=f'G{index:02}'
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version=0
    rng=Random(57)
    soft=True
    pts,colors,faces,poses=[],[],[],{}
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    nodes=mat.node_tree.nodes
    pigment=nodes.new('ShaderNodeVertexColor')
    pigment.layer_name='Color'
    mat.node_tree.links.new(pigment.outputs[0],nodes.get('Principled BSDF').inputs['Base Color'])
    make()
    batch('Focus')
    stem=out/('gate-'+name)
    bpy.ops.wm.save_as_mainfile(filepath=str(stem.with_suffix('.blend')),compress=True)
    bpy.ops.export_scene.gltf(filepath=str(stem.with_suffix('.glb')),export_format='GLB',
        export_vertex_color='ACTIVE',export_normals=True,export_animations=False,export_yup=True)
