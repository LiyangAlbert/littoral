// Civilian survey objectives on fixed, published sampling sites. All clocks are simulation seconds.
import {numberIn,record} from './scenario-config.mjs';
const kinds={rendezvous:'rendezvous',waypoints:'waypoints',coverage:'area',buoys:'buoys'};
const finite=(v,label)=>numberIn(v,-1e7,1e7,label);
const distance=(v,p)=>Math.hypot(v.x-p.x,v.y-p.y,p.z===undefined?0:v.z-p.z);
export function presetKind(scenario){return kinds[scenario]??null;}
function standardPoints(kind){
  if(kind==='waypoints')return [{x:-55,y:-64},{x:7,y:-62},{x:63,y:-50}];
  return [{x:-48,y:-49,open:0},{x:65,y:-48,open:9},{x:18,y:-65,open:22}];
}
// A deep-draft ship retains its checked berth. Smaller craft reserve short, disjoint approach lanes.
function deepBerthMeeting(vs,map,obstacle,separation){
  const lanes=new Map(vs.map(v=>[v.id,v]));
  return vs.map(v=>{
    let target={x:v.x,y:v.y,vehicleId:v.id};
    if(v.keelMargin)return target;
    const yaw=v.heading*Math.PI/180,fx=Math.sin(yaw),fy=Math.cos(yaw);
    for(const advance of [28,16,8]){
      const lane={...v,x:v.x+fx*advance/2,y:v.y+fy*advance/2,length:v.length+advance+6,beam:v.beam+6};
      if([...lanes.values()].some(other=>other.id!==v.id&&separation(lane,other)<3))continue;
      if([.25,.5,.75,1].some(f=>obstacle(map,{...v,x:v.x+fx*advance*f,y:v.y+fy*advance*f})))continue;
      target={x:v.x+fx*advance,y:v.y+fy*advance,vehicleId:v.id};
      lanes.set(v.id,lane);break;
    }
    return target;
  });
}
// All participants receive their own stationary, chart-fixed berth before departure.
function rendezvousSites(vs,map,obstacle,separation){
  if(vs.some(v=>v.keelMargin))return deepBerthMeeting(vs,map,obstacle,separation);
  const primary=[[-68,-34],[-22,-38],[28,-44],[84,-30]];
  const surveyShip=vs.find(v=>v.type==='cargo');
  const others=vs.filter(v=>v!==surveyShip);
  const arranged=[];
  const grid=[];
  for(const y of [-90,-40,25,80,130,-140])for(const x of [-125,-76,-27,22,71,120,169,-174])grid.push([x,y]);
  return vs.map(v=>{
    const nominal=v===surveyShip?primary[3]:primary[others.indexOf(v)];
    const site=[...(nominal?[nominal]:[]),...grid].find(([x,y])=>{
      const hull={...v,x,y};
      return !obstacle(map,hull)&&arranged.every(other=>separation(hull,other)>10&&Math.hypot(other.x-x,other.y-y)>25);
    });
    if(!site)throw new RangeError('无法分配会合站位，请指定各船采样点 · '+v.id);
    const [x,y]=site;arranged.push({...v,x,y});
    return {x,y,vehicleId:v.id};
  });
}
function areaPoints(area,map){
  const {x,y,width,height,rows,cols}=area;
  if(!map.unbounded&&(Math.abs(x)+width/2>map.width/2||Math.abs(y)+height/2>map.height/2))throw new RangeError('测区超出地图边界');
  const points=[];
  for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
    const scan=row%2?cols-1-col:col;
    points.push({x:x+width*((scan+.5)/cols-.5),y:y+height*((row+.5)/rows-.5)});
  }
  return points;
}
function parseArea(raw={}){
  record(raw,'测区');
  const bounds={x:[-1e7,1e7],y:[-1e7,1e7],width:[1,5000],height:[1,5000],rows:[1,8],cols:[1,8]};
  const a={x:0,y:-69,width:140,height:52,rows:2,cols:3,...raw};
  for(const key of Object.keys(a)){
    if(!Object.hasOwn(bounds,key))throw new RangeError('未知测区字段 · '+key);
    numberIn(a[key],...bounds[key],key);
  }
  if(!Number.isInteger(a.rows)||!Number.isInteger(a.cols))throw new RangeError('采样网格行列须为整数');
  return a;
}
export function makeMission(raw,preset,map,vs,obstacle,separation){
  if(raw==null&&!preset)return null;
  const src=record(raw??{},'任务');
  const kind=src.kind??preset??'waypoints';
  const joint=kind==='rendezvous';
  if(!joint&&!['waypoints','area','buoys'].includes(kind))throw new RangeError('未知任务类型');
  const timeout=numberIn(src.timeout??(joint?150:240),.1,86400,'任务时限');
  const dwell=numberIn(src.dwell??(joint?8:3),0,timeout,'观测时长');
  const radius=numberIn(src.radius??(joint?6:12),.1,1000,'观测半径');
  const area=kind==='area'?parseArea(src.area):null;
  if(src.area!==undefined&&!area)throw new RangeError('此任务不使用网格测区');
  const input=src.points??(joint?rendezvousSites(vs,map,obstacle,separation):area?areaPoints(area,map):standardPoints(kind));
  if(!Array.isArray(input)||!input.length||input.length>64)throw new RangeError('任务须有 1 至 64 个观测点');
  const assigned=new Map();
  const sites=input.map((p,index)=>{
    record(p,'观测点');const x=finite(p.x,'东向坐标'),y=finite(p.y,'北向坐标');
    const site={x,y};
    if(p.z!==undefined)site.z=numberIn(p.z,-12000,120,'观测点高度');
    if(p.vehicleId!==undefined&&p.vehicleId!==null&&p.vehicleId!==''){
      if(!vs.some(v=>v.id===p.vehicleId))throw new RangeError('观测点引用未知设备 · '+p.vehicleId);
      site.vehicleId=p.vehicleId;
    }
    if(joint){
      if(!site.vehicleId||assigned.has(site.vehicleId))throw new RangeError('联合会合的每个站位须指定不同的参与载具');
      const v=vs.find(v=>v.id===site.vehicleId),berth={...v,x,y,z:site.z??v.z};
      if([...assigned.values()].some(other=>separation(berth,other)<=1))throw new RangeError('会合站位之间须留有安全间距');
      assigned.set(v.id,berth);
    }
    const open=numberIn(p.open??0,0,timeout,'观测开始时间');
    const close=numberIn(p.close??timeout,open,timeout,'观测截止时间');
    const requiredDwell=numberIn(p.dwell??dwell,0,timeout,'观测时长');
    if(close-open+1e-9<requiredDwell)throw new RangeError('观测窗口短于驻留要求 · P'+(index+1));
    Object.assign(site,{radius:numberIn(p.radius??radius,.1,1000,'观测半径'),dwell:requiredDwell,open,close});
    // Visibility-only targets with no Z use each observer's working altitude/depth.
    const usable=vs.filter(v=>!site.vehicleId||site.vehicleId===v.id).filter(v=>{
      const z=site.z??v.z;
      if(v.type!=='auv'&&v.type!=='uav'&&z!==0)return false;
      return !obstacle(map,{...v,x,y,z});
    }).map(v=>v.id);
    if(!usable.length)throw new RangeError('观测点没有可用的载具或位置超出可航范围 · P'+(index+1));
    return {site,usable};
  });
  const required=numberIn(src.required??sites.length,1,sites.length,'完成点数');
  if(!Number.isInteger(required))throw new RangeError('完成点数须为整数');
  let rendezvous=null;
  if(joint){
    if(required!==sites.length||required<2)throw new RangeError('联合会合至少有两个站位，所有参与载具须同时到位');
    const meetStart=Math.max(...sites.map(s=>s.site.open)),meetEnd=Math.min(...sites.map(s=>s.site.close));
    const holdTime=Math.max(...sites.map(s=>s.site.dwell));
    if(meetEnd-meetStart+1e-9<holdTime)throw new RangeError('会合时间窗须允许所有载具同时观测');
    rendezvous={phase:'approach',onStation:0,hold:0,dwell:holdTime,open:meetStart,close:meetEnd};
  }
  const config={kind,radius,dwell,timeout,...(src.required!==undefined?{required}:{}),...(area?{area}:{})};
  if(!area&&!joint||src.points){
    // Preserve inheritance: editing the global dwell/radius changes every point without an override.
    config.points=sites.map(({site},i)=>{
      const p={x:site.x,y:site.y};
      for(const key of ['z','vehicleId','radius','dwell','open','close'])if(input[i][key]!=null&&site[key]!==undefined)p[key]=site[key];
      return p;
    });
  }
  // Balance unassigned sites across survey vehicles using travel time plus the current workload.
  const workload=new Map(vs.map(v=>[v.id,0]));
  const points=sites.map(({site,usable},i)=>{
    const choice=vs.filter(v=>usable.includes(v.id)).sort((a,b)=>{
      const cost=v=>workload.get(v.id)+distance(v,site)/Math.max(.2,v.maxSpeed);
      return cost(a)-cost(b);
    })[0];
    workload.set(choice.id,workload.get(choice.id)+site.dwell+32);
    return {...site,id:'P'+String(i+1).padStart(2,'0'),eligible:usable,pilot:choice.id,done:false,progress:0,observedBy:null,completedAt:null,...(joint?{onStation:false}:{})};
  });
  return {config,state:{kind,status:'active',points,required,completed:0,timeout,completedAt:null,elapsed:0,...rendezvous,...(area?{area:{...area}}:{})}};
}
export function selectStations(m,vs,t){
  if(!m)return;
  const first=m.points.find(p=>!p.done);
  for(const v of vs){
    if(!v.baseStation)continue;
    if(m.kind==='rendezvous'){
      const berth=m.points.find(p=>p.vehicleId===v.id);
      if(berth&&v.missionPoint!==berth.id){
        v.station={x:berth.x,y:berth.y,z:berth.z??v.baseStation.z,heading:v.baseStation.heading};
        v.missionPoint=berth.id;
      }
      v.waypoint=v.station;
      continue;
    }
    const candidates=m.status==='active'?m.points.filter(p=>!p.done&&p.close>=t&&p.pilot===v.id&&(m.kind!=='waypoints'||p===first)):[];
    const next=candidates.find(p=>p.open<=t)??candidates[0];
    if(next&&next.id!==v.missionPoint){
      v.station={x:next.x,y:next.y,z:next.z??v.baseStation.z,heading:v.baseStation.heading};
      v.missionPoint=next.id;
    }else if(!next&&v.missionPoint){
      v.station={x:v.x,y:v.y,z:v.z,heading:v.heading};
      v.missionPoint=null;
    }
    v.waypoint=v.station;
  }
}
function jointObservation(m,vs,t,dt){
  // A simultaneous observation starts when every assigned vessel has settled at its own station.
  let onStation=0;
  for(const p of m.points){
    const v=vs.find(v=>v.id===p.vehicleId);
    p.onStation=!v.collided&&distance(v,p)<=p.radius&&Math.hypot(v.sog,v.vz)<=.42;
    p.observedBy=p.onStation?v.id:null;
    if(p.onStation)onStation++;
  }
  m.onStation=onStation;
  const ready=onStation===m.required&&t>=m.open&&t-dt<m.close;
  m.phase=ready?'holding':'approach';
  const duration=Math.max(0,Math.min(t,m.close)-Math.max(t-dt,m.open));
  m.hold=ready?Math.min(m.dwell,m.hold+duration):0;
  for(const p of m.points)p.progress=Math.min(p.dwell,m.hold);
  if(ready&&m.hold>=m.dwell-1e-8){
    m.phase='complete';m.status='success';m.hold=m.dwell;m.completed=m.required;m.completedAt=t;
    for(const p of m.points){p.done=true;p.progress=p.dwell;p.completedAt=t;}
  }else if(t+1e-9>=m.close){
    m.phase='timeout';m.status='timeout';m.completedAt=t;
  }
}
export function surveyStep(m,vs,t,dt){
  if(m.status!=='active')return;
  m.elapsed=t;
  if(m.kind==='rendezvous'){jointObservation(m,vs,t,dt);return;}
  const busy=new Set(),first=m.points.find(p=>!p.done);
  for(const p of m.points){
    if(p.done||m.kind==='waypoints'&&p!==first)continue;
    if(t<p.open||t-dt>=p.close){p.progress=0;p.observedBy=null;continue;}
    const inRange=v=>!v.collided&&!busy.has(v.id)&&p.eligible.includes(v.id)&&distance(v,p)<=p.radius;
    const observer=vs.find(v=>v.id===p.observedBy&&inRange(v))??vs.find(inRange);
    if(!observer){p.progress=0;p.observedBy=null;continue;}
    if(p.observedBy!==observer.id)p.progress=0;
    p.observedBy=observer.id;busy.add(observer.id);
    p.progress=Math.min(p.dwell,p.progress+Math.max(0,Math.min(t,p.close)-Math.max(t-dt,p.open)));
    if(p.progress>=p.dwell-1e-8){
      p.done=true;p.progress=p.dwell;p.completedAt=t;m.completed++;
      if(m.completed===m.required)break;
    }
  }
  if(m.completed>=m.required){m.status='success';m.completedAt=t;}
  else if(t+1e-9>=m.timeout||m.points.filter(p=>p.done||p.close>t).length<m.required){
    m.status='timeout';m.completedAt=t;
  }
  selectStations(m,vs,t);
}
