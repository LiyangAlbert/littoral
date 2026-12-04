// Software optics sampled on the atlas of the actual hull mirrored across its waterline.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),tau=2*Math.PI,rad=tau/360;
const phase=Float32Array.from({length:4096},(_,i)=>Math.sin(i*tau/4096));
const sin=x=>phase[Math.floor(x*(4096/tau))&4095],cos=x=>sin(x+Math.PI/2);
function canvas(w,h){
 const cv=typeof OffscreenCanvas==='function'?new OffscreenCanvas(w,h):document.createElement('canvas');
 cv.width=w;cv.height=h;return cv;
}

export function createHullReflections(){
 const entries=new Map();
 function source(img,frame,lod){
  let result=entries.get(frame);
  if(result?.img===img&&result.lod===lod){entries.delete(frame);entries.set(frame,result);return result;}
  const [sx,sy,srcW,srcH]=frame,w=Math.max(2,Math.round(srcW*lod)),h=Math.max(2,Math.round(srcH*lod));
  const cv=canvas(w,h),ctx=cv.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(img,sx,sy,srcW,srcH,0,0,w,h);
  const data=ctx.getImageData(0,0,w,h).data,top=new Int16Array(w).fill(h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const k=(y*w+x)*4,a=data[k+3]/255;
   if(a>.12&&y<top[x])top[x]=y;
   data[k]*=a;data[k+1]*=a;data[k+2]*=a;
  }
  const pad=clamp(Math.ceil(h*.065),2,9),out=canvas(w+2*pad,h+2*pad),paint=out.getContext('2d');
  result={img,lod,w,h,data,top,out,paint,pad,pixels:paint.createImageData(out.width,out.height)};
  if(entries.size>=24)entries.delete(entries.keys().next().value);
  entries.set(frame,result);return result;
 }

 function draw(ctx,img,frame,b,ppm,camera,v,t,wave,elevation){
  const [sx,sy,srcW,srcH,originX,originY]=frame,env=camera.seaState||{},eye=camera.eye||camera;
  const grazing=clamp(Math.sin(Math.max(0,elevation)*rad),.01,1),f0=.025+.91*(1-grazing)**5;
  if(f0<.035)return;
  ctx.save();ctx.imageSmoothingEnabled=true;
  ctx.transform(b.xx/ppm,b.xy/ppm,b.yx/ppm,b.yy/ppm,b.x,b.y);
  const screenScale=Math.max(Math.hypot(b.xx,b.xy),Math.hypot(b.yx,b.yy))/ppm;
  if(wave<.003||screenScale*Math.max(srcW,srcH)<28){
   ctx.globalAlpha*=f0;ctx.drawImage(img,sx,sy,srcW,srcH,-originX,-originY,srcW,srcH);ctx.restore();return;
  }
  const lod=screenScale>.76?1:screenScale>.38?.5:.25;
  const {w,h,out,paint,pad,pixels,top,data}=source(img,frame,lod),output=pixels.data,at=camera.worldAtWater;
  const ox=originX*lod,oy=originY*lod;ppm*=lod;
  ctx.scale(1/lod,1/lod);
  const flow=(env.currentDir||0)*rad,speed=env.currentSpeed||0;
  const points=at?[at(b.x,b.y),at(b.x+2*b.xx/ppm,b.y+2*b.xy/ppm),at(b.x+2*b.yx/ppm,b.y+2*b.yy/ppm)]:null;
  let ex=v.x,ny=v.y,eX=1/ppm,nX=0,eY=0,nY=1/ppm;
  if(points&&points.every(Boolean)){
   ex=points[0].x;ny=points[0].y;
   eX=(points[1].x-ex)/2;nX=(points[1].y-ny)/2;eY=(points[2].x-ex)/2;nY=(points[2].y-ny)/2;
  }
  const angle=(env.waveDir??env.windDir??115)*rad,ca=Math.cos(angle),sa=Math.sin(angle);
  const cross=(env.windDir??115)*rad+.56,cx=Math.sin(cross),cy=Math.cos(cross);
  const period=clamp(env.wavePeriod||4.095,2,20),k=(tau/period)**2/9.81;
  const rough=clamp(Math.sqrt(wave/.24),0,2),size=out.width;
  const foreshorten=clamp(Math.abs(eye.z)/Math.max(.1,Math.hypot(eye.x-v.x,eye.y-v.y)),.09,1);
  const x0=ex-t*speed*sin(flow)-(pad+ox)*eX-(pad+oy)*eY,y0=ny-t*speed*cos(flow)-(pad+ox)*nX-(pad+oy)*nY;
  const dx1=k*(eX*sa+nX*ca),dx2=1.93*(eX*cx+nX*cy),dx3=4.31*(eX*sa+nX*ca);
  for(let j=0;j<out.height;j++){
   const yy=j-pad,e=x0+j*eY,n=y0+j*nY;
   let p1=k*(e*sa+n*ca)-t*tau/period,p2=1.93*(e*cx+n*cy)-t*3.1,p3=4.31*(e*sa+n*ca)-t*4.6;
   for(let i=0;i<size;i++,p1+=dx1,p2+=dx2,p3+=dx3){
    const xx=i-pad,near=top[clamp(xx,0,w-1)],height=(.22+clamp(yy-near,0,h)/ppm)*foreshorten;
    const ripple=.57*sin(p2+1.12*sin(p1))+.23*sin(p3+.8*cos(p2))+.20*sin(p1);
    const bend=clamp(height*rough*ppm*.34,0,h*.22);
    const u=xx+bend*(.69*cos(p2+.6)+.31*sin(p1-p3)),y=yy+bend*ripple;
    const ix=Math.floor(u),iy=Math.floor(y),dst=(j*size+i)*4;
    if(ix<0||iy<0||ix>=w-1||iy>=h-1){output[dst+3]=0;continue;}
    const fx=u-ix,fy=y-iy,wx=1-fx,wy=1-fy;
    const a=(iy*w+ix)*4,c=a+w*4,wa=wx*wy,wb=fx*wy,wc=wx*fy,wd=fx*fy;
    const coverage=data[a+3]*wa+data[a+7]*wb+data[c+3]*wc+data[c+7]*wd;
    if(coverage<1){output[dst+3]=0;continue;}
    const gain=255/coverage;
    for(let ch=0;ch<3;ch++)output[dst+ch]=(data[a+ch]*wa+data[a+4+ch]*wb+data[c+ch]*wc+data[c+4+ch]*wd)*gain;
    const facing=clamp(grazing+.20*rough*ripple,.015,1);
    output[dst+3]=coverage*(.024+.92*(1-facing)**5);
   }
  }
  paint.putImageData(pixels,0,0);ctx.drawImage(out,-ox-pad,-oy-pad);ctx.restore();
 }
 return {draw,dispose:()=>entries.clear()};
}
