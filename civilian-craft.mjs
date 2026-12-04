// Surface survey launch, autonomous water sampler and compact aerial survey camera.
// Model coordinates are forward, port, up. Dimensions are applied by ships3d.js.
const TAU=2*Math.PI;
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const len=Math.hypot(...a)||1;return a.map(v=>v/len);};
const sPow=(x,e)=>Math.sign(x)*Math.abs(x)**e;

// A sequence of elliptical deck outlines, each with its own camber and taper.
function deckShell(m,rows,sides=46){
  const rings=rows.map(row=>{
    const [cx,cz,rx,ry,power,taper,rise]=row;
    return Array.from({length:sides},(_,i)=>{
      const a=i*TAU/sides,co=Math.cos(a),sn=Math.sin(a);
      return [cx+rx*sPow(co,power),ry*sPow(sn,power)*(1-taper*co),cz+rise*co];
    });
  });
  const normals=rings.map((ring,k)=>ring.map((p,i)=>{
    if(k===rings.length-1)return [0,0,1];
    const next=rings[k+1][i],prev=rings[Math.max(0,k-1)][i];
    return unit(cross(sub(ring[(i+1)%sides],ring[(i+sides-1)%sides]),sub(next,prev)));
  }));
  for(let k=0;k<rows.length-1;k++){
    const lo=rings[k],hi=rings[k+1];
    for(let i=0;i<sides;i++){
      const j=(i+1)%sides; m.add([lo[i],lo[j],hi[j],hi[i]],rows[k+1][7],[normals[k][i],normals[k][j],normals[k+1][j],normals[k+1][i]]);
    }
  }
  m.add(rings[0].slice().reverse(),rows[0][7]);m.add(rings.at(-1),rows.at(-1)[7]);
  return rings;
}
function pad(m,x,y,z,rx,ry,h,mat,segments=26){
  const ring=(rx,ry,z)=>Array.from({length:segments},(_,i)=>{
    const a=TAU*i/segments;return [x+rx*sPow(Math.cos(a),.63),y+ry*sPow(Math.sin(a),.63),z];
  });
  const lo=ring(rx*.97,ry*.97,z),mid=ring(rx,ry,z+h*.35),top=ring(rx*.94,ry*.92,z+h);
  for(let i=0;i<segments;i++){const j=(i+1)%segments;m.add([lo[i],lo[j],mid[j],mid[i]],mat);m.add([mid[i],mid[j],top[j],top[i]],mat);}
  m.add(top,mat);
}
function profileX(m,rows,n=30){
  const rings=rows.map(([x,ry,rz,z])=>Array.from({length:n},(_,i)=>{const t=TAU*i/n;return [x,ry*Math.cos(t),z+rz*Math.sin(t)];}));
  for(let j=0;j<rings.length-1;j++){
    const a=rings[j],b=rings[j+1],nn=[];
    for(let i=0;i<n;i++){const ta=sub(a[(i+1)%n],a[(i+n-1)%n]),tb=sub(b[i],a[i]);nn.push(unit(cross(ta,tb)));}
    for(let i=0;i<n;i++){const k=(i+1)%n;m.add([a[i],a[k],b[k],b[i]],rows[j+1][4],[nn[i],nn[k],nn[k],nn[i]]);}
  }
  m.add(rings[0].slice().reverse(),rows[0][4]);m.add(rings.at(-1),rows.at(-1)[4]);
}
function strut(m,pts,thickness,mat){
  const low=pts.map(([x,y,z])=>[x,y,z-thickness*.5]),hi=pts.map(([x,y,z])=>[x,y,z+thickness*.5]);
  for(let i=0;i<pts.length;i++){const j=(i+1)%pts.length;m.add([low[i],low[j],hi[j],hi[i]],mat);}
  m.add(hi,mat);m.add(low.reverse(),mat);
}
function lens(m,x,y,z,dir,r){
  const make=(k)=>[x+dir[0]*k,y+dir[1]*k,z+dir[2]*k];
  m.cylinder(make(-r*.32),make(.01*r),r*1.18,r*1.1,'seal',14);
  m.cylinder(make(0),make(r*.06),r*.85,r*.73,'lens',16);
}
export function buildSurveyDeck(m){
  // A closed composite instrument fairing: the payload bay and ceramic aerial
  // sit flush to its cambered deck; there is no wheelhouse or window band.
  const shell=deckShell(m,[
    [-.40,.95,5.34,1.53,.76,.19,.15,'wall'],[-.35,1.06,5.29,1.55,.76,.18,.15,'wall'],
    [-.23,1.20,5.08,1.52,.74,.18,.15,'wall'],[-.19,1.31,4.73,1.45,.74,.17,.14,'hull'],
    [-.29,1.43,4.37,1.41,.75,.14,.13,'wall'],[-.39,1.57,3.94,1.33,.76,.11,.105,'wall'],
    [-.52,1.72,3.54,1.235,.75,.09,.080,'roof'],[-.70,1.87,3.03,1.097,.75,.085,.053,'roof'],
    [-.80,1.965,2.66,.941,.76,.08,.028,'roof'],[-.91,2.006,2.31,.774,.78,.075,.012,'roof'],
    [-.99,2.022,1.84,.543,.79,.07,0,'roof'],[-1.01,2.026,1.45,.322,.79,.07,0,'roof']
  ],68);
  // Tooling seams follow the actual loft surface. A pair of open drainage
  // grooves leads aft, with recessed fin slots in the two rear shoulders.
  function skin(ring,u,side,lift){
    const k=Math.floor(ring),t=ring-k;
    const a=(side*u+68)%68,i=Math.floor(a),j=(i+1)%68,f=a-i;
    const p=shell[k][i].map((v,n)=>v+(shell[k][j][n]-v)*f);
    const q=shell[k+1][i].map((v,n)=>v+(shell[k+1][j][n]-v)*f);
    return [p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t+side*lift,p[2]+(q[2]-p[2])*t+lift];
  }
  for(const side of [-1,1]){
    for(let i=6;i<31;i++){
      const r=u=>4.48+.48*Math.cos((u-6)*Math.PI/25);
      const thick=u=>.10*Math.sin((u-6)*Math.PI/25);
      m.add([skin(r(i),i,side,.006),skin(r(i+1),i+1,side,.006),skin(r(i+1)+thick(i+1),i+1,side,.006),skin(r(i)+thick(i),i,side,.006)],'joint');
    }
    for(let j=0;j<6;j++){
      const u=23.5+j*.59;
      m.add([skin(5.78,u,side,.009),skin(5.78,u+.14,side,.009),skin(6.46,u+.55,side,.009),skin(6.46,u+.42,side,.009)],'joint');
    }
  }
  // Two gasketed, paint-matched service hatches and an RF-transparent ceramic radome.
  pad(m,-.78,0,2.022,1.14,.375,.014,'joint',38);
  pad(m,-.78,0,2.037,1.111,.353,.018,'roof',38);
  for(const x of [-1.61,.025])for(const y of [-.235,.235])m.cylinder([x,y,2.055],[x,y,2.060],.016,.016,'metal',8);
  deckShell(m,[[-1.44,2.055,.38,.184,.83,0,0,'wall'],[-1.43,2.10,.37,.17,.84,0,0,'cream'],
    [-1.43,2.175,.31,.145,.88,0,.013,'roof'],[-1.44,2.21,.19,.09,.92,0,.01,'roof']],30);
  for(const side of [-1,1]){
    const y=side;
    // Engraved shadow line and satin shoulder. The hull itself remains uninterrupted white.
    strut(m,[[-4.83,y*1.36,1.077],[-3.83,y*1.52,1.22],[-2.17,y*1.48,1.28],[-3.66,y*1.41,1.18]],.022,'cream');
    m.cylinder([-.76,y*1.301,1.56],[-.76,y*1.314,1.56],.029,.029,side>0?'red':'green',10);
    for(const x of [-4.91,3.61]){
      const dy=(x>0?.83:1.22)*y,h=x>0?1.255:1.054;
      m.cylinder([x-.09,dy,h],[x-.09,dy,h+.075],.029,.029,'metal',7);
      m.cylinder([x+.09,dy,h],[x+.09,dy,h+.075],.029,.029,'metal',7);
      m.cylinder([x-.16,dy,h+.076],[x+.16,dy,h+.076],.032,.032,'bright',9);
    }
    // Recessed, parallel drainage slots on the quarter deck.
    for(let i=0;i<5;i++){
      const x=-5.55+i*.125,yy=y*1.03,z=1.041+i*.015;
      m.cylinder([x,yy-.061,z],[x+.080,yy+.061,z+.013],.016,.016,'joint',6);
    }
  }
  pad(m,-5.31,0,1.032,.45,.57,.025,'joint');
  pad(m,-5.31,0,1.058,.431,.548,.022,'antiSlip');
  for(const y of [-.29,0,.29])m.cylinder([-5.44,y,1.081],[-5.18,y,1.081],.011,.011,'cream',6);
  pad(m,4.46,0,1.355,.35,.245,.019,'joint');
  pad(m,4.46,0,1.375,.336,.23,.024,'roof');
  // Shrouded transom fittings and twin survey-boat propellers are below the waterline.
  for(const side of [-1,1]){
    const y=side*.86;
    m.cylinder([-4.48,y,-.22],[-5.50,y,-.55],.050,.046,'metal',10);
    m.cylinder([-5.14,y,-.44],[-5.00,y+side*.15,-.10],.039,.057,'hullBlue',8);
    smallPropeller(m,-5.47,y,-.54,.265);
    m.add([[-5.7,y,-.17],[-5.98,y,-.18],[-5.93,y,-.76],[-5.61,y,-.71]],'keel');
  }
}
function smallPropeller(m,x,y,z,r){
  m.cylinder([x-r*.3,y,z],[x+r*.45,y,z],r*.22,r*.31,'bronze',12);
  for(let i=0;i<4;i++){const a=i*Math.PI*.5+.16;
    const v=(t,d)=>[x+r*(.07+t*.15),y+r*(t*Math.cos(a+t*.55)-d*Math.sin(a+t*.55)),z+r*(t*Math.sin(a+t*.55)+d*Math.cos(a+t*.55))];
    m.add([v(.12,-.11),v(.58,-.24),v(.99,-.12),v(.96,.05),v(.7,.19),v(.27,.12)],'bronze');
  }
}

