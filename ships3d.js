// Civilian hulls and marine equipment. Source meshes use bow +X, port +Y, and Z up.
// A vessel group uses Three's Y-up world, with north along -Z.
import * as THREE from './vendor/three.module.js';
import {buildContainerCarrier,carrierDimensions,carrierPaint} from './container-carrier.mjs';
import {buildVessel} from './vessel-mesh.mjs';
import {buildSurveyDeck,buildMicroSampler,buildResearchDeck,buildAUV,buildUAV,buildRotor,ROTOR_MOUNTS} from './civilian-craft.mjs';

const TAU = Math.PI*2;
const SURVEY_STATIONS=[
  [-6,1.34,.02],[-5.75,1.54,.005],[-4.2,1.68,0],[-1,1.72,0],[1.4,1.66,.02],
  [3.05,1.48,.09],[4.55,1.07,.22],[5.5,.48,.36],[6,.013,.48],
];
const CARGO_STATIONS=[
  [-6,.64,0],[-5.75,.90,0],[-4.8,1.05,0],[-2,1.08,0],[2.85,1.08,0],
  [4.7,.85,.03],[5.6,.45,.1],[6,.011,.17],
];
const paint = {
  bottom:'#773b30', keel:'#263f48', boot:'#182f40', hull:'#e2e5dc', hullBlue:'#173e54',
  cream:'#ecebdc',wall:'#e5e8df',metal:'#a5b4b8',bright:'#d4e2df',roof:'#e9ece5',accent:'#e69b42',
  accentDark:'#b8702e',deck:'#788789',tread:'#46585d',rubber:'#202e33',seal:'#172d35',glass:'#416b79',
  sheen:'#56818b',mast:'#8a9c9e',dark:'#495e64',lamp:'#e9e8c7',red:'#d25445',green:'#469c75',
  cargoRed:'#9f5d46',cargoBlue:'#4c6e81',cargoGreen:'#6c8581',cargoSand:'#ada18a',orange:'#ed8e35',
  navy:'#30526a',hold:'#819094', antiSlip:'#66787a',whiteStripe:'#e8ebe2', goldStripe:'#e5a441',
  pv:'#2e4b58',solarLine:'#729095',auvShell:'#e6a647',propTip:'#a4b0b1',bronze:'#9e8352', rope:'#bbaf87', livery:'#fff', lens:'#445e6a', navaid:'#bcd4d4', rust:'#73544a', joint:'#afb9b7', weatherDeck:'#859692', oceanTools:'#688d88', ochre:'#ce9b5a',
};
const surveyFinish={
  bottom:'#a9b5b5',keel:'#99aaaa',boot:'#b2bebd',whiteStripe:'#e5eae6',
  hullBlue:'#e9ede9',goldStripe:'#dde3df',hull:'#f1f2ed',wall:'#ecefea',cream:'#e5eae6',
  deck:'#e1e8e3',roof:'#f1f3ef',accent:'#d3dbd7',accentDark:'#c1cbc7',
  metal:'#b8c4c0',bright:'#e4eae5',seal:'#bdc6c2',rubber:'#c4ccc8',joint:'#aebbb7',
  antiSlip:'#d5ddd7',tread:'#bfcac3',lens:'#d4dfd8',
};
const finishFor = name => ({
  carrierPane:'glass',carrierFrame:'metal',carrierLip:'metal',
  metal:'metal', bronze:'metal', bright:'metal', mast:'metal',glass:'glass',sheen:'glass',lens:'glass',navaid:'glass',
  seal:'rubber',rubber:'rubber',boot:'rubber',tread:'rubber',antiSlip:'rubber',propTip:'rubber',
  cargoRed:'freight',cargoBlue:'freight',cargoGreen:'freight',cargoSand:'freight',
})[name] || (name.startsWith('box')?'freight':'paint');

const modelCache = new Map();
const toThree = p => [-p[1], p[2], -p[0]];
const cross=(u,v)=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
const unit=v=>{const n=Math.hypot(...v)||1;return v.map(x=>x/n);};
const subtract=(u,v)=>u.map((x,i)=>x-v[i]);
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));

