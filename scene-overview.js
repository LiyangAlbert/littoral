// North-up, full-bleed Canvas chart for devices without WebGL2.
import {MAPS, landRadius, waterDepth} from './engine.mjs';
import {sampleSceneContrast} from './scene-contrast.js';
import {drawVesselAnnotations} from './scene-annotations.js';
import {getSkyPreset} from './sky-presets.js';
import {VESSEL_ATLASES} from './assets/vessels/atlas.js';
import {getPreparedImage} from './scene-preload.js';
import {createChartWake} from './chart-wake.js';
import {presentationMap} from './presentation-map.js';

const TAU = Math.PI * 2;
const clamp = (v,min,max) => Math.max(min, Math.min(max,v));
const northRad = deg => deg * Math.PI / 180;
const charts = new Map();

function chartFor(id) {
  if(!MAPS[id]?.islands?.length)return null;
  if (!charts.has(id)) {
    const image = new Image();
    image.decoding = 'async';
    image.src = new URL('./assets/chart-'+id+'.webp', import.meta.url).href;
    charts.set(id,image);
  }
  return charts.get(id);
}

function line(ctx, points, color, width=1, dash=[]) {
  if (points.length<2) return;
  ctx.beginPath(); ctx.moveTo(points[0].x,points[0].y);
  for(let i=1;i<points.length;i++) ctx.lineTo(points[i].x,points[i].y);
  ctx.strokeStyle=color; ctx.lineWidth=width; ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([]);
}
function circle(ctx,x,y,r,color,fill=false){
  ctx.beginPath(); ctx.arc(x,y,r,0,TAU);
  if(fill){ctx.fillStyle=color;ctx.fill()}else{ctx.strokeStyle=color;ctx.stroke()}
}
function hull(points) {
  const sorted=points.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)).sort((a,b)=>a.x-b.x||a.y-b.y);
  const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const half=arr=>{
    const h=[];
    for(const p of arr){while(h.length>1&&cross(h.at(-2),h.at(-1),p)<=0)h.pop();h.push(p)}
    return h.slice(0,-1);
  };
  return sorted.length<3?sorted:half(sorted).concat(half([...sorted].reverse()));
}

