// Independently authored exhibition tracks. A display simulation owns its own playback clock.
import {createSurfaceWaves} from './surface-wave.mjs';

const TIMES=[0,11,23,34,44];
const RAD=Math.PI/180;
const chart={
  'CARGO-01':[[-57,-90],[-22,-88],[18,-81],[55,-76],[89,-79]],
  'USV-01':[[-113,-70],[-66,-55],[-11,-52],[50,-51],[97,-55]],
  'USV-02':[[-149,-46],[-92,-33],[-29,-26],[29,-29],[74,-34]],
  'USV-03':[[-170,-60],[-124,-69],[-65,-70],[-6,-57],[43,-57]]
};
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
const bearing=(east,north)=>(Math.atan2(east,north)/RAD+360)%360;
const heading=p=>p.heading??bearing(p.vx,p.vy);

// A natural cubic remains continuous in position, velocity and acceleration through each keyframe.
function axisSpline(values){
  const n=values.length,upper=new Float64Array(n),rhs=new Float64Array(n);
  for(let i=1;i<n-1;i++){
    const a=TIMES[i]-TIMES[i-1],b=TIMES[i+1]-TIMES[i],pivot=2*(a+b)-a*upper[i-1];
    upper[i]=b/pivot;
    rhs[i]=(6*((values[i+1]-values[i])/b-(values[i]-values[i-1])/a)-a*rhs[i-1])/pivot;
  }
  for(let i=n-2;i>0;i--)rhs[i]-=upper[i]*rhs[i+1];
  return (i,t)=>{
    const h=TIMES[i+1]-TIMES[i],b=(t-TIMES[i])/h,a=1-b,m=rhs[i],n=rhs[i+1];
    return {position:a*values[i]+b*values[i+1]+((a*a*a-a)*m+(b*b*b-b)*n)*h*h/6,
      velocity:(values[i+1]-values[i])/h+((1-3*a*a)*m+(3*b*b-1)*n)*h/6,
      acceleration:a*m+b*n};
  };
}
function chaseCurve(points){
  const east=axisSpline(points.map(p=>p[0])),north=axisSpline(points.map(p=>p[1]));
  return time=>{
    let i=0;
    while(i<TIMES.length-2&&time>TIMES[i+1])i++;
    const e=east(i,time),n=north(i,time);
    return {x:e.position,y:n.position,vx:e.velocity,vy:n.velocity,ax:e.acceleration,ay:n.acceleration};
  };
}
function historyPoint(p,time){
  return {x:p.x,y:p.y,z:0,heading:heading(p),time};
}
function withHistory(sample,duration){
  const trail=[],distance=[];
  for(let i=0;i<=duration*2;i++){
    const t=i/2,p=sample(t),prev=trail.at(-1);
    distance.push(prev?distance.at(-1)+Math.hypot(p.x-prev.x,p.y-prev.y):0);
    trail.push(historyPoint(p,t));
  }
  return {sample,trail,distance};
}
const chaseTracks=Object.fromEntries(Object.entries(chart).map(([id,points])=>[id,withHistory(chaseCurve(points),44)]));

// Each skiff holds position, glides along its own drawn arc, then settles at its second station.
// A quintic time law gives exactly zero velocity and acceleration at both ends of the glide.
function stationTransfer(a,b,c,start,end){
  const duration=end-start;
  return t=>{
    const s=clamp((t-start)/duration,0,1);
    const u=s*s*s*(10+s*(6*s-15)),du=30*s*s*(1-s)*(1-s)/duration;
    const ddu=60*s*(1-s)*(1-2*s)/(duration*duration);
    const point={};
    const east=b[0]-a[0],north=b[1]-a[1],bendEast=c[0]-2*b[0]+a[0],bendNorth=c[1]-2*b[1]+a[1];
    const tx=2*(east+u*bendEast),ty=2*(north+u*bendNorth);
    point.x=a[0]+u*(2*east+u*bendEast);point.y=a[1]+u*(2*north+u*bendNorth);
    point.vx=tx*du;point.vy=ty*du;
    point.ax=2*bendEast*du*du+tx*ddu;point.ay=2*bendNorth*du*du+ty*ddu;
    point.heading=bearing(tx,ty);
    return point;
  };
}
const passageTracks={
  'USV-01':withHistory(stationTransfer([-89,-107],[-67,-85],[-33,-81],16,46),64),
  'USV-02':withHistory(stationTransfer([-16,-135],[-10,-112],[18,-98],20,54),64),
  'USV-03':withHistory(stationTransfer([74,-90],[88,-76],[111,-69],24,60),64),
  'CARGO-01':withHistory(t=>({x:-310+7.4*t,y:35,vx:7.4,vy:0,ax:0,ay:0}),64)
};
export function passageFleet(){
  return Object.entries(passageTracks).map(([id,track])=>{
    const p=track.trail[0],isShip=id==='CARGO-01';
    return {id,type:isShip?'cargo':'usv',...(isShip?{variant:'ultra',name:'远洋集装箱船'}:{}),x:p.x,y:p.y,heading:p.heading};
  });
}

