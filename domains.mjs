// Reduced-order research vehicles. Coordinates are east, north, up, with north-clockwise yaw.
import {BASE_PERIOD,depthCurrent} from './scenario-config.mjs';
const RAD=Math.PI/180;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const headingOf=(e,n)=>(Math.atan2(e,n)/RAD+360)%360;
const delta=(a,b)=>((a-b+540)%360)-180;
const smooth=(rate,dt)=>1-Math.exp(-rate*dt);

export const DOMAIN_VEHICLES=[
  {id:'AUV-01',name:'潜航一号',type:'auv',length:3.4,beam:.50,height:.50,draft:.25,accel:.65,lag:1.8,maxSpeed:2.8,maxVertical:.9,radius:4.6,color:'#dd9952'},
  {id:'UAV-01',name:'观澜一号',type:'uav',length:1.15,beam:1.35,height:.42,draft:.21,accel:3.6,lag:.58,maxSpeed:12,maxVertical:3.6,radius:1.8,color:'#858faa'}
];

const STATIONS={
  'USV-01':[-45,-93,0,35], 'USV-02':[75,28,0,230], 'CARGO-01':[-154,-44,0,90],
  'AUV-01':[-41,-15,-8,82], 'UAV-01':[39,-63,32,305]
};
export function surveyStart(v){
  const pose=Object.hasOwn(STATIONS,v.id)&&v.id.split('-')[0].toLowerCase()===v.type?STATIONS[v.id]:null;
  if(!pose)return null;
  const [x,y,z,heading]=pose;return {x,y,z,heading};
}
export function mobile(v){return v.type==='uav'||v.type==='auv';}