// The port and starboard floats keep the instrument well clear of propeller wash.
export function buildMicroSampler(m){
  const pontoon=[
    [-1.99,.068,.103,-.032,'antiSlip'],[-1.91,.197,.177,-.023,'cream'],[-1.55,.241,.231,-.026,'hull'],
    [-.95,.247,.246,-.029,'wall'],[-.26,.253,.252,-.024,'wall'],[.53,.242,.251,-.017,'wall'],
    [1.02,.224,.243,.006,'wall'],[1.43,.167,.210,.050,'wall'],[1.77,.103,.147,.105,'roof'],
    [1.97,.045,.083,.148,'roof'],[2.06,.008,.022,.174,'roof']
  ];
  for(const side of [-1,1]){
    const dy=side*.664;
    profileX({add:(ps,mat,ns)=>m.add(ps.map(([x,y,z])=>[x,y+dy,z]),mat,ns)},pontoon,34);
    m.cylinder([-1.44,dy,-.108],[-1.82,dy,-.267],.043,.054,'metal',12);
    smallPropeller(m,-1.83,dy,-.267,.13);
    // Underwater skeg, protective lower rails and a near-white rub strip.
    m.add([[-.94,dy,-.175],[-1.65,dy,-.154],[-1.75,dy,-.394],[-1.2,dy,-.369]],'boot');
    for(const [x1,x2] of [[-1.63,-.60],[-.48,.57]])m.cylinder([x1,dy+side*.239,.078],[x2,dy+side*.247,.082],.018,.018,'joint',8);
    for(const x of [-1.38,1.12]){
      const z=x>0?.231:.202;
      m.cylinder([x-.052,dy,z],[x-.052,dy,z+.061],.022,.02,'metal',8);
      m.cylinder([x+.052,dy,z],[x+.052,dy,z+.061],.022,.02,'metal',8);
      m.cylinder([x-.091,dy,z+.06],[x+.091,dy,z+.06],.022,.022,'metal',8);
    }
    m.cylinder([-.56,side*.646,.35],[-.56,side*.668,.35],.026,.026,side>0?'red':'green',12);
  }
  for(const x of [-1.08,.87]){
    m.box([x,0,.156],[.237,1.40,.114],'cream');
    m.box([x,0,.198],[.235,1.37,.063],'roof');
  }
  deckShell(m,[[-.14,.211,1.33,.643,.69,.049,.017,'cream'],[-.15,.279,1.36,.659,.68,.05,.024,'wall'],
    [-.15,.358,1.30,.627,.72,.064,.026,'wall'],[-.16,.417,1.19,.546,.72,.079,.017,'roof'],
    [-.16,.445,.99,.432,.76,.08,.010,'roof']],42);
  pad(m,-.29,0,.454,.59,.286,.014,'joint',34);
  pad(m,-.29,0,.467,.57,.27,.019,'roof',34);
  // Small sampling port and a pale GNSS patch distinguish the open catamaran.
  for(const [x,z,r,mat] of [[.61,.447,.155,'metal'],[.61,.466,.134,'roof'],[-.63,.49,.103,'cream'],[-.63,.510,.088,'roof']])
    m.cylinder([x,0,z],[x,0,z+.019],r,r*.89,mat,20);
  for(const y of [-.32,.32])for(let j=0;j<3;j++)m.cylinder([-.98+j*.073,y-.032,.42],[-.95+j*.073,y+.036,.424],.009,.009,'joint',6);
  m.cylinder([-.5,0,-.015],[-.5,0,-.215],.044,.050,'metal',10);
}

