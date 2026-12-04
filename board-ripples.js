// View-dependent water optics for the perspective ENU survey table.
import {DT,MAPS,landRadius,waterDepth} from './engine.mjs';
import {createSurfaceWaves} from './surface-wave.mjs';
import {terrainHeight} from './coastal-height.mjs';
import {surfaceCanvas} from './board-material.js';
import {getSkyPreset} from './sky-presets.js';

const TAU=Math.PI*2,RAD=Math.PI/180,side=128,mask=side-1,tileMask=side*side-1;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
// Integer wavevectors close each orientation seamlessly on the source tile.
const spectrum=[
  [3,1,.26,.67],[4,-2,.19,2.51],[6,1,.16,4.17],[5,3,.16,1.16],
  [7,-3,.15,5.38],[9,2,.13,2.06],[8,-5,.12,3.53],[11,4,.083,5.76],
  [12,-2,.09,1.93],[13,7,.06,3.14],[15,-4,.045,4.72],[6,-7,.058,.89]
];
let normals;
const shoreSamples=new WeakMap();
// The channels contain the derivatives of a directional wave spectrum and a
// refractive fold intensity. This small immutable table is shared across scenes.
function prepareSpectrum(){
  if(normals)return normals;
  const n=side*side,sx=new Float32Array(n),sy=new Float32Array(n),caustic=new Float32Array(n);
  const hxx=new Float32Array(n),hyy=new Float32Array(n),hxy=new Float32Array(n);
  const sin=new Float64Array(side),cos=new Float64Array(side);
  for(const [kx,ky,a,phase] of spectrum){
    const k=Math.hypot(kx,ky),dx=kx/k,dy=ky/k;
    for(let i=0;i<side;i++){const u=i*TAU/side+phase;sin[i]=Math.sin(u);cos[i]=Math.cos(u);}
    for(let j=0;j<side;j++)for(let i=0;i<side;i++){
      const id=i+j*side,q=(i*kx+j*ky)&mask,grad=cos[q]*a,curv=sin[q]*a*k*.34;
      sx[id]+=grad*dx;sy[id]+=grad*dy;
      hxx[id]+=curv*dx*dx;hyy[id]+=curv*dy*dy;hxy[id]+=curv*dx*dy;
    }
  }
  for(let i=0;i<n;i++){
    const det=(1-1.83*hxx[i])*(1-1.83*hyy[i])-3.3489*hxy[i]*hxy[i];
    caustic[i]=1/(1+det*det*27);
  }
  normals={sx,sy,caustic};return normals;
}
function sample(field,k,du,dv){
  const east=(k&~mask)|((k+1)&mask),north=(k+side)&tileMask,ne=(east+side)&tileMask;
  const a=field[k],b=field[north],u=a+(field[east]-a)*du;
  return u+(b+(field[ne]-b)*du-u)*dv;
}
function footprint(rig){
  const {r,span}=rig,tile=span/24;
  const corners=[[0,0],[rig.w,0],[rig.w,rig.h],[0,rig.h]].map(p=>rig.surfacePoint(...p));
  if(corners.some(p=>!p||p.visible===false||!Number.isFinite(p.x)||!Number.isFinite(p.y)))return [-r,-r,r,r];
  const axis=(key,lower)=>clamp((lower?Math.floor(Math.min(...corners.map(p=>p[key]))/tile)-1:Math.ceil(Math.max(...corners.map(p=>p[key]))/tile)+1)*tile,-r,r);
  return [axis('x',true),axis('y',true),axis('x',false),axis('y',false)];
}
function convex(points){
  const p=points.sort((a,b)=>a.x-b.x||a.y-b.y),cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  function chain(data){const out=[];for(const point of data){while(out.length>1&&cross(out.at(-2),out.at(-1),point)<=0)out.pop();out.push(point);}return out.slice(0,-1);}
  return chain(p).concat(chain(p.reverse()));
}
// Project the raised shores back onto the water plane. This prevents crests
// painting through cliffs even when terrain and water are in separate layers.
function coastMask(rig,map,box,w,h){
  if(!map.islands.length)return null;
  const cv=surfaceCanvas(w,h),ctx=cv.getContext('2d');
  const [x0,y0,x1,y1]=box;ctx.setTransform(w/(x1-x0),0,0,h/(y1-y0),-w*x0/(x1-x0),-h*y0/(y1-y0));
  function fill(points){
    points=points.filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p.y));if(points.length<3)return;ctx.beginPath();for(let i=0;i<points.length;i++){const p=points[i];if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);}ctx.closePath();ctx.fill();
  }
  function ground(x,y,z){const p=rig.project(x,y,z);return rig.surfacePoint(p.x,p.y);}
  let islets=shoreSamples.get(map);
  if(!islets){
    islets=map.islands.map(isle=>{
      const points=[];
      for(const ring of [.18,.47,.72,.90,1])for(let j=0;j<36;j++){
        const a=j*TAU/36,r=landRadius(isle,a)*ring,x=isle.x+Math.cos(a)*r,y=isle.y+Math.sin(a)*r;
        points.push([x,y,ring===1?.18:.7*Math.max(0,terrainHeight(isle,x,y))]);
      }
      return points;
    });
    shoreSamples.set(map,islets);
  }
  for(const points of islets)fill(convex(points.map(a=>ground(...a)).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))));
  for(const d of map.docks||[]){
    const a=d.bearing*RAD,si=Math.sin(a),co=Math.cos(a);
    fill([[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>ground(d.x+.5*(i*d.length*si+j*d.width*co),d.y+.5*(i*d.length*co-j*d.width*si),1.25)));
  }
  return cv;
}
// Compute the effective eye and light directions at each surface texel. Rotation
// and zoom update this table; progressing simulation time only advects the normals.
function buildOptics(out,nx,ny,box,eye,fallback,sun,skyPower,bE,bN,fB){
  const stride=eye?nx:1,rows=eye?ny:1,[x0,y0,x1,y1]=box,dx=(x1-x0)/nx,dy=(y1-y0)/ny;
  const lx=sun[0],ly=-sun[2],lz=sun[1],eta=1/1.333,lightScale=eta/Math.sqrt(1-eta*eta*(1-lz*lz));
  for(let j=0;j<rows;j++)for(let i=0;i<stride;i++){
    const vx=eye?eye.x-x0-(i+.5)*dx:fallback[0],vy=eye?eye.y-y0-(j+.5)*dy:fallback[1],vz=eye?eye.z:fallback[2];
    const inv=1/(Math.sqrt(vx*vx+vy*vy+vz*vz)||1),ex=vx*inv,ey=vy*inv,ez=clamp(vz*inv,.012,1);
    const ax=lx+ex,ay=ly+ey,az=lz+ez,hl=1/(Math.sqrt(ax*ax+ay*ay+az*az)||1),glance=1-ez,glance2=glance*glance;
    const fresnel=.027+.88*glance2*glance2*glance,eyeScale=eta/Math.sqrt(1-eta*eta*(1-ez*ez));
    const east=lx*lightScale-ex*eyeScale,north=ly*lightScale-ey*eyeScale,k=(j*stride+i)*8;
    const reflect=.16+.11*skyPower+.10*fresnel;
    out[k]=(.72*lx-.53*ex)*reflect;out[k+1]=(.72*ly-.53*ey)*reflect;
    out[k+2]=(lx+ex)*hl;out[k+3]=(ly+ey)*hl;out[k+4]=(lz+ez)*hl;out[k+5]=(.13+.68*fresnel)*skyPower;
    out[k+6]=(east*bE+north*bN)*fB;out[k+7]=(east*bN-north*bE)*fB;
  }
}
export function createBoardRipples(){
  const swells=createSurfaceWaves();
  let tile=null,land=null,layer=null,pixels=null,depth=null,wet=null,nx=0,ny=0,warped=null,warpKey='';
  let siteKey='',shadeKey='',coastKey='',distance=null,depthKey='',opticKey='',optics=null,disposed=false;
  let signed=null,occlusion=null,screenPose='',rays=null,fu=null,fv=null,projected=null,screenPixels=null;
  const littleEndian=new Uint8Array(new Uint32Array([255]).buffer)[0]===255;
  const pack=(r,g,b)=>littleEndian?(r|(g<<8)|(b<<16)):((r<<24)|(g<<16)|(b<<8));
  const motionPreference=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
  function draw(ctx,rig,state,options={}){
    if(disposed||!rig||!state?.env||options.mode==='diagram'||options.diagram)return;
    const height=clamp(state.env.waveHeight||0,0,2);
    if(height<.002||rig.scale<.16)return;
    const map=MAPS[state.map];if(!map)return;
    const box=footprint(rig),[x0,y0,x1,y1]=box,wx=x1-x0,wy=y1-y0;
    if(wx<1||wy<1)return;
    const detail=options.moving?160:rig.w<620?176:224;
    const texels=clamp(Math.round(Math.max(wx,wy)*rig.scale*.53/32)*32,96,detail);
    const w=Math.max(2,Math.round(texels*wx/Math.max(wx,wy))),h=Math.max(2,Math.round(texels*wy/Math.max(wx,wy))),stepX=wx/w,stepY=wy/h;
    const key=[map.id,...box,w,h].join('/');
    if(siteKey!==key){
      siteKey=key;depthKey=coastKey=shadeKey=opticKey=screenPose='';
      if(!tile)tile=surfaceCanvas(w,h);if(!tile){siteKey='';return;}
      tile.width=nx=w;tile.height=ny=h;layer=tile.getContext('2d');
      pixels=layer.createImageData(nx,ny);depth=new Float32Array(nx*ny);wet=new Float32Array(nx*ny);distance=new Float32Array(nx*ny);signed=new Float32Array(nx*ny);
      for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
        const x=x0+(i+.5)*stepX,y=y0+(j+.5)*stepY,k=j*nx+i;
        const d=options.bath?options.bath.at(options.bath.d,x,y):waterDepth(map,x,y);
        depth[k]=Math.max(0,d);wet[k]=clamp((d-.06)*1.2,0,1);
      }
    }
    const clarity=clamp(options.clarity??.76,.2,1),dk=clarity.toFixed(3);
    if(dk!==depthKey){
      depthKey=dk;const absorption=.044+.097*(1-clarity);
      for(let k=0;k<depth.length;k++)distance[k]=Math.exp(-depth[k]*absorption)*clarity;
    }
    const coastPose=[Math.round(rig.yaw*140),Math.round(rig.pitch*140),Math.round((rig.vertExag||1)*28)].join('/');
    const sky=getSkyPreset(options.sky),isSection=options.mode==='section'||options.section;
    const held=options.reducedMotion??motionPreference?.matches;
    const tickTime=Number(state.time)||0;
    const simulated=options.running&&Number.isFinite(options.alpha)?Math.max(0,tickTime-(1-clamp(options.alpha,0,1))*DT):tickTime;
    const sourceTime=Number.isFinite(options.visualTime)?options.visualTime:simulated;
    const time=held?0:Math.floor(sourceTime*18)/18;
    const eye=rig.eye&&Number.isFinite(rig.eye.z)?rig.eye:null;
    const tolerance=eye?Math.max(.10,Math.abs(eye.z)*.002):1;
    const viewpoint=eye?[eye.x,eye.y,eye.z].map(v=>Math.round(v/tolerance)).join(',')+'/'+Math.round(tolerance*200):coastPose;
    const maskPose=eye?viewpoint+'/'+coastPose:coastPose;
    if(map.islands.length&&maskPose!==coastKey){
      land=coastMask(rig,map,box,w,h);occlusion=land?.getContext('2d').getImageData(0,0,nx,ny).data;coastKey=maskPose;
    }
    else if(!map.islands.length){land=null;occlusion=null;}
    const stamp=[time,viewpoint,sky.id,height,state.seed,state.env.waveDir,state.env.wavePeriod,state.env.windDir,state.env.windSpeed,state.env.currentDir,state.env.currentSpeed,coastPose,dk].join('/');
    if(stamp!==shadeKey){
      shadeKey=stamp;warpKey='';
      const {sx,sy,caustic}=prepareSpectrum(),sun=sky.sunDirection;
      swells.set(state.env,state.seed);const sw=swells.value;
      const wind=(state.env.windDir||0)*RAD,drift=(state.env.currentDir||0)*RAD,flow=state.env.currentSpeed||0;
      const driftE=flow*Math.sin(drift),driftN=flow*Math.cos(drift),windSpeed=state.env.windSpeed||0;
      const windE=Math.sin(wind),windN=Math.cos(wind),second=wind+.64;
      const bE=Math.sin(second),bN=Math.cos(second),energy=clamp(Math.sqrt(height/.36),.015,1.65);
      const waveSpan=clamp(122+height*40+windSpeed*2.5,105,194),fA=side/waveSpan,fB=side/(waveSpan*.448);
      const speedA=Math.sqrt(9.81*waveSpan/(TAU*5.7)),speedB=Math.sqrt(9.81*waveSpan*.448/(TAU*7.3));
      const dir=rig.rayDir,physicalZ=rig.sp/(rig.vertExag||1);
      const vx=dir?-dir.x:-rig.si*rig.cp,vy=dir?-dir.y:-rig.co*rig.cp,vz=dir?-dir.z:physicalZ;
      const lightPose=[viewpoint,sky.id,fB,bE,bN].join('/');
      if(lightPose!==opticKey){
        const size=eye?nx*ny*8:8;
        if(optics?.length!==size)optics=new Float32Array(size);
        buildOptics(optics,nx,ny,box,eye,[vx,vy,vz],sun,sky.direct,bE,bN,fB);opticKey=lightPose;
      }
      const pigment=sky.lightColor.slice(1),lit=[0,2,4].map(i=>parseInt(pigment.slice(i,i+2),16));
      const dark=[14,57,75],data=pixels.data;
      const timeA=time*(speedA+driftE*windE+driftN*windN)*fA,timeAV=time*(driftE*windN-driftN*windE)*fA;
      const timeB=time*(speedB+driftE*bE+driftN*bN)*fB,timeBV=time*(driftE*bN-driftN*bE)*fB;
      const xStart=x0+.5*stepX,au=stepX*windE*fA,av=stepX*windN*fA,bu=stepX*bE*fB,bv=stepX*bN*fB;
      const slopeScale=energy*.34,overcast=sky.direct;
      const alongStep=sw.k*stepX*sw.e,crossStep=sw.k2*stepX*sw.e2;
      const aAmp=.34*height*sw.k,bAmp=.14*height*sw.k2;
      for(let j=0;j<ny;j++){
        const y=y0+(j+.5)*stepY;
        let u=(xStart*windE+y*windN)*fA-timeA,v=(xStart*windN-y*windE)*fA-timeAV;
        let q=(xStart*bE+y*bN)*fB-timeB+31.5,r=(xStart*bN-y*bE)*fB-timeBV+8.4;
        let sa=sw.k*(xStart*sw.e+y*sw.n)-sw.omega*time+sw.phase,sb=sw.k2*(xStart*sw.e2+y*sw.n2)-sw.omega2*time+sw.phase*.5;
        for(let i=0;i<nx;i++,u+=au,v+=av,q+=bu,r+=bv,sa+=alongStep,sb+=crossStep){
          const index=j*nx+i,dst=index*4;
          if(!wet[index]||occlusion?.[dst+3]===255){signed[index]=0;data[dst+3]=0;continue;}
          const xA=Math.floor(u),yA=Math.floor(v),kA=(xA&mask)+((yA&mask)<<7);
          const aX=sample(sx,kA,u-xA,v-yA),aY=sample(sy,kA,u-xA,v-yA);
          const qu=q+aY*3.4,rv=r-aX*2.2,xB=Math.floor(qu),yB=Math.floor(rv),kB=(xB&mask)+((yB&mask)<<7);
          const bX=sample(sx,kB,qu-xB,rv-yB),bY=sample(sy,kB,qu-xB,rv-yB);
          const e=.72*(aX*windE+aY*windN)+.48*(bX*bE+bY*bN),n=.72*(aX*windN-aY*windE)+.48*(bX*bN-bY*bE);
          const longA=aAmp*Math.cos(sa),longB=bAmp*Math.cos(sb);
          const nsX=e*slopeScale-longA*sw.e-longB*sw.e2,nsY=n*slopeScale-longA*sw.n-longB*sw.n2,inv=1/Math.sqrt(1+nsX*nsX+nsY*nsY);
          const at=eye?index*8:0,hx=optics[at+2],hy=optics[at+3];
          const nh=clamp((hx*nsX+hy*nsY+optics[at+4])*inv,0,1);
          let shine=nh*nh;shine*=shine;shine*=shine;shine*=shine;shine*=shine;shine*=shine;
          const path=depth[index],cc=qu+optics[at+6]*path,dd=rv+optics[at+7]*path,cx=Math.floor(cc),cy=Math.floor(dd);
          const focus=sample(caustic,(cx&mask)+((cy&mask)<<7),cc-cx,dd-cy);
          const reflection=(optics[at]*nsX+optics[at+1]*nsY)/.34;
          const bed=(focus-.135)*distance[index]*(.045+.15*overcast)*Math.min(1,energy);
          const highlight=shine*optics[at+5]*clamp(.34+2.3*(e*hx+n*hy),0,1);
          const shade=(reflection+bed+highlight)*wet[index],light=shade>=0,ink=light?lit:dark;
          const alpha=clamp(Math.abs(shade)*(light?1:1.25),0,.55)*(occlusion?1-occlusion[dst+3]/255:1);
          signed[index]=(light?alpha:-alpha)*255;
          if(!eye){data[dst]=ink[0];data[dst+1]=ink[1];data[dst+2]=ink[2];data[dst+3]=255*alpha;}
        }
      }
      if(!eye)layer.putImageData(pixels,0,0);
    }
    const a=rig.project(x0,y0,0),b=rig.project(x1,y0,0),c=rig.project(x0,y1,0);
    ctx.save();ctx.globalAlpha*=isSection?.51:1;
    if(options.surfacePolygon&&options.surfacePolygon!==rig.poly){
      ctx.beginPath();for(const [i,p] of options.surfacePolygon.entries())i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y);ctx.closePath();ctx.clip();
    }
    ctx.imageSmoothingEnabled=true;
    if(eye){
      // Sample the true inverse pinhole projection at pixel centres. Camera-only
      // lookups persist across all animation phases, so no triangle seams appear.
      const corners=[a,b,c,rig.project(x1,y1,0)],xs=corners.map(p=>p.x),ys=corners.map(p=>p.y);
      const left=Math.max(-1,Math.floor(Math.min(...xs))-1),top=Math.max(-1,Math.floor(Math.min(...ys))-1);
      const sw=Math.min(rig.w+1,Math.ceil(Math.max(...xs))+1)-left,sh=Math.min(rig.h+1,Math.ceil(Math.max(...ys))+1)-top;
      if(sw>0&&sh>0){
        const screenKey=[...xs,...ys].map(v=>Math.round(v*14)).join(',')+'/'+sw+'/'+sh;
        const pixelScale=clamp(1.67*texels/Math.max(sw,sh),.30,1),ww=Math.ceil(sw*pixelScale),hh=Math.ceil(sh*pixelScale);
        if(screenKey!==screenPose){
          if(!warped)warped=surfaceCanvas(ww,hh);
          if(warped.width!==ww)warped.width=ww;if(warped.height!==hh)warped.height=hh;
          if(!rays||rays.length!==ww*hh){
            rays=new Int32Array(ww*hh);fu=new Float32Array(ww*hh);fv=new Float32Array(ww*hh);
          }
          if(!projected||projected.width!==ww||projected.height!==hh){
            projected=warped.getContext('2d').createImageData(ww,hh);screenPixels=new Uint32Array(projected.data.buffer);
          }
          // With zero camera roll the inverse homography along a screen row is
          // affine. Two rays give the exact world positions for that entire row.
          for(let j=0;j<hh;j++){
            const sy=top+(j+.5)*sh/hh,p0=rig.surfacePoint(left+.5*sw/ww,sy),p1=rig.surfacePoint(left+(ww-.5)*sw/ww,sy);
            if(!p0||!p1||p0.visible===false||p1.visible===false||!Number.isFinite(p0.x+p1.x)){rays.fill(-1,j*ww,(j+1)*ww);continue;}
            const count=Math.max(1,ww-1),du=(p1.x-p0.x)*nx/(wx*count),dv=(p1.y-p0.y)*ny/(wy*count);
            let u=(p0.x-x0)*nx/wx-.5,v=(p0.y-y0)*ny/wy-.5;
            for(let i=0;i<ww;i++,u+=du,v+=dv){
              const k=j*ww+i;
              if(u<-.5||u>nx-.5||v<-.5||v>ny-.5){rays[k]=-1;continue;}
              const su=clamp(u,0,nx-1.0001),sv=clamp(v,0,ny-1.0001),ix=Math.floor(su),iy=Math.floor(sv);
              rays[k]=ix+iy*nx;fu[k]=su-ix;fv[k]=sv-iy;
            }
          }
          screenPose=screenKey;warpKey='';
        }
        if(screenKey!==warpKey){
          const rgb=Number.parseInt(sky.lightColor.slice(1),16),lit=pack(rgb>>16,(rgb>>8)&255,rgb&255),dark=pack(14,57,75);
          for(let i=0;i<rays.length;i++){
            const k=rays[i];if(k<0){screenPixels[i]=0;continue;}
            const u=fu[i],v=fv[i],n=k+nx;
            const s0=signed[k]+(signed[k+1]-signed[k])*u,s1=signed[n]+(signed[n+1]-signed[n])*u;
            const value=s0+(s1-s0)*v,alpha=(Math.abs(value)+.5)|0;
            screenPixels[i]=(value>=0?lit:dark)|(littleEndian?alpha<<24:alpha);
          }
          warped.getContext('2d').putImageData(projected,0,0);warpKey=screenKey;
        }
        ctx.drawImage(warped,left,top,sw,sh);
      }
    }else{
      ctx.transform((b.x-a.x)/nx,(b.y-a.y)/nx,(c.x-a.x)/ny,(c.y-a.y)/ny,a.x,a.y);ctx.drawImage(tile,0,0);
    }
    ctx.restore();
  }
  function dispose(){disposed=true;if(tile)tile.width=tile.height=1;if(land)land.width=land.height=1;if(warped)warped.width=warped.height=1;tile=layer=land=pixels=depth=wet=distance=optics=warped=signed=occlusion=rays=fu=fv=projected=screenPixels=null;}
  return {draw,dispose};
}
