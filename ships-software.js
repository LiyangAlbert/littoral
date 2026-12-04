import {drawBoardVessel} from './board-vessels.js';
import {createHullReflections} from './reflected-hull.js';
import {getSkyPreset} from './sky-presets.js';
import {carrierPerspectiveBasis} from './carrier-projection.js';
import {VESSEL_ATLASES} from './assets/vessels/atlas.js';
import {getPreparedImage} from './scene-preload.js';

const TAU=2*Math.PI, RAD=Math.PI/180;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const valid=p=>p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.depth==null||p.depth>.45);

function line(ctx,points,paint,width){
  if(points.length<2||points.some(p=>!valid(p)))return;
  ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);
  for(let i=1;i<points.length;i++)ctx.lineTo(points[i].x,points[i].y);
  ctx.strokeStyle=paint;ctx.lineWidth=width;ctx.stroke();
}
function normalized(x,y,z){
  const n=Math.hypot(x,y,z)||1;return [x/n,y/n,z/n];
}
function elevationFor(keys,degree){
  let best=keys[0];for(const k of keys)if(Math.abs(k-degree)<Math.abs(best-degree))best=k;return best;
}
// Metric dimensions at which the angle atlases were rendered from the live meshes.
const assetDimensions={
  survey:{length:15.8,beam:4.6,draft:1.15,height:2.8},micro:{length:4.2,beam:1.84,draft:.36,height:.78},
  ultra:{length:240,beam:36,draft:11.8,height:42},cargo:{length:49.8,beam:9.6,draft:3.65,height:8},heavy:{length:92,beam:17.2,draft:4.9,height:17.5}
};
function params(v,camera,under){
  const cargo=v.type==='cargo'||(!v.type&&/^CARGO/.test(v.id));
  const kind=cargo?(v.variant==='ultra'?'ultra':v.variant==='heavy'?'heavy':'cargo'):v.variant==='micro'?'micro':'survey';
  const reference=assetDimensions[kind],sx=(v.length||reference.length)/reference.length,sy=(v.beam||reference.beam)/reference.beam;
  const sz=under?(v.draft||reference.draft)/reference.draft:(v.height||reference.height)/reference.height;
  const heading=(v.heading||0)*RAD,sh=Math.sin(heading),ch=Math.cos(heading);
  const eye=camera.eye||camera;
  const top=camera.orthoHeight>0||camera.view==='top';
  let dx=eye.x-v.x,dy=eye.y-v.y,dz=eye.z;
  if(top&&camera.forward){dx=-camera.forward.x;dy=camera.forward.z;dz=-camera.forward.y;}
  if(top&&!camera.forward){dx=0;dy=0;dz=1;}
  const pitch=(Number(v.pitch)||0)*RAD,roll=(Number(v.roll)||0)*RAD,cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
  const f=[sh*cp,ch*cp,sp],up=[-sh*sp,-ch*sp,cp],left=[-ch,sh,0];
  const port=left.map((a,i)=>a*cr+up[i]*sr),vertical=up.map((a,i)=>a*cr-left[i]*sr);
  const local=axis=>dx*axis[0]+dy*axis[1]+dz*axis[2],d=normalized(local(f)/sx,local(port)/sy,local(vertical)/sz);
  return {cargo,kind,sx,sy,sz,sh,ch,f,port,vertical,angle:Math.atan2(d[1],d[0]),elevation:Math.asin(clamp(d[2],-1,1))/RAD};
}
function baseStyle(v){
  const n=String(v.id||'');
  if(v.team==='teal'||(!v.team&&n.endsWith('02')))return 1;
  return !v.team&&n.endsWith('03')?2:0;
}
function basisAt(elev,azi,par,project,v,z0){
  const phi=elev*RAD,co=Math.cos(azi),si=Math.sin(azi);
  // Transform the two source-image basis vectors through model scaling, heading and the scene camera.
  const toWorld=(f,p,z)=>{
    f*=par.sx;p*=par.sy;z*=par.sz;return par.f.map((a,i)=>a*f+par.port[i]*p+par.vertical[i]*z);
  };
  const rr=toWorld(-si,co,0),down=toWorld(Math.sin(phi)*co,Math.sin(phi)*si,-Math.cos(phi));
  const p0=project(v.x,v.y,z0),px=project(v.x+rr[0],v.y+rr[1],z0+rr[2]),py=project(v.x+down[0],v.y+down[1],z0+down[2]);
  if(!valid(p0)||!valid(px)||!valid(py))return null;
  return {x:p0.x,y:p0.y,xx:px.x-p0.x,xy:px.y-p0.y,yx:py.x-p0.x,yy:py.y-p0.y};
}
function paintSprite(ctx,atlas,f,basis,ppm,variant){
  const [sx,sy,w,h,ox,oy]=f;
  ctx.save();ctx.transform(basis.xx/ppm,basis.xy/ppm,basis.yx/ppm,basis.yy/ppm,basis.x,basis.y);
  ctx.drawImage(atlas,sx,sy,w,h,-ox,-oy,w,h);
  if(variant&&f.length>=14){
    const [tx,ty,tw,th,dx,dy,bx,by]=f.slice(6);
    ctx.drawImage(atlas,variant===1?tx:bx,variant===1?ty:by,tw,th,-ox+dx,-oy+dy,tw,th);
  }
  ctx.restore();
}
function contactLine(ctx,asset,basis,t,wave,v,front,quality){
  const pairs=asset.e.meta.contact?.[asset.index];if(!pairs||pairs.length<4)return;
  const f=asset.frame,ppm=asset.e.meta.ppm,points=[],scale=Math.hypot(basis.xx,basis.xy);
  const stride=scale*(v.length||15)<62||quality<.71?6:2;
  for(let j=0;j<pairs.length;j+=stride){
    const x=(pairs[j]-f[4])/ppm,y=(pairs[j+1]-f[5])/ppm;
    points.push({x:basis.x+x*basis.xx+y*basis.yx,y:basis.y+x*basis.xy+y*basis.yy});
  }
  const speed=clamp(Math.abs(v.speed??v.sog??0)/5,0,1),beam=v.beam||4;
  const lip=clamp(beam*scale*.035,.60,3.5),span=clamp(beam*scale*.114,1.1,10);
  ctx.save();ctx.lineCap=ctx.lineJoin='round';
  if(!front){
    // The atlas records the true contact curve, including the raked stem and transom.
    for(const [n,a] of [[1,.10],[.58,.16],[.25,.30]]){
      const path=points.map((p,i)=>({x:p.x,y:p.y+span*n*.36+Math.sin(t*1.4+i*.61)*wave*.26}));
      line(ctx,path,'rgba(12,54,62,'+a+')',span*n+lip);
    }
  }else{
    // Broken patches of foam and reflected turquoise soften the wetted hull edge.
    const crests=[[],[]];
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],crest=.5+.5*Math.sin(i*1.21+t*2.28+Math.sin(i*.49-t*.61));
      if(crest<.24)continue;
      const drop=lip*(.02+.28*Math.sin(t*.96+i*.79));
      const end={x:a.x+(b.x-a.x)*(.59+.36*crest),y:a.y+(b.y-a.y)*(.59+.36*crest)+drop};
      crests[crest>.66?1:0].push([a.x,a.y+drop,end.x,end.y]);
    }
    for(let j=0;j<crests.length;j++){
      ctx.beginPath();for(const [x,y,ex,ey] of crests[j]){ctx.moveTo(x,y);ctx.lineTo(ex,ey);}
      ctx.strokeStyle='rgba(204,234,221,'+(.14+(.14+j*.25)*(.20+.80*speed))+')';ctx.lineWidth=lip*(.72+j*.29);ctx.stroke();
    }
  }
  ctx.restore();
}
function distortedImage(ctx,img,f,b,ppm,t,wave,opacity,submerged,passes){
  const [sx,sy,w,h,ox,oy]=f,bands=Math.ceil(h/passes),scale=Math.hypot(b.xx,b.xy);
  ctx.save();const old=ctx.globalAlpha;
  for(let j=0;j<h;j+=bands){
    const count=Math.min(bands,h-j);
    const phase=j*.295+t*(submerged?1.04:1.44);
    const rip=(.69*Math.sin(phase)+.31*Math.sin(j*.54-t*1.07))*(submerged?.013+.022*wave:.025+.14*wave)*scale;
    const al=submerged?1:.62+.38*Math.sin(phase*.66+.8)**2;
    ctx.save();ctx.globalAlpha=old*opacity*al;
    ctx.transform(b.xx/ppm,b.xy/ppm,b.yx/ppm,b.yy/ppm,b.x+rip,b.y);
    ctx.drawImage(img,sx,sy+j,w,count,-ox,-oy+j,w,count+.13);
    ctx.restore();
  }
  ctx.restore();
}
export function createSoftwareVessels({onLoad}={}){
  const reflections=createHullReflections();
  const entries=new Map(),litSheets=new Map();let destroyed=false,lastTrim=-Infinity;
  function trimImages(now){
    if(now-lastTrim<900)return;
    lastTrim=now;
    const loaded=[...entries.values()].filter(e=>e.ok);
    let pixels=loaded.reduce((total,e)=>total+e.img.width*e.img.height,0);
    // Keep every atlas actually visible in this view, then drop old elevation bands.
    if(pixels<24e6)return;
    for(const e of loaded.sort((a,b)=>a.used-b.used)){
      if(pixels<24e6||now-e.used<1200)break;
      pixels-=e.img.width*e.img.height;entries.delete(e.meta.file);
      for(const key of litSheets.keys())if(key.startsWith(e.meta.file+'|'))litSheets.delete(key);
      if(!e.shared)e.img.onload=e.img.onerror=null;
    }
  }
  function acquire(kind,level){
    const meta=VESSEL_ATLASES[kind][level],key=meta.file;
    let entry=entries.get(key);
    const now=performance.now();
    if(entry){entry.used=now;trimImages(now);return entry;}
    const href=new URL('./assets/vessels/'+key,import.meta.url).href;
    const prepared=getPreparedImage(href),img=prepared||new Image();
    entry={img,ok:Boolean(prepared),failed:false,meta,kind,level,used:now,shared:Boolean(prepared)};entries.set(key,entry);
    if(prepared)return entry;
    img.onload=()=>{if(!destroyed){entry.ok=true;onLoad?.();}};
    img.onerror=()=>{entry.failed=true;};
    img.decoding='async';img.src=href;
    return entry;
  }
  function frameFor(p,under){
    const kind=p.kind,keys=under?[-45,-12]:[5,15,28,48,71,90];
    if(!VESSEL_ATLASES[kind])return null;
    const angle=under?Math.min(-2,p.elevation):Math.max(1,p.elevation);
    const level=elevationFor(keys,angle);
    let e=acquire(kind,level);
    if(!e.ok){
      const ready=[...entries.values()].filter(x=>x.ok&&x.kind===kind&&((x.level<0)===under));
      if(!ready.length)return null;
      e=ready.reduce((best,x)=>Math.abs(x.level-angle)<Math.abs(best.level-angle)?x:best);
    }
    const count=e.meta.frames.length;
    const i=(Math.round(p.angle/TAU*count)%count+count)%count;
    return {e,index:i,frame:e.meta.frames[i],az:count===1?0:i/count*TAU};
  }
  function tinted(ctx,entry,sky){
    if(sky.id==='clear')return entry.img;
    const key=entry.meta.file+'|'+sky.id;if(litSheets.has(key))return litSheets.get(key);
    const img=entry.img,w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
    if(!(w>0&&h>0))return img;
    const cv=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(w,h):typeof document!=='undefined'?document.createElement('canvas'):new ctx.canvas.constructor(w,h);
    cv.width=w;cv.height=h;const g=cv.getContext('2d');if(!g)return img;g.drawImage(img,0,0);
    g.globalCompositeOperation='multiply';g.globalAlpha=sky.id==='sunset'?.46:sky.id==='overcast'?.42:.15;
    g.fillStyle=sky.id==='overcast'?'#98acb5':sky.lightColor;g.fillRect(0,0,w,h);
    g.globalCompositeOperation='destination-in';g.globalAlpha=1;g.drawImage(img,0,0);
    g.globalCompositeOperation='source-atop';g.globalAlpha=sky.id==='clear'?0:.046;g.fillStyle=sky.fogColor;g.fillRect(0,0,w,h);
    if(litSheets.size>=3)litSheets.delete(litSheets.keys().next().value);litSheets.set(key,cv);return cv;
  }
  function drawDomain(ctx,v,project,camera,t){
    const z=Number(v.z)||0,eye=camera.eye||camera,under=eye.z<-.12||camera.view==='underwater',section=camera.view==='section';
    const at=project(v.x,v.y,z);if(!valid(at))return;
    const sk=camera.sky?.id||camera.sky||camera.seaState?.sky||'clear',clarity=clamp(camera.clarity??.76,0,1);
    const submerged=v.type==='auv'&&z<0;
    if(v.type==='uav'&&under)return;
    let opacity=1;
    if(submerged){
      const distance=Math.max(0,at.depth||0),deep=Math.abs(z);
      opacity=under?Math.exp(-Math.max(0,distance-1)*(.009+.028*(1-clarity))):
        section?.96:Math.exp(-deep*(.079+.20*(1-clarity))*(1+.70*Math.min(1,distance/72)));
      if(opacity<.045)return;
    }
    if(v.type==='uav'&&!under&&z>=0&&z<12){
      const sd=getSkyPreset(sk).sunDirection,shadow=project(v.x-z*sd[0]/Math.max(.2,sd[1]),v.y+z*sd[2]/Math.max(.2,sd[1]),.035);
      if(valid(shadow)){const r=Math.max(.5,(v.beam||1.35)*(shadow.scale||1)*.40);ctx.save();ctx.globalAlpha*=.13*Math.exp(-z*.19);
        ctx.fillStyle='#254a50';ctx.beginPath();ctx.ellipse(shadow.x,shadow.y,r,r*.37,0,0,TAU);ctx.fill();ctx.restore();}
    }
    ctx.save();ctx.globalAlpha*=opacity;
    drawBoardVessel(ctx,v,project,{time:t,sky:sk,medium:submerged?'water':'air',showKeel:true});ctx.restore();
  }
  function draw(ctx,v,project,camera,t=0,waveHeight=0){
    if(destroyed||!v||!camera)return;
    if(v.type==='auv'||v.type==='uav'){drawDomain(ctx,v,project,camera,t);return;}
    const sky=getSkyPreset(camera.sky?.id||camera.sky||camera.seaState?.sky||'clear');
    const eye=camera.eye||camera,under=(eye.z<-.12||camera.view==='underwater'),section=camera.view==='section';
    const p=params(v,camera,under),anchor=project(v.x,v.y,0);
    if(!valid(anchor))return;
    const l=v.length||assetDimensions[p.kind].length,b=v.beam||assetDimensions[p.kind].beam,wave=clamp(Number(waveHeight)||0,0,2);
    const at=(f,port,z=0)=>project(v.x+f*p.sh-port*p.ch,v.y+f*p.ch+port*p.sh,z);
    const scale=anchor.scale||Math.max(.05,Math.hypot(at(0,1,0).x-anchor.x,at(1,0,0).x-anchor.x));
    const w=camera.width||ctx.canvas.clientWidth||ctx.canvas.width,h=camera.height||ctx.canvas.clientHeight||ctx.canvas.height;
    const margin=Math.max(28,scale*l*2);
    if(anchor.x< -margin||anchor.x>w+margin||anchor.y< -margin||anchor.y>h+margin)return;
    const cut=0;
    const quality=clamp(camera.quality??1,.38,1),detail=quality*clamp(scale*l/182,.12,1);
    const heave=Number.isFinite(v.heave)?v.heave:wave*(.14*Math.sin(t*1.21+v.x*.037+v.y*.055)+.055*Math.sin(t*1.71+v.y*.033))*(p.cargo?.55:1);
    const z=-cut*p.sz+heave;
    ctx.save();ctx.imageSmoothingEnabled=true;
    const asset=frameFor(p,under);
    if(!asset){drawBoardVessel(ctx,v,project,{time:t,sky:sky.id,showKeel:under,medium:under?'water':'air'});ctx.restore();return;}
    const sheet=tinted(ctx,asset.e,sky);
    const affine=basisAt(asset.e.level,asset.az,p,project,v,z);
    if(!affine){ctx.restore();return;}
    const metricHull=p.kind==='ultra'&&!camera.orthoHeight;
    const basis=metricHull?carrierPerspectiveBasis(affine,asset.frame,asset.e.meta.ppm,p,project,v,z,under):affine;
    if(!under){
      const mirrored=asset.e.meta.mirrors?.[asset.index];
      if(mirrored&&!section&&scale*l>27){
        const ppm=asset.e.meta.mirrorPpm;
        const mirrorBasis=metricHull?carrierPerspectiveBasis(affine,mirrored,ppm,p,project,v,z,false,true):basis;
        reflections.draw(ctx,sheet,mirrored,mirrorBasis,ppm,camera,v,t,wave,p.elevation);
      }
      contactLine(ctx,asset,basis,t,wave,v,false,quality);
    }
    if(under){
      const attenuation=Math.exp(-Math.max(0,anchor.depth-4)*(.005+.017*(1-clamp(camera.clarity??.75,0,1))));
      distortedImage(ctx,sheet,asset.frame,basis,asset.e.meta.ppm,t,wave,attenuation,true,Math.max(4,Math.ceil(16*detail)));
    }else{
      paintSprite(ctx,sheet,asset.frame,basis,asset.e.meta.ppm,baseStyle(v));
      contactLine(ctx,asset,basis,t,wave,v,true,quality);
    }
    ctx.restore();
  }
  acquire('survey',15);acquire('cargo',15);
  function destroy(){destroyed=true;reflections.dispose();for(const e of entries.values())if(!e.shared){e.img.onload=null;e.img.onerror=null;}entries.clear();litSheets.clear();}
  return {draw,ready:()=>[...entries.values()].some(e=>e.ok),destroy,dispose:destroy};
}
