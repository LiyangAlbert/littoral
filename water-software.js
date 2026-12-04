// CPU perspective water for devices without WebGL 2. The azimuthal sky, gravity/capillary
// slopes and seabed materials are sampled from the same lighting data as the GPU scene.
import {MAPS,waterDepth} from './engine.mjs';
import {createSurfaceWaves} from './surface-wave.mjs';
import {seabedDepth} from './offshore-depth.mjs';
import {getSkyPreset} from './sky-presets.js';
import {getPreparedImage} from './scene-preload.js';
const clamp=(a,x,y)=>Math.max(x,Math.min(y,a));
const TAU=2*Math.PI;
const SIZE=256, MASK=255, BATH=192;
const film=new Uint8Array(16384);
for(let i=0;i<film.length;i++){
  const x=i/2048;
  const aces=clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0,1);
  film[i]=Math.round(255*(aces<=.0031308?aces*12.92:1.055*Math.pow(aces,1/2.4)-.055));
}
const display=x=>film[Math.min(16383,Math.max(0,(x*2048)|0))];
const pack=(r,g,b)=>(255<<24)|(b<<16)|(g<<8)|r;
const packed=(r,g,b)=>pack(display(r),display(g),display(b));
const radiance=Float32Array.from({length:256},(_,i)=>5*Math.pow(i/255,2.25));
function targetCanvas(){return document.createElement('canvas');}
function imageDataFor(file,ready) {
  const href=new URL('./assets/ocean/'+file,import.meta.url).href;
  const prepared=getPreparedImage(href),im=prepared||new Image();
  const read=()=>{
    const canvas=targetCanvas();canvas.width=im.width;canvas.height=im.height;
    const c=canvas.getContext('2d',{willReadFrequently:true});
    try {c.drawImage(im,0,0);ready(c.getImageData(0,0,im.width,im.height));}catch {/* Accurate procedural defaults survive image restrictions. */}
  };
  if(prepared){setTimeout(read,0);return;}
  im.onload=read;im.src=href;
}
function makeSeabed(id) {
  const map=MAPS[id]||MAPS.harbor,w=map.width+250,h=map.height+250;
  const depths=new Float32Array(BATH*BATH),weeds=new Uint8Array(depths.length),nearest=new Uint8Array(depths.length);
  const shores=map.islands.map(s=>({x:s.x,z:-s.y,r:(s.rx+s.ry)*.52}));
  for(let j=0;j<BATH;j++)for(let i=0;i<BATH;i++){
    const x=((i+.5)/BATH-.5)*w,z=((j+.5)/BATH-.5)*h,k=j*BATH+i;
    depths[k]=seabedDepth(map,x,-z);
    const shelf=.49+.15*Math.sin(x*.044+z*.031+1.6*Math.sin(x*.019))+.13*Math.sin(x*.065-z*.071)+.09*Math.sin(z*.153+x*.093);
    weeds[k]=clamp((shelf-.38)*420,0,245);
    let best=1e9;
    for(let l=0;l<shores.length;l++){const s=shores[l],dist=Math.hypot(x-s.x,z-s.z)-s.r;
      if(dist<best){best=dist;nearest[k]=l;}}
  }
  return {depths,weeds,nearest,shores,map,unbounded:id==='ocean'||id==='shoal',halfW:w*.5,halfH:h*.5,sx:BATH/w,sz:BATH/h,depth:map.depth};
}
function defaultSlopes(){
  const normalX=new Float32Array(65536),normalZ=new Float32Array(65536),secondaryX=new Float32Array(65536),secondaryZ=new Float32Array(65536),
        caustic=new Float32Array(65536),sand=new Float32Array(65536);
  for(let j=0;j<256;j++)for(let i=0;i<256;i++){
    const k=j*256+i,x=i*TAU/256,z=j*TAU/256,a=4*x+2*z+1.9*Math.sin(z*2)+.9*Math.sin(3*x-2*z);
    normalX[k]=.50*Math.cos(a)+.27*Math.cos(8*x+6*z+Math.sin(4*z));
    normalZ[k]=.38*Math.sin(4*z-2*x+.9*Math.cos(x*3))+.26*Math.cos(a);
    secondaryX[k]=.36*Math.cos(8*x+3*z+Math.sin(z*3));secondaryZ[k]=.48*Math.sin(11*z-4*x+1.4*Math.sin(x*3));
    caustic[k]=Math.pow(Math.max(0,Math.cos(a)*Math.sin(7*z+x)),6);
    sand[k]=.52+.12*Math.sin(7*z+4*x+Math.sin(2*x));
  }
  return {normalX,normalZ,secondaryX,secondaryZ,caustic,sand};
}
function smoothSlopes(waves) {
  const chain=[waves];
  for(let shift=1;shift<=4;shift++){
    const source=chain[shift-1],n=256>>shift,n2=n*2,next={};
    for(const field of ['normalX','normalZ','secondaryX','secondaryZ']){
      const src=source[field],dest=new Float32Array(n*n);
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const p=2*j*n2+2*i;dest[j*n+i]=.25*(src[p]+src[p+1]+src[p+n2]+src[p+n2+1]);
      }
      next[field]=dest;
    }
    chain.push(next);
  }return chain;
}
function bootstrapSky(preset){
  const [AX,AY,AZ]=preset.sunDirection;
  const n=24,sz=n*n,len=6*sz;
  const r=new Float32Array(len),g=new Float32Array(len),b=new Float32Array(len),color=new Uint32Array(len);
  for(let f=0;f<6;f++)for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const u=(i+.5)/n*2-1,v=(j+.5)/n*2-1;
    let x,y,z;
    if(f<2){x=f===0?1:-1;y=u;z=v;}else if(f<4){x=u;y=f===2?1:-1;z=v;}else{x=u;y=v;z=f===4?1:-1;}
    const length=Math.hypot(x,y,z),up=Math.pow(clamp(y/length,0,1),.48);
    const k=f*sz+j*n+i,day=Math.pow(Math.max(0,(x*AX+y*AY+z*AZ)/length),40);
    r[k]=preset.haze[0]*(1-.82*up)+day*.25*preset.direct;
    g[k]=preset.haze[1]*(1-.68*up)+day*.14*preset.direct;b[k]=preset.haze[2]*(1-.38*up);
    color[k]=packed(r[k],g[k],b[k]);
  }return {n,sz,r,g,b,color};
}
function cubePixel(s,x,y,z){
  const ax=Math.abs(x),ay=Math.abs(y),az=Math.abs(z);
  let a,b,m,f;
  if(ax>ay&&ax>az){a=y;b=z;m=ax;f=x>0?0:1;}
  else if(ay>az){a=x;b=z;m=ay;f=y>0?2:3;}
  else {a=x;b=y;m=az;f=z>0?4:5;}
  const mul=(s.n*.5-.501)/Math.max(1e-9,m);
  return f*s.sz+((b*mul+s.n*.5)|0)*s.n+((a*mul+s.n*.5)|0);
}
// Bilinear samples keep the projected sky smooth when a near-horizon texel
// spans several screen pixels, including the small procedural startup cube.
function blendSky(a,b,t){
  const k=256-t;
  return ((((a&0xff00ff)*k+(b&0xff00ff)*t)>>>8)&0xff00ff)|
    ((((a&0xff00)*k+(b&0xff00)*t)>>>8)&0xff00);
}
function skyBackground(s,x,y,z){
  const ax=Math.abs(x),ay=Math.abs(y),az=Math.abs(z);
  let a,b,major,face;
  if(ax>ay&&ax>az){a=y;b=z;major=ax;face=x>0?0:1;}
  else if(ay>az){a=x;b=z;major=ay;face=y>0?2:3;}
  else{a=x;b=y;major=az;face=z>0?4:5;}
  const n=s.n,k=n*.5/Math.max(major,1e-9);
  const u=clamp(a*k+(n-1)*.5,0,n-1),v=clamp(b*k+(n-1)*.5,0,n-1);
  const i=u|0,j=v|0,lo=face*s.sz+j*n+i,hi=lo+(j<n-1?n:0),next=i<n-1?1:0;
  const tx=Math.round((u-i)*256),ty=Math.round((v-j)*256),c=s.color;
  return 0xff000000|blendSky(blendSky(c[lo],c[lo+next],tx),blendSky(c[hi],c[hi+next],tx),ty);
}
function specular(sx,sz,inv,hx,hy,hz,rough2,fac){
  const t=Math.max(0,(hy-hx*sx-hz*sz)*inv);
  const denom=Math.max(.0006,1.+t*t*(rough2-1.));
  return Math.min(4.6,rough2*fac/(denom*denom));
}
function chartIndex(b,x,z){
  return clamp((z*b.sz+BATH*.5)|0,0,BATH-1)*BATH+clamp((x*b.sx+BATH*.5)|0,0,BATH-1);
}
function sampleDepth(b,x,z) {
  if(b.unbounded&&(Math.abs(x)>b.halfW||Math.abs(z)>b.halfH))return waterDepth(b.map,x,-z);
  const q=clamp(x*b.sx+BATH*.5-.5,0,BATH-1.001),v=clamp(z*b.sz+BATH*.5-.5,0,BATH-1.001);
  const i=q|0,j=v|0,k=j*BATH+i,fx=q-i,fy=v-j;
  return (b.depths[k]+fx*(b.depths[k+1]-b.depths[k]))*(1-fy)
    +(b.depths[k+BATH]+fx*(b.depths[k+BATH+1]-b.depths[k+BATH]))*fy;
}
function lookupCoord(u,v){return (((v+65536)|0)&MASK)*SIZE+(((u+65536)|0)&MASK);}


