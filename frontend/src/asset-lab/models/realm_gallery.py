# C.4. The landing disc (radius 4.25) stays clear of all skyline geometry.
def samples(n):
    return (i/n for i in range(n+1))

def halo(p,r,thick,c,stretch=1):
    x,y,z=p
    pipe([(x+r*cos(a),y,z+r*stretch*sin(a)) for a in (tau*t for t in samples(52))],thick,c,7)

def glint(p,r,c=cream):
    gem(p,r,c,(.34,.32,1),5)
    gem(p,r,c,(.8,.21,.23),5)

def aurora():
    # Frozen waves hollowed out by a river. A curtain of light moves behind them.
    cushion(6.86,.79,[(.41,-2.91,'5b5794'),(4.1,-2.24,'505f9b'),(6.34,-1.1,'5088b8'),
        (6.89,-.56,'7ae3ea'),(6.94,-.24,'b8edff'),(6.77,-.08,'fbfaff'),(6.1,.002,'c6f4ff'),
        (5.44,.008,'85d6e2'),(4.81,.012,'51a7c4'),(3.64,.017,'5e93c4'),(1.4,.018,'80d8e0')],6,.056)
    for k in range(3):
        pipe(arc(0,0,.033,4.17+k*.27,3.61+k*.21,3.64+k*.16,5.47+.08*k,24),.018,'d4ffff')
    # Irregular arched snow roof, layered blue cut surfaces.
    for k in range(2):
        path=[((6.42-.37*k)*cos(pi*t),3.15+.56*k+.33*sin(pi*t),-.19+(3.84+.18*k)*sin(pi*t)+.19*sin(7*pi*t)) for t in samples(60)]
        pipe(path,lambda t:.58+.56*cos(pi*t)**2,['72bbde','909fdb'][k],12)
        pipe([V(p)+V((0,-.08,.45)) for p in path],lambda t:.27+.44*cos(pi*t)**2,'e9fbff',12)
    for s in (-1,1):
        for i in range(8):
            t=.14+.045*i
            p=(s*6.33*cos(t*pi),3.04,3.84*sin(t*pi)-.32+.18*sin(t*7*pi))
            spin(p,[(-rng.uniform(.74,1.31),.038,'b4fcff'),(-.48,.18,'82c7df'),(.12,.33,'4877b7')],7)
        for i in range(11):
            p=(s*(6.01+.43*sin(i*2)),2.72-i*.61,-.19)
            h=rng.uniform(.44,1.84)+max(0,2-i)*.65
            spin(p,[(-.99,.24,'6357a3'),(-.21,.83,'627ec2'),(.28,.65,'6fcce5'),(.9*h,.4,'b0f9f8'),(h,.24,cream)],7)
            puff(V(p)+V((0,0,h*.9)),.49,'eafaff',(1.21,1,.52))
    for i in range(14):
        a=pi+i*pi/13
        puff((6.46*cos(a),5.06*sin(a),-.18),.57,'dcfaff',(1.3,1,.4+rng.random()*.35))
    for j in range(3):
        pipe(arc(0,0,.034,2.3+j*.19,1.43+j*.14,.21,2.93,20),.018,'c9ffff')
    batch('IceVault')
    for k in range(2):
        start=len(pts)
        rows=[]
        for t in samples(80):
            x=10.6*t-5.3
            z=.14+.37*sin(9*t+2*k)+.23*sin(21*t)-1.52*(2*t-1)**6
            y=5.35+.36*cos(11*t)+k*.67
            rows.append([vertex((x,y+.3*f,z+f*((2.24+.53*cos(22*t))*sin(pi*t)**.42)),c)
                for f,c in [(0,'507ed6'),(.11,'7abfff'),(.32,'91dbff'),(.68,'39dec8' if not k else 'b68ffa'),(.87,'b0ffde'),(.97,'d0fafc'),(1,'ecffdf')]])
        loft(rows,False,False)
        pose('Breeze',start,lambda x,y,z:(x,y+.21*sin(x),z+.45*sin(x*1.4)))
    batch('Silk')
    for i in range(46):
        glint((rng.uniform(-6,6),rng.uniform(1,3),rng.uniform(.9,4.72)),rng.uniform(.042,.12))
    batch('Snow')