// Open-ocean shelf and submerged banks are evaluated over the continuous XY plane.
export function surveyedDepth(id,x,y){
  if(id==='ocean'){
    const shelf=13*Math.exp(-(((x+93)/108)**2+((y-99)/94)**2));
    const ridge=4.7*Math.sin(x/90+.4)*Math.cos(y/85);
    return 32+ridge+2.2*Math.cos((x+y)/110)-shelf;
  }
  const along=.80*x+.60*y,across=-.60*x+.80*y;
  const bank=(p,q,w,h)=>Math.exp(-(((along-p)/w)**2+((across-q)/h)**2));
  return Math.max(.75,15.8 +1.05*Math.sin(x/52+y/38)-14.8*bank(33,96,85,26)-14.0*bank(-125,102,47,21)-12.8*bank(111,-92,59,26));
}
export function terrainCeiling(map,x,y,landRadius){
  let high=0;
  for(const island of map.islands){
    const dx=x-island.x,dy=y-island.y,rad=landRadius(island,Math.atan2(dy,dx));
    const frac=clamp(1-Math.hypot(dx,dy)/rad,0,1);
    high=Math.max(high,island.height*Math.sqrt(frac));
  }
  return high;
}
export function medium(v,e,t,phase,water){
  if(v.type==='uav'){
    // A hovering survey multirotor corrects most of the steady wind; the uncorrected component drifts.
    const gust=e.windSpeed*(1+.13*Math.sin(t*.21+phase+v.y*.018))*(.82+.18*Math.log1p(Math.max(0,v.z))/Math.log(32));
    const angle=e.windDir*RAD;return {x:gust*Math.sin(angle),y:gust*Math.cos(angle)};
  }
  if(v.type!=='auv')return water;
  return depthCurrent(water,e,v.z);
}
function pose(v,dt,oldCourse){
  const heading=v.heading*RAD;
  v.sog=Math.hypot(v.vx,v.vy);v.cog=v.sog>.002?headingOf(v.vx,v.vy):oldCourse;
  const rx=v.vx-v.mediumX,ry=v.vy-v.mediumY;
  v.speed=Math.hypot(rx,ry);v.sway=rx*Math.cos(heading)-ry*Math.sin(heading);
  v.x+=v.vx*dt;v.y+=v.vy*dt;v.z+=v.vz*dt;
  v.distance+=Math.hypot(v.sog,v.vz)*dt;
}
// Sample a directional two-component wave field, averaged along the hull footprint.
// Pitch/roll are in degrees, heave in metres relative to the mean waterline.
export function surfaceAttitude(v,e,t,phase,dt){
  const waveDir=e.waveDir??e.windDir,h=v.heading*RAD,wind=waveDir*RAD;
  const omega=2*Math.PI/(e.wavePeriod??BASE_PERIOD),k1=omega*omega/9.81,k2=k1*1.75,f=Math.sin(wind),n=Math.cos(wind);
  const q1=k1*(v.x*f+v.y*n)-Math.sqrt(9.81*k1)*t+phase;
  const q2=k2*(v.x*Math.sin(wind+.64)+v.y*Math.cos(wind+.64))-Math.sqrt(9.81*k2)*t+phase*.5;
  const sinc=a=>Math.abs(a)<.001?1:Math.sin(a)/a;
  const encounter=(v.heading-waveDir)*RAD,filter1=sinc(.5*k1*v.length*Math.cos(encounter)),filter2=sinc(.5*k2*v.length*Math.cos(encounter-.64));
  const amp1=e.waveHeight*.34*filter1,amp2=e.waveHeight*.14*filter2;
  const tide=amp1*Math.sin(q1)+amp2*Math.sin(q2);
  const se=amp1*k1*Math.cos(q1)*f+amp2*k2*Math.cos(q2)*Math.sin(wind+.64);
  const sn=amp1*k1*Math.cos(q1)*n+amp2*k2*Math.cos(q2)*Math.cos(wind+.64);
  const rise=Math.atan(se*Math.sin(h)+sn*Math.cos(h))/RAD;
  const bank=Math.atan(-se*Math.cos(h)+sn*Math.sin(h))/RAD-clamp(v.r*v.speed*2.5,-5,5);
  const response=v.type==='cargo'?.76:1.75;
  v.heaveRate+=((tide-v.heave)*response*response-v.heaveRate*1.6*response)*dt;
  v.heave+=v.heaveRate*dt;
  v.pitch+=(rise-v.pitch)*smooth(response,dt);
  v.roll+=(bank-v.roll)*smooth(response*.85,dt);
}
export function moveMobile(v,e,t,phase,water,dt){
  const air=v.type==='uav',m=medium(v,e,t,phase,water),oldCourse=v.cog;
  v.mediumX=m.x;v.mediumY=m.y;
  v.power+=(v.throttle-v.power)*smooth(air?2.4:.85,dt);
  v.helm+=(v.rudder-v.helm)*smooth(air?3.4:1.5,dt);
  const maxYaw=(air?66:6+16*Math.min(1,v.speed/v.maxSpeed))/Math.sqrt(v.nominalScale??1);
  v.turnRate+=(v.helm*maxYaw-v.turnRate)*smooth((air?2.8:1.3)/Math.sqrt(v.nominalScale??1),dt);
  v.r=v.turnRate*RAD;v.heading=(v.heading+v.turnRate*dt+360)%360;
  const a=v.heading*RAD,flowFactor=air?.15:1;
  const ux=v.vx-m.x*flowFactor,uy=v.vy-m.y*flowFactor,u=Math.hypot(ux,uy);
  // Thrust is proportional to actuator state. Quadratic drag acts on velocity through the medium.
  let ax=v.accel*(v.power*Math.sin(a)-ux*u/(v.maxSpeed*v.maxSpeed));
  let ay=v.accel*(v.power*Math.cos(a)-uy*u/(v.maxSpeed*v.maxSpeed));
  if(air&&v.mode==='auto'&&v.station){
    const dx=v.station.x-v.x,dy=v.station.y-v.y;
    const throughX=clamp(dx*.46,-5,5)-m.x*flowFactor,throughY=clamp(dy*.46,-5,5)-m.y*flowFactor;
    ax=clamp(1.15*(throughX-ux),-v.accel,v.accel);
    ay=clamp(1.15*(throughY-uy),-v.accel,v.accel);
  }else if(air){
    // Multirotor flight controller damps lateral translation and arrests drift at zero forward command.
    const right=ux*Math.cos(a)-uy*Math.sin(a),hold=1-v.power;
    ax-=.8*right*Math.cos(a)+.58*hold*ux;ay+=.8*right*Math.sin(a)-.58*hold*uy;
  } else {
    const right=ux*Math.cos(a)-uy*Math.sin(a);
    ax-=.48*right*Math.cos(a);ay+=.48*right*Math.sin(a);
  }
  v.vx+=ax*dt;v.vy+=ay*dt;
  const setpoint=v.vertical*v.maxVertical,load=air?1-.11*Math.min(1,Math.hypot(ax,ay)/v.accel):1;
  const wave=air?0:e.waveHeight*.062*Math.exp(Math.min(0,v.z)/3)*Math.sin(t*1.6+v.x*.035);
  // Climb control includes buoyancy trim/hover compensation, actuator lag and vertical crossflow drag.
  const az=clamp((setpoint*load-v.vz)*(air?1.7:1.1) + (air?0:.014) +wave-.075*v.vz*Math.abs(v.vz),air?-2.8:-.58,air?2.8:.58);
  v.vz+=az*dt;pose(v,dt,oldCourse);
  const targetP=air?-clamp((ax*Math.sin(a)+ay*Math.cos(a))/9.81,-.55,.55)/RAD:Math.atan2(v.vz,Math.max(.8,v.speed))/RAD*.62;
  const targetR=air?clamp((ax*Math.cos(a)-ay*Math.sin(a))/9.81,-.43,.43)/RAD:clamp(v.r*v.speed*2.8,-10,10);
  v.pitch+=(targetP-v.pitch)*smooth(2.4,dt);v.roll+=(targetR-v.roll)*smooth(2.5,dt);
}
export function guideSurvey(v,e,t,phase,water){
  const dx=v.station.x-v.x,dy=v.station.y-v.y,m=medium(v,e,t,phase,water);
  const dist=Math.hypot(dx,dy),scale=dist?Math.min(v.maxSpeed*.7,dist*.25)/dist:0;
  const f=v.type==='uav'?.15:1;
  const vx=dx*scale-f*m.x,vy=dy*scale-f*m.y;
  const desired=Math.hypot(vx,vy);
  const err=delta(headingOf(vx,vy),v.heading);
  v.rudder=clamp(err*.036-v.turnRate*.024,-1,1);
  const headroom=Math.max(.12,Math.cos(err*RAD));
  v.throttle=clamp(((desired/v.maxSpeed)**2 + .32*(desired-v.speed))*headroom,0,1);
  v.vertical=clamp(((v.station.z-v.z)*.55-v.vz*.3)/v.maxVertical,-1,1);
  v.navStatus=dist<4?'observe':'track';
}
// Pilot-controlled approach and dynamic positioning at pre-published civilian survey stations.
export function moveAtStation(v,water,e,t,phase,dt){
  const dx=v.station.x-v.x,dy=v.station.y-v.y,d=Math.hypot(dx,dy),cargo=v.type==='cargo';
  const braking=(cargo?.105:.52)/Math.sqrt(v.nominalScale??1),cruise=Math.min(v.maxSpeed*.68,cargo?3.05:2.85);
  const requested=Math.min(cruise,Math.sqrt(2*braking*d),d*(cargo?.14:.32));
  const scale=d?requested/d:0,tx=dx*scale-water.x,ty=dy*scale-water.y;
  const hd=d>10?headingOf(tx,ty):v.station.heading;
  const err=delta(hd,v.heading),maxYaw=v.variant==='ultra'?.22+.12*v.sog:(cargo?4.6:12)/Math.sqrt(v.nominalScale??1);
  v.rudder=clamp(err/32,-1,1);v.helm+=(v.rudder-v.helm)*smooth(.78,dt);
  v.turnRate+=(clamp(err*.58,-maxYaw,maxYaw)-v.turnRate)*smooth(cargo?.39:.88,dt);
  v.r=v.turnRate*RAD;v.heading=(v.heading+v.turnRate*dt+360)%360;
  const a=v.heading*RAD,s=Math.sin(a),c=Math.cos(a),rx=v.vx-water.x,ry=v.vy-water.y;
  const dvx=tx-rx,dvy=ty-ry,wd=vx=>Math.sign(vx)*vx*vx;
  const u=rx*s+ry*c,w=rx*c-ry*s,targetU=tx*s+ty*c,targetW=tx*c-ty*s;
  // Pilot feed-forward offsets water drag. Actuator limits apply before adding ambient loads.
  const dragU=.008/Math.sqrt(v.nominalScale??1),dragW=.025/Math.sqrt(v.nominalScale??1);
  const drive=clamp((dvx*s+dvy*c)*(cargo?.55:.9)+dragU*wd(targetU),-braking*1.65,Math.min(v.variant==='ultra'?v.accel:Infinity,braking*2));
  const thruster=clamp((dvx*c-dvy*s)*.54+dragW*wd(targetW),-braking*.70,braking*.70);
  const wind=e.windDir*RAD,windX=e.windSpeed*Math.sin(wind)-v.vx,windY=e.windSpeed*Math.cos(wind)-v.vy;
  const airDrag=cargo?.00034:.00052;
  const longitudinal=drive-dragU*wd(u)+.4*airDrag*wd(windX*s+windY*c);
  const waveAngle=(e.waveDir??e.windDir)*RAD,omega=2*Math.PI/(e.wavePeriod??BASE_PERIOD);
  const rollForce=.024*e.waveHeight*Math.sin(waveAngle-a)*Math.cos(omega*omega/9.81*(v.x*Math.sin(waveAngle)+v.y*Math.cos(waveAngle))-omega*t+phase);
  const lateral=thruster-dragW*wd(w)+airDrag*wd(windX*c-windY*s)+rollForce;
  v.vx+=(longitudinal*s+lateral*c)*dt;v.vy+=(longitudinal*c-lateral*s)*dt;
  v.mediumX=water.x;v.mediumY=water.y;pose(v,dt,v.cog);
  v.throttle=clamp((Math.hypot(tx,ty)/v.maxSpeed)**2+drive/(cargo?.8:1.4),0,1);
  v.power+=(v.throttle-v.power)*smooth(cargo?.25:.9,dt);
  v.navStatus=d<3.5&&v.sog<.30?'station':'approach';
}