// Cubic Hermite sections with a raked stem, hard chines and radiused gunwale.
function section(stations,x,col){
  let k=0;while(k<stations.length-2&&x>stations[k+1][0])k++;
  const a=stations[k],b=stations[k+1],p=stations[Math.max(0,k-1)],q=stations[Math.min(stations.length-1,k+2)];
  const dx=b[0]-a[0],t=clamp((x-a[0])/dx,0,1),t2=t*t,t3=t2*t;
  const ma=(b[col]-p[col])/(b[0]-p[0]),mb=(q[col]-a[col])/(q[0]-a[0]);
  return (2*t3-3*t2+1)*a[col]+(t3-2*t2+t)*ma*dx+(-2*t3+3*t2)*b[col]+(t3-t2)*mb*dx;
}
function loft(mesh,cargo){
  const s=cargo?CARGO_STATIONS:SURVEY_STATIONS;
  const levels=cargo?[
    [-.49,.13,.34,'keel'],[-.41,.57,.29,'bottom'],[-.24,.87,.21,'bottom'],[-.115,.95,.17,'bottom'],
    [-.018,.98,.095,'rust'],[.045,.985,.06,'boot'],[.425,.999,0,'hullBlue'],
    [.463,1,0,'whiteStripe'],[.491,1.002,0,'goldStripe'],[.558,1.004,0,'hullBlue'],[.60,.985,0,'metal'],
  ]:[
    [-.83,.04,.96,'keel'],[-.73,.35,.80,'bottom'],[-.53,.66,.62,'bottom'],[-.28,.86,.41,'bottom'],
    [-.12,.945,.26,'keel'],[-.014,.962,.205,'boot'],[.055,.968,.165,'whiteStripe'],
    [.48,1.003,.07,'hullBlue'],[.505,1.008,.064,'goldStripe'],[.667,1.015,.04,'hull'],
    [.704,1.019,.035,'wall'],[.74,1.027,.03,'bright'],[.785,1.024,.020,'rubber'],
    [.805,1.022,.018,'metal'],[.835,1.005,.014,'hull'],[.973,.960,0,'wall'],
  ];
  const pts=Array.from({length:57},(_,i)=>-6+i*12/56);
  const point=(x,level,side)=>{
    const [z,wide,rake]=level,ref=(x+6)/12;
    return [x-rake*Math.pow(ref,4)+.09*rake*Math.pow(1-ref,8),side*section(s,x,1)*wide,z+section(s,x,2)];
  };
  for(let j=0;j<levels.length-1;j++){
    for(const side of [-1,1]){
      const p=(x,t)=>point(x,levels[j+t],side);
      const normal=(i,t)=>{
        const along=subtract(p(pts[Math.min(pts.length-1,i+1)],t),p(pts[Math.max(0,i-1)],t));
        const upward=subtract(p(pts[i],1),p(pts[i],0));const n=unit(cross(along,upward));
        return side>0?n.map(a=>-a):n;
      };
      for(let i=0;i<pts.length-1;i++){
        const pos=[p(pts[i],0),p(pts[i+1],0),p(pts[i+1],1),p(pts[i],1)];
        const ns=[normal(i,0),normal(i+1,0),normal(i+1,1),normal(i,1)];
        if(side>0){pos.reverse();ns.reverse();}
        mesh.add(pos,levels[j+1][3],ns);
      }
    }
    for(const x of [-6,6]){
      const lo=levels[j],hi=levels[j+1];const pts=[point(x,lo,-1),point(x,lo,1),point(x,hi,1),point(x,hi,-1)];
      if(x<0)pts.reverse();
      mesh.add(pts,levels[j+1][3]);
    }
  }
  const upper=levels.at(-1);
  for(let i=0;i<pts.length-1;i++){
    const a=pts[i],b=pts[i+1];
    mesh.add([point(a,upper,-1),point(b,upper,-1),point(b,upper,1),point(a,upper,1)],'deck');
  }
}
function materials(surveyLaunch=false) {
  const standard=(roughness,metalness)=>new THREE.MeshStandardMaterial({vertexColors:true,roughness,metalness,side:THREE.DoubleSide});
  const group={
    paint:standard(surveyLaunch?.36:.49,surveyLaunch?.13:.09),metal:standard(.32,.60),glass:standard(.19,.19),
    rubber:standard(.84,.015),freight:standard(.79,.08),
  };
  // Glazing reflects sky and sea in untextured or headless environments as well.
  group.glass.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 eye=normalize(vViewPosition);
      vec3 railSky=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
      float horizon=smoothstep(-0.10,0.25,railSky.y);
      float grazing=pow(1.0-max(dot(eye,normal),0.0),2.3);
      vec3 reflected=mix(vec3(.030,.104,.135),vec3(.30,.46,.55),horizon);
      outgoingLight=mix(outgoingLight,reflected,0.24+0.43*grazing);
      #include <opaque_fragment>`);
  };
  group.glass.customProgramCacheKey=()=> 'marine-tinted-glazing-v1';
  return group;
}
// A common draw call per surface finish prevents individual rails, fasteners and
// corrugations from becoming thousands of separate Three.js objects.
function geometryBuilder(colors){
  const finishGroups=new Map();
  const values=new Map(Object.entries(colors).map(([k,v])=>[k,new THREE.Color(v)]));
  function add(points,material,normals=null,shade=1){
    if(points.length<3)return;
    const finish=finishFor(material);
    let batch=finishGroups.get(finish);
    if(!batch){batch={positions:[],normals:[],colors:[]};finishGroups.set(finish,batch);}
    const col=values.get(material)||values.get('wall'),vert=points.map(toThree);
    const n=normals?normals.map(toThree):null;
    for(let j=1;j<vert.length-1;j++){
      const nTri=unit(cross(subtract(vert[j],vert[0]),subtract(vert[j+1],vert[0])));
      for(const k of [0,j,j+1]){
        batch.positions.push(...vert[k]);batch.normals.push(...(n?n[k]:nTri));
        batch.colors.push(col.r*shade,col.g*shade,col.b*shade);
      }
    }
  }
  function cylinder(a,b,r1,r2,mat,count=10){
    const axis=unit(subtract(b,a)),right=unit(cross(axis,Math.abs(axis[2])>.75?[0,1,0]:[0,0,1])),up=cross(axis,right);
    const ns=Array.from({length:count},(_,i)=>right.map((n,k)=>n*Math.cos(TAU*i/count)+up[k]*Math.sin(TAU*i/count)));
    const ring=(p,r)=>ns.map(v=>p.map((n,j)=>n+r*v[j]));const aa=ring(a,r1),bb=ring(b,r2);
    for(let i=0;i<count;i++){const j=(i+1)%count;add([aa[i],aa[j],bb[j],bb[i]],mat,[ns[i],ns[j],ns[j],ns[i]]);}
    add(bb,mat);add(aa.reverse(),mat);
  }
  function box(c,size,mat){
    const [dx,dy,dz]=size;const lo=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>[c[0]+i*dx/2,c[1]+j*dy/2,c[2]-dz/2]);
    const hi=lo.map(([x,y,z])=>[x,y,z+dz]);for(let i=0;i<4;i++){const j=(i+1)%4;add([lo[i],lo[j],hi[j],hi[i]],mat);}
    add(hi,mat);add(lo.reverse(),mat);
  }
  function ring(x,y,z,r,t,flat=false){
    const side=flat?1:0;
    for(let i=0;i<36;i++){
      const m=(i%9<2)?'whiteStripe':'orange';
      const p=(u,v)=>{const a=u/36*TAU,b=v/8*TAU,ca=Math.cos(a),sa=Math.sin(a),rr=r+t*Math.cos(b);
        return side?[x+rr*ca,y+rr*sa,z+t*Math.sin(b)]:[x+rr*ca,y+t*Math.sin(b),z+rr*sa];};
      for(let j=0;j<8;j++)add([p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1)],m);
    }
  }
  function finish(mats){
    return [...finishGroups].map(([name,b])=>{
      const g=new THREE.BufferGeometry();
      for(const [k,arr] of [['position',b.positions],['normal',b.normals],['color',b.colors]])g.setAttribute(k,new THREE.Float32BufferAttribute(arr,3));
      g.computeBoundingSphere();const mesh=new THREE.Mesh(g,mats[name]);mesh.name='Marine '+name;mesh.castShadow=true;mesh.receiveShadow=true;return mesh;
    });
  }
  return {add,cylinder,box,ring,finish};
}
function propeller(m,x,y,z,r){
  m.cylinder([x-r*.28,y,z],[x+r*.32,y,z],r*.25,r*.32,'bronze',12);
  for(let j=0;j<4;j++){
    const phi=j*Math.PI/2+.31;
    const v=(along,side,thickness)=>{
      const a=phi+along*.57;
      return [x+r*(thickness+along*.24),y+r*(along*Math.cos(a)-side*Math.sin(a)),z+r*(along*Math.sin(a)+side*Math.cos(a))];
    };
    m.add([v(.14,-.09,.03),v(.58,-.26,.035),v(.94,-.15,.025),v(1,.07,0),v(.78,.19,-.04),v(.32,.12,-.045)],'bronze');
  }
}
function cargoEquipment(m){
  propeller(m,-6.023,0,-.355,.18);
  m.cylinder([-5.77,0,-.31],[-6.10,0,-.36],.046,.035,'bronze',12);
  m.add([[-6.12,0,-.18],[-6.23,0,-.17],[-6.21,0,-.49],[-6.11,0,-.51]],'keel');
  // Container doors, twist-lock corner castings and locking rods. Dimensions below
  // are in a 12-unit master hull, scaled to the freighter's length at the root.
  const cols=['cargoRed','cargoSand','cargoBlue','cargoGreen','cargoRed','cargoBlue','cargoSand'];
  for(let j=0;j<5;j++)for(let row=0;row<2;row++)for(let k=0;k<((j===4&&row===1)?1:2);k++){
    const x=-2.65+j*1.43,y=(row-.5)*.78,z=.64+(k+.5)*.6,mat=cols[(j*3+row*2+k)%7];
    for(let i=0;i<11;i++){
      const xx=x-.59+i*.118;
      m.box([xx,y,z+.29],[.022,.60,.012],mat);
    }
    for(const s of [-1,1]){
      for(const r of [-1,1]){
        m.box([x+s*.645,y+r*.343,z+.286],[.052,.049,.035],'hold');
        m.box([x+s*.646,y+r*.345,z-.278],[.047,.045,.035],'dark');
      }
    }
    for(const q of [-.24,-.07,.08,.24])m.cylinder([x+.668,y+q,z-.25],[x+.668,y+q,z+.23],.010,.010,'metal',5);
  }
  for(const s of [-1,1]){
    for(let i=0;i<4;i++){
      m.box([-4.75+i*.19,s*.746,1.28],[.112,.015,.093],'glass');
      m.box([-4.73+i*.20,s*.749,.96],[.095,.018,.109],'seal');
    }
    for(let i=0;i<4;i++)m.cylinder([-4.99+i*.29,s*.91,1.94],[-4.99+i*.29,s*.91,2.10],.013,.013,'metal',5);
    m.cylinder([-5.02,s*.91,2.09],[-4.07,s*.91,2.09],.015,.015,'bright',6);
    for(const xx of [-5.55,4.57]){
      const yy=s*(xx>0?.58:.73);
      m.cylinder([xx-.058,yy,.65],[xx-.058,yy,.79],.036,.040,'metal',8);
      m.cylinder([xx+.058,yy,.65],[xx+.058,yy,.79],.036,.040,'metal',8);
    }
    m.ring(-4.64,s*.76,1.51,.092,.023,false);
  }
  m.cylinder([-5.54,.12,2.04],[-5.54,.12,2.24],.105,.11,'rubber',10);
  m.cylinder([4.96,0,1.55],[4.52,.26,1.83],.022,.017,'bright',6);
}