def cog(p,r,n,col):
    for i in range(n):
        a=i*tau/n
        y=.17
        puff(V(p)+V((r*cos(a),0,r*sin(a))),r*2/n,col,(1,.78,1),7)
    halo(p,r,.105*r,col)
    halo(p,.77*r,.035*r,cream)
    for i in range(6):
        a=i*tau/6
        pipe([p,V(p)+V((r*cos(a),0,r*sin(a)))],.066*r,col,7)
    puff(p,r*.28,'9c526c',(1,.68,1))
    puff(V(p)+V((0,-.19*r,0)),r*.18,light)

def engine():
    # A music-box valley, bellows, brass wind pipes and a beating enamel heart.
    spin((0,0,0),[(-2.56,2.3,'744061'),(-1.91,5.97,'84405e'),(-1.58,6.31,gold),(-1.31,6.36,'8c5571'),
        (-.58,6.44,'ad6f85'),(-.47,6.77,gold),(-.21,6.86,'ffcb92'),(-.07,6.73,'f6ddba'),(0,6.57,'98617c'),
        (.006,5.9,'af768e'),(.011,4.37,'da9396'),(.016,1.3,'ffcdac')],64,.8)
    for i in range(40):
        a=i*tau/40
        puff((6.33*cos(a),5.13*sin(a),-.92),.17,light,(1,1,1.52),6)
    for r in [1.4,4.69,4.93,6.24]:
        pipe(arc(0,0,.033,r,r*.8),.033,gold)
    for s in (-1,1):
        for i in range(9):
            h=.7+(1.29-.26*s)*(1+cos(i*.46))+.29*sin(3*i+s)
            p=(s*(5.63-.57*cos(.88*i+.64*s)),3.29-.73*i,0)
            spin(p,[(-.2,.47,'78405c'),(.19,.52,gold),(.34,.46,'397981'),
                (h-.31,.38,'5fbfb8'),(h-.14,.52,gold),(h,.5,'ffe3a4'),(h,.36,'ae6753'),(.39,.31,'543657')],12)
            if (i+s)%3==0:puff(V(p)+V((0,0,h-.02)),.38,'f3bf85',(1,1,1.13))
        for j in range(3):
            pipe([(s*(5.24-2.96*t),4.12-.32*j,.08+1.76*sin(t*pi)+.43*j) for t in samples(18)],.134,'e98c5c' if j==1 else gold,8)
        for j in range(6):
            p=(s*(2.86+.26*j),4.1,.3)
            spin(p,[(0,.19,'91456c'),(3.64-.44*j,.19,'f2ae69'),(3.69-.44*j,.12,light)],9)
    for i in range(3):
        halo((0,4.58,2.27),2.58+.18*i,.071,[gold,'ff835e',cream][i],.91)
    for s in (-1,1):
        for j in range(7):
            x=s*(4.41+.27*sin(j*.77))
            y=2.71-j*.86
            spin((x,y,0),[(0,.43,'754463'),(.32,.47,'c47b66'),(.41,.44,gold),(.46,.38,cream)],8)
            if j%3:puff((x,y,.55),.22,'543555',(1,.76,.67))
        pipe([(s*(5.42-.39*sin(t*7)),3.29-5.96*t,.51) for t in samples(35)],.081,gold)
        pipe([(s*(1.46+2.06*t),3.44,2.47+.86*sin(pi*t)) for t in samples(16)],.12,'ffe3ac')
    for j in range(15):
        a=pi+.16+j*.2
        gem((5.68*cos(a),4.41*sin(a),.072),.113,cream,(1,1,.56))
    cog((4.18,3.07,2.95),.54,9,'ffe7aa')
    batch('MusicBox')
    for s in (-1,1):
        cog((0,0,0),1.43 if s<0 else .91,16 if s<0 else 10,'ffcd82' if s<0 else 'f69c70')
        batch('WestWheel' if s<0 else 'EastWheel')
        bpy.context.scene.objects['WestWheel' if s<0 else 'EastWheel'].location=(s*3.55,3.1,2.62 if s<0 else 1.53)
    # The small fixed escapement belongs to the brass chassis.
    def heart(a,r,y):
        return (1.91*r*sin(a)**3,3.62+y,2.88+r*.112*(13*cos(a)-5*cos(2*a)-2*cos(3*a)-cos(4*a)))
    start=len(pts)
    loft([[vertex(heart(i*tau/64,r,y),c) for i in range(64)] for r,y,c in [
        (.1,.61,'962757'),(.91,.28,'da466e'),(1,0,gold),(.98,-.16,cream),(.87,-.24,'bc3759'),
        (.76,-.5,'ff5484'),(.44,-.81,'ff90a1'),(.08,-.92,'ffb39c')]])
    for j in range(2):puff((-1.04+.3*j,3.04,3.68+.11*j),.116-.043*j,cream)
    pose('Pulse',start,lambda x,y,z:(x*1.079,y-.08,z+.071*(z-2.6)))
    batch('Enamel')