export function createWaterSoftware(){
  let preset=getSkyPreset('clear'),sky=bootstrapSky(preset),atmosphereVersion=0;
  const skies=new Map(),pendingSkies=new Set();
  const waves=defaultSlopes();let mips=smoothSlopes(waves);
  let wx=.906,wz=.423,activeMap,bath;
  const skyCanvas=targetCanvas(),waterCanvas=targetCanvas(),volumeCanvas=targetCanvas();
  const skyCtx=skyCanvas.getContext('2d',{alpha:false}),waterCtx=waterCanvas.getContext('2d',{alpha:false});
  let skyKey='',waterKey='',framePixels=null,img=null,lastTime=-999,resolution=.69,slowFrames=0,quickFrames=0,lastWall=-999;
  let opticalClarity=-1;const optical=new Float32Array(641*3);
  let skyReady=false,disposed=false,volumeKey='',volumeImage=null;
  function setSky(id){
    const p=getSkyPreset(id);
    if(p===preset && (pendingSkies.has(p.id)||skies.has(p.id)))return;
    preset=p;
    const cached=skies.get(p.id);
    sky=cached||bootstrapSky(p);atmosphereVersion++;skyReady=!!cached;volumeKey='';
    if(cached){
      skies.delete(p.id);skies.set(p.id,cached);return;
    }
    if(pendingSkies.has(p.id))return;
    pendingSkies.add(p.id);
    imageDataFor('sky-'+p.id+'.webp',im=>{
      pendingSkies.delete(p.id);if(disposed||preset!==p)return;
      const n=Math.round(im.width/3),sz=n*n,len=6*sz,r=new Float32Array(len),g=new Float32Array(len),b=new Float32Array(len),color=new Uint32Array(len);
      for(let f=0;f<6;f++)for(let y=0;y<n;y++){
        let src=4*((y+((f/3)|0)*n)*im.width+(f%3)*n),dst=f*sz+y*n;
        for(let x=0;x<n;x++,dst++,src+=4){
          r[dst]=radiance[im.data[src]];g[dst]=radiance[im.data[src+1]];b[dst]=radiance[im.data[src+2]];
          color[dst]=packed(r[dst],g[dst],b[dst]);
        }
      }
      sky={n,sz,r,g,b,color};skies.set(p.id,sky);
      if(skies.size>2)skies.delete(skies.keys().next().value);
      atmosphereVersion++;skyReady=true;waterKey='';volumeKey='';
    });
  }
  setSky('clear');
  imageDataFor('waves-software.png',im=>{
    if(disposed)return;
    for(let j=0;j<256;j++)for(let i=0;i<256;i++){
      const k=j*256+i,left=4*(j*512+i),right=left+1024;
      waves.normalX[k]=(im.data[left]-127.5)/127.5;waves.normalZ[k]=(im.data[left+1]-127.5)/127.5;
      waves.secondaryX[k]=(im.data[right]-127.5)/127.5;waves.secondaryZ[k]=(im.data[right+1]-127.5)/127.5;
      waves.caustic[k]=im.data[left+2]/255;waves.sand[k]=im.data[right+2]/255;
    }
    mips=smoothSlopes(waves);atmosphereVersion++;waterKey='';
  });
  const swells=createSurfaceWaves();
  const surfaceY=(x,north,t=0,wh=.24)=>swells.height(x,north,t,wh);
  function setOptics(c){
    if(Math.abs(c-opticalClarity)<.002)return;opticalClarity=c;
    const turb=2.42-1.80*c;
    for(let d=0;d<=640;d++){const t=d/8*turb;optical[d*3]=Math.exp(-.156*t);optical[d*3+1]=Math.exp(-.073*t);optical[d*3+2]=Math.exp(-.056*t);}
  }
  function drawSky(ctx,W,H,frame,top,waterUnder){
    const f=frame.forward,r=frame.right,u=frame.up;
    if(top<1||waterUnder)return;
    const w=Math.max(2,Math.min(W|0,Math.min(1472,Math.max(720,W*(resolution+.23))|0))),h=Math.max(1,Math.ceil(top*w/W));
    const key=[w,h,atmosphereVersion,f.x.toFixed(4),f.y.toFixed(4),f.z.toFixed(4),r.x.toFixed(4),u.y.toFixed(4),frame.tanHalfFov.toFixed(4),frame.orthoHeight?1:0].join('/');
    if(key!==skyKey){
      skyCanvas.width=w;skyCanvas.height=h;
      const data=skyCtx.createImageData(w,h),out=new Uint32Array(data.data.buffer);
      const tan=frame.tanHalfFov,wide=tan*W/H,step=2*wide/w;
      for(let y=0;y<h;y++){
        const py=(1-2*(y+.5)/h*top/H)*tan;
        let dx=f.x-wide*r.x+py*u.x,dy=f.y-wide*r.y+py*u.y,dz=f.z-wide*r.z+py*u.z;
        for(let x=0;x<w;x++,dx+=step*r.x,dy+=step*r.y,dz+=step*r.z){
          out[y*w+x]=skyBackground(sky,dx,dy,dz);
        }
      }skyCtx.putImageData(data,0,0);skyKey=key;
    }
    ctx.drawImage(skyCanvas,0,0,W,top+.6);
  }
  function drawSubsurfaceLight(ctx,W,H,frame,state,c){
    const p=frame.position,f=frame.forward,r=frame.right,u=frame.up,wh=state.env.waveHeight,t=state.time;
    const vw=clamp(Math.round(W*.102),78,150),vh=Math.max(2,Math.round(vw*H/W));
    const key=[vw,vh,frame.view,p.x.toFixed(0),p.y.toFixed(1),p.z.toFixed(0),f.x.toFixed(2),f.y.toFixed(2),f.z.toFixed(2),Math.floor(t*6),c.toFixed(2)].join('/');
    if(key!==volumeKey){
      if(volumeCanvas.width!==vw||volumeCanvas.height!==vh||!volumeImage){
        volumeCanvas.width=vw;volumeCanvas.height=vh;volumeImage=volumeCanvas.getContext('2d').createImageData(vw,vh);
      }
      const buf=volumeImage.data,tan=frame.tanHalfFov,wide=tan*W/H;
      // Refract the incident sun direction into the water before sampling the shafts.
      const sxSun=preset.sunDirection[0]/1.333,szSun=preset.sunDirection[2]/1.333,sySun=Math.sqrt(1-sxSun*sxSun-szSun*szSun);
      const beamX=sxSun/sySun,beamZ=szSun/sySun;
      for(let yy=0;yy<vh;yy++)for(let xx=0;xx<vw;xx++){
        const sx=(2*(xx+.5)/vw-1)*wide,sy=(1-2*(yy+.5)/vh)*tan;
        let dx=f.x+sx*r.x+sy*u.x,dy=f.y+sx*r.y+sy*u.y,dz=f.z+sx*r.z+sy*u.z;
        const inv=1/Math.hypot(dx,dy,dz);dx*=inv;dy*=inv;dz*=inv;
        const path=Math.min(64,dy>.001?-p.y/dy:64),dl=path/8;
        const facing=Math.max(0,sxSun*dx+sySun*dy+szSun*dz),phase=.35+.65*facing*facing;
        let beam=0;
        for(let j=0;j<8;j++){
          const d=(j+.43)*dl,dep=Math.max(0,-(p.y+dy*d));
          const wx=p.x+dx*d+dep*beamX,wz=p.z+dz*d+dep*beamZ;
          const uv=lookupCoord(wx*3.45+t*.58,wz*3.45-t*.32);
          const curl=waves.normalX[uv];
          const bands=Math.max(0,Math.sin(wx*.46+wz*.19+curl*1.7+t*.18));
          const width=bands*bands;const narrow=waves.caustic[lookupCoord(wx*7.2+curl*3,wz*7.2+t*.72)];
          const pattern=width*width*(.30+.70*narrow)+narrow*narrow*.82;
          const att=1/(1+.038*d+.040*dep);
          beam+=pattern*att*att;
        }
        const strength=clamp(beam*dl*.072*phase*(.75+.33*c),0,.72);
        const glow=facing>0?Math.pow(facing,32)*.15:0;
        const k=(yy*vw+xx)*4;
        buf[k]=preset.shaft[0];buf[k+1]=preset.shaft[1];buf[k+2]=preset.shaft[2];buf[k+3]=clamp(255*(strength+glow)*preset.direct,0,170);
      }
      volumeCanvas.getContext('2d').putImageData(volumeImage,0,0);volumeKey=key;
    }
    ctx.save();ctx.globalCompositeOperation='screen';ctx.drawImage(volumeCanvas,0,0,W,H);ctx.restore();
    if(!frame.project)return;
    // Sparse suspended grains are anchored in a wrapping, near-camera water volume.
    ctx.save();
    const wrap=(q,period)=>q-Math.floor(q/period)*period;
    for(let k=0;k<85;k++){
      const z=-.38-wrap((k*17.91)%16+t*.009,16);
      const x=p.x+wrap(k*9.8134+Math.sin(k*4.3)*5.7+t*.025-p.x+17.,34.)-17.;
      const zz=p.z+wrap(k*12.341+Math.sin(k*2.3)*6.1+t*.016-p.z+17.,34.)-17.;
      const q=frame.project(x,-zz,z);if(!q.onScreen||q.depth<1.2)continue;
      const radius=clamp(.009*q.scale,.34,1.4),opacity=clamp(.30-q.depth*.006,.05,.24);
      ctx.fillStyle='rgba(206,237,220,'+opacity+')';ctx.beginPath();ctx.arc(q.x,q.y,radius,0,TAU);ctx.fill();
    }
    ctx.restore();
  }
  function draw(ctx,W,H,frame,state,options={}){
    if(disposed||!W||!H||!frame||!state)return;
    setSky(options.sky);
    if(activeMap!==state.map){activeMap=state.map;bath=makeSeabed(activeMap);waterKey='';}
    const p=frame.position,r=frame.right,u=frame.up,f=frame.forward;
    const c=clamp(Number.isFinite(options.clarity)?options.clarity:.76,.20,1),wh=Math.max(0,state.env.waveHeight),t=state.time||0;
    swells.set(state.env,state.seed);const sw=swells.value;
    const wd=(state.env.windDir??115)*Math.PI/180;wx=Math.sin(wd);wz=-Math.cos(wd);
    const submerged=p.y<-.07,ortho=frame.orthoHeight||0,tan=frame.tanHalfFov||.52,wide=tan*W/H;
    const horiz=ortho?(f.y<0?0:H):H*.5*(1+f.y/(Math.max(.0001,u.y)*tan));
    const top=submerged?0:clamp(Math.floor(horiz)-1,0,H);
    drawSky(ctx,W,H,frame,top,submerged);if(top>=H)return;
    const now=performance.now(),maxWidth=1000,minWidth=Math.min(372,W);
    const cap=typeof options.quality==='number'?clamp(options.quality,.31,1):1;
    let w=Math.max(2,Math.round(Math.min(maxWidth,Math.max(minWidth,W*Math.min(resolution,cap))))),h=Math.max(2,Math.round((H-top)*w/W));
    const key=[W,H,w,h,top,atmosphereVersion,state.map,state.env.waveDir,state.env.wavePeriod,state.seed,wh.toFixed(2),c.toFixed(2),wd.toFixed(2),p.x.toFixed(1),p.y.toFixed(1),p.z.toFixed(1),
      f.x.toFixed(4),f.y.toFixed(4),f.z.toFixed(4),r.x.toFixed(4),r.y.toFixed(4),ortho.toFixed(2),tan.toFixed(3),frame.view].join('/');
    // Camera transforms always update the water projection. Stationary shots refresh wave highlights on
    // the physical time axis while high-frequency vessel movement is composited separately.
    if(key===waterKey&&(Math.abs(lastTime-t)<.045||now-lastWall<38)){
      ctx.drawImage(waterCanvas,0,top,W,H-top);if(submerged)drawSubsurfaceLight(ctx,W,H,frame,state,c);return;
    }
    if(waterCanvas.width!==w||waterCanvas.height!==h||!framePixels){
      waterCanvas.width=w;waterCanvas.height=h;img=waterCtx.createImageData(w,h);framePixels=new Uint32Array(img.data.buffer);
    }
    const out=framePixels;setOptics(c);
    const {caustic,sand}=waves;
    const sAmp=(.22+.25*Math.sqrt(wh))*Math.min(1,wh/.12), rough=.042+.047*Math.min(1,wh+.12);
    const foamWidth=.27+.74*Math.min(1,wh),phase1=t*4.86,phase2=t*8.45,phase3=t*2.07;
    const dsx=2*wide/w*r.x,dsy=2*wide/w*r.y,dsz=2*wide/w*r.z;
    const xStepO=ortho*W/H/w*r.x,yStepO=ortho*W/H/w*r.y,zStepO=ortho*W/H/w*r.z;
    const skyR=sky.r,skyG=sky.g,skyB=sky.b;
    const [AX,AY,AZ]=preset.sunDirection,[waterR,waterG,waterB]=preset.body,[mediumR,mediumG,mediumB]=preset.medium;
    const [hazeR,hazeG,hazeB]=preset.horizon,[sunR,sunG,sunB]=preset.sun;
    const direct=preset.direct,horizonPixel=submerged?packed(mediumR,mediumG,mediumB):packed(hazeR,hazeG,hazeB);
    const murky=.078-.049*c;
    for(let j=0;j<h;j++){
      const yp=top+(j+.5)/h*(H-top),vg=(1-2*yp/H),py=vg*tan;
      const ox=ortho?p.x+u.x*vg*ortho*.5-r.x*.5*ortho*W/H:p.x;
      const oy=ortho?p.y+u.y*vg*ortho*.5-r.y*.5*ortho*W/H:p.y;
      const oz=ortho?p.z+u.z*vg*ortho*.5-r.z*.5*ortho*W/H:p.z;
      const dx0=ortho?f.x:f.x-wide*r.x+py*u.x,dy0=ortho?f.y:f.y-wide*r.y+py*u.y,dz0=ortho?f.z:f.z-wide*r.z+py*u.z;
      const jbase=j*w;
      const approxT=Math.abs(oy)/Math.max(.002,Math.abs(ortho?f.y:dy0)),projected=Math.max(4,Math.abs(yp-horiz));
      const footprint=ortho?Math.abs(ortho/H):approxT/projected * W/w;
      const lod=footprint<.23?0:footprint<.55?1:footprint<1.08?2:footprint<2.3?3:4;
      const normals=mips[lod],nX=normals.normalX,nZ=normals.normalZ,bX=normals.secondaryX,bZ=normals.secondaryZ;
      const n=256>>lod,mask=n-1,shiftFactor=1/(1<<lod);
      const rough2=(rough+.049*clamp((footprint-.05)/.95,0,1))**2;
      for(let ib=0;ib<w;ib+=8){
        const count=Math.min(8,w-ib),mid=ib+count*.5;
        const rx=dx0+(ortho?0:mid*dsx),ry=dy0+(ortho?0:mid*dsy),rz=dz0+(ortho?0:mid*dsz);
        const ex=ox+(ortho?mid*xStepO:0),ey=oy+(ortho?mid*yStepO:0),ez=oz+(ortho?mid*zStepO:0);
        const il=1/Math.sqrt(rx*rx+ry*ry+rz*rz),vx=-rx*il,vy=-ry*il,vz=-rz*il;
        const toSurface=Math.abs(ry)<1e-8?1e7:-ey/ry;
        if(!submerged&&toSurface<=0){const rgb=sky.color[cubePixel(sky,rx,ry,rz)];out.fill(rgb,jbase+ib,jbase+ib+count);continue;}
        if(submerged&&ry<.00015){
          paintBottom(out,jbase+ib,count,bath,optical,waves,ex,ey,ez,rx,ry,rz,il,dsx,dsz,ortho?xStepO:0,ortho?zStepO:0,c,t,wh,preset);
          continue;
        }
        const planeT=Math.min(toSurface,17000);
        const range=planeT/il;
        if(range>6200){
          out.fill(horizonPixel,jbase+ib,jbase+ib+count);continue;
        }
        const px=ex+rx*planeT,pz=ez+rz*planeT,stepX=ortho?xStepO:dsx*planeT,stepZ=ortho?zStepO:dsz*planeT;
        let qx=px-stepX*count*.5,qz=pz-stepZ*count*.5;
        let depth=sampleDepth(bath,px,pz);
        const tex=chartIndex(bath,px,pz),weed=bath.weeds[tex]/255;
        const shore=bath.shores[bath.nearest[tex]];
        const shoreRange=shore?Math.hypot(shore.x-px,shore.z-pz):Infinity;
        const lightInv=1/Math.hypot(AX+vx,AY+vy,AZ+vz),hx=(AX+vx)*lightInv,hy=(AY+vy)*lightInv,hz=(AZ+vz)*lightInv;
        const viewSun=1-Math.max(0,vx*hx+vy*hy+vz*hz),sF=.021+.979*viewSun**5;
        const specFac=sF*.214*direct/(.26+Math.abs(vy));
        const dotDv=ortho?0:-(vx*dsx+vy*dsy+vz*dsz);
        const dvx=ortho?0:-il*(dsx+vx*dotDv),dvy=ortho?0:-il*(dsy+vy*dotDv),dvz=ortho?0:-il*(dsz+vz*dotDv);
        const dhDot=hx*dvx+hy*dvy+hz*dvz,dhx=(dvx-hx*dhDot)*lightInv,dhy=(dvy-hy*dhDot)*lightInv,dhz=(dvz-hz*dhDot)*lightInv;
        const sec=1/Math.sqrt(.438+.562*vy*vy);
        const dl=depth<22?sampleDepth(bath,px-stepX*count*.5,pz-stepZ*count*.5):depth;
        const dr=depth<22?sampleDepth(bath,px+stepX*count*.5,pz+stepZ*count*.5):depth;
        const dd=(dr-dl)/count;
        const shallow=1/(1+depth*.095),bodyR=(.004+.012*shallow)*waterR,bodyG=(.097+.104*shallow)*waterG,bodyB=(.154+.064*shallow)*waterB;
        const bedR=(.55-.33*weed)*waterR,bedG=(.52-.22*weed)*waterG,bedB=(.35-.16*weed)*waterB;
        // Interpolate the two resolved gravity-wave slopes across this eight-pixel footprint.
        const qA=sw.k*(qx*sw.e-qz*sw.n)-t*sw.omega+sw.phase,qB=sw.k2*(qx*sw.e2-qz*sw.n2)-t*sw.omega2+sw.phase*.5;
        const dqA=sw.k*(stepX*sw.e-stepZ*sw.n)*count,dqB=sw.k2*(stepX*sw.e2-stepZ*sw.n2)*count;
        // Respect the world-space footprint at grazing incidence. Sub-pixel gravity waves
        // merge into a rougher reflection instead of alternating bright rows as the camera moves.
        const airFootprint=submerged?0:footprint,freqA=airFootprint*sw.k,freqB=airFootprint*sw.k2;
        const ampA=.34*wh*sw.k/(1+.075*freqA*freqA),ampB=.14*wh*sw.k2/(1+.075*freqB*freqB);
        const slopeA0=ampA*Math.cos(qA),slopeB0=ampB*Math.cos(qB);
        const dA=(ampA*Math.cos(qA+dqA)-slopeA0)/count,dB=(ampB*Math.cos(qB+dqB)-slopeB0)/count;
        const detailFade=1-clamp((range-65)/300,0,1);
        const resolveBed=submerged||detailFade>0;
        const normalStrength=sAmp*(submerged?.012+.988*detailFade*detailFade:detailFade*detailFade);
        const atmosphere=1-Math.exp(-Math.pow(Math.max(0,range-170)*.00043,1.25));
        const outerHaze=clamp((range-2800)/3400,0,1);
        const haze=atmosphere*.85+(1-atmosphere*.85)*outerHaze*outerHaze*(3-2*outerHaze);
        const shadowNear=clamp((90.-shoreRange)/70,0,.3);
        const underwaterT=submerged?Math.exp(-range*murky):1;
        const shoreWash=(1-clamp(depth/foamWidth,0,1))*Math.min(1,wh/.12);
        const refrX=-vx*depth*.59,refrZ=-vz*depth*.59;
        const filteredPigment=.99,meanTable=clamp((depth*sec*8)|0,0,640)*3;
        const meanR=bodyR+(bedR*filteredPigment-bodyR)*optical[meanTable];
        const meanG=bodyG+(bedG*filteredPigment-bodyG)*optical[meanTable+1];
        const meanB=bodyB+(bedB*filteredPigment-bodyB)*optical[meanTable+2];
        const stride=resolveBed?1:2,lastSample=Math.ceil((count-1)/stride)*stride;
        let previousColor=0;
        for(let i=0;i<=lastSample;i+=stride,qx+=stepX*stride,qz+=stepZ*stride){
          let a=0,b=0,ax1=0,az1=0,offset=0;
          if(resolveBed){
            const sx=qx*wx+qz*wz,sz=-qx*wz+qz*wx;
            // Both capillary bands are sampled bilinearly at the projected footprint. This matters
            // especially around the refracted sky window, where a small slope becomes a large
            // angular displacement. Nearest-neighbour lookup would expose tile-sized stair steps.
            const x1=(sx*8.45-phase1)*shiftFactor+65536,z1=(sz*8.45+phase3*.15)*shiftFactor+65536;
            const ux=Math.floor(x1),uz=Math.floor(z1),fx=x1-ux,fz=z1-uz,ix=ux&mask,iz=uz&mask,ux1=(ux+1)&mask,uz1=(uz+1)&mask;
            const uv1=iz*n+ix,k10=iz*n+ux1,k01=uz1*n+ix,k11=uz1*n+ux1;
            const w00=(1-fx)*(1-fz),w10=fx*(1-fz),w01=(1-fx)*fz,w11=fx*fz;
            ax1=nX[uv1]*w00+nX[k10]*w10+nX[k01]*w01+nX[k11]*w11;
            az1=nZ[uv1]*w00+nZ[k10]*w10+nZ[k01]*w01+nZ[k11]*w11;
            offset=az1*4;const x2=(sx*22.67-phase2+offset)*shiftFactor+65536,z2=(sz*21.2+phase3-offset)*shiftFactor+65536;
            const qx2=Math.floor(x2),qz2=Math.floor(z2),xx=qx2&mask,zz=qz2&mask,xx1=(qx2+1)&mask,zz1=(qz2+1)&mask;
            const f2=x2-qx2,g2=z2-qz2,uu=zz*n+xx,uv=zz*n+xx1,vu=zz1*n+xx,vv=zz1*n+xx1;
            const v00=(1-f2)*(1-g2),v10=f2*(1-g2),v01=(1-f2)*g2,v11=f2*g2;
            const ax2=bX[uu]*v00+bX[uv]*v10+bX[vu]*v01+bX[vv]*v11;
            const az2=bZ[uu]*v00+bZ[uv]*v10+bZ[vu]*v01+bZ[vv]*v11;
            a=ax1*.59+ax2*.36;b=az1*.59+az2*.36;
          }
          const swellA=slopeA0+i*dA,swellB=slopeB0+i*dB;
          const slopeA=(a*wx-b*wz)*normalStrength+swellA*sw.e+swellB*sw.e2;
          const slopeB=(a*wz+b*wx)*normalStrength-swellA*sw.n-swellB*sw.n2;
          const nn=1/(1+slopeA*slopeA+slopeB*slopeB),inv=.5+.5*nn;
          const delta=i+.5-count*.5,vrx=vx+delta*dvx,vry=vy+delta*dvy,vrz=vz+delta*dvz;
          const vDot=vry-vrx*slopeA-vrz*slopeB,ndv=clamp(Math.abs(vDot)*inv,.004,1.);
          const twice=2*vDot*nn;
          const refx=-vrx-twice*slopeA,refy=-vry+twice,refz=-vrz-twice*slopeB;
          let red,green,blue;
          if(submerged){
            const cosI=ndv,snell=1-1.333*1.333*(1-cosI*cosI);
            const reflectDistance=Math.min(120,depth/Math.max(.20,-refy));
            const bedUV=lookupCoord((qx+refx*reflectDistance)*11,(qz+refz*reflectDistance)*11);
            const reflectedPattern=.77+.54*sand[bedUV]+.36*caustic[lookupCoord(qx*4+refx*reflectDistance*5+phase3,qz*4+refz*reflectDistance*5)];
            const reflectFade=1/(1+reflectDistance*(.049-.020*c));
            const rim=1/(1+((ndv-.66)*17)**2);
            red=(.008+.070*reflectFade*reflectedPattern+.032*rim)*waterR;
            green=(.113+.16*reflectFade*reflectedPattern+.12*rim)*waterG;
            blue=(.157+.10*reflectFade*reflectedPattern+.14*rim)*waterB;
            if(snell>0){
              const offset=1.333*cosI-Math.sqrt(snell);
              const airx=-vrx*1.333+offset*slopeA*inv,airy=-vry*1.333-offset*inv,airz=-vrz*1.333+offset*slopeB*inv;
              const ci=cubePixel(sky,airx,airy,airz),hazeAir=clamp(airy*2.7,0,1);
              red+=(.88*skyR[ci]-red)*hazeAir;green+=(.88*skyG[ci]-green)*hazeAir;blue+=(.88*skyB[ci]-blue)*hazeAir;
            }
            red=mediumR+(red-mediumR)*underwaterT*underwaterT;green=mediumG+(green-mediumG)*underwaterT;blue=mediumB+(blue-mediumB)*(.08+.92*underwaterT);
          }else{
            const ci=cubePixel(sky,refx,Math.abs(refy),refz);
            // The coastal pass projects the actual reflected island silhouette over this sky.
            const sr=skyR[ci],sg=skyG[ci],sb=skyB[ci];
            // The same dielectric surface and resolved gravity waves extend to the horizon.
            // Fade the detailed seabed into its filtered radiance before dropping texture lookups.
            let volumeR=meanR,volumeG=meanG,volumeB=meanB;
            const localDepth=dl+dd*(i+.5);
            if(resolveBed){
              const table=clamp((localDepth*sec*8)|0,0,640)*3;
              const bedUV=lookupCoord((qx+refrX)*6+ax1*3,(qz+refrZ)*6+az1*3);
              const focus=caustic[lookupCoord((qx+refrX)*14.6+phase3+offset,(qz+refrZ)*14-phase3)];
              const pigment=.69+.59*sand[bedUV]+focus*focus*(.85+.40*wh)*shallow*direct;
              volumeR+=detailFade*(bodyR+(bedR*pigment-bodyR)*optical[table]-meanR);
              volumeG+=detailFade*(bodyG+(bedG*pigment-bodyG)*optical[table+1]-meanG);
              volumeB+=detailFade*(bodyB+(bedB*pigment-bodyB)*optical[table+2]-meanB);
            }
            const f0=1-ndv,fr=clamp(.025+.973*f0*f0*f0*f0*f0+.018*detailFade,0,1);
            const gain=1-shadowNear*.32, glint=specular(slopeA,slopeB,inv,hx+delta*dhx,hy+delta*dhy,hz+delta*dhz,rough2,specFac)*Math.max(0,AY-AX*slopeA-AZ*slopeB)*gain;
            red=volumeR*(1-fr)*gain+fr*sr+glint*sunR;
            green=volumeG*(1-fr)*gain+fr*sg+glint*sunG;
            blue=volumeB*(1-fr)*gain+fr*sb+glint*sunB;
            const foam=(1-clamp(localDepth/foamWidth,0,1))*Math.min(1,wh/.12)*(.38+.28*b);
            red+=(.77-red)*foam;green+=(.86-green)*foam;blue+=(.85-blue)*foam;
            red+=(hazeR-red)*haze;green+=(hazeG-green)*haze;blue+=(hazeB-blue)*haze;
          }
          const color=packed(red,green,blue);
          if(i<count)out[jbase+ib+i]=color;
          if(stride===2&&i>0)out[jbase+ib+i-1]=blendSky(previousColor,color,128)|0xff000000;
          previousColor=color;
        }
      }
    }
    waterCtx.putImageData(img,0,0);ctx.drawImage(waterCanvas,0,top,W,H-top);if(submerged)drawSubsurfaceLight(ctx,W,H,frame,state,c);
    waterKey=key;lastTime=t;
    const done=performance.now(),elapsed=done-now;lastWall=now;
    if(elapsed>40&&resolution>.29){slowFrames++;quickFrames=0;if(slowFrames>2){resolution=Math.max(.29,resolution*(elapsed>65?.76:.85));slowFrames=0;}}
    else if(elapsed<23&&resolution<.84){quickFrames++;slowFrames=0;if(quickFrames>25){resolution=Math.min(.84,resolution*1.08);quickFrames=0;}}
  }
  return {draw,surfaceY,dispose(){disposed=true;skies.clear();framePixels=img=null;skyCanvas.width=waterCanvas.width=volumeCanvas.width=1;},get skyReady(){return skyReady;},get skyVersion(){return atmosphereVersion;}};
}

