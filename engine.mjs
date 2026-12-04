import {BASE_PERIOD,WEATHER,depthCurrent,normalizeEnvironment,normalizeFleet,resizeHull,PRESET_FLEETS} from './scenario-config.mjs';
import {presetKind,makeMission,selectStations,surveyStep} from './missions.mjs';
export {WEATHER,VARIANTS,TYPES,variantsForType} from './scenario-config.mjs';
import {DOMAIN_VEHICLES,surveyStart,mobile,surveyedDepth,terrainCeiling,medium,surfaceAttitude,moveMobile,guideSurvey,moveAtStation} from './domains.mjs';

/** Civilian marine and aerial survey simulator. SI units, east/north coordinates, nautical bearings.
 * A deterministic reduced-order teaching model. Ship parameters are illustrative.
 * Positions are integrated relative to water, with a separate ground-current term.
 */
export const DT = 0.1;
const RAD = Math.PI / 180, TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mod = (x, p) => ((x % p) + p) % p;
const bearing = (x, y) => mod(Math.atan2(x,y) / RAD, 360);
const angleDiff = (a,b) => mod(a-b+180,360)-180;
const island = (x,y,rx,ry,height,phase) => ({x,y,rx,ry,height,phase});
const dock = (x,y,length,width,bearing) => ({x,y,length,width,bearing});
export const MAPS = {
  ocean:{id:'ocean',name:'无界远海',width:480,height:480,depth:32,unbounded:true,centerY:0,rx:103,ry:83,islands:[],docks:[]},
  shoal:{id:'shoal',name:'潮汐浅滩',width:400,height:400,depth:16,centerY:-5,rx:96,ry:74,islands:[],docks:[]},
  harbor: {id:'harbor',name:'群岛港湾',width:520,height:360,depth:27,centerY:-12,rx:100,ry:78,
    islands:[island(-176,101,69,57,34,.3),island(-111,138,39,27,24,2),island(173,88,51,42,31,4),island(214,118,30,31,26,1),island(185,-106,28,18,16,5),island(-215,-65,15,12,11,3)],
    docks:[dock(-121,91,65,8,90),dock(-94,78,29,6,0)]},
  strait: {id:'strait',name:'双岬海峡',width:580,height:340,depth:30,centerY:-4,rx:110,ry:77,
    islands:[island(-207,103,88,49,42,1),island(-93,123,78,33,33,4),island(119,-137,97,31,38,3),island(226,-92,47,35,31,2),island(193,117,38,20,23,6)],
    docks:[dock(-153,86,38,6,90)]},
  islands: {id:'islands',name:'浅礁群岛',width:570,height:390,depth:19,centerY:1,rx:102,ry:76,
    islands:[island(-170,118,52,40,28,.5),island(-221,39,37,45,19,2),island(110,122,37,22,21,3),island(193,45,35,26,25,4),island(-177,-110,48,34,23,2.4),island(134,-133,42,31,28,1.3),island(-3,1,24,14,12,5)],
    docks:[]}
};
export const SCENARIOS = {
  rendezvous:{id:'rendezvous',name:'多艇协同会合'},
  waypoints:{id:'waypoints',name:'航点顺序采样'}, coverage:{id:'coverage',name:'分区勘测'}, buoys:{id:'buoys',name:'浮标定时观测'},
  arrival:{id:'arrival',name:'预约到港核验'}, escort:{id:'escort',name:'港区协同伴航'}, survey:{id:'survey',name:'多艇水域巡检'}, transit:{id:'transit',name:'航道交会通行'}, regatta:{id:'regatta',name:'双队航标赛'}
};
export const HYDRO = {
  flat:{id:'flat',name:'平静水面',waveHeight:0,currentSpeed:.12,currentDir:76,windSpeed:1.2,windDir:48},
  ripple:{id:'ripple',name:'轻微波纹',waveHeight:.24,currentSpeed:.65,currentDir:65,windSpeed:3.4,windDir:115},
  swell:{id:'swell',name:'轻浪',waveHeight:.65,currentSpeed:.95,currentDir:128,windSpeed:6.1,windDir:145}
};
export function landRadius(i,a) {
  const ellipse = 1/Math.hypot(Math.cos(a)/i.rx,Math.sin(a)/i.ry);
  return ellipse*(1+.082*Math.sin(3*a+i.phase)+.049*Math.cos(5*a-i.phase)+.023*Math.sin(9*a+i.phase));
}
function islandMargin(i,x,y) {
  const dx=x-i.x,dy=y-i.y;
  return Math.hypot(dx,dy)-landRadius(i,Math.atan2(dy,dx));
}
export function waterDepth(mapKey,x,y) {
  const m=typeof mapKey==='string'?MAPS[mapKey]:mapKey;
  if(m.id==='shoal'||m.id==='ocean')return surveyedDepth(m.id,x,y);
  let margin=Infinity;
  for(const i of m.islands) margin=Math.min(margin,islandMargin(i,x,y));
  if(margin<=0) return 0;
  const relief=2*Math.sin(x/75+.6)*Math.cos(y/43);
  return Math.max(0,(m.depth+relief)*(1-Math.exp(-margin/31)));
}
// u/v are surge and starboard sway in body axes. r is yaw rate in radians/sec.
const HULLS = [
  {id:'USV-01',name:'海巡一号',type:'usv',length:15.8,beam:4.6,draft:1.15,maxSpeed:8.2,
    accel:.83,radius:24.5,lag:2.0,offset:.72,lane:-10,color:'#ffba58'},
  {id:'USV-02',name:'海巡二号',type:'usv',length:14.4,beam:4.1,draft:1.0,maxSpeed:8.8,
    accel:.96,radius:21,lag:1.8,offset:-.56,lane:19,color:'#58dad7'},
  {id:'USV-03',name:'海巡三号',type:'usv',length:16.2,beam:4.8,draft:1.25,maxSpeed:7.8,
    accel:.76,radius:25.5,lag:2.3,offset:-1.29,lane:-17,color:'#9ecb96'},
  {id:'CARGO-01',name:'海湾货轮',type:'cargo',length:49.8,beam:9.6,draft:3.65,maxSpeed:5.4,
    accel:.22,radius:41,lag:4.2,offset:0,lane:0,color:'#ced8df'}
];
const ROUTE_SIZE=72;
const RACE_TEAMS=[
  {id:'amber',name:'琥珀队',color:'#f2b768'},
  {id:'teal',name:'青蓝队',color:'#54d5ce'}
];
const RACE_HULLS=[...HULLS.slice(0,3),{...HULLS[1],id:'USV-04',name:'海巡四号'}].map((h,i)=>{
  const team=RACE_TEAMS[Math.floor(i/2)];
  return {...h,color:team.color,team:team.id,teamName:team.name,teamIndex:Math.floor(i/2),slot:i%2};
});
function coursePoint(c,a) {
  return {x:c.cx+c.rx*Math.cos(a),y:c.cy+c.ry*Math.sin(a)};
}
function raceCourse(teamIndex,m) {
  // Equal-length, disjoint buoy circuits with enough room for the hulls to turn.
  return {cx:teamIndex===0?-87:87,cy:m.centerY,rx:47,ry:54,dir:1,lane:0};
}
function createRace(m) {
  const gatesPerLap=4;
  return {gateRadius:10.5,gatesPerLap,teams:RACE_TEAMS.map((team,index)=>({
    ...team,score:0,laps:0,
    gates:Array.from({length:gatesPerLap},(_,i)=>coursePoint(raceCourse(index,m),TAU*i/gatesPerLap))
  }))};
}
const COURSE_PRESETS={
  survey:new Map([['USV-01',[-16,1.6,1]],['USV-02',[7,3.2,1]],['USV-03',[17,4.8,1]],['CARGO-01',[0,0,1]]]),
  transit:new Map([['USV-01',[-31,.7,-1]],['USV-02',[4,3.15,1]],['USV-03',[-31,3.84,-1]],['CARGO-01',[4,0,1]]])
};
function routeConfig(h,m,scenario) {
  if(scenario==='regatta') return {...raceCourse(h.teamIndex,m),offset:TAU*h.slot/(h.teamCount??2)};
  const [lane,offset,dir]=COURSE_PRESETS[scenario]?.get(h.id)??[h.lane??0,h.offset??0,1];
  return {lane,dir,offset,cx:0,rx:m.rx+lane,ry:m.ry+lane,cy:m.centerY};
}
function flowAt(x,y,t,e,phase) {
  const direction=(e.currentDir+4*(e.currentVariation??1)*Math.sin(y/97+x/180+t/180+phase))*RAD;
  const magnitude=e.currentSpeed*(1+.085*(e.currentVariation??1)*Math.sin(x/86-y/140+phase));
  return {x:magnitude*Math.sin(direction),y:magnitude*Math.cos(direction)};
}
function nearDock(d,x,y,r=0) {
  const dx=x-d.x,dy=y-d.y,a=d.bearing*RAD;
  return Math.abs(dx*Math.sin(a)+dy*Math.cos(a))<=d.length/2+r &&
    Math.abs(dx*Math.cos(a)-dy*Math.sin(a))<=d.width/2+r;
}
// Capsule approximation keeps hull-beam clearance through turns.
function capsule(v) {
  const h=(v.length-v.beam)/2, dx=h*Math.sin(v.heading*RAD),dy=h*Math.cos(v.heading*RAD);
  return [v.x-dx,v.y-dy,v.x+dx,v.y+dy];
}
function pointToSeg(px,py,[x1,y1,x2,y2]) {
  const dx=x2-x1,dy=y2-y1,t=clamp(((px-x1)*dx+(py-y1)*dy)/(dx*dx+dy*dy||1),0,1);
  return Math.hypot(x1+t*dx-px,y1+t*dy-py);
}
function hullSeparation(a,b) {
  if(mobile(a)||mobile(b)){
    const low=v=>mobile(v)?v.z-v.height/2:-v.draft;
    const high=v=>mobile(v)?v.z+v.height/2:v.height??(v.type==='cargo'?8:2.8);
    const dz=Math.max(low(a)-high(b),low(b)-high(a));
    if(dz>0)return dz;
  }
  const center=Math.hypot(a.x-b.x,a.y-b.y);
  if(center>(a.length+b.length)/2+32) return center-(a.length+b.length)/2;
  const p=capsule(a),q=capsule(b);
  const cross=(x,y,z,w)=>x*w-y*z;
  const dx=p[2]-p[0],dy=p[3]-p[1],ex=q[2]-q[0],ey=q[3]-q[1];
  const den=cross(dx,dy,ex,ey);
  if(Math.abs(den)>1e-7) {
    const t=cross(q[0]-p[0],q[1]-p[1],ex,ey)/den,s=cross(q[0]-p[0],q[1]-p[1],dx,dy)/den;
    if(t>=0&&t<=1&&s>=0&&s<=1) return -(a.beam+b.beam)/2;
  }
  return Math.min(pointToSeg(p[0],p[1],q),pointToSeg(p[2],p[3],q),pointToSeg(q[0],q[1],p),pointToSeg(q[2],q[3],p))-(a.beam+b.beam)/2;
}
function deepDraftHazard(m,v){
  const required=v.draft+v.keelMargin,r=v.beam/2,spine=(v.length-v.beam)/2;
  const yaw=v.heading*RAD,fx=Math.sin(yaw),fy=Math.cos(yaw);
  // The analytic ocean chart is at least 25.1 m except where its single shelf rises.
  if(m.id==='ocean'){
    const reach=v.length/2;
    const ex=Math.max(0,Math.abs(v.x+93)-reach)/108,ny=Math.max(0,Math.abs(v.y-99)-reach)/94;
    if(25.1-13*Math.exp(-ex*ex-ny*ny)>required)return '';
  }
  const steps=Math.ceil(v.length/5);
  for(let i=0;i<=steps;i++){
    const along=v.length*(i/steps-.5),cap=Math.max(0,Math.abs(along)-spine);
    const width=Math.sqrt(Math.max(0,r*r-cap*cap));
    const sections=Math.max(1,Math.ceil(2*width/5));
    for(let j=0;j<=sections;j++){
      const across=width*(2*j/sections-1);
      const x=v.x+fx*along+fy*across,y=v.y+fy*along-fx*across;
      if(waterDepth(m,x,y)<required-1e-6)return 'shoal';
      if(m.docks.some(d=>nearDock(d,x,y,2.5)))return 'dock';
    }
  }
  return '';
}
function fixedObstacle(m,v) {
  if(!m.unbounded && (Math.abs(v.x)+v.length/2>=m.width/2 || Math.abs(v.y)+v.length/2>=m.height/2)) {
    for(const f of [-1,0,1]) {
      const a=v.heading*RAD,x=v.x+f*(v.length-v.beam)/2*Math.sin(a),y=v.y+f*(v.length-v.beam)/2*Math.cos(a);
      if(Math.abs(x)+v.beam/2>=m.width/2||Math.abs(y)+v.beam/2>=m.height/2) return 'boundary';
    }
  }
  if(v.type==='uav'){
    if(v.z<terrainCeiling(m,v.x,v.y,landRadius)+1.5-1e-6)return 'terrain';
    return v.z>120+1e-6?'ceiling':'';
  }
  if(v.type==='auv'&&v.z>-.6+1e-6)return 'surface';
  if(v.keelMargin)return deepDraftHazard(m,v);
  const [x1,y1,x2,y2]=capsule(v);
  if(v.type==='auv'||m.id==='shoal'){
    const needed=v.type==='auv'?-v.z+.6:v.draft+.2;
    for(const t of [0,.5,1]){
      if(waterDepth(m,x1+(x2-x1)*t,y1+(y2-y1)*t)<needed-1e-6)return 'shoal';
    }
  }
  for(const i of m.islands) {
    if(Math.abs(v.x-i.x)>1.19*i.rx+v.length/2+12 || Math.abs(v.y-i.y)>1.19*i.ry+v.length/2+12) continue;
    for(const t of [0,.25,.5,.75,1]) {
      const x=x1+(x2-x1)*t,y=y1+(y2-y1)*t,margin=islandMargin(i,x,y)-v.beam/2;
      if(margin<0) return 'shore';
      if(margin<12 && (m.depth-2)*(1-Math.exp(-margin/31))<v.draft) return 'shoal';
    }
  }
  for(const d of m.docks) {
    for(const t of [0,.25,.5,.75,1]) if(nearDock(d,x1+(x2-x1)*t,y1+(y2-y1)*t,v.beam/2)) return 'dock';
  }
  return '';
}
function move(v,e,t,phase) {
  const h=v.heading*RAD,flow=flowAt(v.x,v.y,t,e,phase);
  const motorLag=v.engineLag??(v.type==='cargo'?5:1.2)*Math.sqrt(v.nominalScale??1);
  v.power+=(v.throttle-v.power)*DT/motorLag;
  const helmStep=(v.helmSlew??.48)*DT;
  v.helm+=clamp(v.rudder-v.helm,-helmStep,helmStep);
  const thrust=v.accel*(v.power-v.speed*Math.abs(v.speed)/(v.maxSpeed*v.maxSpeed));
  v.speed=Math.max(0,v.speed+thrust*DT);
  const yawTarget=v.helm*v.speed/(v.radius+.25*v.speed*v.speed);
  v.r+=(yawTarget-v.r)*DT/v.lag;
  const windBeam=e.windSpeed*Math.sin(e.windDir*RAD-h);
  const lateral=-.13*v.speed*v.r*v.lag + .012*windBeam;
  v.sway+=(lateral-v.sway)*DT/(v.lag+1.2);
  const wd=(e.waveDir??e.windDir)*RAD,omega=TAU/(e.wavePeriod??BASE_PERIOD);
  const wave=e.waveHeight*.085*Math.sin(t*omega+phase-omega*omega/9.81*(v.x*Math.sin(wd)+v.y*Math.cos(wd)))*Math.sin(wd-h);
  const mid=h+.5*v.r*DT;
  const vx=v.speed*Math.sin(mid)+(v.sway+wave)*Math.cos(mid)+flow.x;
  const vy=v.speed*Math.cos(mid)-(v.sway+wave)*Math.sin(mid)+flow.y;
  v.x+=vx*DT;v.y+=vy*DT;v.heading=mod(v.heading+v.r*DT/RAD,360);
  v.sog=Math.hypot(vx,vy);v.cog=v.sog>.001?bearing(vx,vy):v.heading;v.turnRate=v.r/RAD;
  v.distance+=v.sog*DT;
  v.vx=vx;v.vy=vy;v.mediumX=flow.x;v.mediumY=flow.y;
}
function routePhase(v) {return Math.atan2((v.y-v.course.cy)/v.course.ry,(v.x-v.course.cx)/v.course.rx);}
function guide(v,cargo,e,t,phase,scenario,all) {
  const c=v.course,theta=routePhase(v),look=v.type==='cargo'?38:20;
  const ds=Math.hypot(c.rx*Math.sin(theta),c.ry*Math.cos(theta));
  const target=theta+c.dir*look/ds;
  const dx=c.cx+c.rx*Math.cos(target)-v.x,dy=c.cy+c.ry*Math.sin(target)-v.y;
  const mag=Math.hypot(dx,dy)||1;
  let targetSpeed=v.type==='cargo'?2.15:3.8;
  if(cargo&&!cargo.station&&scenario!=='regatta'&&v!==cargo&&c.dir===cargo.course.dir) {
    const phaseGap=angleDiff((routePhase(cargo)+c.offset)/RAD,theta/RAD)*RAD;
    const cargoArc=Math.hypot(cargo.course.rx*Math.sin(routePhase(cargo)),cargo.course.ry*Math.cos(routePhase(cargo)));
    targetSpeed=clamp(2.2*ds/cargoArc+phaseGap*ds*.12,1.1,5.8);
  }
  const flow=flowAt(v.x,v.y,t,e,phase),dirX=dx/mag,dirY=dy/mag;
  const desiredCourse=bearing(dirX*targetSpeed-flow.x,dirY*targetSpeed-flow.y);
  const error=angleDiff(desiredCourse,v.heading);
  // Feed-forward curvature offsets the yaw lag on a circular or elliptical route.
  const curvature=-c.dir*c.rx*c.ry/(ds**3);
  const steer=curvature*(v.radius+.25*v.speed*v.speed)+error*(v.type==='cargo'?.044:.053)-v.turnRate*.09;
  v.rudder=clamp(steer,-1,1);
  // Yield to another hull ahead in a close channel encounter.
  for(const other of all) {
    if(other===v) continue;
    const rx=other.x-v.x,ry=other.y-v.y,ahead=rx*dirX+ry*dirY;
    if(ahead>0 && ahead<(v.length+other.length)*.53+6 && Math.abs(rx*dirY-ry*dirX)<(v.beam+other.beam)*.65+2) targetSpeed*=.4;
  }
  const desiredThroughWater=Math.hypot(dirX*targetSpeed-flow.x,dirY*targetSpeed-flow.y);
  v.throttle=clamp((desiredThroughWater/v.maxSpeed)**2+.24*(desiredThroughWater-v.speed),0,1);
}
function nearbyHazards(v,others,map,horizon) {
  const a=v.cog*RAD,vx=v.sog*Math.sin(a),vy=v.sog*Math.cos(a);
  const traffic=[];
  for(const other of others) {
    if(other===v)continue;
    const b=other.cog*RAD,ox=other.sog*Math.sin(b),oy=other.sog*Math.cos(b);
    const dx=other.x-v.x,dy=other.y-v.y,rx=ox-vx,ry=oy-vy;
    const t=clamp(-(dx*rx+dy*ry)/(rx*rx+ry*ry||1),0,horizon);
    const nearRadius=(other.length+v.length)/2+12+v.sog*horizon*.25;
    if(Math.hypot(dx+rx*t,dy+ry*t)<nearRadius)traffic.push({...other,startX:other.x,startY:other.y,vx:ox,vy:oy});
  }
  const reach=v.length/2+(v.sog+1.5)*horizon+7;
  const shore=(!map.unbounded&&(Math.abs(v.x)+reach>map.width/2 || Math.abs(v.y)+reach>map.height/2)) ||
    map.id==='shoal' ||
    map.islands.some(i=>islandMargin(i,v.x,v.y)<reach) ||
    map.docks.some(d=>Math.hypot(v.x-d.x,v.y-d.y)<reach+d.length/2);
  return {traffic,shore};
}
function predictClearance(v,control,s,phase,horizon,hazards) {
  const copy={...v,...control},map=MAPS[s.map],pad=2;
  const buffered={...copy,length:copy.length+2*pad,beam:copy.beam+2*pad};
  let minimum=Infinity;
  const steps=Math.round(horizon/DT);
  for(let k=1;k<=steps;k++) {
    move(copy,s.env,s.time+(k-1)*DT,phase);
    // A 0.2 s sampling interval resolves short hulls at the supported speeds.
    if(k%2 && k!==steps)continue;
    const t=k*DT;
    if(hazards.shore) {
      buffered.x=copy.x;buffered.y=copy.y;buffered.heading=copy.heading;
      if(fixedObstacle(map,buffered))return {safe:false,time:t,clearance:0};
    }
    for(const p of hazards.traffic) {
      p.x=p.startX+p.vx*t;p.y=p.startY+p.vy*t;
      minimum=Math.min(minimum,hullSeparation(copy,p));
      if(minimum<pad)return {safe:false,time:t,clearance:minimum};
    }
  }
  return {safe:true,time:horizon,clearance:minimum};
}
function applyYield(v,s,phase,index) {
  // Each craft refreshes the forecast once per second, staggered across the fleet.
  if(s.step%10===(index*2)%10 || s.step===0) {
    const horizon=s.vessels.some(v=>v.keelMargin)?24:13;
    const hazards=nearbyHazards(v,s.vessels,MAPS[s.map],horizon);
    v.avoidControl=null;
    if(hazards.shore||hazards.traffic.length) {
      const normal={throttle:v.throttle,rudder:v.rudder};
      const nominal=predictClearance(v,normal,s,phase,horizon,hazards);
      if(!nominal.safe) {
        const choices=[
          {throttle:0,rudder:v.rudder},
          {throttle:v.throttle,rudder:.65},{throttle:v.throttle,rudder:-.65},
          {throttle:.22,rudder:1},{throttle:.22,rudder:-1},
          {throttle:.52,rudder:1},{throttle:.52,rudder:-1}
        ];
        let bestTime=nominal.time;
        for(const choice of choices) {
          const p=predictClearance(v,choice,s,phase,horizon,hazards);
          if(p.safe) {v.avoidControl=choice;break;}
          if(p.time>bestTime+.1) {v.avoidControl=choice;bestTime=p.time;}
        }
      }
    }
  }
  if(v.avoidControl)Object.assign(v,v.avoidControl);
  v.navStatus=v.avoidControl?'yield':'track';
}
function normalizedAction(a,v) {
  if(a===null||typeof a!=='object'||Array.isArray(a)) throw new TypeError('Expected control object');
  const values={};
  for(const k of Object.keys(a)){
    if(!['throttle','rudder','vertical'].includes(k)||(k==='vertical'&&!mobile(v)))throw new TypeError('不支持的控制量 · '+v.id+' / '+k);
    if(!Number.isFinite(a[k])) throw new TypeError(k+' must be finite');
    if(a[k]>(1+1e-12)||a[k]<(k==='throttle'?0:-1)-1e-12)throw new RangeError('控制量超出范围 · '+v.id+' / '+k);
    values[k]=clamp(a[k],k==='throttle'?0:-1,1);
  }
  return values;
}
function choose(options,key,defaults) {
  const id=options[key];
  if(!Object.hasOwn(defaults,id))throw new RangeError('Unknown '+key+': '+id);
  return id;
}
function locateFleet(state,map,specs,overrides){
  const proposals=state.vessels.map((v,i)=>{
    const raw={...specs[i],...overrides.get(v.id)};
    return {v,i,raw,fixed:Number(raw.x!==undefined)+Number(raw.y!==undefined)};
  }).sort((a,b)=>b.fixed-a.fixed||Number(b.v.variant==='ultra')-Number(a.v.variant==='ultra')||a.i-b.i);
  const placed=[];
  for(const {v,i,raw,fixed} of proposals){
    const base={x:v.x,y:v.y,z:v.z,heading:v.heading};
    let found=false;
    for(let slot=-1;slot<121;slot++){
      const cx=slot<0?base.x:(((slot*37+i*13)%121)%11-5)*map.width*.077;
      const cy=slot<0?base.y:(Math.floor(((slot*37+i*13)%121)/11)-5)*map.height*.076;
      v.x=raw.x??cx;v.y=raw.y??cy;v.heading=raw.heading??base.heading;v.z=raw.z??base.z;
      if(!mobile(v)&&v.z!==0)throw new RangeError('水面载具的 z 须为零 · '+v.id);
      if(v.type==='auv'&&raw.z===undefined)v.z=Math.max(v.z,-waterDepth(map,v.x,v.y)+1.3);
      if(v.type==='uav'&&raw.z===undefined)v.z=Math.max(v.z,terrainCeiling(map,v.x,v.y,landRadius)+2);
      const headings=v.variant==='ultra'&&raw.heading===undefined?[base.heading,90,0,45,135]:[v.heading];
      found=headings.some(heading=>{
        v.heading=heading;
        return !fixedObstacle(map,v)&&!placed.some(other=>hullSeparation(v,other)<=1e-5);
      });
      if(found)break;
      if(fixed===2)break;
    }
    if(!found)throw new RangeError(v.id+' 找不到满足边界、水深、高度与间距的布设位置');
    placed.push(v);
  }
}
function applyLayout(state,map,layout=[],phase,specs){
  if(!Array.isArray(layout))throw new TypeError('初始布置必须是载具列表');
  const records=new Map(),vs=state.vessels;
  for(const record of layout){
    if(!record||typeof record!=='object'||Array.isArray(record)||!vs.some(v=>v.id===record.id))throw new RangeError('布置包含未知设备');
    if(records.has(record.id))throw new RangeError('设备位置重复 · '+record.id);
    const saved={id:record.id};
    for(const key of Object.keys(record)){
      if(key==='id')continue;
      if(!['x','y','z','heading'].includes(key)||!Number.isFinite(record[key])||(['x','y'].includes(key)&&Math.abs(record[key])>1e7))throw new TypeError('无效的位置或角度 · '+record.id+' / '+key);
      saved[key]=key==='heading'?mod(record[key],360):record[key];
    }
    records.set(saved.id,saved);
  }
  if(specs)locateFleet(state,map,specs,records);
  for(const v of vs){
    const pose=records.get(v.id);
    if(pose){
      Object.assign(v,pose);
      if(!mobile(v)&&v.z!==0)throw new RangeError('水面船舶的高度须为 0 m · '+v.id);
      if(v.station&&v.id!==state.arrival?.cargoId)Object.assign(v.station,{x:v.x,y:v.y,z:v.z,heading:v.heading});
      else if(!v.station){
        v.wp=mod(Math.floor(v.course.dir*routePhase(v)*ROUTE_SIZE/TAU)+1,ROUTE_SIZE);
        if(!state.race)v.waypoint=v.route[v.wp];
      }
    }
    if(v.variant==='ultra'&&!v.station&&map.unbounded){
      const heading=v.heading*RAD,radius=v.radius*2;
      v.course={dir:-1,lane:0,offset:0,cx:v.x+radius*Math.cos(heading),cy:v.y-radius*Math.sin(heading),rx:radius,ry:radius};
      v.route=Array.from({length:ROUTE_SIZE},(_,i)=>coursePoint(v.course,-TAU*i/ROUTE_SIZE));
      v.wp=mod(Math.floor(-routePhase(v)*ROUTE_SIZE/TAU)+1,ROUTE_SIZE);
      v.waypoint=v.route[v.wp];
    }
    if(specs&&v.station&&v.id!==state.arrival?.cargoId)Object.assign(v.station,{x:v.x,y:v.y,z:v.z,heading:v.heading});
    if(!specs&&v.type==='auv'&&pose?.z===undefined){
      let shallow=waterDepth(map,v.x,v.y);
      for(let i=0;i<8;i++){
        const a=i*TAU/8;
        shallow=Math.min(shallow,waterDepth(map,v.x+6*Math.sin(a),v.y+6*Math.cos(a)));
      }
      v.z=Math.max(v.z,-shallow+1);
    }
    if(v.station&&mobile(v))v.station.z=v.z;
    const flow=flowAt(v.x,v.y,0,state.env,phase),drift=medium(v,state.env,0,phase,flow);
    v.mediumX=drift.x;v.mediumY=drift.y;
    if(pose||specs){
      const a=v.heading*RAD;
      v.vx=v.speed*Math.sin(a)+(v.station?0:flow.x);
      v.vy=v.speed*Math.cos(a)+(v.station?0:flow.y);
      v.sog=Math.hypot(v.vx,v.vy);v.cog=v.sog>.0001?bearing(v.vx,v.vy):v.heading;
    }
    v.trail=[{x:v.x,y:v.y,z:v.z,heading:v.heading,time:state.time}];
  }
  if(records.size){
    for(let i=0;i<vs.length;i++){
      const v=vs[i],hit=fixedObstacle(map,v);
      if(hit)throw new RangeError(v.id+' 初始位置不满足水深、高度、岸线或边界要求');
      for(let j=0;j<i;j++)if(hullSeparation(v,vs[j])<=0)throw new RangeError(v.id+' 与 '+vs[j].id+' 的初始位置重叠');
    }
  }
  return [...records.values()];
}