def tea():
    # A celadon garden on the saucer of an enormous porcelain teapot.
    spin((0,0,0),[(-1.56,3.08,'5c6289'),(-1.34,3.64,gold),(-1.23,3.45,'b4efe2'),(-1.03,4.37,'77b6b5'),
        (-.54,6.79,'c3eecc'),(-.21,7.25,'fff5dd'),(.12,7.38,gold),(.24,7.33,cream),(.2,7.1,'ffffeb'),
        (.012,6.31,'b6dec8'),(.008,5.88,'69af99'),(.01,4.8,'a6d9a7'),(.016,2.41,'d7eda5'),(.019,.31,'fceab6')],72,.76)
    for j in range(13):
        a=j*tau/13
        cloud_bank(6.32*cos(a),4.81*sin(a),-.68,.74+.31*sin(5*a),'ffe8e6')
    for s in (-1,1):
        for i in range(8):
            x=s*(5.36+.25*sin(i))
            y=2.43-.69*i
            puff((x,y,.19),.88,rng.choice(['89b984','6ba491','afd58b']),(1,1,.63+.14*sin(i)),8)
            blossom((x,y,.82+.1*sin(i)),.32,cream if i%2 else 'ffbac6')
        for i in range(2):
            pos=(s*(5.09+1.22*i),3.22-1.16*i,0)
            pipe([pos,V(pos)+V((-.21*s,0,.92)),V(pos)+V((0,0,2.47-i*.72))],lambda t:.19-.089*t,'975356')
            for j in [-1,1]:
                pipe([V(pos)+V((-.18*s,0,1.07)),V(pos)+V((j*.61,0,2.49-i*.72))],.084,'975356')
            puff(pos,.69,'97bb88',(1,.93,.7))
            cloud_bank(pos[0],pos[1],2.56-i*.76,.86-.19*i,'ffb7c9')
        for j in range(3):
            petal((s*2.64,3.81,.12),(s*(1+j*.41),-.1,1.73-.55*j),.49,.48,'327c73','acdc76')
    pot=(0,4.14,.09)
    spin(pot,[(0,1.33,gold),(.25,1.51,'347f89'),(.76,2.1,'67b0a2'),(1.69,2.32,'a3e1c8'),(2.27,2.18,'daf1d8'),
        (2.81,1.61,'fff1c9'),(2.92,1.51,gold),(3,1.64,'448d89'),(3.14,1.49,'7ccabb'),(3.46,.56,'defadf'),(3.47,.35,gold)],36,.74)
    puff((0,4.14,3.84),.34,gold)
    for j in range(7):
        a=pi+.42+j*.38
        blossom((2.18*cos(a),4.14+1.59*sin(a),2.18),.29,'ff8c8e')
    pipe([(1.49+1.86*sin(t*pi),4.11,.61+2.33*t) for t in samples(32)],.23,'81c2a3',10)
    pipe([(-1.39-2.61*(1-(1-t)**1.67),4,.91+2.29*t-.19*sin(t*pi)) for t in samples(22)],lambda t:.36+.44*(1-t)**3+.13*t**5,'93d7c6',13)
    spin((-4,4,3.18),[(0,.55,gold),(.13,.56,cream),(.14,.39,'5b877e')],12)
    for i in range(16):
        a=pi+i*pi/15
        gem((6.61*cos(a),5.01*sin(a),.116),.093,cream)
    for j in range(3):
        pipe(arc(0,0,.052,3.1+j*.44,2.49+j*.31,3.43+.19*j,5.99-.19*j,28),.021,cream)
    for s in (-1,1):
        for j in range(3):
            blossom((s*(3.27+.27*j),-2.04+.44*j,.08),.22,'ffabc0')
    batch('Celadon')
    for k in range(2):
        start=len(pts)
        pipe([(-4+.41*sin(7*t+k*.6)+k*.23,4,3.41+1.64*t) for t in samples(24)],lambda t:.078*(1-t)+.012,cream,7)
        pose('Curl',start,lambda x,y,z:(x+.53*sin(4*z)*(z-3.4),y+.25,z+.19))
    batch('Steam')
    for i in range(30):
        a=i*2.4
        gem((6.13*cos(a),4.66*sin(a),.83+rng.random()*2),.089,'ffd5e4',(1.31,1,.61))
    batch('Blossoms')