function waterPose(v,dx,dy,t,waves,env){
  const height=(along,across)=>waves.height(v.x+dx*along+dy*across,v.y+dy*along-dx*across,t,env.waveHeight);
  const l=v.length*.41,b=v.beam*.41;
  const bow=height(l,0),stern=height(-l,0),port=height(0,-b),starboard=height(0,b);
  v.heave=(bow+stern+port+starboard+2*height(0,0))/6;
  v.pitch=Math.atan2(bow-stern,2*l)/RAD;
  v.roll=Math.atan2(port-starboard,2*b)/RAD-clamp(v.r*v.sog*2.5,-4,4);
}

function exhibition(sim,tracks,{scenario,id,duration,markTime,phaseAt}){
  const s=sim.state;
  if(s.vessels.length!==4||s.vessels.some(v=>!Object.hasOwn(tracks,v.id)||(v.id==='CARGO-01'?v.type!=='cargo':v.type!=='usv')))
    throw new TypeError('航行映像需要独立的三艇一船演示编队');
  const waves=createSurfaceWaves();
  s.scenario=scenario;s.arrival=null;s.race=null;s.mission=null;
  s.film={id,duration,markTime,phase:phaseAt(0),marked:false};
  for(const v of s.vessels){
    v.station=null;v.baseStation=null;v.missionPoint=null;v.route=[];v.wp=0;v.navStatus='film';
    if(v.type==='usv')v.color='#deebe9';
    const end=tracks[v.id].trail.at(-1);v.waypoint={x:end.x,y:end.y,z:0};
  }
  function apply(seconds){
    if(!Number.isFinite(seconds))throw new TypeError('播放时间须为有限数值');
    const t=clamp(seconds,0,duration);
    s.time=t;s.step=Math.floor(t*10+1e-8);
    s.film.marked=t>=markTime;s.film.phase=phaseAt(t);
    waves.set(s.env,s.seed);
    for(const v of s.vessels){
      const track=tracks[v.id],p=track.sample(t),index=Math.floor(t*2),last=track.trail[index];
      const speed=Math.hypot(p.vx,p.vy);
      v.x=p.x;v.y=p.y;v.z=0;v.vz=0;v.vx=p.vx;v.vy=p.vy;v.sog=speed;
      v.heading=v.cog=heading(p);
      const dx=Math.sin(v.heading*RAD),dy=Math.cos(v.heading*RAD);
      v.r=speed>1e-7?(p.vy*p.ax-p.vx*p.ay)/(speed*speed):0;v.turnRate=v.r/RAD;
      const flow=sim.currentAt(p.x,p.y);
      v.mediumX=flow.x;v.mediumY=flow.y;
      v.speed=Math.hypot(p.vx-flow.x,p.vy-flow.y);
      v.sway=(p.vx-flow.x)*dy-(p.vy-flow.y)*dx;
      v.throttle=v.power=clamp((v.speed/v.maxSpeed)**2,0,1);
      v.rudder=v.helm=clamp(v.r*(v.radius+.25*v.speed*v.speed)/Math.max(.2,v.speed),-1,1);
      v.distance=track.distance[index]+Math.hypot(p.x-last.x,p.y-last.y);
      v.trail=track.trail.slice(0,index+1);
      if(Math.abs(t-index/2)>1e-8)v.trail.push(historyPoint(p,t));
      waterPose(v,dx,dy,t,waves,s.env);
    }
    return s;
  }
  apply(0);
  return {duration,markTime,apply};
}
export function createChaseFilm(sim){
  return exhibition(sim,chaseTracks,{scenario:'chase-film',id:'formation-film',duration:44,markTime:36,
    phaseAt:t=>t>=36?'marked':t>=28?'alongside':t>=10?'formation':'departure'});
}
export function createPassageFilm(sim){
  if(sim.state.map!=='ocean'||!sim.state.vessels.some(v=>v.id==='CARGO-01'&&v.variant==='ultra'))
    throw new RangeError('本段回放使用无界远海和超大型货船');
  return exhibition(sim,passageTracks,{scenario:'passage-film',id:'passage-film',duration:64,markTime:44,
    phaseAt:t=>t>=52?'departure':t>=44?'marked':t>=16?'passing':'waiting'});
}
