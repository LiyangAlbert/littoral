import {sampleScientificField} from './scientific-layers.js';
import {sampleSceneContrast} from './scene-contrast.js';
import {drawVesselAnnotations} from './scene-annotations.js';
import {landRadius,waterDepth} from './engine.mjs';
import * as coastModel from './coastal-height.mjs';
import {createBoardRipples} from './board-ripples.js';
import {createHullReflections} from './reflected-hull.js';
import {createChartWake} from './chart-wake.js';
import {presentationMap} from './presentation-map.js';
import {createBoardBaker} from './board-baker.js';
const {terrainHeight}=coastModel;
import {boardStyle,surfaceCanvas,prepareBoardMaterial,materialVersion,makeBathymetry,sideWorld} from './board-material.js';

const PI=Math.PI,TAU=PI*2,RAD=PI/180;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const mono='ui-monospace, SFMono-Regular, Consolas, monospace';
const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
const smoothAngle=(a,b,t)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t;
let drawMiniature,shadowTexture;
const types={usv:'#ce8c52',cargo:'#69888c',auv:'#bd815b',uav:'#698bae'};
function polygon(ctx,pts,fill,stroke,width=1){
  if(pts.length<2)return;
  ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);
  for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i].x,pts[i].y);
  ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill();}
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}
}
function line(ctx,pts,color,width=1,dash=[]){
  if(pts.length<2)return;
  ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i].x,pts[i].y);
  ctx.lineWidth=width;ctx.strokeStyle=color;ctx.setLineDash(dash);ctx.stroke();if(dash.length)ctx.setLineDash([]);
}
function dot(ctx,p,r,color){ctx.beginPath();ctx.arc(p.x,p.y,r,0,TAU);ctx.fillStyle=color;ctx.fill();}
function text(ctx,str,p,color,size=10,align='left'){
  ctx.font='500 '+size+'px '+mono;ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillText(str,p.x,p.y);
}
function mapImage(ctx,img,a,b,d,alpha=1){
  if(!img)return;
  ctx.save();ctx.globalAlpha*=alpha;
  ctx.transform((b.x-a.x)/img.width,(b.y-a.y)/img.width,(d.x-a.x)/img.height,(d.y-a.y)/img.height,a.x,a.y);
  ctx.drawImage(img,0,0);ctx.restore();
}
function ring(ctx,project,x,y,z,r,color,width=1,dash=[]){
  const p=[];for(let j=0;j<=44;j++){const a=TAU*j/44;p.push(project(x+r*Math.cos(a),y+r*Math.sin(a),z));}line(ctx,p,color,width,dash);
}
function triShade(a,b,c){
  const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
  let x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
  const div=(z<0?-1:1)/(Math.hypot(x,y,z)||1);x*=div;y*=div;z*=div;
  return -.44*x+.41*y+.78*z;
}
function buildIslands(map){
  const faces=[];
  for(const island of map.islands||[]){
    const rings=12,sectors=48,grid=[];
    for(let j=0;j<=rings;j++){
      const r=(rings-j)/rings;
      for(let i=0;i<sectors;i++){
        const a=TAU*i/sectors,rad=landRadius(island,a);
        const x=clamp(island.x+Math.cos(a)*r*rad,-map.width/2,map.width/2);
        const y=clamp(island.y+Math.sin(a)*r*rad,-map.height/2,map.height/2);
        const z=terrainHeight(island,x,y);
        const cover=coastModel.coastalAppearance?.(island,x,y,map.id);
        // Resolve low vegetation as a continuous canopy at tabletop scale.
        const crown=z>2&&cover?1.15*cover.grove*cover.grass:0;
        grid.push([x,y,j===0?.15:Math.max(.25,z+crown)]);
      }
    }
    function face(a,b,c){
      const z=(a[2]+b[2]+c[2])/3;
      const light=triShade(a,b,c),weeds=clamp(.1+.078*z+.56*light-.15,0,.88);
      const tone=clamp(.70+.35*light,.53,1.09);
      const material=coastModel.coastalAppearance?.(island,(a[0]+b[0]+c[0])/3,(a[1]+b[1]+c[1])/3,map.id);
      const col=(material?.color||[lerp(168,89,weeds),lerp(166,128,weeds),lerp(143,111,weeds)]).map(v=>Math.min(255,Math.round(v*tone)));
      faces.push({v:[a,b,c],x:(a[0]+b[0]+c[0])/3,y:(a[1]+b[1]+c[1])/3,fill:'rgb('+col.join(',')+')'});
    }
    for(let j=0;j<rings;j++)for(let i=0;i<sectors;i++){
      const k=j*sectors+i,k2=j*sectors+(i+1)%sectors;
      face(grid[k],grid[k2],grid[k+sectors]);if(j+1<rings)face(grid[k2],grid[k+sectors],grid[k2+sectors]);
    }
  }
  return {faces};
}
const initialYaw=-42*RAD;
const viewAngles={board:36,diagram:36,section:27,top:90};
function makeRig(view,cam,map,w,h,base){
  const yaw=cam.yaw,pitch=cam.pitch,co=Math.cos(yaw),si=Math.sin(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch);
  const span=Math.max(map.width,map.height),r=span*.5,diagonal=span*(Math.abs(co)+Math.abs(si)),vertExag=cam.vertical;
  // At normal oblique inclinations the framing is yaw independent. At high
  // inclinations only an edge approaching the HUD margin limits magnification.
  const portrait=w/h<.84,topBlend=clamp((pitch/RAD-56)/28,0,1);
  const fittedWidth=span*Math.SQRT2;
  const fittedDepth=lerp(fittedWidth,diagonal,topBlend*topBlend*(3-2*topBlend));
  const scale=cam.zoom*Math.min(w*(portrait?.86:.775)/fittedWidth,h*(portrait?.57:.73)/(fittedDepth*sp+base*vertExag*cp));
  const centerX=w*.508,centerY=h*(portrait?.519:.523)-.5*span*scale*sp*cp/2.95;
  const pivotZ=-base*.36*vertExag;
  // Zoom adjusts focal length. The physical eye and horizon remain fixed.
  const distance=span*2.95,focal=distance*scale;
  const eye={x:cam.x-si*cp*distance,y:cam.y-co*cp*distance,z:(pivotZ+sp*distance)/vertExag};
  function project(x,y,z=0){
    const xx=x-cam.x,yy=y-cam.y,zz=z*vertExag-pivotZ;
    const back=si*xx+co*yy,right=co*xx-si*yy,up=sp*back+cp*zz;
    const depth=distance+cp*back-sp*zz,localScale=focal/Math.max(.01,depth);
    return {x:centerX+localScale*right,y:centerY-localScale*up,depth,scale:localScale,visible:depth>.1};
  }
  function surfacePoint(x,y){
    const right=(x-centerX)/focal,up=(centerY-y)/focal,rayZ=up*cp-sp;
    if(rayZ>=-1e-8)return {x:NaN,y:NaN,visible:false};
    const t=-eye.z*vertExag/rayZ,back=cp+sp*up;
    return {x:eye.x+t*(co*right+si*back),y:eye.y+t*(-si*right+co*back),visible:t>0};
  }
  function unproject(x,y,depth){
    const right=(x-centerX)/focal,up=(centerY-y)/focal,back=cp+sp*up;
    return {x:eye.x+depth*(co*right+si*back),y:eye.y+depth*(-si*right+co*back)};
  }
  const asRay=1/Math.hypot(cp,sp/vertExag);
  const front=[...(eye.y < -r?[0]:eye.y>r?[2]:[]),...(eye.x< -r?[3]:eye.x>r?[1]:[])];
  const axes=[co>=0?0:2,si>=0?3:1];
  const rig={w,h,base,scale,r,span,co,si,sp,cp,yaw,pitch,vertExag,front,axes,eye,project,surfacePoint,unproject,
    rayDir:{x:si*cp*asRay,y:co*cp*asRay,z:-sp/vertExag*asRay},
    poly:corners.map(([x,y])=>project(x*r,y*r,0)),bottom:corners.map(([x,y])=>project(x*r,y*r,-base))};
  rig.texture=(ctx,img,worldAtUV,n=6,alpha=1)=>patchTexture(ctx,rig,img,worldAtUV,n,alpha);
  return rig;
}
function drawPaper(ctx,w,h,style,diagram){
  const g=ctx.createRadialGradient(w*.48,h*.36,h*.02,w*.5,h*.54,Math.max(w*.62,h*.7));
  g.addColorStop(0,diagram?'#fbfcfa':style.paper[0]);g.addColorStop(1,diagram?'#eef2ed':style.paper[1]);ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
  const spacing=w<500?23:27;
  ctx.beginPath();for(let y=18;y<h;y+=spacing)for(let x=(y%2?.5:0)+12;x<w;x+=spacing){ctx.moveTo(x+.61,y);ctx.arc(x,y,.61,0,TAU);}
  ctx.fillStyle=diagram?'rgba(95,113,107,.14)':'rgba(91,110,102,.11)';ctx.fill();
}
function contactShadow(ctx,g){
  if(!shadowTexture){
    const size=192,im=surfaceCanvas(size,size),c=im.getContext('2d'),pixels=c.createImageData(size,size);
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const u=2.36*(x+.5)/size-1.18,v=2.36*(y+.5)/size-1.18;
      const du=Math.max(0,Math.abs(u)-.966),dv=Math.max(0,Math.abs(v)-.966),d=du*du+dv*dv;
      const i=4*(x+y*size);pixels.data[i]=45;pixels.data[i+1]=70;pixels.data[i+2]=64;
      pixels.data[i+3]=Math.round(255*(.14*Math.exp(-460*d)+.08*Math.exp(-150*d)));
    }c.putImageData(pixels,0,0);shadowTexture=im;
  }
  g.texture(ctx,shadowTexture,(u,v)=>[(2*u-1)*g.r*1.18+g.co*6-g.si*9,(2*v-1)*g.r*1.18-g.si*6-g.co*9,-g.base-1.1],4);
}
function drawRuler(ctx,rig,base,diagram){
  const p=rig.project,r=rig.r,edge=rig.axes;
  const color=diagram?'rgba(75,101,99,.80)':'rgba(64,86,83,.75)';
  for(const k of edge){
    const a=sideWorld(k,0,r),b=sideWorld(k,1,r),pa=p(a[0],a[1],-base),pb=p(b[0],b[1],-base);
    const dx=pb.x-pa.x,dy=pb.y-pa.y,len=Math.hypot(dx,dy);
    let ox=-dy/len,oy=dx/len;if(oy<0){ox=-ox;oy=-oy;}
    const horizontal=k===0||k===2,axis=horizontal?'E':'N';
    const step=r>=190?50:25;
    for(let n=Math.ceil(-r/step)*step;n<r;n+=step){
      const x=horizontal?n:a[0],y=horizontal?a[1]:n,q=p(x,y,-base);
      const major=n%(step*2)===0,size=major?5:3;
      line(ctx,[{x:q.x+ox*2,y:q.y+oy*2},{x:q.x+ox*(2+size),y:q.y+oy*(2+size)}],color,.8);
      if(major&&len>190)text(ctx,n===0?'0':String(n),{x:q.x+ox*12,y:q.y+oy*12},color,rig.w<650?8:9,'center');
    }
    const f=.47,q={x:pa.x+dx*f+ox*27,y:pa.y+dy*f+oy*27};
    if(rig.w>550){ctx.save();ctx.translate(q.x,q.y);ctx.rotate(Math.atan2(dy,dx)+(dx<0?PI:0));text(ctx,axis+'  /  m',{x:0,y:0},color,9,'center');ctx.restore();}
  }
  // Pick the rightmost visible water column for the depth datum.
  let idx=0;for(let i=1;i<4;i++)if(rig.poly[i].x>rig.poly[idx].x)idx=i;
  const edgePt=rig.poly[idx],bottom=rig.bottom[idx],depthHeight=bottom.y-edgePt.y;
  if(depthHeight<26)return;
  const x=edgePt.x+9;line(ctx,[{x,y:edgePt.y},{x,y:bottom.y}],color,.65);
  const step=depthHeight<83?20:10;for(let d=0;d<base;d+=step){
    const y=lerp(edgePt.y,bottom.y,d/base);line(ctx,[{x:x-2,y},{x:x+3,y}],color,.7);
    if(rig.w>480)text(ctx,(d===0?'0':'−'+d)+(d===0?' m':''),{x:x+7,y},color,9);
  }
}
function planGrid(ctx,g,bath,diagram,dense){
  const {r,project:p}=g,step=g.span>=450?50:40;
  const sub=dense?step/2:step;
  for(let n=Math.ceil(-r/sub)*sub;n<=r;n+=sub){
    const major=Math.abs(n%(step*2))<.01;
    const color=diagram?(major?'rgba(75,117,115,.42)':'rgba(89,129,125,.24)'):(major?'rgba(235,254,245,.22)':'rgba(235,254,248,.11)');
    line(ctx,[p(n,-r,0),p(n,r,0)],color,major?.8:.58);line(ctx,[p(-r,n,0),p(r,n,0)],color,major?.8:.58);
  }
}
function drawCoast(ctx,rig,m,mesh,diagram){
  const p=rig.project;
  if(mesh.faces.length){
    const depth=t=>rig.si*t.x+rig.co*t.y;
    const list=mesh.faces.slice().sort((a,b)=>depth(b)-depth(a));
    for(const f of list){const pts=f.v.map(v=>p(v[0],v[1],v[2]));polygon(ctx,pts,diagram?'#d8dfd4':f.fill,diagram?null:f.fill,.44);}
  }
  for(const d of m.docks||[]){
    const a=d.bearing*RAD,f=[Math.sin(a),Math.cos(a)],b=[f[1],-f[0]];
    const points=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([l,j])=>p(d.x+f[0]*d.length*.5*l+b[0]*d.width*.5*j,d.y+f[1]*d.length*.5*l+b[1]*d.width*.5*j,1.25));
    polygon(ctx,points,diagram?'#bfcfc4':'#baa991','#a29780',.65);
  }
}
// Small projected patches for transient overlays. The primary optical material
// below interpolates every texel using the inverse camera-space depth.
function patchTexture(ctx,g,img,worldAtUV,divisions=6,opacity=1){
  if(!img)return;
  const n=clamp(divisions|0,1,12),cols=n+1,pts=[];
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)pts.push(g.project(...worldAtUV(i/n,j/n)));
  const sw=img.width/n,sh=img.height/n;ctx.save();ctx.globalAlpha*=opacity;
  function half(a,b,c,sx,sy,flip){
    if(!a.visible||!b.visible||!c.visible)return;
    ctx.save();polygon(ctx,[a,b,c]);ctx.clip();
    const xx=(b.x-a.x)/sw,xy=(b.y-a.y)/sw,yx=(c.x-a.x)/sh,yy=(c.y-a.y)/sh;
    if(flip)ctx.transform(-xx,-xy,-yx,-yy,a.x+xx*sw+yx*sh,a.y+xy*sw+yy*sh);
    else ctx.transform(xx,xy,yx,yy,a.x,a.y);
    ctx.drawImage(img,sx,sy,sw,sh,0,0,sw,sh);ctx.restore();
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const k=j*cols+i,a=pts[k],b=pts[k+1],c=pts[k+cols],d=pts[k+cols+1],sx=i*sw,sy=j*sh;
    half(a,b,c,sx,sy,false);half(d,c,b,sx,sy,true);
  }
  ctx.restore();
}
function samples(canvas){
  const w=canvas.width,h=canvas.height;
  let source=canvas;
  if(!source.getContext){source=surfaceCanvas(w,h);source.getContext('2d').drawImage(canvas,0,0);}
  const pixels=source.getContext('2d').getImageData(0,0,w,h).data;
  return {w,h,packed:new Uint32Array(pixels.buffer,pixels.byteOffset,w*h)};
}
function makeRaster(w,h){
  const canvas=surfaceCanvas(w,h),ctx=canvas.getContext('2d'),image=ctx.createImageData(w,h);
  return {canvas,ctx,image,colors:new Uint32Array(image.data.buffer),depth:new Float32Array(w*h),w,h};
}
function drawTriangle(target,a,b,c,tex,opacity=1,occlusion=null){
  const area=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  if(Math.abs(area)<1e-7)return;
  const {w,h,colors,depth}=target,tw=tex.w,th=tex.h,packed=tex.packed;
  const x0=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x)-.5)),x1=Math.min(w-1,Math.floor(Math.max(a.x,b.x,c.x)-.5));
  const y0=Math.max(0,Math.ceil(Math.min(a.y,b.y,c.y)-.5)),y1=Math.min(h-1,Math.floor(Math.max(a.y,b.y,c.y)-.5));
  if(x1<x0||y1<y0)return;
  const bx=(c.y-a.y)/area,cx=(a.y-b.y)/area,by=(a.x-c.x)/area,cy=(b.x-a.x)/area;
  const zb=b.q-a.q,zc=c.q-a.q,ub=b.u-a.u,uc=c.u-a.u,vb=b.v-a.v,vc=c.v-a.v;
  const dz=bx*zb+cx*zc,du=bx*ub+cx*uc,dv=bx*vb+cx*vc;
  let rb=bx*(x0+.5-a.x)+by*(y0+.5-a.y),rc=cx*(x0+.5-a.x)+cy*(y0+.5-a.y);
  for(let y=y0;y<=y1;y++,rb+=by,rc+=cy){
    let wb=rb,wc=rc,q=a.q+wb*zb+wc*zc,u=a.u+wb*ub+wc*uc,v=a.v+wb*vb+wc*vc;
    for(let x=x0,k=y*w+x0;x<=x1;x++,k++,wb+=bx,wc+=cx,q+=dz,u+=du,v+=dv){
      if(wb<-.000001||wc<-.000001||wb+wc>1.000001||q<=depth[k]||(occlusion&&q<occlusion[k]-1e-8))continue;
      const inv=1/q,tx=Math.max(0,Math.min(tw-1,(u*inv*tw)|0)),ty=Math.max(0,Math.min(th-1,(v*inv*th)|0));
      const col=packed[ty*tw+tx];if(!(col>>>24))continue;
      colors[k]=opacity>=1?col:(col&0xffffff)|((Math.min(255,Math.round((col>>>24)*opacity)))<<24);
      depth[k]=q;
    }
  }
}
function gridMesh(g,surface,nx,ny,point,texture,opacity=1,occlusion=null){
  const verts=[],stride=nx+1;
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const u=i/nx,v=j/ny,[x,y,z,tx=u,ty=v]=point(u,v),p=g.project(x,y,z),q=1/Math.max(.1,p.depth);
    verts.push({x:(p.x-g.rasterBox.x)*g.rasterBox.ratio,y:(p.y-g.rasterBox.y)*g.rasterBox.ratio,q,u:tx*q,v:ty*q});
  }
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const k=j*stride+i,a=verts[k],b=verts[k+1],c=verts[k+stride],d=verts[k+stride+1];
    drawTriangle(surface,a,b,c,texture,opacity,occlusion);drawTriangle(surface,b,d,c,texture,opacity,occlusion);
  }
}
function diagramBed(ctx,g,bath){
  const p=g.project,r=g.r,n=30,at=(x,y)=>p(x,y,-bath.at(bath.d,x,y));
  for(let j=0;j<=n;j+=3){
    const v=(j/n*2-1)*r,east=[],north=[];
    for(let i=0;i<=n;i++){const u=(i/n*2-1)*r;east.push(at(u,v));north.push(at(v,u));}
    line(ctx,east,'rgba(67,108,100,.26)',.8);line(ctx,north,'rgba(67,108,100,.26)',.8);
  }
}
function zonePolygon(g,section){
  return [[-g.r,section?0:-g.r],[g.r,section?0:-g.r],[g.r,g.r],[-g.r,g.r]].map(([x,y])=>g.project(x,y,0));
}
function depthProfile(g,bath,edge){
  const pts=[];for(let i=0;i<=64;i++){const q=sideWorld(edge,i/64,g.r);pts.push(g.project(...q,-bath.at(bath.d,...q)));}
  return pts;
}
function makeCutMaterial(style){
  const c=surfaceCanvas(8,64),ctx=c.getContext('2d'),im=ctx.createImageData(c.width,c.height),a=im.data;
  for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
    const v=y/(c.height-1),i=4*(y*c.width+x);
    for(let k=0;k<3;k++)a[i+k]=lerp(lerp(style.light[k],style.side[k],.55),style.deep[k],.12+.64*v);
    a[i+3]=48+Math.round(68*v);
  }
  ctx.putImageData(im,0,0);return samples(c);
}
function renderWaterVolume(back,front,g,mg,opts,section){
  const {r,span,project:p}=g,{bath}=mg,base=bath.base;
  const bounds=[...g.poly,...g.bottom],lo=(key)=>Math.min(...bounds.map(a=>a[key])),hi=(key)=>Math.max(...bounds.map(a=>a[key]));
  const x=Math.max(0,Math.floor(lo('x')-1)),y=Math.max(0,Math.floor(lo('y')-1));
  const cssW=Math.max(1,Math.min(g.w,Math.ceil(hi('x')+1))-x),cssH=Math.max(1,Math.min(g.h,Math.ceil(hi('y')+1))-y);
  if(x>g.w||y>g.h)return;
  const ratio=Math.min(opts.moving?.65:1.05,Math.max(.36,(opts.moving?620:1220)/cssW));
  const w=Math.max(1,Math.ceil(cssW*ratio)),h=Math.max(1,Math.ceil(cssH*ratio));
  g.rasterBox={x,y,ratio};
  const dry=makeRaster(w,h),wet=makeRaster(w,h),floor=mg.optical.floor;
  const saved=mg.bakedClarity??opts.clarity;
  const materialAlpha=clamp(1-(opts.clarity-saved)*1.25,.45,1),sectionAlpha=section?.74:1;
  const height=(x,y)=>bath.at(bath.d,x,y);
  // Continue the local substrate along the transmitted ray at the far window.
  // A mirrored texture trim keeps the far seam tangent to the measured bed.
  function wall(edge,start,end,rear,cut=false){
    const pos=t=>cut?[-r+span*t,0]:sideWorld(edge,t,r);
    const floorAt=(u,v)=>{
      const t=lerp(start,end,u),[x,y]=pos(t),d=height(x,y),z=-v*d;
      if(!rear)return [x,y,z,t,v*d/base];
      const dx=x-g.eye.x,dy=y-g.eye.y,dl=Math.hypot(dx,dy)||1;
      const slope=Math.min(1.13,dl/Math.max(1,g.eye.z-z)*.67),travel=(1-v)*d*slope;
      const sx=(x+dx/dl*travel)/span+.5,sy=(y+dy/dl*travel)/span+.5;
      const mirror=n=>n<0?-n:n>1?2-n:n;
      return [x,y,z,mirror(sx),mirror(sy)];
    };
    if(rear)gridMesh(g,dry,42,2,floorAt,floor);
    else if(cut)gridMesh(g,wet,56,1,(u,v)=>{const q=floorAt(u,v);return [q[0],q[1],q[2],u,v];},mg.optical.cut,materialAlpha,dry.depth);
    else gridMesh(g,wet,48,1,floorAt,mg.optical.faces[edge],sectionAlpha*materialAlpha,dry.depth);
  }
  for(const k of [0,1,2,3]){
    if(g.front.includes(k)||section&&k===0)continue;
    wall(k,section&&k===1?.5:0,section&&k===3?.5:1,true);
  }
  if(section&&g.eye.y>=0)wall(0,0,1,true,true);
  const n=opts.moving?23:42;
  gridMesh(g,dry,n,n,(u,v)=>{
    const x=(u-.5)*span,y=(v-.5)*span,d=height(x,y);
    const wet=!section||y>=0,edge=clamp(14*Math.min(u,1-u,v,1-v),0,1);
    const bend=wet?edge*d*.085*(1-g.sp)/span:0;
    return [x,y,-d,u+g.si*bend,v+g.co*bend];
  },floor);
  for(const k of g.front)gridMesh(g,dry,54,1,(u,v)=>{
    const [x,y]=sideWorld(k,u,r),d=height(x,y),z=lerp(d,base,v);
    return [x,y,-z,u,z/base];
  },mg.optical.faces[k]);
  gridMesh(g,wet,2,2,(u,v)=>{const t=section?.5+v*.5:v;return [(u-.5)*span,(t-.5)*span,0,u,t];},mg.optical.top,sectionAlpha*materialAlpha,dry.depth);
  for(const k of g.front){
    if(section&&k===0)continue;
    wall(k,section&&k===1?.5:0,section&&k===3?.5:1,false);
  }
  if(section&&g.eye.y<0)wall(0,0,1,false,true);
  const present=(layer,ctx)=>{layer.ctx.putImageData(layer.image,0,0);ctx.drawImage(layer.canvas,x,y,w/ratio,h/ratio);};
  present(dry,back);present(wet,front);
  if(opts.clarity<saved-.035){
    const a=clamp((saved-opts.clarity)*.53,0,.42);
    polygon(front,zonePolygon(g,section),'rgba(33,129,155,'+a+')');
  }
  const surface=zonePolygon(g,section);
  line(front,[...surface,surface[0]],'rgba(218,251,246,.68)',.92);
  if(section&&g.eye.y<0){
    const bed=[];for(let i=0;i<=70;i++){const x=r*(i/35-1);bed.push(p(x,0,-height(x,0)));}
    line(front,bed,'rgba(117,120,90,.70)',1.05);line(front,[p(-r,0,0),p(r,0,0)],'rgba(225,255,246,.94)',1.15);
    if(g.cp>.26)for(const u of [-.75,-.25,.25,.75]){
      const x=u*r,d=height(x,0);
      for(let z=10;z<d-1;z+=10)line(front,[p(x-2.1,0,-z),p(x+2.1,0,-z)],'rgba(232,254,245,.74)',.8);
    }
  }
  for(const k of g.front){
    const a=sideWorld(k,0,r),b=sideWorld(k,1,r);
    line(back,[p(...a,-base),p(...b,-base)],'rgba(99,105,89,.44)',.72);
  }
}
function drawField(ctx,g,mg,field,moving){
  const points=[...g.poly,...g.bottom];
  const xmin=Math.max(0,Math.floor(Math.min(...points.map(p=>p.x))-1));
  const ymin=Math.max(0,Math.floor(Math.min(...points.map(p=>p.y))-1));
  const xmax=Math.min(g.w,Math.ceil(Math.max(...points.map(p=>p.x))+1));
  const ymax=Math.min(g.h,Math.ceil(Math.max(...points.map(p=>p.y))+1));
  mg.fieldPick=null;
  if(xmin>=xmax||ymin>=ymax||field.legend.empty)return;
  const ratio=Math.min(1, (moving?630:1050)/(xmax-xmin));
  const w=Math.max(1,Math.ceil((xmax-xmin)*ratio)),h=Math.max(1,Math.ceil((ymax-ymin)*ratio));
  if(mg.fieldSurface?.w!==w||mg.fieldSurface.h!==h)mg.fieldSurface=makeRaster(w,h);
  const raster=mg.fieldSurface;
  raster.colors.fill(0);raster.depth.fill(0);g.rasterBox={x:xmin,y:ymin,ratio};
  const bed=field.kind==='depth',n=bed?(moving?25:40):1;
  gridMesh(g,raster,n,n,(u,v)=>{
    const x=(u-.5)*g.span,y=(v-.5)*g.span;
    return [x,y,bed?-mg.bath.at(mg.bath.d,x,y):-field.depth];
  },field.texture);
  mg.fieldPick={x:xmin,y:ymin,ratio,unproject:g.unproject};
  raster.ctx.putImageData(raster.image,0,0);
  ctx.drawImage(raster.canvas,xmin,ymin,w/ratio,h/ratio);
  if(bed&&g.sp>.32){
    ctx.beginPath();
    for(const {value,lines} of field.contours)for(const [a,b] of lines){
      const start=g.project(...a,-value+.025),end=g.project(...b,-value+.025);
      ctx.moveTo(start.x,start.y);ctx.lineTo(end.x,end.y);
    }
    ctx.strokeStyle='rgba(249,252,240,.55)';ctx.lineWidth=.65;ctx.stroke();
  }
  if(!bed)for(const a of field.arrows){
    const length=Math.min(11,g.span*.022),z=-field.depth+.03;
    const p=g.project(a.x,a.y,z),q=g.project(a.x+length*a.dx,a.y+length*a.dy,z);
    const dx=q.x-p.x,dy=q.y-p.y,len=Math.hypot(dx,dy);
    if(len<2.8)continue;
    const nx=dx/len,ny=dy/len,head=Math.min(3.1,len*.36);
    const col=(a.value-field.legend.low)/(field.legend.high-field.legend.low)>.60?'rgba(253,254,238,.85)':'rgba(47,74,68,.68)';
    line(ctx,[p,q],col,.95);line(ctx,[{x:q.x-head*nx-head*.57*ny,y:q.y-head*ny+head*.57*nx},q,
      {x:q.x-head*nx+head*.57*ny,y:q.y-head*ny-head*.57*nx}],col,.95);
  }
}
function drawStatic(back,front,g,mg,opts,mode){
  const {bath,map,coast}=mg,diagram=mode==='diagram',section=mode==='section',style=boardStyle(opts.sky);
  const key=[g.w,g.h,opts.sky,diagram].join('|');
  if(mg.backgroundKey!==key){
    mg.background=surfaceCanvas(Math.round(g.w),Math.round(g.h));drawPaper(mg.background.getContext('2d'),g.w,g.h,style,diagram);mg.backgroundKey=key;
  }
  back.drawImage(mg.background,0,0,g.w,g.h);front.clearRect(0,0,g.w,g.h);
  if(diagram){
    polygon(back,g.bottom,'rgba(181,203,193,.12)','rgba(93,124,116,.34)',.8);
    for(const edge of g.front){
      const n=(edge+1)%4;
      polygon(back,[g.poly[edge],g.poly[n],g.bottom[n],g.bottom[edge]],'rgba(198,217,207,.11)');
    }
    for(let j=0;j<4;j++)line(back,[g.poly[j],g.bottom[j]],'rgba(75,111,102,.38)',.8,[2,4]);
    if(!opts.fieldData||opts.fieldData.kind==='current')diagramBed(back,g,bath);
    if(opts.fieldData)drawField(back,g,mg,opts.fieldData,opts.moving);
    for(const k of g.front)line(back,depthProfile(g,bath,k),'rgba(75,111,102,.50)',.8);
    polygon(front,g.poly,null,'rgba(61,99,89,.71)',.9);
  }else{
    contactShadow(back,g);renderWaterVolume(back,front,g,mg,opts,section);
  }
  if(diagram||opts.grid){
    front.save();polygon(front,zonePolygon(g,section));front.clip();planGrid(front,g,bath,diagram,true);front.restore();
  }
  drawCoast(front,g,map,coast,diagram);drawRuler(front,g,bath.base,diagram);
}
function glyph(ctx,g,v,pos,color,active){
  const {project:p}=g,pp=p(pos.x,pos.y,pos.z),h=v.heading*RAD,si=Math.sin(h),co=Math.cos(h);
  const scale=clamp(pp.scale,.67,1.9),size=v.type==='cargo'?12:8.5,px=(f,s,d=0)=>p(pos.x+size*(f*si+s*co),pos.y+size*(f*co-s*si),pos.z+d);
  const stroke=active?'#314e52':'#586e6e';
  if(v.type==='uav'){
    for(const [u,vv] of [[.62,.55],[.62,-.55],[-.62,.55],[-.62,-.55]]){
      const q=px(u,vv);line(ctx,[pp,q],stroke,1.4);ctx.beginPath();ctx.ellipse(q.x,q.y,3.7*scale,Math.max(1.8,2.5*g.sp*scale),-.12,0,TAU);ctx.strokeStyle=color;ctx.lineWidth=1.25;ctx.stroke();
    }
    polygon(ctx,[px(.46,0,1),px(.06,.3,1),px(-.49,.18,1),px(-.49,-.18,1),px(.06,-.3,1)],color,stroke,.65);
  }else if(v.type==='auv'){
    polygon(ctx,[px(1.03,0),px(.48,.33),px(-.69,.32),px(-.98,.48),px(-.79,0),px(-.98,-.48),px(-.69,-.32),px(.48,-.33)],color,stroke,.85);
    line(ctx,[px(.11,-.30),px(.11,.30)],'#fff4da',1.2);
  }else{
    polygon(ctx,[px(1.16,0),px(.62,.40),px(-.86,.43),px(-.95,-.43),px(.62,-.40)],color,stroke,.9);
    if(v.type==='cargo'){for(const x of [.4,-.05,-.50])line(ctx,[px(x,-.31),px(x,.31)],'#e0e9de',.8);}
    else line(ctx,[px(.56,0,.3),px(-.51,0,.3)],'#fff4db',1.15);
  }
  return {x:pp.x,y:pp.y,radius:Math.max(9,scale*size*1.2)};
}
function drawTrail(ctx,g,v,under,diagram=false){
  const trace=v.trail;if(!Array.isArray(trace)||trace.length<2)return;
  const p=g.project,points=trace.slice(-520).filter(q=>Math.abs(q.x)<=g.r&&Math.abs(q.y)<=g.r).map(q=>p(q.x,q.y,under?(q.z??v.z??0):q.z??.06));
  line(ctx,points,diagram?(under?'#8a704b':'#4c7272'):under?'rgba(202,148,80,.69)':'rgba(237,248,238,.7)',1.1,under?[3,4]:[]);
}
function navigation(ctx,g,s,o,diagram){
  const p=g.project,v=s.vessels.find(q=>q.id===(o.selected?.id||o.selected));
  if(o.flow&&!(diagram&&o.field?.kind==='current')){
    for(let x=-g.r*.75;x<g.r*.94;x+=g.r*.34)for(let y=-g.r*.77;y<g.r*.94;y+=g.r*.37){
      if(waterDepth(s.map,x,y)<1)continue;
      const flow=o.currentAt?.(x,y,0);
      if(!flow)continue;
      const speed=Math.hypot(flow.x,flow.y);
      if(speed<.015)continue;
      const si=flow.x/speed,co=flow.y/speed,len=clamp(8*speed,2,14);
      const a=p(x,y,.18),b=p(x+si*len,y+co*len,.18);
      line(ctx,[a,b,p(x+si*(len-2)+co*1.25,y+co*(len-2)-si*1.25,.18)],diagram?'#607a72':'rgba(238,255,244,.74)',.95);
    }
  }
  if(diagram&&s.mission?.points){
    for(const point of s.mission.points){
      const {x,y,radius}=point,z=point.z??0;
      if(Math.abs(x)>g.r||Math.abs(y)>g.r||!Number.isFinite(radius))continue;
      const q=p(x,y,z),done=point.done,color=done?'#4f756c':'#976f40',rr=3.1;
      ring(ctx,p,x,y,z,radius,color,1,done?[]:[4,4]);
      polygon(ctx,[{x:q.x,y:q.y-rr},{x:q.x+rr,y:q.y},{x:q.x,y:q.y+rr},{x:q.x-rr,y:q.y}],done?color:'#fbf9ed',color,.9);
    }
  }
  if(o.reach&&v&&o.envelope?.length){
    const a=p(v.x,v.y,v.z||0);for(const end of o.envelope){
      const ep=p(end.x,end.y,end.z??v.z??0);line(ctx,[a,ep],'rgba(229,179,106,.24)',.95);dot(ctx,ep,1.7,'#e3b77d');
    }
  }
  if(s.arrival?.station){
    const a=s.arrival.station,rr=7.5;
    ring(ctx,p,a.x,a.y,.06,rr,'rgba(238,247,218,.81)',1.05,[3,3]);
    for(const side of [-1,1]){
      const x=a.x+side*8.7,y=a.y,q=p(x,y,0),cap=p(x,y,1.8),rad=clamp(g.scale*.76,.95,3.2);
      ctx.beginPath();ctx.ellipse(q.x,q.y,rad,rad*.5,0,0,TAU);ctx.fillStyle=side<0?'#c9755f':'#ecddae';ctx.fill();
      line(ctx,[q,cap],side<0?'#ac6250':'#b9a377',Math.max(.74,rad*.79));
    }
  }
  if(s.race)for(const team of s.race.teams)for(const [i,gate] of team.gates.entries()){
    ring(ctx,p,gate.x,gate.y,.1,s.race.gateRadius,team.color,1.25,[3,4]);const q=p(gate.x,gate.y,.3);text(ctx,String(i+1),q,'#f9fcf6',9,'center');
  }
}
function selectedColor(v){return v.type==='usv'?({'USV-01':'#ce935b','USV-02':'#438d82','USV-03':'#76935e'}[v.id]||'#719f97'):types[v.type]||'#729590';}
function drawLabels(ctx,g,vessels,selected,bounds,diagram,contrast){
  const entries=vessels.map(({v,q})=>{
    const hit=bounds.get(v.id),rect=hit?.bounds,r=Math.min(14,(hit?.radius??10)*.66);
    return {id:v.id,selected:v.id===selected,point:q,depth:q.depth,
      bounds:rect?{x:rect.x,y:rect.y,w:rect.width,h:rect.height}:{x:q.x-r,y:q.y-r,w:2*r,h:2*r}};
  });
  return drawVesselAnnotations(ctx,entries,{width:g.w,height:g.h,style:diagram?'diagram':'board',contrast});
}
// Intersect only the small interval of each coastline's bounding circle.
function coastHides(map,rig,x,y,z){
  const eye=rig.eye,dx=eye.x-x,dy=eye.y-y,dz=eye.z-z,length=Math.hypot(dx,dy);
  if(length<.1)return false;
  const ux=dx/length,uy=dy/length;
  for(const isle of map.islands){
    if(z>isle.height*1.45)continue;
    const ix=isle.x-x,iy=isle.y-y,r=Math.max(isle.rx,isle.ry)*1.155,along=ix*ux+iy*uy,cross=ix*uy-iy*ux;
    if(Math.abs(cross)>r||along+r<0)continue;
    const half=Math.sqrt(r*r-cross*cross),end=Math.min(length,along+half);
    for(let d=Math.max(0,along-half);d<=end;d+=2.5){
      const rayHeight=z+dz*d/length;if(rayHeight>isle.height*1.45)break;
      if(terrainHeight(isle,x+ux*d,y+uy*d)>rayHeight+.25)return true;
    }
  }
  return false;
}
function drawScaleShadow(ctx,p,x,y,z,l,b,opacity){
  const q=[];for(let j=0;j<=22;j++){const a=TAU*j/22;q.push(p(x+l*Math.cos(a),y+b*Math.sin(a),z));}
  polygon(ctx,q,'rgba(25,75,76,'+opacity+')');
}
export function createBoardScene(canvas,callbacks={}){
  prepareBoardMaterial();
  import('./board-vessels.js').then(m=>{drawMiniature=m.drawBoardVessel;}).catch(()=>{});
  const ctx=canvas.getContext('2d',{alpha:false}),back=surfaceCanvas(1,1),optics=surfaceCanvas(1,1),ripples=createBoardRipples(),events=new AbortController(),ev={signal:events.signal};
  let w=0,h=0,dpr=1,geom=null,mg=null,lastBake='',cached='',place=false,mode='board',lastMode='board',dead=false,clock=0,frames=0,rig=null;
  let picks=new Map(),labels=[],lastState,lastOpts={},currentHover=null,lastInfo='',recentTime=-1,prevPose=new Map(),lastPose=new Map(),simWall=0,prevDt=.1,avgMS=0,lastDraw=0,lastSignature='',grab=null;
  const pointers=new Map(),reduced=typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  const goal={yaw:initialYaw,pitch:viewAngles.board*RAD,zoom:1,x:0,y:0,vertical:1};
  const cam={...goal};
  let previousFrame=null;
  const homeYaw=()=>lastState?.film?.id==='passage-film'&&w/h<.84?-65*RAD:initialYaw;
  const inputPos=e=>{const b=canvas.getBoundingClientRect();return {x:e.clientX-b.left,y:e.clientY-b.top};};
  const fresh=()=>{cached='';lastSignature='';};
  const baker=createBoardBaker(fresh),reflections=createHullReflections(),paintWake=createChartWake();
  function setOrbit({pitch,heading}={}){
    if(Number.isFinite(pitch))goal.pitch=clamp(pitch,8,90)*RAD;
    if(Number.isFinite(heading))goal.yaw=cam.yaw+Math.atan2(Math.sin(heading*RAD-cam.yaw),Math.cos(heading*RAD-cam.yaw));
    lastSignature='';
  }
  function setView(id){
    mode=['section','diagram','top'].includes(id)?id:'board';
    setOrbit({pitch:viewAngles[mode]});
    if(mode==='top')setOrbit({heading:0});
    goal.vertical=mode==='section'?1.4:1;
    fresh();
  }
  function zoom(f){if(isFinite(f)&&f>0){goal.zoom=clamp(goal.zoom*f,.36,5);lastSignature='';}}
  function resetCamera(){goal.yaw=homeYaw();goal.x=goal.y=0;goal.zoom=1;setView(mode);}
  function setPlacement(on){place=!!on;currentHover=null;canvas.style.cursor=place?'crosshair':'grab';lastSignature='';}
  const avoidDrag=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  canvas.addEventListener('pointerdown',e=>{
    if(e.button>2)return;const p=inputPos(e);pointers.set(e.pointerId,p);const ps=[...pointers.values()];
    const centroid=ps.length>1?{x:(ps[0].x+ps[1].x)*.5,y:(ps[0].y+ps[1].y)*.5}:p;
    grab={start:p,last:p,centroid,pan:e.shiftKey||e.button!==0,moved:ps.length>1,dist:ps.length>1?avoidDrag(ps[0],ps[1]):0};
    canvas.setPointerCapture?.(e.pointerId);canvas.focus?.({preventScroll:true});canvas.style.cursor=place?'crosshair':'grabbing';
  },ev);
  function panBetween(a,b){
    if(!rig)return;
    const u=rig.surfacePoint(a.x,a.y),v=rig.surfacePoint(b.x,b.y);if(!u.visible||!v.visible)return;
    goal.x=clamp(goal.x+u.x-v.x,-rig.span*1.4,rig.span*1.4);
    goal.y=clamp(goal.y+u.y-v.y,-rig.span*1.4,rig.span*1.4);
  }
  canvas.addEventListener('pointermove',e=>{
    const q=inputPos(e);if(place&&rig){currentHover=rig.surfacePoint(q.x,q.y);lastSignature='';}
    if(!grab||!pointers.has(e.pointerId))return;
    pointers.set(e.pointerId,q);const ps=[...pointers.values()];
    if(ps.length>1){
      const d=avoidDrag(ps[0],ps[1]),ctr={x:(ps[0].x+ps[1].x)*.5,y:(ps[0].y+ps[1].y)*.5};
      if(d>2&&grab.dist>2)zoom(d/grab.dist);
      if(grab.centroid)panBetween(grab.centroid,ctr);grab.centroid=ctr;grab.dist=d;grab.moved=true;
    }else if(grab.moved||avoidDrag(q,grab.start)>3){
      const dx=q.x-grab.last.x,dy=q.y-grab.last.y;
      if(grab.pan)panBetween(grab.last,q);
      else{goal.yaw-=dx*.0045;goal.pitch=clamp(goal.pitch+dy*.0038,8*RAD,PI*.5);}
      grab.moved=true;
    }grab.last=q;
  },ev);
  function probeAt(point){
    if(mode!=='diagram'||!lastOpts.field||lastOpts.field.kind==='none'||!mg?.fieldPick)return;
    const pick=mg.fieldPick,raster=mg.fieldSurface;
    const i=Math.floor((point.x-pick.x)*pick.ratio),j=Math.floor((point.y-pick.y)*pick.ratio);
    const inverse=i>=0&&i<raster.w&&j>=0&&j<raster.h?raster.depth[j*raster.w+i]:0;
    mg.probe=inverse>0?pick.unproject(point.x,point.y,1/inverse):null;
    if(mg.probe&&mg.map.islands.length){
      const {x,y}=mg.probe,z=lastOpts.field.kind==='depth'?-waterDepth(mg.map,x,y):-mg.field.depth;
      if(coastHides(mg.map,rig,x,y,z+.15))mg.probe=null;
    }
    if(!mg.probe)lastOpts.onFieldProbe?.(null);
    lastSignature='';
  }
  function end(e){
    if(grab&&!grab.moved&&e.type==='pointerup'&&rig){
      const q=inputPos(e),hit=labels.find(b=>q.x>=b.x&&q.x<=b.x+b.w&&q.y>=b.y&&q.y<=b.y+b.h);
      if(place){if((e.button??0)===0&&!grab.pan){const pt=rig.surfacePoint(q.x,q.y);if(Math.abs(pt.x)<=rig.r&&Math.abs(pt.y)<=rig.r)callbacks.onPlace?.(pt.x,pt.y);}}
      else if(hit)callbacks.onSelect?.(hit.id);
      else{let nearest=null,dist=Infinity;for(const [id,b] of picks){const d=Math.hypot(b.x-q.x,b.y-q.y);if(d<b.radius+4&&d<dist){dist=d;nearest=id;}}
        if(nearest)callbacks.onSelect?.(nearest);else probeAt(q);}
    }
    pointers.delete(e.pointerId);
    const survivor=[...pointers.values()][0];
    grab=survivor?{start:survivor,last:survivor,pan:false,moved:true,dist:0,centroid:null}:null;
    canvas.style.cursor=grab?'grabbing':place?'crosshair':'grab';
  }
  canvas.style.touchAction='none';canvas.style.cursor='grab';
  canvas.addEventListener('pointerup',end,ev);canvas.addEventListener('pointercancel',end,ev);
  canvas.addEventListener('pointerleave',()=>{currentHover=null;lastSignature='';},ev);
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-150,150)*.0018));},{signal:events.signal,passive:false});
  canvas.addEventListener('dblclick',()=>{if(!place)resetCamera();},ev);
  canvas.addEventListener('contextmenu',e=>e.preventDefault(),ev);
  function updatePose(s,now){
    if(s.time===recentTime&&s.vessels.every(v=>{const l=lastPose.get(v.id);return l&&l.x===v.x&&l.y===v.y&&l.z===(v.z||0)&&l.heading===v.heading;}))return;
    const next=new Map(s.vessels.map(v=>[v.id,{x:v.x,y:v.y,z:v.z||0,heading:v.heading}]));
    const gap=s.time-recentTime;
    prevPose=gap>0&&gap<=8?lastPose:next;lastPose=next;prevDt=clamp((now-simWall)/1000,.025,.16);simWall=now;recentTime=s.time;
  }
  function draw(s=lastState,o=lastOpts){
    if(!s||dead||!Array.isArray(s.vessels))return;lastState=s;lastOpts=o||{};o=lastOpts;
    const now=performance.now(),elapsed=clock?clamp((now-clock)/1000,.001,.13):.033;clock=now;
    const cw=canvas.clientWidth||canvas.parentElement?.clientWidth||canvas.width,ch=canvas.clientHeight||canvas.parentElement?.clientHeight||canvas.height;
    if(cw<4||ch<4)return;
    const targetDPR=Math.min(1.55,typeof window!=='undefined'?window.devicePixelRatio||1:1);
    if(cw!==w||ch!==h||targetDPR!==dpr){w=cw;h=ch;dpr=targetDPR;canvas.width=back.width=optics.width=Math.round(w*dpr);canvas.height=back.height=optics.height=Math.round(h*dpr);fresh();}
    const map=presentationMap(s),span=Math.max(map.width,map.height);
    if(!mg||mg.map!==map){
      const bath=makeBathymetry(map,span);bath.base=Math.ceil((bath.max+2)*2)/2;
      mg={map,bath,coast:buildIslands(map)};
      if(s.film?.id==='passage-film'){
        previousFrame={x:goal.x,y:goal.y,yaw:goal.yaw,zoom:goal.zoom};
        goal.x=goal.y=0;goal.zoom=1;
        if(mode!=='top')goal.yaw=homeYaw();
      }else if(previousFrame){
        Object.assign(goal,previousFrame);previousFrame=null;
        if(mode==='top')goal.yaw=0;
      }else goal.x=goal.y=0;
      fresh();recentTime=-1;
    }
    const clarity=clamp(o.clarity??.85,.2,1),hydro=(s.env?.waveHeight??1)<.002?'flat':s.hydro;
    let fieldKey='',fieldData=null;
    if(mode==='diagram'&&['depth','current'].includes(o.field?.kind)){
      const {kind,depth}=o.field,slice=kind==='current'?clamp(Number(depth)||0,0,Math.floor(mg.bath.max)):0;
      const config=kind==='depth'?'depth':[kind,slice,s.seed,JSON.stringify(s.env)].join('/');
      const timeBucket=kind==='current'?Math.floor(s.time):0;
      if(mg.fieldConfig!==config||(mg.fieldTick!==timeBucket&&now-mg.fieldWall>200)){
        mg.field=sampleScientificField(map,kind,slice,o.currentAt);
        mg.fieldConfig=config;mg.fieldTick=timeBucket;mg.fieldWall=now;
      }
      fieldKey=config+'/'+mg.fieldTick;fieldData=mg.field;
      // Returning to a cached layer after another selection still updates its legend.
      if(mg.lastShownField!==fieldKey){
        o.onFieldLegend?.(mg.field.legend);
        if(!mg.probe)o.onFieldProbe?.(null);
      }
    }
    mg.lastShownField=fieldKey;
    const materialKey=[s.map,span,o.sky,hydro,Math.round(clarity*100),materialVersion()].join('/');
    const revision=mode==='diagram'?0:baker.apply(mg,{sky:o.sky,hydro,clarity},materialKey);
    if(mg.optical?.source!==mg.image&&mg.image){
      mg.optical={source:mg.image,top:samples(mg.image),faces:mg.faces.map(samples),floor:samples(mg.floorTexture),cut:makeCutMaterial(boardStyle(o.sky))};
    }
    goal.vertical=Number.isFinite(o.verticalScale)?clamp(o.verticalScale,.6,2.4):(mode==='section'?1.4:1);
    const dt=reduced?1:1-Math.exp(-elapsed*(grab?17:13));
    cam.yaw=smoothAngle(cam.yaw,goal.yaw,dt);
    for(const key of ['pitch','zoom','x','y','vertical']){cam[key]=lerp(cam[key],goal[key],dt);if(Math.abs(cam[key]-goal[key])<(key==='x'||key==='y'?.009:.00007))cam[key]=goal[key];}
    const poseKey=[cam.yaw.toFixed(4),cam.pitch.toFixed(4),cam.zoom.toFixed(4),cam.vertical.toFixed(3),cam.x.toFixed(2),cam.y.toFixed(2)].join(',');
    updatePose(s,now);
    const alpha=reduced?1:clamp((now-simWall)/1000/prevDt,0,1);
    const moving=!!grab||Math.abs(cam.pitch-goal.pitch)>.001||Math.abs(Math.sin(cam.yaw-goal.yaw))>.001||Math.abs(cam.zoom-goal.zoom)>.001;
    const key=[s.map,span,mode,poseKey,revision,fieldKey,clarity,!!o.grid,moving,w,h].join('/');
    const signature=[key,s.time,reduced?0:Math.floor((o.visualTime??s.time)*18),alpha.toFixed(2),o.selected?.id||o.selected,o.labels,o.trails,o.flow,o.reach,o.horizon,o.running,place,currentHover?.x.toFixed(1),currentHover?.y.toFixed(1),drawMiniature?'assets':'glyphs'].join('|');
    if(signature===lastSignature&&now-lastDraw<470)return;
    if(now-lastDraw<15.4&&key===cached&&o.selected===lastOpts.selected)return;
    const started=performance.now();ctx.setTransform(dpr,0,0,dpr,0,0);
    rig=makeRig(mode,cam,map,w,h,mg.bath.base);
    if(cached!==key){
      const b=back.getContext('2d',{alpha:false}),f=optics.getContext('2d');b.setTransform(dpr,0,0,dpr,0,0);f.setTransform(dpr,0,0,dpr,0,0);drawStatic(b,f,rig,mg,{...o,clarity,moving,fieldData},mode);cached=key;
    }
    ctx.drawImage(back,0,0,w,h);
    const p=rig.project,diagram=mode==='diagram',section=mode==='section',selected=o.selected?.id||o.selected;
    const visible=[];
    for(const v of s.vessels){
      const a=prevPose.get(v.id)||v,b=lastPose.get(v.id)||v;
      const z=lerp(a.z||0,b.z||0,alpha),x=lerp(a.x,b.x,alpha),y=lerp(a.y,b.y,alpha);
      if(Math.abs(x)>rig.r+1||Math.abs(y)>rig.r+1)continue;
      const heading=smoothAngle(a.heading*RAD,b.heading*RAD,alpha)/RAD,pos={x,y,z,heading},q=p(x,y,z);
      if(!q.visible)continue;
      if(!diagram){
        if(v.type==='auv'&&-z>mg.bath.at(mg.bath.d,x,y)+.15)continue;
        const antenna=z+(v.type==='cargo'?8:v.type==='usv'?2.3:1.0);
        if(map.islands.length&&coastHides(map,rig,x,y,antenna))continue;
      }
      visible.push({v,pos,q});
    }
    visible.sort((a,b)=>b.q.depth-a.q.depth);picks=new Map();
    function displayScale(v){
      if(s.film?.id==='passage-film'&&v.type==='cargo'&&v.length>=180)return 1;
      const target={cargo:88,usv:49,auv:29,uav:32}[v.type]||22;
      const minSize={cargo:1.16,usv:1.62,auv:2.8,uav:4.0}[v.type]||1;
      return clamp(target/(Math.max(v.length||2,v.beam||1)*rig.scale),minSize,v.type==='uav'?16:v.type==='auv'?7.5:2.65);
    }
    function drawUnit({v,pos,q}){
      const active=v.id===selected,clr=selectedColor(v),drawn={...v,...pos},submerged=v.type==='auv'&&!diagram&&(!section||pos.y>=0);
      let hit;ctx.save();
      if(submerged){
        const falloff=(.008+(1-clarity)*.037)*Math.max(0,-pos.z);
        ctx.globalAlpha=clamp(Math.exp(-falloff)*(active?.99:.94),active?.34:.21,.98);
      }
      if(drawMiniature&&!diagram){
        const ex=displayScale(v);
        hit=drawMiniature(ctx,drawn,p,{time:s.time,exaggeration:ex,verticalScale:ex/rig.vertExag,medium:submerged?'water':undefined,sky:o.sky,selected:active});
      }
      if(!hit)hit=glyph(ctx,rig,drawn,pos,clr,active);ctx.restore();
      picks.set(v.id,{...hit,radius:clamp(hit.radius||13,11,95)});
    }
    for(const unit of visible)if(!diagram&&unit.v.type==='auv'){
      const {v,pos}=unit,d=mg.bath.at(mg.bath.d,pos.x,pos.y);
      drawScaleShadow(ctx,p,pos.x+1.4,pos.y-1.1,-d+.1,(v.length||4)*1.3,(v.beam||1)*1.4,.11);
      if(o.trails)drawTrail(ctx,rig,v,true);
      if(!section||pos.y>=0)drawUnit(unit);
    }
    ctx.drawImage(optics,0,0,w,h);
    if(drawMiniature&&!diagram){
      const clip=zonePolygon(rig,section),mirrored=(x,y,z)=>p(x,y,-z),eye=rig.eye;
      const camera={eye,worldAtWater:rig.surfacePoint,seaState:s.env};
      ctx.save();polygon(ctx,clip);ctx.clip();
      for(const {v,pos} of visible){
        if(v.type==='auv'||v.type==='uav'||section&&pos.y<0)continue;
        const elevation=Math.atan2(eye.z,Math.hypot(eye.x-pos.x,eye.y-pos.y))/RAD;
        if(elevation>56)continue;
        const ex=displayScale(v);
        drawMiniature(ctx,{...v,...pos},mirrored,{time:s.time,exaggeration:ex,verticalScale:ex/rig.vertExag,
          sky:o.sky,mirrored:true,reflections,camera,elevation,wave:s.env?.waveHeight});
      }
      ctx.restore();
    }
    if(!diagram&&(s.env?.waveHeight??0)>.002){
      const surfacePolygon=zonePolygon(rig,section);
      ctx.save();polygon(ctx,surfacePolygon);ctx.clip();
      ripples.draw(ctx,rig,s,{...o,clarity,moving,mode,surfacePolygon,bath:mg.bath,reducedMotion:reduced});ctx.restore();
    }
    if(fieldData&&mg.probe){
      const {x,y}=mg.probe,bed=waterDepth(map,x,y),isCurrent=fieldData.kind==='current';
      const valid=bed>.02&&(!isCurrent||bed>=fieldData.depth);
      if(valid){
        const z=isCurrent?-fieldData.depth:-bed,here=p(x,y,z+.04),r=4;
        ctx.save();ctx.beginPath();ctx.arc(here.x,here.y,r,0,TAU);ctx.strokeStyle='#faf9e9';ctx.lineWidth=3.4;ctx.stroke();
        ctx.strokeStyle='#3a514d';ctx.lineWidth=1.3;ctx.stroke();ctx.restore();
        const flow=isCurrent?o.currentAt?.(x,y,z):null,scalar=isCurrent?(flow?Math.hypot(flow.x,flow.y):NaN):bed;
        o.onFieldProbe?.({kind:fieldData.kind,x,y,value:scalar});
      }else o.onFieldProbe?.(null);
    }
    if(!diagram){
      ctx.save();polygon(ctx,zonePolygon(rig,section));ctx.clip();
      for(const {v,pos} of visible){
        if(v.type!=='cargo'&&v.type!=='usv')continue;
        const glyphStern=.905*(v.type==='cargo'?12:8.5);
        const scale=drawMiniature?displayScale(v):glyphStern/(.475*v.length);
        paintWake(ctx,{...v,...pos},p,scale,s.time,drawMiniature?undefined:glyphStern);
      }
      ctx.restore();
    }
    navigation(ctx,rig,s,o,diagram);
    for(const {v,pos,q} of visible){
      const {x,y,z}=pos,water=!section||y>=0;
      if(o.trails&&(diagram||v.type!=='auv'))drawTrail(ctx,rig,v,v.type==='auv',diagram);
      if(v.type==='uav'||v.type==='auv'){
        const co=diagram?'rgba(72,108,111,.57)':v.type==='uav'?'rgba(65,99,108,.66)':'rgba(221,245,229,.76)';
        line(ctx,[p(x,y,.05),q],co,.8,[3,4]);ring(ctx,p,x,y,.12,v.type==='uav'?4.4:3.5,co,.75);
      }
      if(!diagram&&(v.type==='uav'||(!water&&v.type!=='auv')))drawScaleShadow(ctx,p,x+1.4+Math.max(0,z)*.23,y-1.1-Math.max(0,z)*.13,water?.03:-mg.bath.at(mg.bath.d,x,y)+.12,(v.length||6)*.46,(v.beam||3)*.47,v.type==='uav'?.045:.12);
      if(v.id===selected)ring(ctx,p,x,y,z-.03,clamp((v.length||8)*.67,7,26),diagram?'rgba(57,119,112,.64)':'rgba(241,255,232,.82)',1,[3,3]);
    }
    for(const unit of visible)if(diagram||unit.v.type!=='auv'||section&&unit.pos.y<0)drawUnit(unit);
    const contrast=sampleSceneContrast(canvas,{width:w,height:h,view:mode,sky:o.sky,map:s.map,paper:true,field:o.field?.metric??o.field?.kind});
    labels=o.labels===false?[]:drawLabels(ctx,rig,visible,selected,picks,diagram,contrast);
    if(place&&currentHover&&Math.abs(currentHover.x)<=rig.r&&Math.abs(currentHover.y)<=rig.r){
      const q=p(currentHover.x,currentHover.y,.1);ring(ctx,p,currentHover.x,currentHover.y,.11,6.4,'#fff8d7',1.3,[3,3]);
      line(ctx,[{x:q.x-5,y:q.y},{x:q.x+5,y:q.y}],'#365d59',1.2);line(ctx,[{x:q.x,y:q.y-5},{x:q.x,y:q.y+5}],'#365d59',1.2);
    }
    const info=camInfo(),si=[info.view,Math.round(info.bearing),Math.round(info.angle),info.zoom.toFixed(2)].join('/');
    if(si!==lastInfo){lastInfo=si;callbacks.onCameraChange?.(info);}
    lastSignature=signature;lastDraw=now;avgMS=.85*avgMS+.15*(performance.now()-started);frames++;
  }
  function camInfo(){return {renderer:'tabletop',view:mode,heading:((cam.yaw/RAD)%360+360)%360,bearing:Math.atan2(-Math.sin(cam.yaw),Math.cos(cam.yaw)*Math.sin(cam.pitch))/RAD,angle:cam.pitch/RAD,depth:0,pixelsPerMeter:rig?.scale||1,zoom:cam.zoom,verticalScale:cam.vertical,target:{x:cam.x,y:cam.y}};}
  return {render:draw,setView,setOrbit,setPlacement,zoom,resetCamera,getCamera:camInfo,getMap:()=>mg?.map.id,getStats:()=>({frames,lastFrame:lastDraw,renderer:'tabletop',paintMs:avgMS}),
    destroy(){events.abort();dead=true;mg=null;baker.dispose();ripples.dispose();reflections.dispose();optics.width=optics.height=back.width=back.height=1;}};
}