// Volumetric vehicles use conventional plan symbols at chart scale.
function plotVehicle(ctx,v,scale,pt,selected){
  const drone=v.type==='uav',length=Math.max(drone?13:15,v.length*scale),r=length*.43;
  ctx.save();ctx.translate(pt.x,pt.y);ctx.rotate(northRad(v.heading));
  ctx.strokeStyle='#253f44';ctx.lineWidth=Math.max(1,length*.10);ctx.fillStyle=v.color||'#e1cd79';
  if(drone){
    for(const sx of [-1,1])for(const sy of [-1,1]){
      const x=sx*r*.66,y=sy*r*.66;ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(x,y);ctx.stroke();
      ctx.beginPath();ctx.ellipse(x,y,r*.35,r*.35,0,0,TAU);ctx.fillStyle='rgba(222,243,234,.70)';ctx.fill();ctx.lineWidth=1;ctx.stroke();
    }
    ctx.fillStyle=v.color||'#ebb866';ctx.fillRect(-r*.27,-r*.48,r*.54,r*.91);
  }else{
    ctx.beginPath();ctx.moveTo(0,-length*.51);ctx.bezierCurveTo(r*.56,-r*.49,r*.36,r*.46,r*.15,r*.82);
    ctx.lineTo(r*.60,r*.99);ctx.lineTo(r*.04,r*.94);ctx.lineTo(-r*.60,r*.99);ctx.lineTo(-r*.15,r*.82);
    ctx.bezierCurveTo(-r*.37,r*.45,-r*.54,-r*.59,0,-length*.51);ctx.fill();ctx.lineWidth=1;ctx.stroke();
    ctx.fillStyle='#344d55';ctx.fillRect(-r*.22,-r*.36,r*.44,r*.18);
  }
  ctx.restore();if(selected){ctx.lineWidth=1.2;ctx.setLineDash([4,3]);circle(ctx,pt.x,pt.y,Math.max(12,r*1.42),'#ffe4a5');ctx.setLineDash([]);}
}
function paintShip(ctx,v,scale,pt,selected,carrierPlan){
  if(v.type==='uav'||v.type==='auv'){plotVehicle(ctx,v,scale,pt,selected);return;}
  const large=v.type==='cargo', l=Math.max(large?24:12,v.length*scale), b=Math.max(large?7:4.2,v.beam*scale);
  const col=v.color||'#e9b564';
  ctx.save();ctx.translate(pt.x,pt.y);ctx.rotate(northRad(v.heading));
  // A beam-to-length scaled outline preserves the ship's heading and hull footprint.
  ctx.shadowColor='rgba(6,43,51,.55)';ctx.shadowBlur=2;ctx.shadowOffsetX=1.1;ctx.shadowOffsetY=1.5;
  ctx.beginPath();ctx.moveTo(0,-l*.51);ctx.bezierCurveTo(b*.30,-l*.46,b*.50,-l*.31,b*.50,-l*.18);
  ctx.lineTo(b*.50,l*.37);ctx.quadraticCurveTo(b*.46,l*.48,b*.33,l*.49);
  ctx.lineTo(-b*.33,l*.49);ctx.quadraticCurveTo(-b*.48,l*.46,-b*.5,l*.34);
  ctx.lineTo(-b*.50,-l*.18);ctx.bezierCurveTo(-b*.48,-l*.31,-b*.30,-l*.46,0,-l*.51);
  ctx.closePath();ctx.fillStyle=large?'#676763':'#d3d8c9';ctx.fill();
  ctx.shadowBlur=0;ctx.shadowOffsetX=0;ctx.shadowOffsetY=0;ctx.lineWidth=Math.max(.75,b*.08);
  ctx.strokeStyle=large?'#333e3b':'#384849';ctx.stroke();
  if(large&&v.variant==='ultra'&&carrierPlan){
    const entry=VESSEL_ATLASES.ultra[90],[sx,sy,w,h,ox,oy]=entry.frames[0];
    const dx=b/(36*entry.ppm),dy=l/(240*entry.ppm);
    ctx.rotate(Math.PI);
    ctx.drawImage(carrierPlan,sx,sy,w,h,-ox*dx,-oy*dy,w*dx,h*dy);
  }else if (large) {
    const colors=['#a65e42','#708477','#b39962','#597879','#9f6e53','#788a78'];
    for(let j=0;j<4;j++)for(let i=0;i<2;i++){
      ctx.fillStyle=colors[(i*3+j)%colors.length];ctx.fillRect((i-.92)*b*.46,(-.31+j*.125)*l,b*.39,l*.111);
      ctx.fillStyle='rgba(232,221,183,.29)';ctx.fillRect((i-.92)*b*.46,(-.31+j*.125)*l,b*.39,Math.max(.65,l*.009));
    }
    ctx.fillStyle='#e0dfcf';ctx.fillRect(-b*.43,l*.23,b*.86,l*.14);
    ctx.fillStyle='#527179';ctx.fillRect(-b*.38,l*.22,b*.76,l*.04);
    ctx.fillStyle='#a57957';ctx.fillRect(-b*.09,l*.37,b*.18,l*.055);
  } else {
    ctx.fillStyle=col;ctx.fillRect(-b*.42,-l*.19,b*.84,l*.46);
    ctx.fillStyle='#e8e7d7';ctx.fillRect(-b*.33,-l*.16,b*.66,l*.35);
    ctx.fillStyle='#354d54';ctx.fillRect(-b*.29,-l*.17,b*.58,l*.079);
    ctx.fillStyle='#84989a';ctx.fillRect(-b*.25,l*.19,b*.50,l*.09);
    ctx.fillStyle='#52625f';ctx.fillRect(-b*.06,-l*.022,b*.12,l*.10);
  }
  ctx.restore();
  if(selected){
    ctx.lineWidth=1.25;ctx.setLineDash([5,4]);circle(ctx,pt.x,pt.y,Math.max(12,l*.64),'#ffe4a5');ctx.setLineDash([]);
  }
}

function vectorBase(ctx,map,project) {
  // Rendered immediately while the local chart texture is decoding.
  for(const i of map.islands){
    ctx.beginPath();
    for(let k=0;k<=112;k++){const a=k/112*TAU,r=landRadius(i,a),p=project(i.x+r*Math.cos(a),i.y+r*Math.sin(a));if(!k)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);}
    ctx.fillStyle='#77866a';ctx.strokeStyle='#bbcb9d';ctx.lineWidth=3;ctx.fill();ctx.stroke();
  }
}