// Oceanographic work vessel: the raised bridge faces forward and an open working
// deck leads aft to the overboarding gantry and conductivity/temperature sampler.
export function buildResearchDeck(m){
  const plate=(x1,x2,w,z,bevel,mat)=>{
    const lo=[[x1+bevel,-w,z],[x2-bevel,-w,z],[x2,-w+bevel,z],[x2,w-bevel,z],[x2-bevel,w,z],[x1+bevel,w,z],[x1,w-bevel,z],[x1,-w+bevel,z]];
    const hi=lo.map(([x,y,z])=>[x,y,z+.035]);
    m.add(hi,mat);lo.forEach((a,i)=>m.add([a,lo[(i+1)%8],hi[(i+1)%8],hi[i]],'cream'));
  };
  function house(x1,x2,w,z,h,bevel,material){
    const plan=[[x1+bevel,-w],[x2-bevel,-w],[x2,-w+bevel],[x2,w-bevel],[x2-bevel,w],[x1+bevel,w],[x1,w-bevel],[x1,-w+bevel]];
    const lo=plan.map(([x,y])=>[x,y,z]),hi=plan.map(([x,y])=>[x-.025,y*.987,z+h]);
    for(let i=0;i<8;i++)m.add([lo[i],lo[(i+1)%8],hi[(i+1)%8],hi[i]],material);
    m.add(hi,material);
  }
  const pole=(a,b,r,mat='bright')=>m.cylinder(a,b,r,r,mat,8);
  const ringAt=(x,y,z,r,mat)=>{
    for(let i=0;i<20;i++){const a=i*TAU/20,b=(i+1)*TAU/20;pole([x+r*Math.cos(a),y+r*Math.sin(a),z],[x+r*Math.cos(b),y+r*Math.sin(b),z],.009,mat);}
  };
  plate(-5.7,-.48,.866,.616,.12,'weatherDeck');
  for(const side of [-1,1]){
    const p=[[-5.74,.75,.64],[-4.9,.985,.64],[-2,.995,.64],[2.78,.99,.64],[4.25,.86,.68],[5.05,.66,.74],[5.54,.44,.77],[5.87,.08,.81]];
    for(const dz of [.114,.215])for(let j=1;j<p.length;j++)pole([p[j-1][0],p[j-1][1]*side,p[j-1][2]+dz],[p[j][0],p[j][1]*side,p[j][2]+dz],.009);
    for(let j=1;j<p.length;j++){
      const a=p[j-1],b=p[j],count=Math.ceil((b[0]-a[0])/.37);
      for(let k=0;k<count;k++){const t=k/count,x=a[0]*(1-t)+b[0]*t,y=side*(a[1]*(1-t)+b[1]*t),z=a[2]*(1-t)+b[2]*t;pole([x,y,z],[x,y,z+.215],.011,'metal');}
    }
  }
  // A stepped deckhouse with visible exterior walkways and raked bridge wings.
  house(-.88,3.68,.795,.61,.44,.22,'wall');plate(-1.03,3.72,.873,1.05,.19,'roof');
  house(-.49,3.37,.703,1.081,.348,.22,'wall');plate(-.58,3.47,.807,1.429,.19,'roof');
  house(.35,3.10,.755,1.46,.25,.24,'wall');house(.51,3.06,.783,1.59,.166,.21,'glass');
  plate(.32,3.17,.867,1.756,.23,'roof');
  for(const side of [-1,1]){
    for(let i=0;i<10;i++){
      const x=-.57+i*.391;
      m.box([x,side*.797,.915],[.216,.017,.114],'seal');
      if(i<9)m.box([-.23+i*.366,side*.706,1.286],[.203,.019,.123],'glass');
    }
    for(let i=0;i<9;i++)m.box([.65+i*.255,side*.78,1.669],[.024,.022,.157],'wall');
    for(const x of [-.63,-.26,3.13])m.cylinder([x,side*.872,1.086],[x,side*.872,1.226],.008,.008,'metal',6);
    m.cylinder([-.71,side*.872,1.226],[3.18,side*.872,1.226],.008,.008,'metal',6);
    // Exhaust stacks, satellite housings and light service davits.
    if(side===-1)house(-.63,-.18,.33,1.46,.239,.065,'cream');
    const y=side*.267;
    m.cylinder([-.63,y,1.63],[-.72,y,1.98],.082,.093,'navy',13);
    m.cylinder([-.715,y,1.959],[-.745,y,2.039],.092,.084,'rubber',13);
  }
  for(let j=-2;j<=2;j++)m.box([3.050,j*.244,1.673],[.025,.025,.161],'wall');
  m.cylinder([1.65,0,1.789],[1.61,0,2.30],.034,.019,'metal',12);
  pole([1.6,-.26,2.13],[1.61,.26,2.13],.022);
  m.box([1.60,0,2.301],[.075,.444,.038],'roof');
  for(const side of [-1,1]){
    const y=side*.48;
    m.cylinder([.90,y,1.784],[.90,y,1.86],.063,.066,'metal',12);
    for(let k=0;k<5;k++){const a=k*Math.PI/10,b=(k+1)*Math.PI/10;
      m.cylinder([.90,y,1.86+.106*Math.sin(a)],[.90,y,1.86+.106*Math.sin(b)],.108*Math.cos(a),Math.max(.004,.108*Math.cos(b)),'roof',16);}
  }
  for(const x of [-2.02,-1.22]){
    house(x-.34,x+.34,.61,.656,.39,.038,'cream');
    for(const y of [-.28,0,.28])m.box([x,y,1.057],[.54,.015,.011],'metal');
    m.box([x-.344,0,.88],[.008,.515,.258],'hull');
  }
  // Twin gantry legs include their hydraulic rams and sheave blocks.
  for(const side of [-1,1]){
    const y=side*.72;
    m.box([-4.42,y,.706],[.32,.21,.125],'deck');
    pole([-4.45,y,.747],[-5.35,y,1.646],.051,'ochre');
    pole([-4.76,y,.755],[-5.37,y,1.646],.034,'ochre');
    pole([-4.03,y,.725],[-4.77,y,1.09],.037,'metal');
    pole([-4.75,y,1.08],[-5.01,y,1.32],.019,'bright');
    m.cylinder([-5.37,y-.055,1.64],[-5.37,y+.055,1.64],.078,.078,'ochre',14);
  }
  pole([-5.36,-.735,1.65],[-5.36,.735,1.65],.062,'ochre');
  m.cylinder([-5.31,-.10,1.58],[-5.31,.10,1.58],.07,.07,'rubber',12);
  // CTD rosette in a stainless cage and a deck winch.
  for(let j=0;j<8;j++){
    const a=j*TAU/8,x=-3.22+.13*Math.cos(a),y=-.32+.13*Math.sin(a);
    m.cylinder([x,y,.71],[x,y,1.02],.032,.032,'oceanTools',10);
    pole([-3.22+.184*Math.cos(a),-.32+.184*Math.sin(a),.69],[-3.22+.184*Math.cos(a),-.32+.184*Math.sin(a),1.07],.008,'metal');
  }
  for(const z of [.69,1.07])ringAt(-3.22,-.32,z,.184,'bright');
  m.cylinder([-3.94,.23,.806],[-3.94,.52,.806],.108,.108,'rope',15);
  for(const y of [.209,.536])m.cylinder([-3.94,y,.805],[-3.94,y+.03,.805],.15,.15,'navy',16);
  for(const y of [-.40,.40]){m.cylinder([4.57,y,.704],[4.57,y,.857],.105,.105,'metal',14);m.cylinder([4.57,y,.837],[4.57,y,.887],.133,.133,'dark',14);}
  pole([5.27,0,.74],[5.28,0,1.37],.016,'bright');
  smallPropeller(m,-5.9,0,-.31,.172);
}