export class MarineSim {
  constructor(options={}) {this.reset(options);}
  reset(options={}) {
    if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('配置须为对象');
    const o={map:'harbor',scenario:'escort',hydro:'ripple',seed:1,predictiveYield:true,...this.options,...options};
    if((options.scenario==='arrival'||presetKind(options.scenario))&&options.map===undefined&&this.options?.scenario!==o.scenario)o.map='ocean';
    const map=choose(o,'map',MAPS),scenario=choose(o,'scenario',SCENARIOS),hydro=choose(o,'hydro',HYDRO);
    if(!Number.isSafeInteger(o.seed)) throw new TypeError('seed must be an integer');
    const weather=choose({weather:o.weather??'clear'},'weather',WEATHER);
    const customEnv=normalizeEnvironment(options.env??{});
    if(typeof o.predictiveYield!=='boolean')throw new TypeError('predictiveYield must be boolean');
    const sameRoster=map===this.options?.map&&scenario===this.options?.scenario;
    const fleetInput=options.fleet!==undefined?options.fleet:sameRoster?this.options.fleet:null;
    const fleet=fleetInput==null?null:normalizeFleet(fleetInput);
    const oldIds=this.options?.fleet?.map(v=>v.id).join('|');
    const compatible=sameRoster&&oldIds===fleet?.map(v=>v.id).join('|');
    const layout=options.layout!==undefined?options.layout:compatible?this.options.layout:[];
    const missionInput=options.mission!==undefined?options.mission:compatible?this.options.mission:null;
    if(missionInput!=null&&scenario==='regatta')throw new RangeError('航标赛与自定义采样任务请分别配置');
    const surveyMode=Boolean(presetKind(scenario)||missionInput!=null);
    const m=MAPS[map], {id,name,...env}=HYDRO[hydro];
    const phase=(Math.imul(o.seed|0,1664525)+1013904223>>>0)/4294967296*TAU;
    Object.assign(env,{wavePeriod:BASE_PERIOD,waveDir:env.windDir,currentProfile:[],currentVariation:1});
    if(options.weather!=null)Object.assign(env,WEATHER[weather].env);
    else if(this.state?.hydro===hydro&&this.state?.weather===weather)Object.assign(env,structuredClone(this.state.env));
    Object.assign(env,customEnv);
    const state={time:0,step:0,map,scenario,hydro,weather,seed:o.seed,env,vessels:[],events:[],collisions:0};
    const race=scenario==='regatta'?createRace(m):null;
    state.race=race;
    state.arrival=scenario==='arrival'&&!surveyMode?{station:{x:42,y:-44},phase:'inbound',dwell:0,requiredDwell:12,completedAt:null,observations:[],stoppedAt:null}:null;
    const specs=fleet??PRESET_FLEETS[scenario];
    const catalog=[...HULLS,...DOMAIN_VEHICLES];
    const defaults=scenario==='arrival'?[HULLS[0],HULLS[1],HULLS[3],...DOMAIN_VEHICLES]:race?RACE_HULLS:HULLS;
    const hulls=specs?specs.map((v,i)=>{
      const b=catalog.find(h=>h.type===v.type&&h.id===v.id)??catalog.find(h=>h.type===v.type);
      return {...resizeHull(b,v.variant??'standard'),id:v.id,name:v.name??(v.variant==='ultra'?'超大型货船':b.id===v.id?b.name:v.id),lane:(i%3-1)*15,offset:TAU*i/specs.length};
    }):defaults.map(h=>({...h,variant:'standard'}));
    if(race&&specs){
      if(hulls.length<2||hulls.some(v=>v.type!=='usv'))throw new RangeError('航标赛需要至少两艘水面无人艇');
      const split=Math.ceil(hulls.length/2);
      hulls.forEach((v,i)=>{
        const teamIndex=i<split?0:1,team=RACE_TEAMS[teamIndex];
        Object.assign(v,{team:team.id,teamName:team.name,teamIndex,teamCount:teamIndex?hulls.length-split:split,slot:teamIndex?i-split:i,color:team.color});
      });
    }
    if(state.arrival){
      const ship=hulls.find(h=>h.type==='cargo');
      if(!ship||!hulls.some(h=>h.type==='usv'||h.type==='uav'))throw new RangeError('到港核验需有货轮和一台水面或空中观测设备');
      state.arrival.cargoId=ship.id;
    }
    for(const [i,h] of hulls.entries()) {
      const course=routeConfig(h,m,scenario);
      const startAngle=race?Math.PI/4:1.42;
      const a=startAngle+(course.offset??0)+(phase-1.48)*(race ? .025 : .12);
      const justDocking=state.arrival?.cargoId===h.id;
      const stationControl=Boolean(state.arrival||surveyMode||mobile(h)||(h.variant==='ultra'&&!m.unbounded));
      const largeSpawn=h.variant==='ultra'?(m.unbounded?{x:-42,y:-150,z:0,heading:90}:{x:0,y:-56,z:0,heading:90}):null;
      const authored=largeSpawn??(state.arrival?surveyStart(h)??(justDocking?{x:-154,y:-44,z:0,heading:90}:null):null);
      const {x,y}=authored||coursePoint(course,a),z=authored?.z??(h.type==='auv'?-6:h.type==='uav'?26:0);
      const heading=authored?.heading??bearing(-course.dir*course.rx*Math.sin(a),course.dir*course.ry*Math.cos(a));
      const route=Array.from({length:ROUTE_SIZE},(_,i)=>coursePoint(course,course.dir*TAU*i/ROUTE_SIZE));
      const wp=mod(Math.floor(course.dir*a*ROUTE_SIZE/TAU)+1,ROUTE_SIZE);
      const surveyShip=scenario==='rendezvous'&&h.type==='cargo'&&h.variant!=='ultra';
      const speed=stationControl?(justDocking?3.05:surveyShip?1.65:0):h.type==='cargo'?2.15:2.55;
      const power=(speed/h.maxSpeed)**2,flow=flowAt(x,y,0,env,phase);
      const vx=speed*Math.sin(heading*RAD)+flow.x,vy=speed*Math.cos(heading*RAD)+flow.y;
      const progress=race?{raceNext:mod(Math.floor(a*race.gatesPerLap/TAU)+1,race.gatesPerLap),raceLaps:0,raceGates:0}:{};
      const station=stationControl?(justDocking?{...state.arrival.station,z:0,heading:90}:{x,y,z,heading}):null;
      const waypoint=station??(race?race.teams[h.teamIndex].gates[progress.raceNext]:route[wp]);
      const ge=stationControl?speed*Math.sin(heading*RAD):vx,gn=stationControl?speed*Math.cos(heading*RAD):vy;
      state.vessels.push({...h,...progress,x,y,z,vx:ge,vy:gn,vz:0,heave:0,heaveRate:0,pitch:0,roll:0,vertical:0,mediumX:flow.x,mediumY:flow.y,station,heading,speed,turnRate:0,sog:Math.hypot(ge,gn),cog:speed||!stationControl?bearing(ge,gn):heading,sway:0,r:0,power,
        helm:0,rudder:0,throttle:power,mode:'auto',course,trail:[{x,y,z,heading,time:0}],route,wp,waypoint,distance:0,collided:false,contact:'',lastEvent:-100,avoidControl:null,navStatus:'track'});
    }
    const savedLayout=applyLayout(state,m,layout,phase,specs);
    const mission=makeMission(missionInput,presetKind(scenario),m,state.vessels,fixedObstacle,hullSeparation);
    state.mission=mission?.state??null;
    if(mission){
      state.vessels.forEach(v=>{v.baseStation={x:v.x,y:v.y,z:v.z,heading:v.heading};v.station={...v.baseStation};});
      selectStations(state.mission,state.vessels,0);
    }
    this.options={map,scenario,hydro,weather,seed:o.seed,predictiveYield:o.predictiveYield,layout:savedLayout,...(fleet?{fleet}:{}),...(mission?{mission:mission.config}:{})};
    this.phase=phase;this.state=state;
    this.log('reset','仿真已初始化');
    return this.observe();
  }
  log(type,message,vessel='') {
    this.state.events.push({time:this.state.time,type,message,vessel});
    if(this.state.events.length>80)this.state.events.shift();
  }
  vessel(id) {
    const v=this.state.vessels.find(v=>v.id===id);
    if(!v) throw new RangeError('Unknown vessel: '+id);
    return v;
  }
  configuration() {
    return structuredClone({fleet:null,mission:null,...this.options,env:this.state.env});
  }
  fork(){
    const branch=Object.create(MarineSim.prototype);
    branch.options=structuredClone(this.options);
    branch.state=structuredClone(this.state);
    branch.phase=this.phase;
    return branch;
  }
  forecast(actions={},n=1){return this.fork().step(actions,n);}
  setControl(id,mode) {
    if(!['auto','model','manual'].includes(mode))throw new RangeError('Unknown control mode');
    const v=this.vessel(id);
    if(v.mode!==mode) {v.mode=mode;v.avoidControl=null;v.navStatus=mode==='auto'?'track':mode;this.log('control',id+' · '+({auto:'自动航行',model:'模型控制',manual:'手动驾驶'})[mode],id);}
    return v.mode;
  }
  setHydro(hydro) {
    choose({hydro},'hydro',HYDRO);
    const {id,name,...params}=HYDRO[hydro];
    this.state.hydro=hydro;
    this.options.hydro=hydro;
    this.setEnvironment({...params,waveDir:params.windDir,wavePeriod:BASE_PERIOD});
    this.log('environment','水况已切换 · '+name);
  }
  setWeather(id){
    const weather=choose({weather:id},'weather',WEATHER);
    this.setEnvironment(WEATHER[weather].env);
    this.state.weather=this.options.weather=weather;this.log('weather','已应用天气 · '+WEATHER[weather].name);
    return structuredClone(this.state.env);
  }
  currentAt(x,y,z=0) {
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)) throw new TypeError('Coordinates must be finite');
    const water=flowAt(x,y,this.state.time,this.state.env,this.phase);
    return depthCurrent(water,this.state.env,z);
  }
  setEnvironment(params) {
    const changes=normalizeEnvironment(params);
    Object.assign(this.state.env,changes);
    for(const v of this.state.vessels){
      const drift=medium(v,this.state.env,this.state.time,this.phase,this.currentAt(v.x,v.y));
      v.mediumX=drift.x;v.mediumY=drift.y;
    }
    return structuredClone(this.state.env);
  }
  step(actions={},n=1) {
    if(!Number.isInteger(n)||n<0||n>10000) throw new RangeError('n must be an integer in [0, 10000]');
    if(!actions||typeof actions!=='object'||Array.isArray(actions))throw new TypeError('Expected vessel-keyed action dictionary');
    const controls=Object.entries(actions).map(([id,raw])=>{
      const v=this.vessel(id);return {v,values:normalizedAction(raw,v)};
    });
    for(const {v,values} of controls) {
      Object.assign(v,values);
      if(v.mode==='auto')this.setControl(v.id,'model');
    }
    for(let i=0;i<n;i++) this.tick();
    return this.observe();
  }
  tick() {
    const s=this.state,m=MAPS[s.map],vs=s.vessels,cargo=vs.find(v=>v.type==='cargo'),old=vs.map(v=>[v.x,v.y,v.heading,v.distance,v.z]);
    for(const v of vs)if(v.mode==='auto'){
      if(mobile(v))guideSurvey(v,s.env,s.time,this.phase,this.currentAt(v.x,v.y));
      else if(!v.station)guide(v,cargo,s.env,s.time,this.phase,s.scenario,vs);
    }
    if(!s.mission&&this.options.predictiveYield && (s.scenario==='escort'||s.scenario==='transit'||(!s.race&&vs.some(v=>v.keelMargin)))) {
      vs.forEach((v,i)=>{if(v.mode==='auto'&&v.type==='usv')applyYield(v,s,this.phase,i);});
    }
    for(const v of vs){
      if(mobile(v))moveMobile(v,s.env,s.time,this.phase,this.currentAt(v.x,v.y),DT);
      else if(v.mode==='auto'&&v.station)moveAtStation(v,this.currentAt(v.x,v.y),s.env,s.time,this.phase,DT);
      else move(v,s.env,s.time,this.phase);
    }
    const contacts=vs.map(v=>fixedObstacle(m,v));
    for(let i=0;i<vs.length;i++)for(let j=i+1;j<vs.length;j++) {
      if(hullSeparation(vs[i],vs[j])<0) {
        contacts[i]=vs[j].id;contacts[j]=vs[i].id;
      }
    }
    s.step++;s.time=s.step*DT;
    for(let i=0;i<vs.length;i++) {
      const v=vs[i],contact=contacts[i];
      if(contact) {
        [v.x,v.y,v.heading,v.distance,v.z]=old[i];
        v.vx=v.vy=v.vz=v.speed=v.sog=v.turnRate=v.r=v.sway=0;
        v.cog=v.heading;
        if(!v.contact && s.time-v.lastEvent>2) {
          v.lastEvent=s.time;s.collisions++;
          const reason=({boundary:'抵达水域边界',shore:'岸线接触',shoal:'进入浅滩',dock:'码头接触',terrain:'抵达地形净空限',ceiling:'抵达飞行高度上限',surface:'抵达安全潜深上限'})[contact]||('与 '+contact+' 接触');
          this.log('contact',v.id+' · '+reason,v.id);
        }
      }
      v.contact=contact;v.collided=Boolean(contact);
      if(!mobile(v))surfaceAttitude(v,s.env,s.time,this.phase,DT);
      if(!v.station&&!mobile(v)){
        v.wp=mod(Math.floor(v.course.dir*routePhase(v)*ROUTE_SIZE/TAU)+1,ROUTE_SIZE);
        if(s.race)this.updateRace(v,old[i]);else v.waypoint=v.route[v.wp];
      }
      if(s.step%12===0 && (!v.collided || v.trail.length===1)) {
        v.trail.push({x:v.x,y:v.y,z:v.z,heading:v.heading,time:s.time});if(v.trail.length>140)v.trail.shift();
      }
    }
    if(s.arrival)this.updateArrival();
    if(s.mission&&s.mission.status==='active'){
      surveyStep(s.mission,vs,s.time,DT);
      if(s.mission.status!=='active')this.log('mission',s.mission.status==='success'?(s.mission.kind==='rendezvous'?'各船已在约定站位共同完成观测':'观测任务完成'):'观测任务超时');
    }
  }
  updateArrival(){
    const s=this.state,a=s.arrival;
    if(a.phase==='complete')return;
    const cargo=this.vessel(a.cargoId),sep=Math.hypot(cargo.x-a.station.x,cargo.y-a.station.y);
    if(sep>4||cargo.sog>.32||cargo.collided){a.phase='inbound';a.dwell=0;a.stoppedAt=null;return;}
    if(a.phase==='inbound'){
      a.phase='holding';a.stoppedAt=s.time;this.log('arrival','货轮已按预约抵达观测站并自主停驻',cargo.id);
    }
    // Station confirmation uses a cooperative radio acknowledgement from a surface/air observer.
    const seen=s.vessels.filter(v=>v.type!=='cargo'&&v.type!=='auv'&&!v.collided&&Math.hypot(v.x-cargo.x,v.y-cargo.y,v.z)<110);
    a.observations=seen.map(v=>v.id);
    a.dwell=seen.length?Math.min(a.requiredDwell,a.dwell+DT):0;
    if(a.dwell>=a.requiredDwell-1e-7){a.dwell=a.requiredDwell;a.phase='complete';a.completedAt=s.time;this.log('verified','已收到停驻确认，完成到港核验');}
  }
  updateRace(v,previous) {
    const race=this.state.race,team=race.teams[v.teamIndex],gate=team.gates[v.raceNext];
    const [oldX,oldY]=previous,r=race.gateRadius;
    const before=Math.hypot(oldX-gate.x,oldY-gate.y),after=Math.hypot(v.x-gate.x,v.y-gate.y);
    const displacement=Math.hypot(v.x-oldX,v.y-oldY);
    if(!v.collided && before>r && after<=r && displacement<=(v.maxSpeed+5)*DT) {
      const a=TAU*v.raceNext/race.gatesPerLap;
      const along=(v.x-oldX)*(-v.course.rx*Math.sin(a))+(v.y-oldY)*v.course.ry*Math.cos(a);
      if(along>0) {
        team.score++;v.raceGates++;
        // A lap ends when the boat returns to its first scored gate.
        const laps=Math.floor((v.raceGates-1)/race.gatesPerLap);
        team.laps+=laps-v.raceLaps;v.raceLaps=laps;
        this.log('gate',v.id+' 通过航标 '+(v.raceNext+1)+' · '+v.teamName+' +1',v.id);
        v.raceNext=(v.raceNext+1)%race.gatesPerLap;
      }
    }
    v.waypoint=team.gates[v.raceNext];
  }
  observe() {
    const s=this.state;
    const vessels=s.vessels.map(v=>{
      const {id,name,type,length,beam,draft,maxSpeed,x,y,heading,speed,sog,cog,sway,turnRate,rudder,throttle,mode,collided,contact,wp,distance}=v;
      const raceData=s.race?{team:v.team,teamName:v.teamName,raceNext:v.raceNext,raceGates:v.raceGates,raceLaps:v.raceLaps}:{};
      return {id,name,type,variant:v.variant??'standard',length,beam,draft,maxSpeed,height:v.height??(v.type==='cargo'?8:2.8),x,y,z:v.z,heave:v.heave,vz:v.vz,vx:v.vx,vy:v.vy,pitch:v.pitch,roll:v.roll,vertical:v.vertical,mediumVelocity:{x:v.mediumX,y:v.mediumY},heading,speed,sog,cog,sway,turnRate,rudder,throttle,mode,collided,contact,wp,distance,waypoint:{...v.waypoint},navStatus:v.navStatus,...raceData};
    });
    const race=s.race&&{...s.race,teams:s.race.teams.map(team=>({...team,gates:team.gates.map(g=>({...g}))}))};
    return {time:s.time,step:s.step,seed:s.seed,predictiveYield:this.options.predictiveYield,map:s.map,scenario:s.scenario,hydro:s.hydro,weather:s.weather,env:structuredClone(s.env),mission:structuredClone(s.mission),vessels,race,arrival:s.arrival?{...s.arrival,station:{...s.arrival.station},observations:[...s.arrival.observations]}:null,collisions:s.collisions,events:s.events.map(e=>({...e}))};
  }
  /** Sample static-control futures with fixed shoreline clearance and constant-velocity traffic.
   * The returned endpoints approximate an envelope; they are not a certified reachable set.
   */
  envelope(id,horizon=12) {
    const s=this.state,m=MAPS[s.map],v=this.vessel(id),points=[];
    if(!Number.isFinite(horizon)||horizon<=0||horizon>45)throw new RangeError('horizon must be in (0,45]');
    for(const throttle of [0,.45,1])for(const rudder of [-1,-.5,0,.5,1]) {
      const copy={...v,throttle,rudder,mode:'model'};
      const n=Math.ceil(horizon/DT);
      let valid=true;
      for(let i=0;i<n;i++) {
        if(mobile(copy)){
          const t=s.time+i*DT,flow=flowAt(copy.x,copy.y,t,s.env,this.phase);
          moveMobile(copy,s.env,t,this.phase,flow,DT);
        }else move(copy,s.env,s.time+i*DT,this.phase);
        if(fixedObstacle(m,copy)) {valid=false;break;}
        const t=(i+1)*DT;
        for(const other of s.vessels) {
          if(other.id===id)continue;
          const h=other.cog*RAD;
          const predicted={...other,x:other.x+other.sog*Math.sin(h)*t,y:other.y+other.sog*Math.cos(h)*t,z:other.z+other.vz*t};
          if(hullSeparation(predicted,copy)<=0) {valid=false;break;}
        }
        if(!valid)break;
      }
      if(valid)points.push({x:copy.x,y:copy.y,z:copy.z,rudder,throttle});
    }
    return points;
  }
}
