import * as T from './vendor/three.module.js';
import {MAPS,waterDepth} from './engine.mjs';
import {createMarineEnvironment} from './ocean3d.js';
import {createCoast} from './coast3d.js';
import {createVessel3D,updateVessel3D,disposeVessel3D} from './ships3d.js';
import {createMarineEffects} from './marine-effects.js';
import {createSoftwareScene} from './scene-software.js';
import {createSoftwareCamera,createVisualInterpolator,altitude,labelElevation,opticalVisibility,behindCoast} from './software-camera.js';
import {sampleSceneContrast} from './scene-contrast.js';
import {drawVesselAnnotations} from './scene-annotations.js';
import {getSkyPreset} from './sky-presets.js';
const TAU=2*Math.PI,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function gpuName(gl){const ext=gl.getExtension('WEBGL_debug_renderer_info');return ext?String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)):'';}
function makeSection(scene){
 const geom=new T.BufferGeometry(),n=96,positions=new T.Float32BufferAttribute(new Float32Array(n*18),3),colors=new T.Float32BufferAttribute(new Float32Array(n*18),3);
 geom.setAttribute('position',positions);geom.setAttribute('color',colors);const mat=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide,transparent:true,opacity:.39,depthWrite:false});
 const mesh=new T.Mesh(geom,mat);mesh.renderOrder=2;mesh.frustumCulled=false;mesh.visible=false;scene.add(mesh);
 return {mesh,update(cp,r,map,t,env,s){const span=Math.max(MAPS[map].width,MAPS[map].height)*1.9;let i=0;
 const vertex=(q,top)=>{positions.setXYZ(i,q.x,top?env.surfaceY(q.x,-q.z,t,s.env.waveHeight):-Math.max(.16,waterDepth(map,q.x,-q.z)),q.z);colors.setXYZ(i++,top?.10:.015,top?.54:.18,top?.59:.21);};
 for(let j=0;j<n;j++){const a=cp.clone().addScaledVector(r,(j/n-.5)*span),b=cp.clone().addScaledVector(r,((j+1)/n-.5)*span);vertex(a,true);vertex(b,true);vertex(b,false);vertex(a,true);vertex(b,false);vertex(a,false);}positions.needsUpdate=colors.needsUpdate=true;},
 dispose(){geom.dispose();mat.dispose();mesh.removeFromParent();}};
}
// Keep the live simulation when the browser evicts the GPU surface, e.g. after a tab switch.
export function createScene(canvas,callbacks={}) {
 let driver, view='iso', lost=false, hardware=false;
 const lostContext=event=>{event.preventDefault();lost=true;};
 function software(fresh) {
  if(fresh){
   const next=canvas.cloneNode(false);
   canvas.replaceWith(next);canvas=next;
  }
  return createSoftwareScene(canvas,callbacks);
 }
 let gl;
 try {
  gl=canvas.getContext('webgl2',{alpha:false,antialias:true,depth:true,stencil:false,powerPreference:'high-performance'});
  if(gl){driver=createHardwareScene(canvas,gl,callbacks);hardware=true;}
 } catch(error){console.warn('WebGL initialization failed; switching renderer',error);}
 if(!driver)driver=software(!!gl);
 if(hardware)canvas.addEventListener('webglcontextlost',lostContext);
 function recover() {
  canvas.removeEventListener('webglcontextlost',lostContext);
  try{driver.destroy();}catch(error){console.debug('Released lost WebGL context',error);}
  hardware=false;lost=false;
  driver=software(true);driver.setView(view);
 }
 return {
  render(state,options){
   if(hardware&&lost)recover();
   try{driver.render(state,options);}
   catch(error){
    if(!hardware)throw error;
    console.warn('WebGL draw failed; retaining simulation in compatibility view',error);
    recover();driver.render(state,options);
   }
  },
  setView(next){view=next;driver.setView(next);},zoom(f){driver.zoom(f);},
  resetCamera(){driver.resetCamera();},getCamera:()=>driver.getCamera(),getMap:()=>driver.getMap(),
  getStats:()=>driver.getStats(),destroy(){canvas.removeEventListener('webglcontextlost',lostContext);driver.destroy();}
 };
}
function createHardwareScene(canvas,gl,callbacks) {
 const renderer=new T.WebGLRenderer({canvas,context:gl,antialias:true,alpha:false});
 const scene=new T.Scene(),soft=/swiftshader|llvmpipe|software|virtualbox/i.test(gpuName(gl));
 renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.01;
 renderer.shadowMap.enabled=!soft;renderer.shadowMap.type=T.PCFSoftShadowMap;
 const rig=createSoftwareCamera(),interp=createVisualInterpolator();let active=null;
 const light=new T.DirectionalLight(0xffead1,2.18),hemi=new T.HemisphereLight(0xc4e4f6,0x7a8475,1.43);
 scene.add(hemi,light,light.target);light.castShadow=!soft;light.shadow.mapSize.set(1024,1024);
 Object.assign(light.shadow.camera,{near:.5,far:500,left:-115,right:115,top:115,bottom:-115});light.shadow.bias=-.00037;light.shadow.normalBias=.045;
 const env=createMarineEnvironment(scene,MAPS.ocean?'ocean':'harbor',{quality:soft?'low':'high'}),effects=createMarineEffects(scene),section=makeSection(scene);
 const boats=new Map(),coasts=new Map(),plane=new T.Vector4(),cutPos=new T.Vector3(),direction=new T.Vector3(),right=new T.Vector3();
 let coast=null,mapKey='',dirty=true,destroyed=false,prevState=null,prevOpts={},w=0,h=0,frame=null;
 let frames=0,lastActual=0,lastSig='',labels=[],stamp='',lastT=-1,quality=soft?.90:1,slow=0,fast=0;
 const overlay=document.createElement('canvas'),ctx=overlay.getContext('2d');
 overlay.setAttribute('aria-hidden','true');Object.assign(overlay.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none',display:'block'});
 canvas.after(overlay);canvas.style.touchAction='none';const pointers=new Map(),events=new AbortController(),evOpt={signal:events.signal},ray=new T.Raycaster(),touch=new T.Vector2(),tmp=new T.Vector3();
 let drag=null,camInfo={},lightKey='',lastReflection=0;
 // Capture linear radiance from solid objects separately from the continuous reflected sky.
 const reflectionDepth=new T.DepthTexture(1,1,T.UnsignedIntType);
 const rt=new T.WebGLRenderTarget(1,1,{depthBuffer:true,depthTexture:reflectionDepth,generateMipmaps:true,
  type:!soft&&gl.getExtension('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType,
  minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter});
 const mirror=new T.PerspectiveCamera(),refMat=new T.Matrix4(),bias=new T.Matrix4().set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1);
 const surfacePlane=new T.Plane(),surfaceNormal=new T.Vector3(0,1,0),clip=new T.Vector4(),clipCorner=new T.Vector4(),clearColor=new T.Color();
 let reflectedMap,reflectedTime=NaN,reflectedPose='';
 const chosen=(s,o)=>s.vessels.find(v=>v.id===(o.selected?.id||o.selected||o.selectedId))||s.vessels[0];
 function setView(next){rig.setView(next,prevState&&chosen(prevState,prevOpts));dirty=true;lastSig='';}
 function resetCamera(){rig.resetCamera();dirty=true;lastSig='';}
 function zoom(f){rig.zoom(f);dirty=true;}
 let boundary=null;
 function syncGeometry(s,o){
  if(mapKey!==s.map){
   if(coast)coast.removeFromParent();coast=null;
   if(MAPS[s.map]?.islands?.length){
    coast=coasts.get(s.map);
    if(coast)coasts.delete(s.map);
    else {
     // Retain one previous coastline, reclaim older geometry and textures before allocating the next.
     if(coasts.size>=2){const oldest=coasts.keys().next().value;coasts.get(oldest).userData.dispose();coasts.delete(oldest);}
     coast=createCoast(s.map);
    }
    coasts.set(s.map,coast);scene.add(coast);
   }
   env.setMap(s.map);mapKey=s.map;dirty=true;
   if(boundary){boundary.geometry.dispose();boundary.material.dispose();boundary.removeFromParent();}
   const mx=MAPS[s.map].width/2,mz=MAPS[s.map].height/2;
   const corners=[[mx,mz],[-mx,mz],[-mx,-mz],[mx,-mz]].map(([x,z])=>new T.Vector3(x,.48,z));
   boundary=new T.LineLoop(new T.BufferGeometry().setFromPoints(corners),new T.LineBasicMaterial({color:'#c9e6da',opacity:.53,transparent:true,depthWrite:false}));boundary.renderOrder=5;scene.add(boundary);
  }
  boundary.visible=!!o.grid&&!MAPS[s.map]?.unbounded;
  for(const [id,g] of boats)if(!s.vessels.some(v=>v.id===id)){disposeVessel3D(g);boats.delete(id);}
  for(const v of s.vessels){const sig=[v.type,v.variant,v.length,v.beam,v.draft,v.color].join('|');let g=boats.get(v.id);
   if(g&&g.userData.dimensions!==sig){disposeVessel3D(g);boats.delete(v.id);g=null;}
   if(!g){g=createVessel3D(v);g.userData.dimensions=sig;scene.add(g);boats.set(v.id,g);}updateVessel3D(g,v,s.time,s.env.waveHeight);
  }
 }
 function updateCamera(s,o,dt){
  const v=chosen(s,o);if(!v)return;
  frame=rig.update(s,v.id,w,h,dt,coast?.userData);active=frame.sceneCamera;
  section.mesh.visible=rig.view==='section';
  if(section.mesh.visible){cutPos.set(frame.center.x,0,-frame.center.y);direction.set(Math.sin(frame.yaw),0,-Math.cos(frame.yaw));right.copy(frame.right);
   plane.set(direction.x,0,direction.z,-direction.dot(cutPos));env.setSectionPlane?.(plane);section.update(cutPos,right,s.map,s.time,env,s);}
  else env.setSectionPlane?.(null);
  camInfo=rig.info(v,'webgl');const sig=[rig.view,camInfo.targetId,Math.round(camInfo.heading),Math.round(camInfo.angle),Math.round(camInfo.depth*10),Math.round(camInfo.range*3)].join('/');
  if(sig!==lastSig){lastSig=sig;callbacks.onCameraChange?.(camInfo);}
  const sky=getSkyPreset(o.sky||'clear');
  if(lightKey!==sky.id){light.color.set(sky.lightColor);light.intensity=sky.intensity;hemi.color.set(sky.fogColor);hemi.intensity=sky.ambient;lightKey=sky.id;lastReflection=0;}
  light.target.position.set(frame.target.x,frame.target.z,-frame.target.y);light.position.copy(light.target.position).addScaledVector(tmp.fromArray(sky.sunDirection),175);
 }
 function projectedHull(v){
  const hd=v.heading*Math.PI/180,si=Math.sin(hd),co=Math.cos(hd),l=v.length||1,b=v.beam||1,z=altitude(v),pts=[];
  for(const f of [-.5,.48])for(const p of [-.5,.5])for(const zz of [z-(v.type==='uav'?.14:v.draft||0),labelElevation(v)-.15])
   pts.push(frame.project(v.x+f*l*si+p*b*co,v.y+f*l*co-p*b*si,zz));
  const front=pts.filter(p=>p.visible);if(!front.length)return null;
  return {id:v.id,x0:Math.min(...front.map(p=>p.x)),x1:Math.max(...front.map(p=>p.x)),y0:Math.min(...front.map(p=>p.y)),y1:Math.max(...front.map(p=>p.y)),d:frame.project(v.x,v.y,z).depth};
 }
 function drawLabels(s,o){
  ctx.clearRect(0,0,w,h);labels=[];
  const contrast=sampleSceneContrast(canvas,{width:w,height:h,view:rig.view,sky:o.sky,map:s.map,gpu:true,submerged:frame.submerged,horizon:frame.horizon});
  if(o.labels===false||w<2)return;
  const selected=chosen(s,o),entries=[];
  for(const v of s.vessels){
   if(behindCoast(v,frame,coast?.userData)||(rig.view!=='top'&&opticalVisibility(v,frame,o.clarity)<.085))continue;
   const box=projectedHull(v);if(!box)continue;
   entries.push({id:v.id,selected:v===selected,depth:box.d,point:frame.project(v.x,v.y,labelElevation(v,frame.submerged)),
    bounds:{x:box.x0,y:box.y0,w:box.x1-box.x0,h:box.y1-box.y0}});
  }
  labels=drawVesselAnnotations(ctx,entries,{width:w,height:h,tracked:frame.targetId,contrast});
 }
 function reflect(now,s){
  const camera=active;
  if(!camera?.isPerspectiveCamera||frame.submerged||rig.view==='section'||camera.position.y<=.13){
   env.setReflection(null);reflectedPose='';return;
  }
  const pose=rig.stamp,elapsed=now-lastReflection;
  // Reproject from the stored mirror camera between passes. Camera cuts and first use update immediately.
  if(!dirty&&reflectedMap===mapKey&&reflectedPose&&elapsed<(soft?95:36))return;
  if(!dirty&&reflectedMap===mapKey&&reflectedTime===s.time&&reflectedPose===pose&&elapsed<650)return;
  mirror.copy(camera);mirror.position.y*=-1;
  const to=camera.getWorldDirection(tmp).add(camera.position);to.y*=-1;mirror.up.set(0,-1,0);mirror.lookAt(to);mirror.updateMatrixWorld();
  surfacePlane.set(surfaceNormal,-.012).applyMatrix4(mirror.matrixWorldInverse);
  clip.set(surfacePlane.normal.x,surfacePlane.normal.y,surfacePlane.normal.z,surfacePlane.constant);
  const m=mirror.projectionMatrix.elements;
  clipCorner.set((Math.sign(clip.x)+m[8])/m[0],(Math.sign(clip.y)+m[9])/m[5],-1,(1+m[10])/m[14]);
  clip.multiplyScalar(2/clip.dot(clipCorner));m[2]=clip.x;m[6]=clip.y;m[10]=clip.z+1-.002;m[14]=clip.w;
  mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  refMat.copy(bias).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
  const hide=[env.water,env.seabed,env.rocks,env.sky,effects.root,boundary,soft&&coast].filter(Boolean);
  const visibility=hide.map(obj=>obj.visible);hide.forEach(obj=>obj.visible=false);
  const auto=renderer.shadowMap.autoUpdate,clearAlpha=renderer.getClearAlpha(),previous=renderer.getRenderTarget();
  renderer.getClearColor(clearColor);renderer.shadowMap.autoUpdate=false;
  try{renderer.setRenderTarget(rt);renderer.setClearColor(0,0);renderer.clear();renderer.render(scene,mirror);}
  finally{renderer.setRenderTarget(previous);renderer.setClearColor(clearColor,clearAlpha);renderer.shadowMap.autoUpdate=auto;hide.forEach((obj,i)=>obj.visible=visibility[i]);}
  env.setReflection(rt.texture,refMat,reflectionDepth,rt.width,rt.height);
  lastReflection=now;reflectedMap=mapKey;reflectedTime=s.time;reflectedPose=pose;
 }
 function resize(){
  const width=canvas.clientWidth||canvas.parentNode?.clientWidth||1,height=canvas.clientHeight||canvas.parentNode?.clientHeight||1,changed=width!==w||height!==h;w=width;h=height;
  const px=clamp(Math.min(window.devicePixelRatio||1,soft?1:1.65)*quality,.43,1.65);
  if(changed||Math.abs(renderer.getPixelRatio()-px)>.015){renderer.setPixelRatio(px);renderer.setSize(w,h,false);
   const reflectionScale=Math.min(soft?.48:.82,px,(soft?512:1280)/Math.max(w,h));rt.setSize(Math.max(2,Math.round(w*reflectionScale)),Math.max(2,Math.round(h*reflectionScale)));
   const dpr=Math.min(window.devicePixelRatio||1,1.5);
   overlay.width=Math.round(w*dpr);overlay.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);dirty=true;}
 }
 let lastPaint=0;
 function render(s=prevState,o=prevOpts){
  if(!s||destroyed)return;prevState=s;prevOpts=o||{};o=prevOpts;s=interp.drawState(s,o);
  const now=performance.now(),gap=lastActual?now-lastActual:16;resize();if(w<2||h<2)return;
  const sig=[s.map,s.scenario,s.hydro,s.env.waveHeight,s.env.waveDir,s.env.wavePeriod,s.env.windDir,s.env.currentSpeed,s.env.currentDir,o.sky,o.selected,o.clarity,o.labels,o.trails,o.flow,o.reach,o.horizon,o.grid].join('|');
  if(!dirty&&sig===stamp&&(gap<(soft?30:14)||(!rig.settling()&&lastT===s.time&&now-lastPaint>1300&&gap<550)))return;
  const advancing=s.time!==lastT||dirty;
  if(slow>9&&quality>(soft?.71:.76)){quality=Math.max(soft?.70:.75,quality-.07);slow=0;}
  if(fast>95&&quality<(soft?.96:1)){quality=Math.min(soft?.96:1,quality+.035);fast=0;}
  if(lastT!==s.time||dirty||stamp!==sig)lastPaint=now;
  syncGeometry(s,o);updateCamera(s,o,clamp(gap/1000,.008,.24));env.update(s,active,o);effects.update(s,{...o,viewCenter:frame.center},env,frame.submerged);
  reflect(now,s);renderer.render(scene,active);drawLabels(s,o);
  const cost=performance.now()-now;if(advancing){slow=cost>55?slow+(cost>95?2:1):Math.max(0,slow-1);fast=cost<20?fast+1:0;}
  frames++;lastActual=now;lastT=s.time;stamp=sig;dirty=false;
 }
 function local(e){const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
 canvas.addEventListener('pointerdown',e=>{
  if(e.button>2)return;const p=local(e);pointers.set(e.pointerId,p);const a=[...pointers.values()];
  drag={x:p.x,y:p.y,last:p,dist:a.length>1?Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y):0,moved:a.length>1,pan:e.button!==0||e.shiftKey||e.altKey,vertical:e.altKey};
  canvas.setPointerCapture(e.pointerId);canvas.focus({preventScroll:true});
 },evOpt);
 canvas.addEventListener('pointermove',e=>{
  if(!drag||!pointers.has(e.pointerId))return;const p=local(e);pointers.set(e.pointerId,p);const dx=p.x-drag.last.x,dy=p.y-drag.last.y;
  if(pointers.size>1){const a=[...pointers.values()],d=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);if(drag.dist>0&&d>1)zoom(d/drag.dist);drag.dist=d;drag.moved=true;}
  else if(drag.moved||Math.hypot(p.x-drag.x,p.y-drag.y)>3){drag.moved=true;
   rig.move(dx,dy,drag.pan,drag.vertical);
  }drag.last=p;dirty=true;
 },evOpt);
 function up(e){
  if(drag&&!drag.moved&&e.type==='pointerup'&&e.button===0){
   const p=local(e),tag=labels.find(b=>p.x>=b.x&&p.x<=b.x+b.w&&p.y>=b.y&&p.y<=b.y+b.h);
   if(tag)callbacks.onSelect?.(tag.id);else{
    if(!active||!w||!h){pointers.delete(e.pointerId);drag=null;return;}touch.set(p.x/w*2-1,1-p.y/h*2);ray.setFromCamera(touch,active);
    const visible=[...boats.entries()].filter(([id])=>{const v=prevState?.vessels.find(q=>q.id===id);return v&&!behindCoast(v,frame,coast?.userData)&&(rig.view==='top'||opticalVisibility(v,frame,prevOpts.clarity)>.055);}).map(([,g])=>g);const hits=ray.intersectObjects(visible,true);if(hits.length){let obj=hits[0].object;while(obj&&!obj.userData.vesselId)obj=obj.parent;if(obj)callbacks.onSelect?.(obj.userData.vesselId);}
    else if(callbacks.isPlacing?.()&&e.button===0){const point=frame.worldAtWater(p.x,p.y);if(point)callbacks.onPlace?.(point.x,point.y);}
   }
  }pointers.delete(e.pointerId);
  if(pointers.size){const p=pointers.values().next().value;drag={x:p.x,y:p.y,last:p,dist:0,moved:true,pan:false,vertical:false};}else drag=null;dirty=true;
 }
 canvas.addEventListener('pointerup',up,evOpt);canvas.addEventListener('pointercancel',up,evOpt);
 canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-135,135)*.0021));},{signal:events.signal,passive:false});
 canvas.addEventListener('dblclick',resetCamera,evOpt);canvas.addEventListener('contextmenu',e=>e.preventDefault(),evOpt);
 function destroy(){destroyed=true;events.abort();overlay.remove();section.dispose();effects.dispose();for(const g of boats.values())disposeVessel3D(g);
  for(const c of coasts.values())c.userData.dispose?.();env.dispose();rt.dispose();light.shadow.dispose();boundary?.geometry.dispose();boundary?.material.dispose();renderer.dispose();}
 return {render,setView,zoom,resetCamera,destroy,getCamera:()=>camInfo,getMap:()=>mapKey,getStats:()=>({frames,lastFrame:lastActual,renderer:'webgl',quality})};
}