// The operator's lettering follows the painted hull on each side. Building the
// strokes in hull coordinates also includes them in software and tabletop assets.
function hullLettering(batch,large=false){
  const word='LITTORAL',width={L:.67,I:.16,T:.77,O:.81,R:.73,A:.78},tracking=.16;
  const advance=[...word].reduce((w,c)=>w+width[c],0)+tracking*(word.length-1);
  for(const side of [-1,1]){
    let start=0;
    function quad(a,b,c,d){
      const outline=[a,b,c,d];
      const area=outline.reduce((sum,[x,y],i)=>{const [u,v]=outline[(i+1)%4];return sum+x*v-y*u;},0);
      if(area<0)outline.reverse();
      const corners=outline.map(([u,v])=>{
        if(large){
          const x=16+(start+u-advance/2)*4.2*(side<0?1:-1),z=3.05+v*3.1;
          const distance=18*(.989+(z-1.07)/(8.35-1.07)*.009)+.055;
          return [x,side*distance,z];
        }
        const x=.55+(start+u-advance/2)*.348*(side<0?1:-1),z=.153+v*.191;
        const blend=(z-.045)/(.425-.045);
        const distance=section(CARGO_STATIONS,x,1)*(.985+.014*blend)+.0052;
        return [x,side*distance,z+section(CARGO_STATIONS,x,2)];
      });
      batch.add(corners,'hullLetters',corners.map(()=>[0,side,0]));
    }
    function bar(x0,y0,x1,y1){quad([x0,y0],[x1,y0],[x1,y1],[x0,y1]);}
    for(const letter of word){
      const w=width[letter],stroke=.155;
      if(letter==='L'){bar(0,0,stroke,1);bar(stroke,0,w,.14);}
      if(letter==='I')bar(0,0,w,1);
      if(letter==='T'){bar(0,.86,w,1);bar(w/2-stroke/2,0,w/2+stroke/2,.86);}
      if(letter==='O'){
        const ring=(t,rx,ry)=>[w/2+rx*Math.cos(t),.5+ry*Math.sin(t)];
        for(let j=0;j<26;j++){
          const a=TAU*j/26,b=TAU*(j+1)/26;
          quad(ring(a,w/2,.50),ring(b,w/2,.50),ring(b,w/2-stroke,.36),ring(a,w/2-stroke,.36));
        }
      }
      if(letter==='R'){
        bar(0,0,stroke,1);bar(stroke,.86,.40,1);bar(stroke,.42,.40,.56);
        const ring=(t,out)=>[.40+(out?.305:.15)*Math.cos(t),.71+(out?.29:.15)*Math.sin(t)];
        for(let j=0;j<13;j++){
          const a=-Math.PI/2+Math.PI*j/13,b=a+Math.PI/13;
          quad(ring(a,true),ring(b,true),ring(b,false),ring(a,false));
        }
        quad([.32,.45],[.48,.45],[w,0],[w-.172,0]);
      }
      if(letter==='A'){
        quad([0,0],[w/2-.077,1],[w/2+.065,1],[.166,0]);
        quad([w-.165,0],[w/2-.047,.93],[w/2+.077,1],[w,0]);
        bar(.192,.28,w-.192,.418);
      }
      start+=w+tracking;
    }
  }
}
function livery(v){
  if(typeof document==='undefined')return null;
  const c=document.createElement('canvas');c.width=512;c.height=96;
  const ctx=c.getContext('2d');if(!ctx)return null;
  ctx.clearRect(0,0,c.width,c.height);ctx.scale(.5,.5);ctx.fillStyle='#53615d';ctx.textAlign='left';ctx.textBaseline='middle';
  const code=String(v.id||'USV-01').replace(/[^a-z0-9-]/gi,'').slice(0,16);
  ctx.font='700 119px Arial, sans-serif';
  ctx.fillText(code,140,88,800);
  ctx.fillStyle='#65746e';
  ctx.font='600 28px Arial, sans-serif';ctx.fillText('H Y D R O G R A P H I C    S U R V E Y',145,157,790);
  ctx.fillStyle='#a29677';
  for(let k=0;k<2;k++){
    const x=27+k*35;ctx.beginPath();ctx.moveTo(x,139);ctx.lineTo(x+34,48);ctx.lineTo(x+55,48);ctx.lineTo(x+22,139);ctx.fill();
  }
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;tex.anisotropy=4;tex.generateMipmaps=true;
  const mat=new THREE.MeshStandardMaterial({map:tex,transparent:true,depthWrite:false,roughness:.66,metalness:.02,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  const positions=[],uv=[],s=SURVEY_STATIONS;
  const min=.33,max=3.49;
  const low=.085,high=.458;
  for(const side of [-1,1]){
    const vertex=(u,vv)=>{
      const x=min+(max-min)*(side<0?u:1-u),z=low+(high-low)*vv;
      const width=section(s,x,1)*(.974+.030*vv)+.012;
      return toThree([x,side*width,z+section(s,x,2)]);
    };
    for(let i=0;i<16;i++){
      const x=i/16,y=(i+1)/16;
      for(const [u,vv] of [[x,0],[y,0],[y,1],[x,0],[y,1],[x,1]]){
        positions.push(...vertex(u,vv));uv.push(u,vv);
      }
    }
  }
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.computeVertexNormals();geo.computeBoundingSphere();
  const mesh=new THREE.Mesh(geo,mat);mesh.name='Painted hull identifier';mesh.renderOrder=1;mesh.receiveShadow=true;
  return mesh;
}
function style(v){
  const cargo=v.type==='cargo'||(!v.type&&/^CARGO/.test(v.id||''));
  const variant=cargo?(v.variant==='ultra'?'ultra':v.variant==='heavy'?'heavy':'freighter'):v.variant==='micro'?'micro':'survey';
  const domain=v.type==='auv'||v.type==='uav'?v.type:null;
  return {cargo,variant:domain||variant,domain};
}
function makeTemplate(v,sty){
  const {cargo,variant,domain}=sty;
  const surveyLaunch=!cargo&&!domain;
  const colors=surveyLaunch?{...paint,...surveyFinish}:{...paint};
  if(cargo){colors.hullBlue='#314957';colors.goldStripe='#b88455';colors.hullLetters='#e5e9df';}
  if(variant==='ultra')Object.assign(colors,carrierPaint);
  if(variant==='heavy')Object.assign(colors,{hullBlue:'#486d73',goldStripe:'#bccbbd',bottom:'#866c63',metal:'#b4c1bd',wall:'#e6ede7',roof:'#eef1eb'});
  const batch=geometryBuilder(colors),mats=materials(surveyLaunch);
  if(domain==='auv')buildAUV(batch);
  else if(domain==='uav')buildUAV(batch);
  else if(variant==='micro')buildMicroSampler(batch);
  else if(variant==='ultra')buildContainerCarrier(batch);
  else if(variant==='heavy'){loft(batch,true);buildResearchDeck(batch);}
  else{
    loft(batch,cargo);
    if(cargo){
      const faces=buildVessel('freighter',true).faces;
      for(let i=0;i<faces.length;i++){
        const f=faces[i];if(f.part==='hull'||f.m==='sheen')continue;
        batch.add(f.p,f.m,null,finishFor(f.m)==='freight'?.96+.065*Math.sin(i*.7831):1);
      }
      cargoEquipment(batch);
    }else buildSurveyDeck(batch);
  }
  if(cargo)hullLettering(batch,variant==='ultra');
  const meshes=batch.finish(mats),bounds=new THREE.Box3();
  if(domain==='uav'){
    const rotor=geometryBuilder(colors);buildRotor(rotor);
    const blade=rotor.finish(mats);
    ROTOR_MOUNTS.forEach(([x,y],i)=>{
      for(const proto of blade){const m=proto.clone(false);m.position.set(-y,.133,-x);m.userData.rotor=i;meshes.push(m);}
      for(const j of [-1,1])for(const k of [-1,1])bounds.expandByPoint(new THREE.Vector3(-y+j*.199,.136,-x+k*.199));
    });
  }
  for(const mesh of meshes){
    mesh.geometry.computeBoundingBox();
    if(mesh.userData.rotor===undefined)bounds.union(mesh.geometry.boundingBox);
  }
  if(domain){
    const h=Number(v.height??v.bodyHeight)||(domain==='uav'?.42:.50);
    return {meshes,bounds,heightScale:h/(bounds.max.y-bounds.min.y),materials:mats,uses:0};
  }
  const defaultHeight=variant==='ultra'?carrierDimensions.height:variant==='micro'?.78:variant==='heavy'?17.5:cargo?8:2.8;
  const heightScale=(v.height>0?v.height:defaultHeight)/bounds.max.y;
  const draft=Number(v.draft)||(variant==='ultra'?carrierDimensions.draft:cargo?3.65:1.15);
  const underwaterScale=draft/(Math.abs(bounds.min.y)*heightScale);
  for(const mesh of meshes){
    const pos=mesh.geometry.getAttribute('position'),n=mesh.geometry.getAttribute('normal');
    for(let i=0;i<pos.count;i++)if(pos.getY(i)<0){
      pos.setY(i,pos.getY(i)*underwaterScale);
      const normal=unit([n.getX(i),n.getY(i)/underwaterScale,n.getZ(i)]);
      n.setXYZ(i,...normal);
    }
    mesh.geometry.computeBoundingBox();mesh.geometry.computeBoundingSphere();
  }
  return {meshes,bounds,heightScale,materials:mats,uses:0};
}
export function createVessel3D(vessel,{includeLivery=true}={}){
  const v=vessel||{},sty=style(v),key=[sty.variant,v.beam,v.draft,v.height??v.bodyHeight].join('|');
  let shared=modelCache.get(key);
  if(!shared){shared=makeTemplate(v,sty);modelCache.set(key,shared);}
  shared.uses++;
  const group=new THREE.Group();
  group.name=String(v.name||v.id||'Survey vessel');group.userData.vesselId=v.id;group.userData.vesselAssetKey=key;
  group.rotation.order='YXZ';
  const body=new THREE.Group();body.name='Dimensioned civilian hull';
  const length=Number(v.length)||(sty.variant==='ultra'?carrierDimensions.length:sty.domain==='uav'?1.15:sty.domain==='auv'?3.4:sty.cargo?49.8:15.8);
  const beam=Number(v.beam)||(sty.variant==='ultra'?carrierDimensions.beam:sty.domain==='uav'?1.35:sty.domain==='auv'?.50:sty.cargo?9.6:4.6);
  const bounds=shared.bounds,beamScale=beam/(bounds.max.x-bounds.min.x),lengthScale=length/(bounds.max.z-bounds.min.z);
  body.scale.set(beamScale,shared.heightScale,lengthScale);
  body.position.set(-.5*(bounds.min.x+bounds.max.x)*beamScale,sty.domain?-.5*(bounds.min.y+bounds.max.y)*shared.heightScale:0,-.5*(bounds.min.z+bounds.max.z)*lengthScale);
  const rotors=[];
  for(const mesh of shared.meshes){const child=mesh.clone(false);body.add(child);if(mesh.userData.rotor!==undefined)rotors.push(child);}
  if(includeLivery&&!sty.cargo&&!sty.domain&&sty.variant!=='micro'){
    const decal=livery(v);
    if(decal){body.add(decal);group.userData.decal=decal;}
  }
  group.userData.rotors=rotors;
  group.add(body);updateVessel3D(group,v);
  return group;
}
/** Update the visual pose from a simulator observation. Time is measured in seconds. */
export function updateVessel3D(group,v,time=0,waveHeight=0){
  const x=Number(v.x)||0,north=Number(v.y)||0,t=Number(time)||0,wave=clamp(Number(waveHeight)||0,0,3);
  if(v.type==='auv'||v.type==='uav'){
    const rad=Math.PI/180;group.position.set(x,Number(v.z)||0,-north);
    group.rotation.set((Number(v.pitch)||0)*rad,-(Number(v.heading)||0)*rad,-(Number(v.roll)||0)*rad,'YXZ');
    for(const m of group.userData.rotors||[]){const i=m.userData.rotor;m.rotation.y=Math.PI*(.13+.29*i)+(i===0||i===3?1:-1)*t*56;}
    return group;
  }
  const freight=v.type==='cargo'||(!v.type&&/^CARGO/.test(v.id||'')),phase=x*.037+north*.055;
  const long=Math.sin(t*1.23+phase),short=Math.sin(t*1.89-x*.06+north*.043);
  const speed=Number(v.speed??v.sog)||0;
  const turn=Number.isFinite(v.r)?v.r:(Number(v.turnRate)||0)*Math.PI/180;
  group.position.set(x,Number.isFinite(v.heave)?v.heave:wave*(long*.20+short*.07)*(freight?.59:1),-north);
  group.rotation.set(Number.isFinite(v.pitch)?v.pitch*Math.PI/180:wave*(.019*short+.013*long)*(freight?.37:1),-(Number(v.heading)||0)*Math.PI/180,
    Number.isFinite(v.roll)?-v.roll*Math.PI/180:wave*.045*Math.sin(t*1.34-phase*.64)*(freight?.42:1)+clamp(turn*speed*.015,-.045,.045),'YXZ');
  return group;
}
export function disposeVessel3D(group){
  if(!group||group.userData.vesselAssetReleased)return;
  const key=group.userData.vesselAssetKey,item=modelCache.get(key);
  if(item&&--item.uses<=0){
    for(const g of new Set(item.meshes.map(m=>m.geometry)))g.dispose();
    for(const mat of new Set(item.meshes.map(m=>m.material))){mat.map?.dispose();mat.dispose();}
    // A finish can be absent from a particular hull.
    for(const mat of Object.values(item.materials))if(!item.meshes.some(m=>m.material===mat))mat.dispose();
    modelCache.delete(key);
  }
  const decal=group.userData.decal;
  if(decal){decal.geometry.dispose();decal.material.map?.dispose();decal.material.dispose();}
  group.userData.vesselAssetReleased=true;group.removeFromParent();group.clear();
}