def archive():
    # Tiered walnut stacks curl round a reading room. Each volume is a single loft.
    spin((0,0,0),[(-2.6,1.4,'362543'),(-1.87,5.48,'753d52'),(-1.56,5.86,gold),(-.56,6.39,'824152'),
        (-.23,6.52,'d18a58'),(-.08,6.57,'ffcc7f'),(0,6.37,'77394b'),(.008,5.19,'b76159'),(.01,4.85,'633452'),
        (.013,4.53,'923765'),(.015,2.81,'ab5273'),(.018,.6,'de796d')],64,.82)
    for r in (1.19,1.34,4.28,4.61):
        pipe(arc(0,0,.042,r,r*.84),.026,gold)
    for s in (-1,1):
        def shelf(a,r,h):return (s*r*cos(a),.82*r*sin(a),h)
        for tier in range(4):
            start=-.72+tier*.36
            z=.94*tier
            for dh in [0,.91]:
                pipe([shelf(start+t*(1.57-start),5.86,z+dh) for t in samples(30)],.146,'83414a',8)
                pipe([shelf(start+t*(1.57-start),5.68,z+dh) for t in samples(30)],.035,gold)
            for j in range(int((1.57-start)/.069)):
                a=start+.037+.069*j
                h=rng.uniform(.51,.74)
                col=rng.choice(['c95758','41999a','e88262','7169a8','e0a148','477996'])
                loft([[vertex(shelf(a+u,5.94+w,z+b),c) for u,w in [(-.03,-.17),(.03,-.17),(.03,.17),(-.03,.17)]]
                      for b,c in [(0,col),(.23,col),(.245,light),(.28,col),(h,col),(h+.03,'edb889')]])
            spin(shelf(start,5.87,z),[(-.08,.19,'6c4051'),(.21,.21,gold),(.3,.15,'9a5b4f'),(.81,.15,'ab6254'),(1,.2,gold)],8)
            puff(shelf(start,5.87,z+1.18),.19,cream)
        for j in range(6):
            a=.22*j
            p=(s*(4.45+.39*cos(j)),3.46-j*.43,3.96-.36*j)
            pipe([p,V(p)+V((0,0,.46))],.024,gold)
            spin(p,[(-.41,.071,gold),(-.26,.22,'ffc066'),(0,.19,light),(.11,.093,gold)],8)
    for i in range(24):
        a=i*tau/24
        gem((6.41*cos(a),5.22*sin(a),-.79),.17,gold,(1,1,1.91))
    for i in range(12):
        a=i*tau/12
        pipe([(r*cos(a+d),.84*r*sin(a+d),.055) for r,d in [(4.22,-.2),(3.72,0),(4.22,.2)]],.027,gold)
    for s in (-1,1):
        for j in range(3):
            spin((s*(4.66-j*.19),-3.28-j*.24,.02),[(0,.21,'ab674e'),(.64-.17*j,.21,cream)],8)
            gem((s*(4.66-j*.19),-3.28-j*.24,.82-.17*j),.106,light,(1,1,1.72))
    batch('Stacks')
    for s in (-1,1):
        for j,c in enumerate(['9e3d52',gold,'ffd993','fff0c0','fffbdf']):
            loft([[vertex((s*2.41*t,3.56+y*(1.09-.24*t),2.61+.51*y+.77*sin(2.38*t)+.14*j*(1+t)),c)
                for y in (-1,1)] for t in samples(19)],False,False)
        for j in range(4):
            pipe([(s*2.41*t,3.56+(.64-j*.22)*(1.09-.24*t),3.2+.51*(.64-j*.22)+.77*sin(2.38*t)+.56*t)
                for t in [.14+.07*i for i in range(11-j%2)]],.019,'b77c57')
    gem((0,3.52,4.67),.34,light,(.71,1,1.41))
    batch('Codex')
    for j in range(22):glint((rng.uniform(-3.6,3.6),2.82,rng.uniform(2.14,4.6)),rng.uniform(.06,.14))
    batch('Letters')