export function buildAUV(m){
  // Pressure hull, removable buoyancy modules, forward acoustic window and aft tailcone.
  profileX(m,[[-1.52,.055,.052,0,'seal'],[-1.47,.09,.085,0,'keel'],[-1.28,.13,.121,0,'navy'],
    [-1.12,.17,.153,0,'navy'],[-.98,.201,.184,.001,'orange'],[-.82,.218,.202,.002,'accent'],
    [-.76,.221,.205,.002,'seal'],[-.71,.221,.206,.002,'whiteStripe'],[-.65,.225,.207,.002,'seal'],
    [.43,.228,.208,.002,'auvShell'],[.47,.228,.208,.002,'seal'],[.52,.228,.208,.002,'whiteStripe'],
    [.57,.227,.208,.002,'seal'],[.91,.221,.203,.003,'auvShell'],[1.11,.199,.187,.004,'accent'],
    [1.25,.169,.165,.003,'seal'],[1.39,.135,.132,.003,'lens'],[1.49,.076,.076,.003,'lens'],[1.52,.013,.013,.003,'lens']],36);
  // A bent recovery handle and water-sampling ports distinguish the scientific platform.
  for(const y of [-.077,.077]){m.cylinder([-.13,y,.195],[-.10,y,.239],.012,.012,'metal',9);m.cylinder([.13,y,.195],[.10,y,.239],.012,.012,'metal',9);m.cylinder([-.10,y,.239],[.10,y,.239],.013,.013,'bright',9);}
  for(const side of [-1,1]){
    const y=side;
    m.add([[-.55,y*.223,-.056],[.68,y*.222,-.052],[.78,y*.221,.002],[-.60,y*.225,.010]],'navy');
    for(const x of [-.43,-.26,-.09])m.cylinder([x,y*.22,.042],[x,y*.231,.042],.024,.018,'seal',10);
    lens(m,.827,y*.19,-.067,[0,y,-.16],.039);
    strut(m,[[-1.31,y*.086,.01],[-.93,y*.16,.01],[-1.19,y*.26,.01],[-1.39,y*.24,.01]],.018,'keel');
  }
  m.add([[-1.36,.0,.08],[-.93,0,.16],[-1.16,0,.245],[-1.40,0,.226]],'navy');
  m.add([[-1.37,.0,-.08],[-1.0,.0,-.15],[-1.21,.0,-.231],[-1.42,0,-.208]],'keel');
  pad(m,.04,0,-.211,.30,.083,.025,'lens');
  smallPropeller(m,-1.52,0,0,.11);
  for(let j=0;j<26;j++){
    const a=j*TAU/26,b=(j+1)*TAU/26;
    m.add([[-1.61,.14*Math.cos(a),.14*Math.sin(a)],[-1.61,.14*Math.cos(b),.14*Math.sin(b)],[-1.43,.153*Math.cos(b),.153*Math.sin(b)],[-1.43,.153*Math.cos(a),.153*Math.sin(a)]],'navy');
  }
  m.cylinder([.26,0,.208],[.26,0,.225],.039,.035,'navaid',12);
}
export const ROTOR_MOUNTS=[[-.343,-.449],[-.343,.449],[.342,-.449],[.342,.449]];
export function buildUAV(m){
  // Sculpted composite fuselage with an integrated camera gimbal and replaceable battery.
  deckShell(m,[[0,-.070,.225,.125,.74,.06,.015,'keel'],[.009,-.032,.250,.143,.70,.085,.009,'navy'],
    [.028,.048,.262,.146,.75,.068,-.015,'wall'],[.015,.093,.248,.139,.71,.075,-.023,'wall'],
    [-.014,.128,.188,.109,.72,.06,-.021,'roof']],30);
  pad(m,-.05,0,.118,.134,.069,.023,'seal',18);
  pad(m,-.07,0,.140,.106,.050,.015,'accent',18);
  for(let i=0;i<4;i++)m.box([-.129+i*.039,.093,.114],[.019,.019,.009],'dark');
  m.cylinder([.18,0,-.045],[.18,0,-.108],.041,.045,'dark',14);
  profileX(m,[[.101,.040,.042,-.113,'dark'],[.129,.065,.060,-.114,'metal'],[.221,.061,.060,-.114,'dark'],[.237,.040,.040,-.114,'seal']],18);
  lens(m,.234,0,-.115,[1,0,0],.034);
  for(const [x,y] of ROTOR_MOUNTS){
    const sx=Math.sign(x),sy=Math.sign(y);
    const shoulder=[sx*.139,sy*.102,.018],hinge=[sx*.187,sy*.204,.021],end=[x,y,.077];
    m.cylinder(shoulder,hinge,.045,.038,'wall',14);
    m.cylinder([hinge[0]-.013,hinge[1],hinge[2]],end,.032,.024,'keel',12);
    m.cylinder([sx*.163,sy*.169,.014],[sx*.176,sy*.187,.018],.047,.042,'rubber',12);
    m.cylinder([x,y,.045],[x,y,.079],.046,.050,'dark',16);
    m.cylinder([x,y,.078],[x,y,.096],.051,.048,'accent',16);
    m.cylinder([x,y,.094],[x,y,.123],.048,.035,'keel',16);
    m.cylinder([x,y,.123],[x,y,.139],.026,.016,'metal',14);
    m.cylinder([sx*.141,sy*.107,-.025],[sx*.18,sy*.167,-.165],.019,.014,'rubber',10);
  }
  for(const side of [-1,1])m.cylinder([-.21,side*.168,-.165],[.214,side*.168,-.165],.014,.013,'rubber',10);
}
export function buildRotor(m,angle=0){
  for(let k=0;k<2;k++){
    const a=angle+Math.PI*k;
    const p=(x,y,z)=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a),z];
    m.add([p(.014,-.011,0),p(.090,-.019,.003),p(.185,-.010,.002),p(.199,.001,0),p(.160,.014,-.003),p(.048,.012,0)],'rubber');
    m.add([p(.158,-.012,.0025),p(.177,-.011,.0025),p(.183,.012,.0008),p(.162,.014,.0008)],'propTip');
  }
}
