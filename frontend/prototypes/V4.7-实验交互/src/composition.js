// The same description drives the surface and the masonry on it. A harbour's
// tuple is [x,y,radius of dredged water,building,relative scale].
const plans = {
  valley: {bearing:1.33,ports:[[12,9,5.4,'tide',.65]],
    roads:[[[-32,14],[-21,13],[-14,9],[-6,12],[0,16],[8,16],[17,14],[23,11],[31,3]],
      [[0,29],[-4,20],[0,16]],[[-32,-22],[-22,-18],[-15,-10],[-2,-10],[8,-6],[16,-9],[18,-17]]]},
  cities: {bearing:-1.19,ports:[[-12,9,4.9,'dome',.55],[13,6,5.4,'archive',.63],[0,-11,5.2,'tide',.6]],
    roads:[[[-32,14],[-19,9],[-17,2],[-10,-3],[-4,-6],[7,-5],[13,-1],[20,4],[31,3]],
      [[0,29],[-3,19],[0,10],[-4,2],[-4,-6]],[[7,-5],[11,-15],[18,-17]],[[-32,-22],[-18,-14],[-10,-3]]]},
  isles: {bearing:2.51,ports:[[-12,-8,5.9,'tide',.72],[14,2,4.9,'dome',.58]],
    roads:[[[-32,14],[-22,6],[-20,-2],[-19,-9],[-24,-18],[-32,-22]],[[31,3],[20,2],[20,-9],[18,-17]],
      [[0,29],[-5,21],[-12,16],[-22,12],[-32,14]]]},
  basin: {bearing:0, ports:[[0,0,8,'dome',1]],
    roads:[[[-32,14],[-25,12],[-19,11],[-20,4],[-17,0]],[[0,29],[-3,20],[0,13]],
      [[17,0],[23,-2],[31,3]],[[-17,0],[-21,-7],[-19,-15],[-25,-22],[-33,-22]],[[17,0],[21,-10],[18,-17]]]},
  sound: {bearing:-.48, ports:[[-9,5,6.3,'tide',.77],[9,-7,5.7,'dome',.67]],
    roads:[[[-32,14],[-23,13],[-18,10],[-16,5]],[[-32,-22],[-21,-16],[-17,-8],[-16,5]],
      [[31,3],[22,1],[16,-7],[18,-17]],[[0,29],[-7,20],[-14,16],[-16,5]]]},
  highlands: {bearing:.63,ports:[[-9,-6,6.7,'archive',.84]],
    roads:[[[-32,14],[-21,14],[-17,9],[-17,-5],[-24,-18],[-32,-22]],
      [[31,3],[21,8],[11,5],[12,-9],[18,-17]],[[0,29],[-6,21],[-14,16],[-17,9]]]}
}
export const kinds=['basin','sound','highlands','valley','cities','isles']
export const layoutOf=kind=>plans[kind]??plans.basin
const {max,min,abs,hypot,sin,cos}=Math
export function inland(row,x,y,terrain){
  if(abs(x)>23||abs(y)>21||terrain.kind==='basin')return
  const {phase,kind}=terrain
  const [z,,,,,n,m,f]=row
  const blend=min(1,(23-abs(x))*.25,(21-abs(y))*.25)
  const bed=n*.72+m*.32+f*.16
  const river=x+sin(y*.27+phase)*3.5+sin(y*.49)*1.3
  let bank,relief
  if(kind==='sound'){
    bank=abs(x+.49*y+2.2*sin(y*.25+phase))-6.9-1.7*cos(y*.39+phase)
    relief=2.2+1.4*n+.42*m
  }else if(kind==='valley'){
    const bedLine = y-.28*x-3.1*sin(x*.29+phase)
    bank=abs(bedLine)-1.62-.52*cos(x*.41)
    relief=1.45+min(1,abs(bedLine)*.12)*(2.11+.69*n+1.4*cos(.23*x+.34*y))
  }else if(kind==='cities'){
    bank=min(abs(y-13-2.3*sin(x*.28+phase))-1.32,abs(x-4-.18*y-1.9*sin(y*.32))-.87)
    relief=2.3+1.08*n+.73*m+max(0,5-hypot(x+6,y-1))*.78
  }else if(kind==='isles'){
    bank=max(5-hypot(x+6,y-4),6.2-hypot(x-6,y+6),3-hypot(x-2,y-11),4-hypot(x+15,y-9))
    relief=1.24+n+.25*m
  }else{
    bank=min(abs(river)-1.85-.54*cos(y*.42),hypot(x,y)-2.6)
    const ridge=abs(x-9-2.7*cos(.29*y+phase))
    relief=1.94+max(0,8-ridge)*(.73+n*.32)+.64*n
  }
  for(const [u,v,r] of layoutOf(kind).ports) bank=min(bank,hypot(x-u,y-v)-r)
  const h=min((bank+bed)*.88,relief+.56*bed)
  row[0]=z+(h-z)*blend*blend*(3-2*blend)
}
