// Perspective rendering on systems with Canvas 2D and no WebGL context.
import {sampleSceneContrast} from './scene-contrast.js';
import {createSoftwareWake} from './wake-software.js';
import {drawVesselAnnotations} from './scene-annotations.js';
import {createSoftwareCamera,createVisualInterpolator,altitude,labelElevation,opticalVisibility,behindCoast} from './software-camera.js';
import {createScene as createChart} from './scene-overview.js';
import {MAPS,waterDepth} from './engine.mjs';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),TAU=2*Math.PI;
const vesselOf=(s,o)=>s?.vessels.find(v=>v.id===(o.selected?.id||o.selected||o.selectedId))||s?.vessels[0];
function stroke(ctx,points,style,width=1,dash=[]){
 if(points.length<2)return;ctx.beginPath();let last=false;
 for(const p of points){if(!p?.visible||Math.abs(p.x)>50000||Math.abs(p.y)>50000){last=false;continue;}
  if(last)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);last=true;}
 ctx.strokeStyle=style;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([]);
}
function polygon(ctx,points,fill){
 if(points.length<3||points.some(p=>!p.visible))return;ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);for(let i=1;i<points.length;i++)ctx.lineTo(points[i].x,points[i].y);ctx.closePath();ctx.fillStyle=fill;ctx.fill();
}
function hull(points){
 const ps=points.filter(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)).sort((p,q)=>p.x-q.x||p.y-q.y);
 const half=arr=>{const stack=[];for(const q of arr){while(stack.length>1){const a=stack.at(-2),b=stack.at(-1);if((b.x-a.x)*(q.y-a.y)-(b.y-a.y)*(q.x-a.x)>0)break;stack.pop();}stack.push(q);}return stack.slice(0,-1);};
 return half(ps).concat(half(ps.reverse()));
}
function baseBackdrop(ctx,w,h,f){
 const horizon=clamp(f.horizon,0,h),under=f.eye.z<0;
 const sky=ctx.createLinearGradient(0,0,0,Math.max(horizon,1));sky.addColorStop(0,under?'#397f86':'#8bbbd5');sky.addColorStop(1,under?'#549697':'#d4ded8');
 ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
 const sea=ctx.createLinearGradient(0,horizon,0,h+1);sea.addColorStop(0,under?'#528d93':'#638e9e');sea.addColorStop(.36,under?'#397b83':'#407f8b');sea.addColorStop(1,under?'#226572':'#217e81');ctx.fillStyle=sea;ctx.fillRect(0,horizon,w,h-horizon);
}
export function createSoftwareScene(canvas,callbacks={}){
 const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)return createChart(canvas,callbacks);
 const drawWake=createSoftwareWake();
 const rig=createSoftwareCamera(),interp=createVisualInterpolator(),coasts=new Map();let camera=rig.frame,sea=null,ships=null,makeCoast=null,coast=null;
 const moduleStart=performance.now();let renderReady=false;
 let moduleEpoch=0,latest=null,opts={},activeMap='',dirty=true,dead=false,last=0,lastTick=-1,lastChange=0,painted=0,frames=0,prevSig='',info={},quality=.9;
 let chart=null,chartCanvas=null,tags=[],picks=[],w=1,h=1,ratio=1,drag=null,lastCameraSig='',slows=0,fast=0;
 const pointers=new Map(),events=new AbortController(),ev={signal:events.signal};canvas.style.touchAction='none';
 const whenReady=f=>mod=>{if(!dead){f(mod);dirty=true;moduleEpoch++;}};
 import('./water-software.js').then(whenReady(m=>sea=m.createWaterSoftware())).catch(e=>console.warn('Software sea unavailable',e));
 import('./coast-software.js').then(whenReady(m=>makeCoast=m.createSoftwareCoast)).catch(e=>console.warn('Software coast unavailable',e));
 import('./ships-software.js').then(whenReady(m=>ships=m.createSoftwareVessels({onLoad:()=>{dirty=true;}}))).catch(e=>console.warn('Software vessels unavailable',e));
 function mapAssets(key){if(!makeCoast||!MAPS[key]?.islands?.length)return null;if(!coasts.has(key))coasts.set(key,makeCoast(key));return coasts.get(key);}
 function ensureChart(){if(chart)return;chartCanvas=document.createElement('canvas');chartCanvas.tabIndex=0;chartCanvas.setAttribute('aria-label','平面航行海图');
  Object.assign(chartCanvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',display:'none',touchAction:'none',outline:'none'});canvas.after(chartCanvas);
  chart=createChart(chartCanvas,{onSelect:callbacks.onSelect,isPlacing:callbacks.isPlacing,onPlace:callbacks.onPlace,onCameraChange:i=>{info={...i,renderer:'software3d',view:'top',depth:0};callbacks.onCameraChange?.(info);}});
 }
 function setView(v){rig.setView(v,vesselOf(latest,opts));dirty=true;lastCameraSig='';
  if(rig.view==='top'){ensureChart();chartCanvas.style.display='block';chart.setView('top');}
  else if(chartCanvas)chartCanvas.style.display='none';
 }
 function resetCamera(){rig.resetCamera();dirty=true;lastCameraSig='';if(chartCanvas)chartCanvas.style.display='none';}
 function zAt(x,y,s,offset=.15){return (sea?.surfaceY?.(x,y,s.time,s.env.waveHeight)||0)+offset;}
 const dryBetween=(v,f)=>behindCoast(v,f,coast);
 function overlays(s,o,f){
  const map=MAPS[s.map],show=!f.submerged,v=vesselOf(s,o),p=(x,y,z=.18)=>f.project(x,y,zAt(x,y,s,z));
  const pathPoint=(item,pt,dz=.18)=>item.type==='uav'||item.type==='auv'?f.project(pt.x,pt.y,Number.isFinite(pt.z)?pt.z:altitude(item)):p(pt.x,pt.y,dz);
  if(show&&o.grid&&!map.unbounded){
   const nw=map.width/2,nh=map.height/2,pts=[];
   for(const [ax,ay,bx,by] of [[-nw,-nh,nw,-nh],[nw,-nh,nw,nh],[nw,nh,-nw,nh],[-nw,nh,-nw,-nh]])for(let i=0;i<32;i++){const r=i/32;pts.push(p(ax+(bx-ax)*r,ay+(by-ay)*r,.25));}
   stroke(ctx,[...pts,pts[0]],'rgba(223,240,224,.65)',1,[5,6]);
  }
  if(show&&o.flow){
   const d=s.env.currentDir*Math.PI/180;
   const cx=map.unbounded?Math.round(f.center.x/33)*33:0,cy=map.unbounded?Math.round(f.center.y/33)*33:0;
   for(let x=cx-map.width*.46;x<cx+map.width*.48;x+=33)for(let y=cy-map.height*.44;y<cy+map.height*.46;y+=33){
    if(waterDepth(map,x,y)<1.8)continue;const q=o.currentAt?.(x,y)||{x:s.env.currentSpeed*Math.sin(d),y:s.env.currentSpeed*Math.cos(d)},m=Math.hypot(q.x,q.y);if(m<.02)continue;
    const a=p(x,y),gain=Math.min(17,8+3/m),ex=x+gain*q.x,ey=y+gain*q.y,b=p(ex,ey);if(!a.visible||!b.visible||!b.onScreen)continue;
    const nx=q.x/m,ny=q.y/m;stroke(ctx,[a,b],'rgba(211,249,240,.72)',1.15);stroke(ctx,[p(ex-nx*1.8+ny*.95,ey-ny*1.8-nx*.95),b,p(ex-nx*1.8-ny*.95,ey-ny*1.8+nx*.95)],'rgba(211,249,240,.83)',1.15);
   }
  }
  if(o.trails)for(const item of s.vessels){
   if(f.submerged!== (item.type==='auv'))continue;const pts=(item.trail||[]).map(q=>pathPoint(item,q));stroke(ctx,pts,(item.color||'#84dddc')+'b3',item.id===v.id?1.85:1.3);
  }
  if(o.reach&&o.envelope?.length&&f.submerged===(v.type==='auv')){
   const points=o.envelope,poly=hull([v,...points]).map(q=>pathPoint(v,q,.24));polygon(ctx,poly,'rgba(255,205,113,.13)');
   if(poly.length)stroke(ctx,[...poly,poly[0]],'#ffd89b',1.2,[4,4]);
   ctx.fillStyle='#ffe6bb';for(const ep of points){const at=pathPoint(v,ep,.29);if(!at.onScreen)continue;ctx.beginPath();ctx.arc(at.x,at.y,2.1,0,TAU);ctx.fill();}
  }
  if(show&&s.race)for(const team of s.race.teams||[]){
   const active=s.vessels.find(q=>q.team===team.id)?.raceNext;
   for(const [i,gate] of (team.gates||[]).entries()){
    const ring=[],r=s.race.gateRadius||9;
    for(let j=0;j<=42;j++)ring.push(p(gate.x+r*Math.cos(j*TAU/42),gate.y+r*Math.sin(j*TAU/42)));
    stroke(ctx,ring,team.color+(i===active?'dc':'9a'),i===active?1.8:1.1,[4,4]);
    const mark=p(gate.x,gate.y,1.3);if(mark.onScreen){ctx.fillStyle=team.color;ctx.font='600 10px ui-monospace,monospace';ctx.fillText(String(i+1),mark.x,mark.y);}
   }
  }
 }
 function drawProfile(s,f){
  const dx=Math.sin(f.yaw),dy=Math.cos(f.yaw),r=0;
  const cx=f.center.x-dx*r,cy=f.center.y-dy*r,n=120,half=Math.max(220,MAPS[s.map].width*.9),top=[],base=[],sectionSamples=[];
  f.sectionPlane={x:cx,y:cy,normalX:dx,normalY:dy};
  for(let i=0;i<=n;i++){
   const u=(i/n*2-1)*half,x=cx+dy*u,y=cy-dx*u,depth=Math.max(.24,waterDepth(s.map,x,y));
   top.push(f.project(x,y,zAt(x,y,s,.0)));base.push(f.project(x,y,-depth));sectionSamples.push({x,y,depth,u});
  }
  const center=f.project(cx,cy,0),deep=f.project(cx,cy,-Math.max(4,waterDepth(s.map,cx,cy)));
  const grad=ctx.createLinearGradient(0,center.y,0,Math.max(center.y+1,deep.y));grad.addColorStop(0,'rgba(72,157,167,.79)');grad.addColorStop(.22,'rgba(55,136,152,.85)');grad.addColorStop(1,'rgba(30,94,112,.95)');
  const below=base.map(p=>({...p,y:Math.max(f.height+6,p.y+1)}));
  const soil=ctx.createLinearGradient(0,deep.y,0,Math.max(deep.y+5,f.height+5));soil.addColorStop(0,'#969d89');soil.addColorStop(.22,'#78816f');soil.addColorStop(.65,'#626c60');soil.addColorStop(1,'#4d594f');
  polygon(ctx,[...base,...below.slice().reverse()],soil);
  for(let k=0;k<16;k++){
   const cap=[],foot=[],d=.4+k*2.25;
   for(const q of sectionSamples){
    const shift=(.13+.031*k)*Math.sin(q.u*.044+k*.68)+(.06+.018*k)*Math.sin(q.u*.104+k*1.17),layer=.23+.25*Math.sin(k*.59+1)**2;
    cap.push(f.project(q.x,q.y,-q.depth-d-shift));
    foot.push(f.project(q.x,q.y,-q.depth-d-shift-layer));
   }
   polygon(ctx,[...cap,...foot.reverse()],k%3===0?'rgba(222,213,176,.19)':'rgba(38,54,48,.17)');
  }
  polygon(ctx,[...top,...base.slice().reverse()],grad);
  stroke(ctx,top,'rgba(191,232,222,.90)',1.45);stroke(ctx,base,'rgba(194,196,153,.7)',1.15);
  const ppm=Math.abs(f.project(cx,cy,-1).y-center.y),x=f.width*.85;
  ctx.save();ctx.font='11px ui-monospace,Consolas,monospace';ctx.fillStyle='#e3f2e8';ctx.strokeStyle='rgba(219,242,231,.65)';ctx.lineWidth=.8;
  const maxD=clamp(Math.floor((deep.y-center.y)/ppm),3,60);ctx.beginPath();ctx.moveTo(x,center.y);ctx.lineTo(x,center.y+ppm*maxD);ctx.stroke();
  for(let d=0;d<maxD+.3;d+=5){const y=center.y+ppm*d;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+5,y);ctx.stroke();if(d%10===0)ctx.fillText(d?'−'+d+' m':'0 m',x+8,y+4);}
  ctx.restore();
 }
 // Intersect the surveyed plane with a tapered hull at its true beam and draft.
 // Off-plane vessels show only the part of the scene above the free surface.
 function submergedSectionHull(v,f,s){
  const plane=f.sectionPlane;if(!plane||v.type==='auv'||v.type==='uav')return;
  const nX=plane.normalX,nY=plane.normalY,signed=(v.x-plane.x)*nX+(v.y-plane.y)*nY;
  const b=v.heading*Math.PI/180,si=Math.sin(b),co=Math.cos(b);
  const major=Math.abs(si*nX+co*nY)*v.length*.5+Math.abs(co*nX-si*nY)*v.beam*.5;
  if(Math.abs(signed)>major)return;
  const cx=v.x-signed*nX,cy=v.y-signed*nY,max=Math.hypot(v.length,v.beam)*.53,top=[],keel=[];
  for(let k=0;k<=96;k++){
   const m=(k/96*2-1)*max,x=cx+nY*m,y=cy-nX*m;
   const ax=((x-v.x)*si+(y-v.y)*co)/(v.length*.5),ay=((x-v.x)*co-(y-v.y)*si)/(v.beam*.5);
   if(Math.abs(ax)>1)continue;
   const hullBeam=ax>.24?Math.sqrt(Math.max(0,1-((ax-.24)/.76)**2)):(1-.22*clamp((-ax-.6)/.4,0,1)**2);
   if(Math.abs(ay)>hullBeam)continue;
   const immersion=v.draft*Math.pow(Math.max(0,1-(ay/(hullBeam||1))**2),.53)*Math.pow(Math.max(0,1-Math.abs(ax)**3.35),.44);
   const surface=zAt(x,y,s,0);top.push(f.project(x,y,surface));keel.push(f.project(x,y,surface-immersion));
  }
  if(top.length<2)return;const depthTone=ctx.createLinearGradient(0,top[0].y,0,Math.max(top[0].y+1,...keel.map(a=>a.y)));
  depthTone.addColorStop(0,'#395256');depthTone.addColorStop(.28,v.type==='cargo'?'#775a50':'#4c6662');depthTone.addColorStop(1,'#344d4d');
  polygon(ctx,[...top,...keel.slice().reverse()],depthTone);stroke(ctx,keel,'rgba(26,49,49,.78)',.8);
 }
 function simpleHull(v,f){
  const b=(v.heading||0)*Math.PI/180,co=Math.cos(b),si=Math.sin(b),p=(u,l,z)=>f.project(v.x+u*si+l*co,v.y+u*co-l*si,altitude(v)+z);
  const l=v.length,w=v.beam,h=w*.29;
  const spine=[[.5,0],[.26,.46],[-.38,.5],[-.5,.33],[-.5,-.33],[-.38,-.5],[.26,-.46]],top=spine.map(([u,r])=>p(u*l,r*w,h)),bot=spine.map(([u,r])=>p(u*l*.97,r*w*.87,-v.draft*.38));
  const faces=[];for(let j=0;j<top.length;j++){const k=(j+1)%top.length,pts=[top[j],top[k],bot[k],bot[j]];faces.push({pts,d:pts.reduce((z,q)=>z+q.depth,0)});}
  faces.sort((a,b)=>b.d-a.d);for(const face of faces)polygon(ctx,face.pts,v.type==='cargo'?'#48595c':'#d7d9d1');
  polygon(ctx,top,'#879392');polygon(ctx,[p(l*.22,w*.29,h),p(-l*.13,w*.31,h),p(-l*.13,-w*.31,h),p(l*.22,-w*.29,h)],v.color||'#d9b063');
  const cabin=[p(.16*l,.24*w,h+w*.35),p(-.11*l,.25*w,h+w*.35),p(-.11*l,-.25*w,h+w*.35),p(.16*l,-.24*w,h+w*.35)];
  polygon(ctx,cabin,'#d6d7c9');
 }
 function navBuoys(s,f){
  if(f.submerged||f.view==='section')return;
  const spots=MAPS[s.map]?.islands?.length?[[-115,-38,'#b9614d'],[-139,28,'#739a67'],[126,-44,'#b5614b'],[141,55,'#70966b']]:[];
  if(s.race)for(const team of s.race.teams)for(const g of team.gates){const r=s.race.gateRadius||9;spots.push([g.x-r,g.y,team.color],[g.x+r,g.y,team.color]);}
  spots.sort((a,b)=>f.project(b[0],b[1],0).depth-f.project(a[0],a[1],0).depth);
  for(const [x,y,color] of spots){
   if(waterDepth(s.map,x,y)<.8)continue;const z=zAt(x,y,s,0),at=f.project(x,y,z),cap=f.project(x,y,2.65+z);if(!at.onScreen||at.scale<.4||dryBetween({x,y,length:3},f))continue;
   const r=clamp(at.scale*.61,1,16);ctx.fillStyle='rgba(17,56,59,.28)';ctx.beginPath();ctx.ellipse(at.x+r*.35,at.y+r*.55,r*1.46,Math.max(.56,r*.46),0,0,TAU);ctx.fill();
   ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(at.x-r,at.y);ctx.lineTo(at.x-r*.37,at.y-r*1.23);ctx.lineTo(at.x+r*.37,at.y-r*1.23);ctx.lineTo(at.x+r,at.y);ctx.closePath();ctx.fill();
   ctx.strokeStyle=color;ctx.lineWidth=clamp(at.scale*.24,.7,4);ctx.beginPath();ctx.moveTo(at.x,at.y-r*.85);ctx.lineTo(cap.x,cap.y);ctx.stroke();ctx.fillStyle='#e5dfbd';ctx.fillRect(cap.x-r*.15,cap.y-r*.10,r*.3,r*.22);
  }
 }
 // Water lighting and distant shore geometry evolve more slowly than bow waves and helm inputs.
 // Keep their optical registrations so small inter-frame camera motions need only a screen-space warp.
 const waterPass={canvas:document.createElement('canvas'),cost:23},landPass={canvas:document.createElement('canvas'),cost:12};
 function drawLayer(pass,kind,s,o,f,now){
  const isWater=kind==='water',old=pass.pose,framePos=f.eye,sub=f.submerged;
  const gx=Math.ceil(w*.031)+3,gy=Math.ceil(h*.035)+3,ew=w+gx*2,eh=h+gy*2;
  if(!isWater&&(sub||!coast))return;
  const anchorDepth=isWater?170:185;
  const dx=old?framePos.x-old.e:0,dy=old?framePos.y-old.n:0,dz=old?framePos.z-old.z:0;
  const dyaw=old?Math.abs(Math.atan2(Math.sin(f.yaw-old.yaw),Math.cos(f.yaw-old.yaw))):0,dp=old?Math.abs(f.pitch-old.pitch):0;
  const ar=moduleEpoch+'/'+(isWater?(sea?.skyVersion||0):0)+'/'+kind+'/'+(o.sky||'clear')+'/'+s.map+'/'+f.view+'/'+w+'/'+h+'/'+(isWater?[s.env.waveHeight,s.env.waveDir,s.env.wavePeriod,s.env.windDir,o.clarity].join('/'):'');
  const force=!old||pass.key!==ar,changed=Math.hypot(dx,dy,dz);
  const wait=isWater?clamp(pass.cost*(sub?2.1:3.4),67,185):2050;
  const angleLimit=(rig.settling()||drag?.moved)? .004 : (quality<.67?.012:.008);
  const assetWarm=now-(pass.born??now)<1550;
  let redraw=force||dyaw>angleLimit||dp>angleLimit*.70||changed>(isWater?(sub?.9:2.6):3.3)||Math.abs(dz)>(sub?.45:1.0);
  const elapsed=now-(pass.then||0);
  if(!redraw&&isWater&&s.time!==(pass.t??-1)&&elapsed>=wait)redraw=true;
  if(!redraw&&((assetWarm&&elapsed>220)||(!isWater&&elapsed>wait)))redraw=true;
  const dot=old&&!redraw?f.project(old.ax,old.ay,old.az):null;
  if(dot&&(!dot.visible||Math.abs(dot.x-w*.5)>gx-2||Math.abs(dot.y-h*.5)>gy-2))redraw=true;
  if(redraw){
   const start=performance.now(),sizeFactor=Math.min(1.12,ratio)*(isWater?1:.94),cw=Math.ceil(ew*sizeFactor),ch=Math.ceil(eh*sizeFactor);
   if(pass.canvas.width!==cw||pass.canvas.height!==ch){pass.canvas.width=cw;pass.canvas.height=ch;}
   const layer=pass.canvas.getContext('2d',{alpha:!isWater});layer.setTransform(cw/ew,0,0,ch/eh,0,0);layer.clearRect(0,0,ew,eh);
   const projection=(...args)=>{const p=f.project(...args);p.x+=gx;p.y+=gy;p.onScreen=p.visible&&p.x>=0&&p.y>=0&&p.x<=ew&&p.y<=eh;return p;};
   // Draw a real overscan guard, with unchanged focal length, around the camera gate.
   const wide={...f,width:ew,height:eh,tanHalfFov:f.tanHalfFov*eh/h,orthoHeight:f.orthoHeight*eh/h,horizon:f.horizon+gy,
    project:projection,sunScreen:{...f.sunScreen,x:f.sunScreen.x+gx,y:f.sunScreen.y+gy},ray:(x,y)=>f.ray(x-gx,y-gy),
    pixelOrigin:(x,y)=>f.pixelOrigin(x-gx,y-gy),worldAtWater:(x,y,z)=>f.worldAtWater(x-gx,y-gy,z)};
   if(isWater){if(sea)sea.draw(layer,ew,eh,wide,s,{...o,quality});else baseBackdrop(layer,ew,eh,wide);}
   else coast?.draw(layer,wide,projection,{...o,quality});
   if(force)pass.born=now;pass.then=now;pass.key=ar;pass.t=s.time;pass.pose={e:framePos.x,n:framePos.y,z:framePos.z,yaw:f.yaw,pitch:f.pitch,
    ax:framePos.x+f.forward.x*anchorDepth,ay:framePos.y-f.forward.z*anchorDepth,az:framePos.z+f.forward.y*anchorDepth};
   pass.cost=pass.cost*.58+(performance.now()-start)*.42;
  }
  const ox=redraw||!dot?0:dot.x-w*.5,oy=redraw||!dot?0:dot.y-h*.5,img=pass.canvas;
  ctx.drawImage(img,ox-gx,oy-gy,ew,eh);
 }
 function syncSize(){
  w=canvas.clientWidth||canvas.parentElement?.clientWidth||1;h=canvas.clientHeight||canvas.parentElement?.clientHeight||1;
  ratio=Math.min(window.devicePixelRatio||1,1.65,Math.sqrt(3300000/(w*h)));const rw=Math.round(w*ratio),rh=Math.round(h*ratio);
  if(canvas.width!==rw||canvas.height!==rh){canvas.width=rw;canvas.height=rh;dirty=true;}ctx.setTransform(ratio,0,0,ratio,0,0);
 }
 function render(s=latest,o=opts){
  if(!s||dead)return;latest=s;opts=o||{};o=opts;s=interp.drawState(s,o);const v=vesselOf(s,o);if(!v)return;syncSize();if(w<3||h<3)return;
  if(rig.view==='top'){activeMap=s.map;ensureChart();chart.render(s,o);renderReady=true;if(!chart.getStats)frames++;return;}
  const now=performance.now(),elapsed=last?now-last:32,sig=[s.map,s.scenario,s.hydro,s.env.waveDir,s.env.wavePeriod,s.env.waveHeight,s.env.currentSpeed,s.env.currentDir,s.env.windDir,v.id,o.sky,o.clarity,o.labels,o.trails,o.flow,o.reach,o.horizon,o.grid].join('|');
  if(!dirty&&sig===prevSig&&(elapsed<32||(!rig.settling()&&lastTick===s.time&&now-lastChange>2500&&elapsed<240)))return;
  if(lastTick!==s.time||dirty||sig!==prevSig)lastChange=now;


  activeMap=s.map;coast=mapAssets(s.map);
  camera=rig.update(s,v.id,w,h,clamp(elapsed/1000,.01,.24),coast);camera.clarity=o.clarity??.76;camera.seaState=s.env;camera.quality=quality;camera.sky=o.sky||'clear';
  drawLayer(waterPass,'water',s,o,camera,now);
  if(!camera.submerged&&camera.view!=='underwater'){
   const surface=(x,y)=>zAt(x,y,s,0);
   drawWake(ctx,s.vessels,camera,s.time,surface);
  }
  drawLayer(landPass,'coast',s,o,camera,now);
  if(camera.view==='section')drawProfile(s,camera);
  overlays(s,o,camera);navBuoys(s,camera);
  const visible=s.vessels.filter(item=>{const p=camera.project(item.x,item.y,altitude(item));return opticalVisibility(item,camera,o.clarity)>.044&&p.visible&&p.x>-p.scale*item.length&&p.x<w+p.scale*item.length&&!dryBetween(item,camera);})
   .sort((a,b)=>camera.project(b.x,b.y,altitude(b)).depth-camera.project(a.x,a.y,altitude(a)).depth);
  picks=[];
  for(const item of visible){
   if(camera.view==='section')submergedSectionHull(item,camera,s);
   if(ships?.draw)ships.draw(ctx,item,camera.project,camera,s.time,s.env.waveHeight);else simpleHull(item,camera);
   const hd=item.heading*Math.PI/180,si=Math.sin(hd),co=Math.cos(hd),corners=[];
   for(const fore of [-.5,.5])for(const port of [-.5,.5])for(const z of [altitude(item)-(item.draft||.18),labelElevation(item)])
    corners.push(camera.project(item.x+fore*item.length*si+port*item.beam*co,item.y+fore*item.length*co-port*item.beam*si,z));
   const valid=corners.filter(q=>q.visible);if(valid.length){const xs=valid.map(q=>q.x),ys=valid.map(q=>q.y);picks.push({id:item.id,depth:camera.project(item.x,item.y,altitude(item)).depth,x:Math.min(...xs)-3,y:Math.min(...ys)-3,right:Math.max(...xs)+3,bottom:Math.max(...ys)+3});}
  }
  const contrast=sampleSceneContrast(canvas,{width:w,height:h,view:camera.view,sky:o.sky,map:s.map,submerged:camera.submerged,horizon:camera.horizon});
  tags=[];
  if(o.labels!==false){
   const byId=new Map(visible.map(item=>[item.id,item]));
   const entries=picks.map(b=>{
    const item=byId.get(b.id);
    return {id:b.id,selected:item===v,depth:b.depth,point:camera.project(item.x,item.y,labelElevation(item,camera.submerged)),
     bounds:{x:b.x+3,y:b.y+3,w:Math.max(1,b.right-b.x-6),h:Math.max(1,b.bottom-b.y-6)}};
   });
   tags=drawVesselAnnotations(ctx,entries,{width:w,height:h,tracked:camera.targetId,contrast});
  }
  info=rig.info(v);const camSig=[info.view,info.targetId,Math.round(info.heading),Math.round(info.angle),Math.round(info.depth*10),Math.round(info.pixelsPerMeter*10)].join('/');
  if(camSig!==lastCameraSig){lastCameraSig=camSig;callbacks.onCameraChange?.(info);}
  const moving=lastTick!==s.time||dirty;dirty=false;lastTick=s.time;prevSig=sig;last=now;painted=performance.now();frames++;
  renderReady=Boolean(sea&&ships&&((sea.skyReady&&ships.ready())||now-moduleStart>2600));
  const cost=painted-now;if(moving){slows=cost>55?slows+(cost>94?2:1):Math.max(0,slows-1);fast=cost<23?fast+1:0;}
  if(slows>=4&&quality>.47){quality=Math.max(.44,quality*.83);slows=0;}
  if(fast>=90&&quality<.89){quality=Math.min(.91,quality+.06);fast=0;}
 }
 const local=e=>{const r=canvas.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};};
 canvas.addEventListener('pointerdown',e=>{
  if(e.button>2)return;const p=local(e);pointers.set(e.pointerId,p);const a=[...pointers.values()];
  drag={start:p,last:p,moved:a.length>1,dist:a.length>1?Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y):0,pan:e.button!==0||e.shiftKey||e.altKey,vertical:e.altKey};canvas.setPointerCapture?.(e.pointerId);canvas.focus({preventScroll:true});
 },ev);
 canvas.addEventListener('pointermove',e=>{
  if(!drag||!pointers.has(e.pointerId))return;const p=local(e);pointers.set(e.pointerId,p);
  if(pointers.size>1){const a=[...pointers.values()],d=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);if(drag.dist>1&&d>1)rig.zoom(d/drag.dist);drag.dist=d;drag.moved=true;}
  else if(drag.moved||Math.hypot(p.x-drag.start.x,p.y-drag.start.y)>3){rig.move(p.x-drag.last.x,p.y-drag.last.y,drag.pan,drag.vertical);drag.moved=true;}
  drag.last=p;dirty=true;
 },ev);
 function up(e){
  if(drag&&!drag.moved&&e.type==='pointerup'&&e.button===0){
   const p=local(e);
   const hit=tags.find(r=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h)||[...picks].reverse().find(r=>p.x>=r.x&&p.x<=r.right&&p.y>=r.y&&p.y<=r.bottom);
   if(hit)callbacks.onSelect?.(hit.id);
   else if(callbacks.isPlacing?.()){const pt=camera.worldAtWater(p.x,p.y);if(pt)callbacks.onPlace?.(pt.x,pt.y);}
  }
  pointers.delete(e.pointerId);
  if(pointers.size){
   const p=pointers.values().next().value;
   drag={start:p,last:p,dist:0,moved:true,pan:false,vertical:false};
  }else drag=null;
  dirty=true;
 }
 canvas.addEventListener('pointerup',up,ev);canvas.addEventListener('pointercancel',up,ev);canvas.addEventListener('contextmenu',e=>e.preventDefault(),ev);
 canvas.addEventListener('dblclick',resetCamera,ev);canvas.addEventListener('wheel',e=>{e.preventDefault();rig.zoom(Math.exp(-clamp(e.deltaY,-135,135)*.0021));dirty=true;},{signal:events.signal,passive:false});
 return {render,setView,zoom(f){if(rig.view==='top')chart?.zoom(f);else rig.zoom(f);dirty=true;},resetCamera,getCamera:()=>info,getMap:()=>activeMap,
  getStats:()=>({ready:renderReady,frames:frames+(chart?.getStats?.().frames||0),lastFrame:painted,quality,waterMs:waterPass.cost,shoreMs:landPass.cost,renderer:'software3d'}),destroy(){dead=true;events.abort();chart?.destroy();chartCanvas?.remove();for(const c of coasts.values())c.destroy?.();sea?.dispose?.();ships?.destroy?.();}};
}