def abyss():
    # A fan of nacre: sculpted radial flutes run uninterrupted into the scalloped lip.
    cushion(6.5,.79,[(.54,-3.21,'422459'),(4.28,-1.76,'364877'),(6.27,-.88,'47488e'),
        (6.7,-.29,'c395d6'),(6.44,-.04,'f1c4eb'),(6.18,.005,'68d5df'),(5.38,.011,'3295b3'),(4,.013,'246696'),
        (2.79,.017,'30528a'),(.46,.019,'488db3')],10,.062)
    rows=[]
    for t in samples(20):
        row=[]
        for u in samples(104):
            a=(u-.5)*2.59
            wave=.5+.5*cos(26*a)
            r=t*(4.39+.24*wave)
            c=['483679','bb78b3','fcbbcd','fff2ca'][min(3,int(t*2+wave*1.5))]
            row.append(vertex((1.08*r*sin(a),3.93+.91*t-.56*sin(pi*t)+.34*t*wave,.17+r*cos(a)),c))
        rows.append(row)
    loft(rows,False,False)
    for j in range(11):
        a=(j-5)*tau/26
        pipe([(5.0*t*sin(a),3.89+.91*t-.56*sin(pi*t)+.34*t,.17+4.63*t*cos(a)) for t in samples(17)],.038,'ffe3bf')
    for s in (-1,1):
        for j in range(10):
            y=2.84-j*.64
            p=(s*(5.52+.42*sin(j)),y,0)
            puff(p,.84,rng.choice(['51448e','4064a1','2b829d']),(1.2,1,.74))
            for k in range(3):
                petal(p,(s*(.29+.42*k),.3*cos(k),.92+rng.random()*1.64),.31,.31,'3562a4','50e1cd')
            for k in range(3):
                v=V(p)+V((s*(.28*k-.4),-.34,.32))
                pipe([v,v+V((.23,-.08,.52)),v+V((.13,-.14,1.24-.22*k))],lambda t:.16-.08*t,'ff8ca7',6)
                puff(v+V((.13,-.14,1.24-.22*k)),.115,cream,n=6)
    for j in range(14):
        a=pi+j*pi/13
        puff((6.21*cos(a),4.81*sin(a),-.07),.32+.16*cos(6*a),'fce5fb')
    for j in range(3):
        pipe(arc(0,0,.05,2.1+j*.54,1.39+j*.48,3.27+.19*j,5.99-.19*j,32),.023,'8be3dd')
    for s in (-1,1):
        for j in range(6):
            puff((s*(.7+.59*j),3.91,.36+.17*sin(j)),.84,'be97d8' if j%2 else '8b7ec9',(1,1,.81),8)
    batch('Nacre')
    spin((0,3.55,2.52),[(1.33*sin(a),1.33*cos(a),c) for a,c in [(-1.56,'463d91'),(-1.2,'937bc5'),(-.51,'c097dc'),(.15,'f8c7dd'),(.65,'fff2ed'),(1.23,'b6fff5'),(1.56,cream)]],28)
    puff((-.49,2.55,3.25),.19,'ffffff')
    puff((-.12,2.46,3.34),.071,'ffffff')
    batch('PearlDream')
    for i in range(36):
        p=(rng.choice([-1,1])*rng.uniform(2.03,6.31),rng.uniform(-2,3),rng.uniform(.73,3.44))
        r=rng.uniform(.044,.19)
        pipe([(p[0]+r*cos(a),p[1],p[2]+r*sin(a)) for a in [t*tau for t in samples(12)]],.017,'b4fffe',4)
        gem(V(p)+V((-.42*r,0,.8*r)),r*.26,'ffffff')
    batch('Bubbles')