export function createScene(inputCanvas,{onSelect,onPlace,isPlacing,onCameraChange}={}) {
  let canvas=inputCanvas;
  let ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx){
    canvas=inputCanvas.cloneNode(false);inputCanvas.replaceWith(canvas);
    ctx=canvas.getContext('2d',{alpha:false});
  }
  if(!ctx)throw Error('Canvas 2D unavailable');
  const events=new AbortController(), signal=events.signal;
  let state=null, options={}, mapId=null, view='top', cx=0, cy=0, zoomFactor=1, scale=1;
  let width=1,height=1,minScale=1,baseScale=1,lastCamera='',disposed=false,drawId=0, marks=[],pick=[];
  let frames=0,lastRatio=0, extentMap=null,backgroundPoints=[], trackedMap=null, refreshOnLoad=null;
  const pointers=new Map(),paintWake=createChartWake();
  let drag=null,depthKey='',depthCanvas=null,carrierPlan=null,carrierReady=false;
  function loadCarrierPlan(){
    if(carrierPlan||typeof Image==='undefined')return;
    const href=new URL('./assets/vessels/'+VESSEL_ATLASES.ultra[90].file,import.meta.url).href;
    carrierPlan=getPreparedImage(href);
    if(carrierPlan){carrierReady=true;return;}
    carrierPlan=new Image();carrierPlan.onload=()=>{carrierReady=true;repaint();};carrierPlan.src=href;
  }
  const project=(x,y)=>({x:(x-cx)*scale+width*.5,y:(cy-y)*scale+height*.5});
  const unproject=(x,y)=>({x:(x-width*.5)/scale+cx,y:cy-(y-height*.5)/scale});
  const camera=()=>({renderer:'canvas',view,angle:90,heading:0,bearing:0,depth:0,metersPerPx:1/scale,pixelsPerMeter:scale,zoom:zoomFactor});
  function notify(){
    const key=[view,scale.toFixed(3),width,height].join('/');
    if(key!==lastCamera){lastCamera=key;onCameraChange?.(camera());}
  }
  function repaint(){
    if(!disposed&&state&&!drawId)drawId=requestAnimationFrame(()=>{drawId=0;render(state,options);});
  }
  function prepareMap(map) {
    let s=91973;const rnd=()=>((s=Math.imul(s,1664525)+1013904223>>>0)/4294967296);
    backgroundPoints=[];
    for(let k=0;k<420;k++){
      const x=(rnd()-.5)*map.width*1.85,y=(rnd()-.5)*map.width*1.20;
      if(waterDepth(map,x,y)>1.8)backgroundPoints.push({x,y,phase:rnd()*TAU,a:.5+rnd()*.9,len:1.1+rnd()*2.2});
    }
  }
  function chartDepth(map,sky){
    const key=[map.id,sky,scale.toFixed(4),cx.toFixed(2),cy.toFixed(2),width,height].join('/');
    if(key!==depthKey){
      depthCanvas??=document.createElement('canvas');const nx=clamp(Math.round(width/4),96,400),ny=Math.max(1,Math.round(nx*height/width));
      depthCanvas.width=nx;depthCanvas.height=ny;
      const c=depthCanvas.getContext('2d'),pixels=c.createImageData(nx,ny),colors=getSkyPreset(sky);
      const rgb=hex=>[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];
      const deep=rgb(colors.chartDeep),shallow=rgb(colors.chartShallow),maxDepth=map.id==='shoal'?17:40;
      for(let y=0;y<ny;y++){const north=cy+(.5-(y+.5)/ny)*height/scale;
        for(let x=0;x<nx;x++){const east=cx+((x+.5)/nx-.5)*width/scale,d=waterDepth(map,east,north);
          const mix=clamp(1-d/maxDepth,0,1),contour=Math.pow(Math.max(0,Math.cos(d*TAU/(map.id==='shoal'?2:5))),12)*.095;
          const i=(y*nx+x)*4;for(let k=0;k<3;k++)pixels.data[i+k]=(deep[k]+(shallow[k]-deep[k])*mix)*(1-contour);
          pixels.data[i+3]=255;
        }
      }
      c.putImageData(pixels,0,0);depthKey=key;
    }
    ctx.drawImage(depthCanvas,0,0,width,height);
  }
  function render(s=state,o=options){
    if(!s||disposed)return;
    state=s;options=o;
    const map=presentationMap(s),id=map.id;
    if(map!==extentMap){
      extentMap=map;mapId=id;cx=0;cy=0;zoomFactor=1;view='top';lastCamera='';prepareMap(map);
      if(trackedMap&&refreshOnLoad)trackedMap.removeEventListener('load',refreshOnLoad);
      trackedMap=chartFor(id); refreshOnLoad=repaint;
      if(trackedMap&&!trackedMap.complete)trackedMap.addEventListener('load',refreshOnLoad,{once:true,signal});
    }
    const bounds=canvas.getBoundingClientRect();
    if(bounds.width<1||bounds.height<1)return;
    frames++;width=bounds.width;height=bounds.height;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    const pw=Math.round(width*ratio),ph=Math.round(height*ratio);
    if(canvas.width!==pw||canvas.height!==ph||ratio!==lastRatio){canvas.width=pw;canvas.height=ph;lastRatio=ratio;}
    ctx.setTransform(ratio,0,0,ratio,0,0);
    const worldW=map.width*1.90,worldH=worldW*(1000/1440);
    minScale=map.unbounded ? .06 : Math.max(width/worldW,height/worldH);
    baseScale=Math.max(minScale,Math.min(width/(map.width*.97),height/(map.height*.97)));
    scale=Math.max(minScale,baseScale*zoomFactor);
    const vessels=s.vessels||[],selected=vessels.find(v=>v.id===o.selected)||vessels[0];
    if(view==='follow'&&selected){cx=selected.x;cy=selected.y;}
    const limitX=Math.max(0,(worldW-width/scale)*.5),limitY=Math.max(0,(worldH-height/scale)*.5);
    if(!map.unbounded){cx=clamp(cx,-limitX,limitX);cy=clamp(cy,-limitY,limitY);}
    notify();
    ctx.fillStyle='#268494';ctx.fillRect(0,0,width,height);
    if(trackedMap?.naturalWidth) {
      const p=project(-worldW/2,worldH/2);ctx.drawImage(trackedMap,p.x,p.y,worldW*scale,worldH*scale);
    } else if(!map.islands?.length)chartDepth(map,o.sky||'clear');
    else vectorBase(ctx,map,project);
    const wave=s.env?.waveHeight||0,wind=northRad(s.env?.windDir||0);
    if(wave>.005&&!map.unbounded) {
      ctx.beginPath();
      for(const p of backgroundPoints){
        const k=Math.sin((s.time||0)*.61*p.a+p.phase);
        if(k<.25)continue;
        const offset=Math.sin((s.time||0)*.31+p.phase)*.7;
        const a=project(p.x+offset*Math.sin(wind),p.y+offset*Math.cos(wind));
        const l=(.46+.54*k)*p.len*scale*clamp(wave+.48,.15,1.7);
        if(a.x<0||a.x>width||a.y<0||a.y>height)continue;
        ctx.moveTo(a.x,a.y);ctx.lineTo(a.x+Math.cos(wind)*l,a.y+Math.sin(wind)*l-.2);
      }
      ctx.lineWidth=.85;ctx.strokeStyle='rgba(235,255,239,'+clamp(.19+wave*.44,0,.57)+')';ctx.stroke();
    }
    const corner=unproject(0,0),opposite=unproject(width,height);
    if(o.grid){
      const perimeter=[[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]].map(([a,b])=>project(a*map.width*.5,b*map.height*.5));
      if(!map.unbounded)line(ctx,perimeter,'rgba(237,247,215,.86)',1.25,[6,5]);
      const interval=scale>3?25:50;
      for(let x=Math.ceil(corner.x/interval)*interval;x<=opposite.x;x+=interval){const p=project(x,0);line(ctx,[{x:p.x,y:0},{x:p.x,y:height}],'rgba(216,242,227,.26)',.7);}
      for(let y=Math.ceil(opposite.y/interval)*interval;y<=corner.y;y+=interval){const p=project(0,y);line(ctx,[{x:0,y:p.y},{x:width,y:p.y}],'rgba(216,242,227,.26)',.7);}
    }
    if(o.flow){
      const gap=Math.max(14,Math.round(65/scale/5)*5),env=s.env||{};
      for(let x=Math.ceil(corner.x/gap)*gap;x<opposite.x;x+=gap)for(let y=Math.ceil(opposite.y/gap)*gap;y<corner.y;y+=gap){
        if(waterDepth(map,x,y)<2.2)continue;
        const d=northRad(env.currentDir||0),velocity=o.currentAt?.(x,y)||{x:(env.currentSpeed||0)*Math.sin(d),y:(env.currentSpeed||0)*Math.cos(d)};
        const mag=Math.hypot(velocity.x,velocity.y);if(mag<.02)continue;
        const a=project(x,y),len=Math.min(28,11+9*mag),dx=velocity.x/mag,dy=-velocity.y/mag;
        const b={x:a.x+len*dx,y:a.y+len*dy},color='#c3f7ec';
        line(ctx,[a,b],color,.9);line(ctx,[{x:b.x-5*dx+2.3*dy,y:b.y-5*dy-2.3*dx},b,{x:b.x-5*dx-2.3*dy,y:b.y-5*dy+2.3*dx}],color,.9);
      }
    }
    if(o.trails)for(const v of vessels){
      const color=v.color||'#b0e1df';
      line(ctx,(v.trail||[]).map(p=>project(p.x,p.y)),color,v.id===selected?.id?1.8:1.3);
      if(v===selected&&v.mode==='auto'&&v.waypoint)line(ctx,[project(v.x,v.y),project(v.waypoint.x,v.waypoint.y)],color,1,[4,5]);
    }
    if(o.reach&&selected&&Array.isArray(o.envelope)&&o.envelope.length){
      const pts=hull([{x:selected.x,y:selected.y},...o.envelope]).map(p=>project(p.x,p.y));
      if(pts.length>2){
        ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);for(const p of pts.slice(1))ctx.lineTo(p.x,p.y);ctx.closePath();
        ctx.fillStyle='rgba(255,204,110,.22)';ctx.fill();line(ctx,[...pts,pts[0]],'#ffe4a4',1.4,[5,4]);
        for(const p of o.envelope){const xy=project(p.x,p.y);circle(ctx,xy.x,xy.y,1.6,'#fff2ce',true);}
      }
    }
    if(s.race)for(const team of s.race.teams){
      const next=vessels.find(v=>v.team===team.id)?.raceNext;
      (team.gates||[]).forEach((p,i)=>{
        const a=project(p.x,p.y),r=(s.race.gateRadius||10)*scale;
        ctx.lineWidth=i===next?1.7:.9;ctx.setLineDash([4,4]);circle(ctx,a.x,a.y,r,team.color);ctx.setLineDash([]);
        ctx.fillStyle='#173a40';ctx.font='bold 12px ui-monospace,monospace';ctx.textAlign='center';ctx.fillText(String(i+1),a.x,a.y+4);ctx.textAlign='start';
      });
    }
    for(const v of vessels){
      if(v.type!=='cargo'&&v.type!=='usv')continue;
      const drawnLength=Math.max(v.type==='cargo'?24:12,v.length*scale)/scale;
      paintWake(ctx,v,project,drawnLength/v.length,s.time,drawnLength*.49);
    }
    marks=[];pick=[];
    for(const v of vessels){
      if(v.type==='cargo'&&v.variant==='ultra')loadCarrierPlan();
      const p=project(v.x,v.y);paintShip(ctx,v,scale,p,v===selected,carrierReady?carrierPlan:null);
      pick.push({...p,id:v.id,r:Math.max(12,v.length*scale*.56)});
    }
    const contrast=sampleSceneContrast(canvas,{width,height,view:'top',sky:o.sky,map:s.map});
    if(o.labels!==false){
      const entries=vessels.map((v,i)=>{
        const p=pick[i],angle=v.heading*Math.PI/180;
        const length=Math.max(v.type==='cargo'?24:14,v.length*scale),beam=Math.max(6,v.beam*scale);
        const w=Math.abs(length*Math.sin(angle))+Math.abs(beam*Math.cos(angle));
        const h=Math.abs(length*Math.cos(angle))+Math.abs(beam*Math.sin(angle));
        return {id:v.id,selected:v===selected,point:p,bounds:{x:p.x-w/2,y:p.y-h/2,w,h}};
      });
      marks=drawVesselAnnotations(ctx,entries,{width,height,tracked:view==='follow'?selected?.id:null,contrast});
    }
  }
  function zoom(f,point={x:width*.5,y:height*.5}){
    if(!Number.isFinite(f)||f<=0)return;
    const old=unproject(point.x,point.y);
    zoomFactor=clamp(Math.max(minScale/baseScale,scale/baseScale)*f,minScale/baseScale,5);
    const newScale=Math.max(minScale,baseScale*zoomFactor);
    if(view!=='follow'){
      cx=old.x-(point.x-width*.5)/newScale;cy=old.y+(point.y-height*.5)/newScale;
    }
    scale=newScale;repaint();
  }
  function setView(v){
    view=v==='follow'?'follow':'top';
    if(view==='top'){const v=state?.vessels?.find(q=>q.id===options.selected);const map=presentationMap(state);const far=v&&map?.unbounded&&(Math.abs(v.x)>map.width*.37||Math.abs(v.y)>map.height*.37);cx=far?v.x:0;cy=far?v.y:0;zoomFactor=1;}else zoomFactor=Math.max(zoomFactor,1.65);
    lastCamera='';notify();repaint();
  }
  const local=e=>{const r=canvas.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};};
  const pinch=()=>{
    const [a,b]=[...pointers.values()];return a&&b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}:null;
  };
  canvas.style.touchAction='none';
  canvas.addEventListener('pointerdown',e=>{
    if(e.button>2)return;
    const p=local(e);pointers.set(e.pointerId,p);canvas.setPointerCapture?.(e.pointerId);canvas.focus?.({preventScroll:true});
    drag={start:p,last:p,moved:pointers.size>1,pinch:pinch()};
  },{signal});
  canvas.addEventListener('pointermove',e=>{
    if(!drag||!pointers.has(e.pointerId))return;
    const p=local(e);pointers.set(e.pointerId,p);
    const pair=pinch();
    if(pair&&drag.pinch&&drag.pinch.d>1){
      zoom(pair.d/drag.pinch.d,pair);drag.moved=true;
    }else if(pointers.size===1&&(drag.moved||Math.hypot(p.x-drag.start.x,p.y-drag.start.y)>3)){
      view='top';cx-=(p.x-drag.last.x)/scale;cy+=(p.y-drag.last.y)/scale;drag.moved=true;repaint();
    }
    drag.last=p;drag.pinch=pair;
  },{signal});
  function release(e){
    if(!drag)return;
    if(e.type==='pointerup'&&!drag.moved&&e.button===0){
      const p=local(e);
      const mark=marks.find(r=>p.x>=r.x&&p.x<=r.x+r.w&&p.y>=r.y&&p.y<=r.y+r.h);
      const near=pick.map(q=>({...q,d:Math.hypot(q.x-p.x,q.y-p.y)})).filter(q=>q.d<=q.r).sort((a,b)=>a.d-b.d)[0];
      if(mark||near)onSelect?.((mark||near).id);
      else if(isPlacing?.()){const pt=unproject(p.x,p.y);onPlace?.(pt.x,pt.y);}
    }
    pointers.delete(e.pointerId);
    if(pointers.size){const p=pointers.values().next().value;drag={start:p,last:p,moved:true,pinch:pinch()};}
    else drag=null;
  }
  canvas.addEventListener('pointerup',release,{signal});canvas.addEventListener('pointercancel',release,{signal});
  canvas.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-150,150)*.0024),local(e));},{signal,passive:false});
  canvas.addEventListener('dblclick',()=>setView('top'),{signal});
  // Notify from the first draw, after the owner has received the scene instance.
  return {render,setView,zoom,resetCamera:()=>setView('top'),getCamera:camera,getMap:()=>mapId,getStats:()=>({frames,renderer:"canvas"}),
    destroy(){disposed=true;events.abort();if(drawId)cancelAnimationFrame(drawId);pointers.clear();}};
}