// Find the first ray/bed crossing, including a rising reef in front of a deeper chart cell.
function bedHit(bath,x,y,z,rx,ry,rz) {
  if(ry>=-.0004)return 180;
  let old=0;
  for(let l=3;l<180;l=l*1.20+2.7){
    const gap=y+ry*l+sampleDepth(bath,x+rx*l,z+rz*l);
    if(gap<0){
      let lo=old,hi=l;
      for(let k=0;k<4;k++){
        const mid=(lo+hi)*.5,margin=y+ry*mid+sampleDepth(bath,x+rx*mid,z+rz*mid);
        if(margin<0)hi=mid;else lo=mid;
      }return (lo+hi)*.5;
    }old=l;
  }return 180;
}
function paintBottom(out,offset,count,bath,optical,waves,ex,ey,ez,rx,ry,rz,il,dsx,dsz,osx,osz,c,t,wh,preset) {
  const [mr,mg,mb]=preset.medium,[br,bg,bb]=preset.body;
  const rx0=rx-dsx*count*.5,rz0=rz-dsz*count*.5;
  const a=bedHit(bath,ex,ey,ez,rx0,ry,rz0),b=bedHit(bath,ex,ey,ez,rx0+dsx*count,ry,rz0+dsz*count);
  for(let i=0;i<count;i++){
    const T=a+(b-a)*(i+.5)/count,dist=T/il;
    const x=ex+osx*(i-count*.5)+(rx0+dsx*i)*T,z=ez+osz*(i-count*.5)+(rz0+dsz*i)*T;
    const dep=Math.max(0,-(ey+ry*T)),k=chartIndex(bath,x,z),weed=bath.weeds[k]/255;
    const m=lookupCoord(x*12.7+t*1.32,z*12.4-t*1.18),s=waves.sand[lookupCoord(x*9.4,z*9.4)];
    const ca=waves.caustic[m],illum=(.55+.68*s+ca*ca*(.72+.60*wh)*preset.direct)*(1/(1+.018*dep));
    const rr=1/(1+(.055-.021*c)*dist),rg=1/(1+(.037-.018*c)*dist),rb=1/(1+(.031-.016*c)*dist);
    const fog=clamp((168-dist)/58,0,1);
    out[offset+i]=packed(mr+((.43-.23*weed)*illum*br-mr)*rr*rr*fog,
      mg+((.58-.24*weed)*illum*bg-mg)*rg*rg*fog,mb+((.45-.17*weed)*illum*bb-mb)*rb*rb*fog);
  }
}