def paper():
    # Pinwheel folds: overlapping pages sweep up from a navy lower hull.
    spin((0,0,0),[(-2.18,.31,gold),(-1.69,3.9,'45427b'),(-.21,5.91,'696ab0'),(0,5.7,'a7a8ec'),
         (.006,5.03,'6455a0'),(.009,4.73,'7863b5'),(.012,2.9,'a472c0'),(.018,.38,'be86cc')],32,.88)
    def facet(v,c):
        # Rolled paper edges; the back has its own ink colour.
        loft([[vertex(V(p)+V((0,0,dz)),col) for p in v]
              for dz,col in [(-.057,'6f629d'),(-.02,'fff5df'),(0,c)]])
    for j in range(16):
        a=j*tau/16
        def fold(r,d,z):return (r*cos(a+d),.82*r*sin(a+d),z)
        p,q=fold(4.68,0,.033),fold(4.68,.4,.033)
        r=fold(7.48+.48*sin(3*a),.56,.46+.32*sin(5*a))
        m=fold(6.72,.22,.34)
        b=fold(6.26,.26,-1.04)
        facet([p,q,r],['ffb3ac','a1e8ea','ffdd99','d5b7ff'][j%4])
        facet([p,m,r],['f287a4','71b8d4','efaa75','9388dc'][j%4])
        facet([m,r,b],'6056ab')
        facet([m,p,b],'9363bd')
        pipe([p,r],.022,cream)
        pipe([V(m).lerp(V(q),.07),V(r).lerp(V(q),.07)],.014,'fbebff')
    for r in [1.3,4.31]:
        pipe(arc(0,0,.031,r,r*.82),.019,light)
    for j in range(35):
        a=j*2.4
        r=rng.uniform(1.4,4.12)
        gem((r*cos(a),r*.81*sin(a),.051),.05,light,(1,1,.54))
    for s in [-1,1]:
        for j in range(3):
            p=(s*(4.45+.72*j),2.86-j*1.26,1.62+.31*cos(j*3+s))
            cloud_bank(p[0],p[1],p[2]-.76,.86,'cebcfe')
            glint(V(p)+V((0,-.31,.16)),.48-j*.06,'ffe6a3')
    for i in range(12):
        a=i*tau/12
        tip=V((3.99*cos(a),3.32*sin(a),.054))
        facet([tip,(3.45*cos(a-.097),2.9*sin(a-.097),.055),(3.45*cos(a+.097),2.9*sin(a+.097),.055)],'ffdbaf')
    batch('FoldedSky')
    # A tilted paper planet with stitched rings and a small orbiting moon.
    spin((0,4,2.7),[(h,r,c) for h,r,c in [(-1.94,.21,'80478b'),(-1.56,1.21,'bd569c'),(-.94,1.72,'f07f99'),
        (-.56,1.91,'ffb09a'),(-.12,2,'ffca81'),(.46,1.93,'ffc59a'),(1.14,1.62,'ff9b9f'),(1.7,.96,'ffd990'),(1.97,.17,cream)]],14)
    for w,c in [(2.7,light),(2.89,'ffb8df'),(3.53,cream)]:
        pipe([(w*cos(a),4+.88*w*sin(a),2.7+.38*w*cos(a)-.19*w*sin(a)) for a in [t*tau for t in samples(64)]],.073 if w<3 else .022,c)
    gem((3.53,4,4.04),.33,'91f2ff')
    for i in range(7):
        a=i*.49
        glint((2.6*cos(a),4.1,2.91+2.02*sin(a)),.16+.05*cos(3*a))
    batch('Saturn')
    for s in (-1,1):
        p=V((s*5.49,2.12,3.55+s*.14))
        tip=p+V((-s*1.43,.17,.39))
        for k in (-1,1):
            keel=p+V((0,.11*k,-.06))
            wing=p+V((.23*s,1.05*k,.32+.31*k))
            facet([tip,keel,wing],cream if k<0 else 'b1fffc')
            facet([tip,keel,p+V((0,0,-.51))],'f7a2b1')
            pipe([tip,keel],.019,'c2789b')
            pipe([wing.lerp(keel,.14),tip.lerp(keel,.14)],.016,gold)
        for i in range(6):
            gem(p+V((s*(.41+i*.24),-.079*i*i,.12*sin(i))),.052,cream)
    batch('Planes')
