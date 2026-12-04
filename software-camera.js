// Shared optical camera for the WebGL and software worlds. Projected positions take ENU metres.
import * as T from './vendor/three.module.js';
import {MAPS,waterDepth,DT} from './engine.mjs';
const RAD=Math.PI/180,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const angleTo=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
const poseKeys=['x','y','z','heading','pitch','roll','heave','speed','sog'];
const pose=v=>poseKeys.map(k=>Number(v[k])||0);
const surface=v=>v.type!=='uav'&&v.type!=='auv';
export const altitude=v=>Number.isFinite(v?.z)?v.z:0;
export function labelElevation(v,under=false){
 const z=altitude(v),height=Number(v.height??v.bodyHeight);
 if(v.type==='uav'||v.type==='auv')return z+(height>0?height/2:(v.beam||1)*(v.type==='uav'?.16:.5));
 if(under)return z-(v.draft||0)*.60;
 return z+(height>0?height:(v.beam||1)*(v.type==='cargo'?1.40:.63));
}
export function opticalVisibility(v,frame,clarity=.76){
 const z=altitude(v),eye=frame.eye,d=Math.hypot(v.x-eye.x,v.y-eye.y,z-eye.z);
 if(!frame.submerged&&z<-.22&&v.type==='auv'){
  const path=d*Math.abs(z)/Math.max(.02,eye.z-z);
  return Math.exp(-path*(.065+.16*(1-clarity)))*clamp(.1+(eye.z-z)/Math.max(d,1),.08,.87);
 }
 if(frame.submerged&&v.type==='uav')return 0;
 if(frame.submerged)return Math.exp(-Math.max(0,d-16)*(.015+.020*(1-clarity)));
 return 1;
}
// Terrain is sampled only along a visible tag/pick ray; depths below the free surface
// are handled by the optical medium and the 3D geometry depth buffer.
export function behindCoast(v,frame,terrain){
 if(!terrain?.heightAt||frame.view==='section'||frame.submerged)return false;
 const dx=v.x-frame.eye.x,dy=v.y-frame.eye.y,d=Math.hypot(dx,dy);if(d<22)return false;
 const h=altitude(v)+(v.type==='uav'||v.type==='auv'?0:v.type==='cargo'?Math.max(5,v.length*.12):Math.max(2,v.length*.15));
 const stride=clamp(8/d,.018,.16);
 for(let t=stride;t<.99;t+=stride){
  const z=frame.eye.z+(h-frame.eye.z)*t;
  if(z<55&&terrain.heightAt(frame.eye.x+dx*t,frame.eye.y+dy*t)>z+1.0)return true;
 }
 return false;
}
// Simulation observations are immutable from the renderer's perspective. Only the display pose
// is interpolated; collision decisions, actions, trajectories, time stamps and rewards stay in the engine.
export function createVisualInterpolator(){
 let key='',prev=new Map(),curr=new Map(),tPrev=-1,tCurr=-1,shown=-1;
 function drawState(s,o={}){
  if(!s)return s;
  const t=Number(s.time)||0,k=[s.map,s.scenario,s.seed,s.vessels.map(v=>v.id+'_'+v.type).join(',')].join('/');
  let restart=k!==key||t<tCurr||t-tCurr>.81;
  if(!restart&&t===tCurr)for(const v of s.vessels){const p=curr.get(v.id);if(!p||poseKeys.some((n,i)=>Math.abs((Number(v[n])||0)-p[i])>1e-7)){restart=true;break;}}
  if(restart||t!==tCurr){const next=new Map(s.vessels.map(v=>[v.id,pose(v)]));prev=restart?next:curr;tPrev=restart?t:tCurr;curr=next;tCurr=t;key=k;if(restart)shown=t;}
  if(o.running===false||!Number.isFinite(o.alpha)||tCurr<=tPrev){shown=t;return s;}
  const at=Math.max(shown,tPrev,tCurr-DT*(1-clamp(o.alpha,0,1))),u=clamp((at-tPrev)/(tCurr-tPrev),0,1);
  shown=Math.min(tCurr,at);if(u>=.99999)return s;
  return {...s,time:shown,vessels:s.vessels.map(v=>{
   const a=prev.get(v.id),b=curr.get(v.id);if(!a||!b)return v;
   const model={...v};for(let j=0;j<poseKeys.length;j++){if(v[poseKeys[j]]==null)continue;const d=j>=3&&j<=5?angleTo(a[j]*RAD,b[j]*RAD)/RAD:b[j]-a[j];model[poseKeys[j]]=a[j]+d*u;}
   model.heading=(model.heading%360+360)%360;return model;
  })};
 }
 return {drawState};
}
export function createSoftwareCamera(){
 const perspective=new T.PerspectiveCamera(56,1,.22,12500),ortho=new T.OrthographicCamera(-200,200,150,-150,.22,12500);
 const position=new T.Vector3(),right=new T.Vector3(),up=new T.Vector3(),forward=new T.Vector3(),focus=new T.Vector3(),tracked=new T.Vector3(),vec=new T.Vector3();
 const freeAnchor=new T.Vector3(),targetPan=new T.Vector3(),pan=new T.Vector3();
 let view='iso',yaw=20*RAD,elev=.193,range=65,wantYaw=yaw,wantElev=elev,wantRange=range;
 let fov=56,freeFov=56,needsMode=true,needHome=true,followYaw=true,followScale=1,baseRange=38,minFollow=2.3,bookmark=null,sceneKey='',lastT=-1,subjectId='',frame={},stamp='';
 let filmCamera=false,filmAspect=0;
 let w=1,h=1,focal=1,orthoHeight=0,ppm=1,selected=null;
 function resetPan(){targetPan.set(0,0,0);pan.set(0,0,0);}
 function bookmarkFree(){return {yaw:wantYaw,elev:wantElev,range:wantRange,pan:targetPan.clone(),fov:freeFov,anchor:freeAnchor.clone()};}
 function composeLinerShot(s,aspect){
  // Fit the open-ocean shot between four fixed frustum planes. Its optical axis is
  // independent of the selected craft, and sea-surface heave never moves the camera.
  const mix=clamp((aspect-.65)/.52,0,1),wide=mix*mix*(3-2*mix);
  const heading=s.vessels.find(v=>v.variant==='ultra')?.heading??90;
  wantYaw=(heading-90-57+65*wide)*RAD;wantElev=(22-3*wide)*RAD;freeFov=54;
  const cy=Math.cos(wantYaw),sy=Math.sin(wantYaw),cp=Math.cos(wantElev),sp=Math.sin(wantElev);
  const tan=Math.tan(freeFov*RAD/2),ax=.84*tan*aspect,ay=.48*tan;
  let minSidePlus=Infinity,maxSideMinus=-Infinity,minUpPlus=Infinity,maxUpMinus=-Infinity;
  for(const v of s.vessels){
   const isCargo=v.type==='cargo',heading=(isCargo?v.heading:90)*RAD;
   const halfLength=v.length*.5,halfBeam=isCargo?v.beam*.5:halfLength;
   const sn=Math.sin(heading),cs=Math.cos(heading),base=altitude(v);
   for(const fore of [-halfLength,halfLength])for(const side of [-halfBeam,halfBeam]){
    const e=v.x+fore*sn+side*cs,n=v.y+fore*cs-side*sn;
    const horizontal=e*cy-n*sy,along=e*sy+n*cy;
    for(const z of [base,labelElevation(v)]){
     const depth=along*cp-z*sp,up=along*sp+z*cp;
     minSidePlus=Math.min(minSidePlus,horizontal+ax*depth);maxSideMinus=Math.max(maxSideMinus,horizontal-ax*depth);
     minUpPlus=Math.min(minUpPlus,up+ay*depth);maxUpMinus=Math.max(maxUpMinus,up-ay*depth);
    }
   }
  }
  const eyeDepth=Math.min((minSidePlus-maxSideMinus)/(2*ax),(minUpPlus-maxUpMinus)/(2*ay))-4;
  const r=(minSidePlus+maxSideMinus)*.5,u=(minUpPlus+maxUpMinus)*.5;
  const focusHeight=12,d=(u*cp-focusHeight)/sp;
  wantRange=Math.max(36,d-eyeDepth);
  const along=u*sp+d*cp;
  freeAnchor.set(r*cy+along*sy,focusHeight,r*sy-along*cy);
 }
 function composeFilm(s){
  const aspect=w/h,portrait=aspect<.86;
  if(s.film.id==='passage-film'){composeLinerShot(s,aspect);filmAspect=aspect;return;}
  const progress=clamp(s.time/s.film.duration,0,1);
  // The dolly follows its own eastbound rail. Selecting a vessel never re-aims the shot.
  wantYaw=(portrait?-52:12)*RAD;wantElev=(portrait?20:21)*RAD;freeFov=57;
  wantRange=portrait?Math.max(126,46+72/aspect):Math.max(96,16+151/aspect);
  freeAnchor.set(-104+180*progress,wantRange*(portrait?.08:.18),portrait?62:64);
  filmAspect=aspect;
 }
 function home(s,ship){
  const map=MAPS[s.map];resetPan();
  const rendezvous=s.mission?.kind==='rendezvous';
  filmCamera=['formation-film','passage-film'].includes(s.film?.id);
  if(filmCamera)composeFilm(s);
  else if(s.vessels.some(v=>v.variant==='ultra'))composeLinerShot(s,w/h);
  else if(!map?.islands?.length||rendezvous){
   const fleet=s.vessels.filter(v=>v.type!=='auv'),primary=surface(ship)?ship:(fleet.find(surface)||ship);
   const xs=fleet.map(v=>v.x),ys=fleet.map(v=>v.y);
   if(!xs.length){xs.push(primary.x);ys.push(primary.y);}
   const span=Math.max(30,Math.max(...xs)-Math.min(...xs),.78*(Math.max(...ys)-Math.min(...ys)));
   const nearNorth=Math.min(primary.y,...ys),west=Math.min(...xs),aspect=w/h;
   let xe=primary.x+clamp(span*.13,5,54),ne,cover=0;
   let standOff=rendezvous?Math.max(10,span*.065):clamp(span*.325,33,460);
   const fit=Math.atan(Math.tan(72*RAD/2)*aspect);
   for(let step=0;step<13;step++){
    if(rendezvous){
     // Looking along the line of departure gives every hull a distinct foreground or distance cue.
     xe=west-standOff;
     ne=nearNorth-clamp(span*.085,9,28);
    }else ne=nearNorth-standOff;
    const bounds=[];
    for(const v of fleet.length?fleet:[primary]){
     const dx=v.x-xe,dy=v.y-ne,hd=(v.heading||0)*RAD,l=(v.length||1)*.52,b=(v.beam||1)*.52;
     for(const fore of [-l,l])for(const side of [-b,b])bounds.push(Math.atan2(dx+fore*Math.sin(hd)+side*Math.cos(hd),dy+fore*Math.cos(hd)-side*Math.sin(hd)));
    }
    const left=Math.min(...bounds),right=Math.max(...bounds);cover=(right-left)*.5+.081;wantYaw=(left+right)*.5;
    if(cover<=fit||standOff>=4300)break;
    standOff*=rendezvous?1.40:1.23;
   }
   freeFov=clamp(2*Math.atan(Math.tan(Math.min(1.42,cover))/Math.max(.2,aspect))/RAD,54,74);
   wantElev=rendezvous?.205:.152;const eyeZ=rendezvous?clamp(span*.11,12,24):clamp(Math.hypot(primary.x-xe,primary.y-ne)*.215,10,29);
   wantRange=(eyeZ-.65)/Math.sin(wantElev);
   freeAnchor.set(xe+Math.sin(wantYaw)*wantRange*Math.cos(wantElev),.65,-ne-Math.cos(wantYaw)*wantRange*Math.cos(wantElev));
  }else{
   wantYaw=20*RAD;wantElev=.193;wantRange=ship.type==='cargo'?94:65;freeFov=56;
   freeAnchor.set(ship.x+Math.sin(wantYaw)*wantRange*.5,.65,-ship.y-Math.cos(wantYaw)*wantRange*.5);
  }
  needHome=false;bookmark=null;
 }
 function setView(mode,ship){
  mode=({plan:'top',free:'iso',profile:'section',dive:'underwater'})[mode]||mode;
  if(!['iso','top','follow','section','underwater'].includes(mode))mode='iso';
  if(mode===view&&!needsMode)return;
  if(mode!==view)filmCamera=false;
  if(view==='iso'&&!needHome)bookmark=bookmarkFree();
  view=mode;needsMode=true;resetPan();followScale=1;followYaw=true;
  if(view==='iso'&&bookmark){wantYaw=bookmark.yaw;wantElev=bookmark.elev;wantRange=bookmark.range;targetPan.copy(bookmark.pan);pan.copy(targetPan);freeAnchor.copy(bookmark.anchor);freeFov=bookmark.fov;}
  else if(view==='iso')needHome=true;
 }
 function presetShip(s,ship){
  if(view==='underwater'&&ship.type!=='auv')return s.vessels.find(v=>v.type==='auv')||ship;return ship;
 }
 function frameSubject(ship){
  const length=Math.max(.4,ship.length||1),beam=Math.max(.3,ship.beam||1);
  fov=ship.type==='uav'?58:ship.type==='auv'?65:57;
  const clearWidth=beam/(2*Math.tan(fov*RAD/2)*Math.max(.20,w/h)*.36);
  if(surface(ship)){
   // Set the distance behind the transom first, then account for the forward look-ahead.
   const z=Math.max(.25,labelElevation(ship)-altitude(ship));
   baseRange=(length/2+Math.max(length*.60,clearWidth,z*1.35))/.64;
   minFollow=Math.max(2.3,.93*Math.max(length,beam));
  }else{
   baseRange=Math.max(2.8,2.7*length,2.9*beam,clearWidth/.74);
   minFollow=Math.max(1.35,.8*Math.max(length,beam));
  }
  wantRange=clamp(baseRange*followScale,minFollow,2700);
 }
 function startMode(s,ship){
  resetPan();const isDrone=ship.type==='uav',isSub=ship.type==='auv',cargo=ship.type==='cargo';
  if(view==='top'){wantYaw=0;wantElev=Math.PI/2;wantRange=(MAPS[s.map]?.height||360)*.55;fov=56;
   if(s.film?.id==='passage-film'){
    wantRange=Math.max(180,415/Math.max(.2,w/h));targetPan.set(-70,0,15);pan.copy(targetPan);
   }else if(MAPS[s.map]?.unbounded&&(Math.abs(ship.x)>wantRange*.72||Math.abs(ship.y)>wantRange*.72)){targetPan.set(ship.x,0,-ship.y);pan.copy(targetPan);}
  }
  if(view==='section'){wantYaw=(ship.heading+82)*RAD;wantElev=.055;wantRange=104;fov=45;}
  if(view==='underwater'){wantYaw=(ship.heading-62)*RAD;wantElev=isSub?-.10:-.245;wantRange=isSub?9:ship.variant==='ultra'?140:cargo?44:23;fov=isSub?70:82;}
  if(view==='follow'){wantYaw=ship.heading*RAD;wantElev=isDrone?.19:isSub?.10:.205;}
  tracked.set(ship.x,altitude(ship),-ship.y);subjectId=ship.id;
 }
 function reset(){view='iso';needsMode=true;needHome=true;filmCamera=false;bookmark=null;followScale=1;resetPan();}
 function update(s,id,width,height,deltaTime,coast){
  w=width;h=height;selected=s.vessels.find(v=>v.id===id)||s.vessels[0];if(!selected)return frame;
  const dt=clamp(deltaTime||.016,.001,.18),k=[s.map,s.scenario,s.film?.id||'',s.seed,s.vessels.map(v=>v.id).join('|')].join('/'),fresh=k!==sceneKey||(!s.film&&s.time<lastT-1e-6);
  if(fresh){sceneKey=k;needsMode=true;needHome=true;bookmark=null;resetPan();}lastT=s.time;
  const ship=presetShip(s,selected),switched=ship.id!==subjectId;
  if(view==='iso'&&needHome)home(s,selected);
  else if(view==='iso'&&filmCamera){const resized=w/h!==filmAspect;composeFilm(s);if(resized||s.film.id==='passage-film'){yaw=wantYaw;elev=wantElev;range=wantRange;}}
  if(view!=='iso'&&needsMode)startMode(s,ship);
  if(view==='iso')fov=freeFov;
  if(view==='follow')frameSubject(ship);
  if(needsMode||fresh){yaw=wantYaw;elev=wantElev;range=wantRange;pan.copy(targetPan);needsMode=false;}
  if(view==='follow'&&followYaw)wantYaw=ship.heading*RAD;
  if(view!=='iso'&&view!=='top'){
   tracked.lerp(vec.set(ship.x,altitude(ship),-ship.y),1-Math.exp(-dt*(switched?7.5:12)));subjectId=ship.id;
  }
  yaw+=angleTo(yaw,wantYaw)*(1-Math.exp(-dt*(view==='follow'&&followYaw?3.1:17)));
  elev+=(wantElev-elev)*(1-Math.exp(-dt*17));range*=Math.exp(Math.log(wantRange/range)*(1-Math.exp(-dt*15)));pan.lerp(targetPan,1-Math.exp(-dt*18));
  const fx=Math.sin(yaw),fz=-Math.cos(yaw);let cam=perspective;
  if(view==='top'){
   cam=ortho;orthoHeight=range*2;ppm=h/orthoHeight;
   cam.left=-range*w/h;cam.right=range*w/h;cam.top=range;cam.bottom=-range;cam.updateProjectionMatrix();
   cam.up.set(fx,0,fz);focus.set(pan.x,0,pan.z);cam.position.copy(focus).y=820;cam.lookAt(focus);focal=h/(2*Math.tan(28*RAD));
  }else{
   orthoHeight=0;cam.aspect=w/h;cam.fov=fov;cam.near=range<14?.085:.23;cam.updateProjectionMatrix();focal=h/(2*Math.tan(fov*RAD/2));
   if(view==='iso'){focus.copy(freeAnchor).add(pan);}
   else{
    const lead=view==='follow'?range*(surface(ship)?.34:.17):view==='underwater'?range*.16:0;
    const z=view==='underwater'?(ship.type==='auv'?altitude(ship): -3.65):view==='section'?-2:tracked.y+(surface(ship)?clamp((labelElevation(ship)-altitude(ship))*.27,.16,9):0);
    focus.set(tracked.x+fx*lead+pan.x,z+pan.y,tracked.z+fz*lead+pan.z);
   }
   cam.position.set(focus.x-fx*range*Math.cos(elev),focus.y+range*Math.sin(elev),focus.z-fz*range*Math.cos(elev));
   const lh=coast?.heightAt?.(cam.position.x,-cam.position.z)||0;
   const below=view==='underwater'||view==='follow'&&ship.type==='auv'||view==='iso'&&cam.position.y<.12&&lh<=.02;
   if(below){const depth=waterDepth(s.map,cam.position.x,-cam.position.z);cam.position.y=clamp(cam.position.y,-Math.max(.32,depth-.38),view==='iso'?0:-.22);}
   else cam.position.y=Math.max(.28,lh+.58,cam.position.y);
   cam.up.set(0,1,0);cam.lookAt(focus);
  }
  cam.updateMatrixWorld();position.copy(cam.position);right.setFromMatrixColumn(cam.matrixWorld,0);up.setFromMatrixColumn(cam.matrixWorld,1);forward.setFromMatrixColumn(cam.matrixWorld,2).negate();
  const pitch=Math.asin(clamp(forward.y,-1,1));
  frame={width:w,height:h,view,map:s.map,time:s.time,yaw,pitch,sceneCamera:cam,position,right,up,forward,eye:{x:position.x,y:-position.z,z:position.y},
   x:position.x,y:-position.z,z:position.y,near:cam.near,far:cam.far,orthoHeight,orthoSpan:orthoHeight,fov,tanHalfFov:h/(2*focal),focal,zoom:(view==='top'?205:65)/range,
   horizon:Math.abs(up.y)<.0001?-h:h/2+focal*forward.y/up.y,project,ray,pixelOrigin,worldAtWater,target:{x:focus.x,y:-focus.z,z:focus.y},
   center:{x:view==='iso'?focus.x:tracked.x+pan.x,y:view==='iso'?-focus.z:-tracked.z-pan.z},sunScreen:project(position.x+.46*8000,-position.z+.77*8000,position.y+.44*8000),
   targetId:view==='follow'||view==='underwater'?ship.id:null,submerged:position.y<-.08};
  stamp=[view,...[position.x,position.y,position.z,yaw,elev,range].map(n=>n.toFixed(4))].join('/');return frame;
 }
 function project(e,n,z=0){
  const dx=e-position.x,dy=z-position.y,dz=-n-position.z,d=dx*forward.x+dy*forward.y+dz*forward.z;
  const sc=orthoHeight?ppm:focal/Math.max(.025,d),x=w/2+(dx*right.x+dy*right.y+dz*right.z)*sc,y=h/2-(dx*up.x+dy*up.y+dz*up.z)*sc;
  const visible=d>(orthoHeight?.22:perspective.near)&&d<12500;return {x,y,depth:d,scale:sc,visible,ok:visible,onScreen:visible&&x>=0&&x<=w&&y>=0&&y<=h};
 }
 function ray(x,y){const u=orthoHeight?0:(x-w/2)/focal,v=orthoHeight?0:(h/2-y)/focal,vx=forward.x+right.x*u+up.x*v,vy=forward.y+right.y*u+up.y*v,vz=forward.z+right.z*u+up.z*v,n=Math.hypot(vx,vy,vz);return{x:vx/n,y:-vz/n,z:vy/n};}
 function pixelOrigin(x,y){
  if(!orthoHeight)return {x:position.x,y:-position.z,z:position.y};
  const u=(x-w/2)/ppm,v=(h/2-y)/ppm;return {x:position.x+right.x*u+up.x*v,y:-(position.z+right.z*u+up.z*v),z:position.y+right.y*u+up.y*v};
 }
 function worldAtWater(x,y,waterZ=0){const p=pixelOrigin(x,y),r=ray(x,y),k=(waterZ-p.z)/r.z;return !Number.isFinite(k)||k<0?null:{x:p.x+k*r.x,y:p.y+k*r.y,z:waterZ};}
 function zoom(f){
  if(!Number.isFinite(f)||f<=0)return;
  if(f!==1)filmCamera=false;
  wantRange=clamp(wantRange/f,view==='top'?6:view==='follow'?minFollow:2.3,view==='top'?3500:2700);
  if(view==='follow')followScale=wantRange/baseRange;
 }
 function move(dx,dy,panMode,vertical=false){
  if(dx||dy)filmCamera=false;
  if(panMode||view==='top'){
   const k=view==='top'?2*range/h:2*range*Math.tan(fov*RAD/2)/h;
   targetPan.x-=dx*Math.cos(yaw)*k;targetPan.z-=dx*Math.sin(yaw)*k;
   if(vertical)targetPan.y+=dy*k;
   else{targetPan.x+=dy*Math.sin(yaw)*k;targetPan.z-=dy*Math.cos(yaw)*k;}
  }else{wantYaw-=dx*.0048;wantElev=clamp(wantElev+dy*.0039,view==='underwater'||view==='iso'?-1.22:.018,1.48);followYaw=false;}
 }
 function info(v,renderer='software3d'){
  const meters=frame.target?project(frame.target.x,frame.target.y,frame.target.z).scale:1,b=(yaw/RAD%360+360)%360,depth=Math.max(0,-position.y);
  return {view,renderer,heading:b,bearing:-b,angle:-(frame.pitch||0)/RAD,altitude:position.y,depth,cameraDepth:depth,pixelsPerMeter:meters,metersPerPx:1/meters,
   zoom:(view==='top'?205:65)/range,range,targetId:frame.targetId,position:frame.eye,target:frame.target};
 }
 function settling(){return Math.abs(angleTo(yaw,wantYaw))>.00005||Math.abs(elev-wantElev)>.00005||Math.abs(range-wantRange)>.001||pan.distanceToSquared(targetPan)>.00001||view==='follow'&&tracked.distanceToSquared(vec)>.0001;}
 return {setView,resetCamera:reset,update,zoom,move,info,settling,get view(){return view;},get frame(){return frame;},get stamp(){return stamp;}};
}
