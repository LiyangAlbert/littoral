// One small luminance image serves all labels and the scene selectors. The
// WebGL frame is copied asynchronously while its drawing buffer is current.
import {getSkyPreset} from './sky-presets.js';

const cache=new WeakMap();
const linear=Array.from({length:256},(_,b)=>{const s=b/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;});
const luma=(r,g,b)=>.2126*linear[r]+.7152*linear[g]+.0722*linear[b];
const hexLight=hex=>luma(parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16));
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const tones={dark:'#091812',light:'#ffffff'};
const darkLum=hexLight(tones.dark);

function createSampler(source){
  let small,ctx,pixels,nx=0,ny=0,sig='',revision=0,last=-Infinity,pending=null,frame;
  let headerRevision=-1,lastHeader=-Infinity,rows,generation=0,bitmapSupported=true;
  const prior=new Map();
  function project(x,y){
    if(!pixels){
      if(frame.paper)return .90;
      const sky=getSkyPreset(frame.sky);
      if(frame.submerged)return .075;
      if(frame.horizon!=null&&y<frame.horizon)return hexLight(sky.fogColor);
      return hexLight(frame.view==='top'?sky.chartDeep:sky.seaColor);
    }
    const u=clamp(x/frame.width*nx-.5,0,nx-1),v=clamp(y/frame.height*ny-.5,0,ny-1);
    const i=Math.floor(u),j=Math.floor(v),r=Math.min(i+1,nx-1),b=Math.min(j+1,ny-1),du=u-i,dv=v-j;
    return (pixels[j*nx+i]*(1-du)+pixels[j*nx+r]*du)*(1-dv)+(pixels[b*nx+i]*(1-du)+pixels[b*nx+r]*du)*dv;
  }
  function evaluate(rect,key){
    const samples=[];
    for(const v of [.20,.50,.80])for(const u of [.12,.32,.50,.68,.88])samples.push(project(rect.x+u*rect.w,rect.y+v*rect.h));
    samples.sort((a,b)=>a-b);
    const dark=(samples[3]+.05)/(darkLum+.05),light=1.05/(samples[11]+.05);
    const old=prior.get(key);
    // A small dead band keeps fine ripples from alternating the text color.
    const useDark=old==='dark'?dark*1.10>=light:old==='light'?dark>light*1.10:dark>=light;
    return {tone:useDark?'dark':'light',score:useDark?dark:light};
  }
  function remember(key,result){
    if(!prior.has(key)&&prior.size>=384)prior.delete(prior.keys().next().value);
    prior.set(key,result.tone);return tones[result.tone];
  }
  function copy(image,cw,ch,token){
    if(token!==generation)return;
    small??=typeof OffscreenCanvas==='function'?new OffscreenCanvas(cw,ch):document.createElement('canvas');
    if(small.width!==cw||small.height!==ch){small.width=cw;small.height=ch;}
    ctx??=small.getContext('2d',{alpha:false,willReadFrequently:true});
    if(!ctx)return;
    ctx.drawImage(image,0,0,cw,ch);
    const rgba=ctx.getImageData(0,0,cw,ch).data,out=new Float32Array(cw*ch);
    for(let i=0,j=0;i<out.length;i++,j+=4)out[i]=luma(rgba[j],rgba[j+1],rgba[j+2]);
    pixels=out;nx=cw;ny=ch;revision++;
  }
  function header(now){
    if(!source.closest||now-lastHeader<170&&headerRevision===revision)return;
    const workspace=source.closest('.workspace'),layer=source.closest('.render-layer');
    if(!workspace||layer?.hidden||source.style?.display==='none')return;
    rows??=[...workspace.querySelectorAll('.scene-map-control,.scene-task-control')];
    if(!rows.length)rows=[...workspace.querySelectorAll('.location-label,.location-name,.mission-select')];
    const origin=source.getBoundingClientRect();if(origin.width<3)return;
    for(const [i,row] of rows.entries()){
      const text=row.querySelector('#map-title,.ps-select')||row,rect=text.getBoundingClientRect();
      if(rect.width<3||rect.height<3)continue;
      const key='ui/'+i,result=evaluate({x:rect.left-origin.left,y:rect.top-origin.top,w:rect.width,h:rect.height},key);
      remember(key,result);
      if(row.dataset.sceneInk!==result.tone)row.dataset.sceneInk=result.tone;
      const mixed=String(result.score<3.6);
      if(row.dataset.sceneMixed!==mixed)row.dataset.sceneMixed=mixed;
    }
    headerRevision=revision;lastHeader=now;
  }
  return {evaluate,remember,update(options){
    frame=options;
    const now=performance.now(),state=[frame.width,frame.height,frame.view,frame.sky,frame.map,!!frame.submerged,frame.field].join('/');
    if(state!==sig){sig=state;generation++;pixels=null;last=-Infinity;prior.clear();revision++;}
    const token=generation,asynchronous=frame.gpu&&bitmapSupported&&typeof createImageBitmap==='function';
    if(now-last>=(frame.gpu&&!asynchronous?600:255)&&!pending){
      last=now;
      const cw=clamp(Math.round(frame.width/9),40,128),ch=clamp(Math.round(cw*frame.height/frame.width),25,104);
      if(asynchronous){
        pending=token;
        try{createImageBitmap(source,{resizeWidth:cw,resizeHeight:ch,resizeQuality:'low'}).then(image=>{
          try{copy(image,cw,ch,token);}finally{image.close?.();}
        }).catch(()=>{bitmapSupported=false;last=-Infinity;}).finally(()=>{if(pending===token)pending=null;});}
        catch{pending=null;bitmapSupported=false;last=-Infinity;}
      }else{
        try{copy(source,cw,ch,token);}catch{/* First drawable frame or unsupported native canvas. */}
      }
    }
    header(now);
  }};
}
export function sampleSceneContrast(source,options){
  let sampler=cache.get(source);if(!sampler){sampler=createSampler(source);cache.set(source,sampler);}
  sampler.update(options);return sampler;
}
