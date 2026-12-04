import {MAPS} from './engine.mjs';
import {terrainHeight,coastalAppearance,boundedLandRadius} from './coastal-height.mjs';
import {COAST_ATLAS} from './assets/coasts/registry.js';

const TAU=Math.PI*2, RAD=Math.PI/180, levels=[0,20,47,74], cols=12, rows=5;
const clip=(v,a,b)=>Math.max(a,Math.min(b,v));
const atlasImages=new Map(),gridCache=new WeakMap();
let activeMap=null;
function releaseAtlas(name,image){
  atlasImages.delete(name);
  image.removeAttribute?.('src');
}
function trimAtlases(inUse){
  let bytes=0;
  for(const image of atlasImages.values())bytes+=image.naturalWidth*image.naturalHeight*4||0;
  if(bytes<=64*1024*1024)return;
  for(const [name,image] of atlasImages){
    if(inUse.has(image)||!ready(image))continue;
    bytes-=image.naturalWidth*image.naturalHeight*4;releaseAtlas(name,image);
    if(bytes<=64*1024*1024)break;
  }
}

function picture(map,index,level) {
  const name=map+'-'+index+'-'+level;
  let image=atlasImages.get(name);
  if(!image&&typeof Image!=='undefined'){
    image=new Image();image.decoding='async';image.src=new URL('./assets/coasts/'+name+'.webp',import.meta.url).href;
    image.pelagicLoaded=false;image.addEventListener?.('load',()=>{image.pelagicLoaded=true;},{once:true});
    if(typeof image.decode==='function')image.decode().then(()=>{image.pelagicLoaded=true;}).catch(()=>{image.pelagicLoaded=!!image.naturalWidth;});
    else image.onload=()=>{image.pelagicLoaded=true;};
    atlasImages.set(name,image);
  }
  if(image){atlasImages.delete(name);atlasImages.set(name,image);}
  return image;
}
function ready(image){return !!(image?.pelagicLoaded&&image.naturalWidth);}
function depthGrid(meta,range){
  let array=gridCache.get(meta);
  if(array)return array;
  const raw=atob(meta[8]);
  array=Float32Array.from(raw,c=>(c.charCodeAt(0)-128)*range/127);
  // Adjacent coastline and canopy depths can belong to different objects;
  // preserve upright architecture and trunks while reprojecting local relief.
  const column=new Float32Array(cols);
  for(let i=0;i<cols;i++){for(let j=0;j<rows;j++)column[i]+=array[j*cols+i]/rows;}
  for(let i=0;i<cols;i++){
    const base=(column[Math.max(0,i-1)]+4*column[i]+column[Math.min(cols-1,i+1)])/6;
    for(let j=0;j<rows;j++)array[j*cols+i]=base*.89+array[j*cols+i]*.11;
  }
  gridCache.set(meta,array);return array;
}
function makeCanvas(){
  if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(1,1);
  if(typeof document!=='undefined')return document.createElement('canvas');
  return null;
}
// Each atlas view stores a color image and a sparse forward-depth field, so the
// apparent shoreline moves with the camera even between captured camera bearings.
function projectionGrid(g,meta,azimuth,elevation,project,reflection=false){
  const dep=depthGrid(meta,g.r),a=azimuth,e=elevation*RAD;
  const dx=Math.cos(a),dn=-Math.sin(a),fx=Math.sin(a),fn=Math.cos(a),ce=Math.cos(e),se=Math.sin(e);
  const grid=new Array(cols*rows);
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const u=meta[4]+i/(cols-1)*meta[6],v=-(meta[5]+j/(rows-1)*meta[7]);
    const distance=dep[j*cols+i],along=v*se+distance*ce,height=v*ce-distance*se;
    grid[j*cols+i]=project(g.x+u*dx+along*fx,g.n+u*dn+along*fn,reflection?-(g.h+height):g.h+height);
  }
  return grid;
}
function tri(ctx,image,sx,sy,sw,sh,tl,tr,bl,opposite) {
  const cx=(tl.x+tr.x+bl.x)/3,cy=(tl.y+tr.y+bl.y)/3;
  const enlarged=p=>{
    const m=.62/Math.max(1,Math.hypot(p.x-cx,p.y-cy));
    return {x:p.x+(p.x-cx)*m,y:p.y+(p.y-cy)*m};
  };
  const a=enlarged(tl),b=enlarged(tr),c=enlarged(bl);
  ctx.save();ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.closePath();ctx.clip();
  if(!opposite){
    ctx.transform(tr.x-tl.x,tr.y-tl.y,bl.x-tl.x,bl.y-tl.y,tl.x,tl.y);
  }else{
    // The opposite triangle has its (1,1) corner at tl.
    ctx.transform(tl.x-tr.x,tl.y-tr.y,tl.x-bl.x,tl.y-bl.y,tr.x+bl.x-tl.x,tr.y+bl.y-tl.y);
  }
  // Overdraw a fraction of a source texel so filtered edges share color.
  const u=Math.min(.42,sx),v=Math.min(.42,sy);
  ctx.drawImage(image,sx-u,sy-v,sw+u+.42,sh+v+.42,-u/sw,-v/sh,1+(u+.42)/sw,1+(v+.42)/sh);ctx.restore();
}
function patch(ctx,img,sx,sy,sw,sh,a,b,c,d){
  const ix=b.x-a.x,iy=b.y-a.y,jx=c.x-a.x,jy=c.y-a.y;
  if(Math.abs(ix*jy-iy*jx)<.08)return;
  // A single parallelogram is exact in the affine case. Use two shared-edge
  // triangles wherever perspective would otherwise open a gap in the cliff.
  if(Math.hypot(d.x-(b.x+c.x-a.x),d.y-(b.y+c.y-a.y))<.28){
    ctx.save();ctx.transform(ix,iy,jx,jy,a.x,a.y);
    ctx.drawImage(img,sx,sy,sw,sh,-.003,-.003,1.006,1.006);ctx.restore();
  }else{
    tri(ctx,img,sx,sy,sw,sh,a,b,c,false);
    tri(ctx,img,sx,sy,sw,sh,d,c,b,true);
  }
}
function renderNear(ctx,item,frame,project,reflection=false){
  const {g,meta,image,angle,level,distance,anchor}=item;
  if (distance>g.r*4.2 || anchor.scale*g.r<74) {
    const p=reflection?project(g.x,g.n,-g.h):anchor,px=p.scale,dx=p.x+px*meta[4];
    const dy=p.y+px*meta[5],width=meta[6]*px,height=meta[7]*px;
    ctx.save();
    if(reflection){ctx.translate(dx,p.y-px*meta[5]);ctx.scale(1,-1);ctx.drawImage(image,...meta.slice(0,4),0,0,width,height);}
    else ctx.drawImage(image,...meta.slice(0,4),dx,dy,width,height);
    ctx.restore();return;
  }
  const grid=projectionGrid(g,meta,angle,levels[level],project,reflection);
  const close=!reflection&&distance<g.r*1.18,vertical=reflection?[0,4]:close?[0,1,2,3,4]:[0,2,4];
  const horizontal=close?[0,1,2,3,4,5,6,7,8,9,10,11]:reflection?[0,3,6,9,11]:[0,2,4,6,8,11];
  for(let jj=0;jj<vertical.length-1;jj++){
    const j=vertical[jj],j1=vertical[jj+1];
    for(let ii=0;ii<horizontal.length-1;ii++){
      const i=horizontal[ii],i1=horizontal[ii+1],a=grid[j*cols+i],b=grid[j*cols+i1],c=grid[j1*cols+i],d=grid[j1*cols+i1];
      if(Math.min(a.depth,b.depth,c.depth,d.depth)<.85)continue;
      if(Math.min(a.x,b.x,c.x,d.x)>frame.width+1||Math.max(a.x,b.x,c.x,d.x)<-1||
        Math.min(a.y,b.y,c.y,d.y)>frame.height+1||Math.max(a.y,b.y,c.y,d.y)<-1)continue;
      const u=i/(cols-1),v=j/(rows-1);
      patch(ctx,image,meta[0]+u*meta[2],meta[1]+v*meta[3],(i1-i)/(cols-1)*meta[2],(j1-j)/(rows-1)*meta[3],a,b,c,d);
    }
  }
}
function reflect(target,surface,items,frame,project){
  if(!surface)return;
  const {width:w,height:h}=frame,scale=.32,sw=Math.max(1,Math.round(w*scale)),sh=Math.max(1,Math.round(h*scale));
  if(surface.width!==sw||surface.height!==sh){surface.width=sw;surface.height=sh;}
  const mirror=surface.getContext('2d');
  mirror.setTransform(1,0,0,1,0,0);mirror.clearRect(0,0,sw,sh);
  mirror.setTransform(sw/w,0,0,sh/h,0,0);
  // Composite the whole mirrored shore before blending it into the water. Shared
  // triangles then carry one opacity, including where adjacent filtered edges overlap.
  for(const it of items)if(ready(it.image)&&it.anchor.depth>it.g.r*.65)renderNear(mirror,it,frame,project,true);
  const wave=frame.seaState?.waveHeight??.2,t=frame.time||0;
  target.save();const first=clip(Math.floor(frame.horizon*.96),0,h);
  const base=clip(.13-.085*wave,.045,.13);
  const band=Math.max(10,Math.ceil((h-first)/22));
  for(let y=first;y<h;y+=band){
    const strip=Math.min(band,h-y),f=(y-first)/Math.max(1,h-first);
    target.globalAlpha=base*Math.exp(-1.8*f);
    const dx=wave*(1+4*f)*Math.sin(y*.092+t*1.75);
    target.drawImage(surface,0,y*sh/h,sw,strip*sh/h,dx,y,w,strip+.25);
  }
  target.restore();
}
function scaffold(ctx,item,frame,project,map){
  // Local geometry appears immediately, before the corresponding baked texture decodes.
  for(const ix of item.g.islands){
    const island=map.islands[ix],a=item.angle,points=[];
    for(let i=0;i<=28;i++){
      const b=TAU*i/28,d=boundedLandRadius(island,b,map);
      const x=island.x+d*Math.cos(b),n=island.y+d*Math.sin(b);
      const base=project(x,n,0),top=project(island.x+.64*d*Math.cos(b),island.y+.64*d*Math.sin(b),terrainHeight(island,island.x+.64*d*Math.cos(b),island.y+.64*d*Math.sin(b)));
      const cover=coastalAppearance(island,island.x+.81*d*Math.cos(b),island.y+.81*d*Math.sin(b),map.id);
      points.push({base,top,shade:.84+.13*Math.cos(b-a-.8),color:cover.color});
    }
    const faces=[];
    for(let i=0;i<28;i++){const p=points[i],q=points[i+1];faces.push({pts:[p.base,q.base,q.top,p.top],d:p.base.depth+q.base.depth,s:p.shade,color:p.color});}
    faces.sort((a,b)=>b.d-a.d);
    for(const f of faces){
      if(f.pts.some(p=>p.depth<.5))continue;
      ctx.fillStyle='rgb('+f.color.map(c=>Math.round(c*f.s)).join(',')+')';
      ctx.beginPath();f.pts.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.fill();
    }
  }
}
function paintedBounds(items,frame,project) {
  const rects=[];
  for(const it of items){
    const grids=[projectionGrid(it.g,it.meta,it.angle,levels[it.level],project)];
    if(frame.eye.z<90&&!frame.orthoHeight)grids.push(projectionGrid(it.g,it.meta,it.angle,levels[it.level],project,true));
    let x0=frame.width,y0=frame.height,x1=0,y1=0;
    for(const grid of grids)for(const q of grid){
      if(q.depth<.85){x0=0;y0=0;x1=frame.width;y1=frame.height;continue;}
      x0=Math.min(x0,q.x);x1=Math.max(x1,q.x);y0=Math.min(y0,q.y);y1=Math.max(y1,q.y);
    }
    if(it.distance>it.g.r*4.2||it.anchor.scale*it.g.r<74){
      for(const reflect of [false,true]){
        const p=reflect?project(it.g.x,it.g.n,-it.g.h):it.anchor;
        const l=p.x+it.meta[4]*p.scale,r=l+it.meta[6]*p.scale;
        const t=p.y+(reflect?-(it.meta[5]+it.meta[7]):it.meta[5])*p.scale,b=t+it.meta[7]*p.scale;
        x0=Math.min(x0,l);x1=Math.max(x1,r);y0=Math.min(y0,t);y1=Math.max(y1,b);
      }
    }
    let rect={l:clip(Math.floor(x0)-7,0,frame.width),r:clip(Math.ceil(x1)+7,0,frame.width),
        t:clip(Math.floor(y0)-6,0,frame.height),b:clip(Math.ceil(y1)+6,0,frame.height)};
    if(rect.l>=rect.r||rect.t>=rect.b)continue;
    for(let i=rects.length-1;i>=0;i--){const o=rects[i];
      if(rect.l<=o.r&&rect.r>=o.l&&rect.t<=o.b&&rect.b>=o.t){
        rect={l:Math.min(rect.l,o.l),r:Math.max(rect.r,o.r),t:Math.min(rect.t,o.t),b:Math.max(rect.b,o.b)};rects.splice(i,1);
      }
    }
    rects.push(rect);
  }
  return rects;
}
function blit(target,image,rects,w,h,dx=0,dy=0,zoom=1) {
  const sx=image.width/w,sy=image.height/h;
  for(const r of rects){
    const rw=r.r-r.l,rh=r.b-r.t;
    target.drawImage(image,r.l*sx,r.t*sy,rw*sx,rh*sy,dx+r.l*zoom,dy+r.t*zoom,rw*zoom,rh*zoom);
  }
}
export function createSoftwareCoast(id='harbor'){
  const map=MAPS[id]||MAPS.harbor,groups=COAST_ATLAS[map.id]||[];
  let surface=makeCanvas(),mirror=makeCanvas(),bitmap=null,cached=null;
  const lastLevel=new Map();
  const heightAt=(x,n)=>{
    let h=0;
    for(const i of map.islands)h=Math.max(h,terrainHeight(i,x,n));
    return h;
  };
  function draw(ctx,frame,project=frame.project,options={}){
    if(!frame?.eye||frame.eye.z<-.10)return;
    if(activeMap!==map.id){for(const [name,img] of atlasImages)if(!name.startsWith(map.id+'-'))releaseAtlas(name,img);activeMap=map.id;cached=null;}
    const {width:w,height:h}=frame;const eye=frame.eye;
    let items=[];
    for(const g of groups){
      const anchor=project(g.x,g.n,g.h),e=g.x-eye.x,n=g.n-eye.y,distance=Math.hypot(e,n);
      if(!frame.orthoHeight&&anchor.depth+g.r<.5)continue;
      // Conservative sphere culling before any texture projection.
      const maxScale=frame.orthoHeight?anchor.scale:frame.focal/Math.max(1,anchor.depth-g.r);
      const radius=(g.r+g.top*.38)*maxScale;
      if(anchor.depth>g.r&&(anchor.x+radius<0||anchor.x-radius>w||anchor.y+radius<0||anchor.y-radius>h))continue;
      const a=frame.orthoHeight?frame.yaw:Math.atan2(e,n);
      const angleIndex=(Math.round(a/TAU*g.directions)%g.directions+g.directions)%g.directions;
      const angle=TAU*angleIndex/g.directions;
      const el=frame.orthoHeight?90:Math.atan2(eye.z-g.h,Math.max(1,distance))/RAD;
      let level=0;
      for(let i=1;i<levels.length;i++)if(Math.abs(levels[i]-el)<Math.abs(levels[level]-el))level=i;
      const last=lastLevel.get(g.i);
      if(last!=null&&Math.abs(levels[last]-el)<Math.abs(levels[level]-el)+3)level=last;
      lastLevel.set(g.i,level);
      let image=picture(map.id,g.i,level);
      if(!ready(image)){
        let nearest=-1;
        for(let i=0;i<levels.length;i++){
          const other=atlasImages.get(map.id+'-'+g.i+'-'+i);
          if(ready(other)&&(nearest<0||Math.abs(levels[i]-el)<Math.abs(levels[nearest]-el)))nearest=i;
        }
        if(nearest>=0){level=nearest;image=picture(map.id,g.i,level);}
      }
      items.push({g,distance,angle,level,image,meta:g.frames[level][angleIndex],anchor});
    }
    trimAtlases(new Set(items.map(it=>it.image)));
    items.sort((a,b)=>b.anchor.depth-a.anchor.depth);
    const sky=options.sky||frame.sky||'clear';
    const version=sky+'/'+items.map(t=>t.g.i+'.'+t.level+'.'+(+ready(t.image))).join();
    const quality=frame.quality??.90;
    const resolution=clip(.56+quality*.33,.74,.90);
    const sw=Math.max(1,Math.round(w*resolution)),sh=Math.max(1,Math.round(h*resolution));
    let target=ctx;
    if(surface){
      if(surface.width!==sw||surface.height!==sh){surface.width=sw;surface.height=sh;cached=null;}
      const prev=cached;
      const yawDelta=prev?Math.atan2(Math.sin(prev.yaw-frame.yaw),Math.cos(prev.yaw-frame.yaw)):Infinity;
      // The static shore can be advanced smoothly in screen space while the boat
      // travels a few metres between full depth projections. Rapid orbiting, diving
      // and zooming immediately reproject its geometry.
      if(prev&&prev.version===version&&prev.view===frame.view&&Math.abs(yawDelta)<.020
        &&Math.abs(prev.pitch-frame.pitch)<.014&&Math.abs(prev.fov-frame.tanHalfFov)<.005
        &&Math.abs(prev.z-eye.z)<1.5&&Math.hypot(prev.e-eye.x,prev.n-eye.y)<4.8
        &&Math.abs(prev.ortho-frame.orthoHeight)<.5){
        const q=project(prev.mark.x,prev.mark.n,0),r=clip(q.scale/prev.scale,.965,1.035);
        blit(ctx,bitmap||surface,prev.rects,w,h,q.x-prev.sx*r,q.y-prev.sy*r,r);return;
      }
      const e=eye.x+Math.sin(frame.yaw)*210,n=eye.y+Math.cos(frame.yaw)*210,q=project(e,n,0);
      cached={version,view:frame.view,yaw:frame.yaw,pitch:frame.pitch,fov:frame.tanHalfFov,e:eye.x,n:eye.y,z:eye.z,ortho:frame.orthoHeight,mark:{x:e,n},sx:q.x,sy:q.y,scale:q.scale,rects:paintedBounds(items,frame,project)};
      target=surface.getContext('2d');target.setTransform(1,0,0,1,0,0);target.clearRect(0,0,sw,sh);target.setTransform(sw/w,0,0,sh/h,0,0);
    }
    target.save();target.imageSmoothingEnabled=true;target.imageSmoothingQuality='low';
    if(!frame.orthoHeight&&frame.eye.z<90)reflect(target,mirror,items,frame,project);
    for(const it of items){
      if(ready(it.image))renderNear(target,it,frame,project);
      else scaffold(target,it,frame,project,map);
    }
    if(surface&&sky!=='clear'){
      // Tint only opaque terrain samples. The surrounding sky and sea are painted
      // by the environment pass and retain their own radiance and transparency.
      const atmospheric={overcast:'rgba(78,96,115,.25)',cloud:'rgba(149,160,162,.09)',sunset:'rgba(173,96,80,.28)'};
      if(atmospheric[sky]){
        target.globalCompositeOperation='source-atop';
        target.fillStyle=atmospheric[sky];target.fillRect(0,0,w,h);
      }
    }
    target.restore();
    if(surface){bitmap?.close();bitmap=surface.transferToImageBitmap?.()||null;blit(ctx,bitmap||surface,cached.rects,w,h);}
  }
  const destroy=()=>{bitmap?.close();bitmap=null;surface=null;mirror=null;cached=null;for(const [name,img]of atlasImages)if(name.startsWith(map.id+'-'))releaseAtlas(name,img);};
  return {draw,heightAt,destroy,dispose:destroy};
}
