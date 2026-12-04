// World-registered optical textures for the survey table.  Each face uses the same
// physical water-depth samples as the simulator.  The colored strata continue
// around all four walls at the surveyed bottom elevation.
import {waterDepth} from './engine.mjs';
import {getSkyPreset} from './sky-presets.js';

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const mix=(a,b,t)=>a+(b-a)*t;
const sourceSize=256,mask=sourceSize-1;
const styles={
  clear:{deep:[16,126,176],shoal:[93,202,198],light:[231,248,246],side:[40,155,190],sand:[224,209,174],paper:['#fafaf6','#e8ebe7'],accent:'#467e78'},
  cloud:{deep:[46,126,161],shoal:[116,194,184],light:[234,242,242],side:[67,153,177],sand:[220,210,178],paper:['#f8faf8','#e7ecea'],accent:'#4e777c'},
  sunset:{deep:[62,106,151],shoal:[132,177,180],light:[255,213,166],side:[82,135,162],sand:[231,201,156],paper:['#fdf9ef','#ebe6dd'],accent:'#846b57'},
  overcast:{deep:[59,112,142],shoal:[134,179,175],light:[218,231,233],side:[81,142,158],sand:[205,202,177],paper:['#f4f6f4','#e2e6e5'],accent:'#607371'}
};
export function boardStyle(sky){return styles[sky]||styles.clear;}
export function surfaceCanvas(w,h){
  let c;if(typeof document!=='undefined')c=document.createElement('canvas');
  else if(typeof OffscreenCanvas!=='undefined')c=new OffscreenCanvas(w,h);
  if(!c)return null;c.width=w;c.height=h;return c;
}
function tint(a,k){return 'rgb('+a.map(s=>Math.round(clamp(s*k,0,255))).join(',')+')';}
export {tint};
const texture=new Uint8Array(sourceSize*sourceSize*4);
let preparation=null,version=0;
function syntheticTexture(){
  // This small tile also permits fully synchronous first paint while the
  // multiscale wave normals and moving-light tile decode.
  for(let j=0;j<sourceSize;j++)for(let i=0;i<sourceSize;i++){
    const k=4*(i+j*sourceSize),x=i*Math.PI/128,y=j*Math.PI/128;
    const n=Math.sin(9*x+4*y+1.5*Math.cos(4*x-y))*.35+Math.sin(15*x+9*y+1.8*Math.sin(3*y))*.2+Math.sin(22*x+7*y+Math.cos(9*y))*.17;
    const m=Math.cos(11*y+3*x+Math.cos(2*x+3*y))*.42+Math.cos(29*y+8*x+1.4*Math.sin(7*x))*.25;
    texture[k]=128+109*n;texture[k+1]=128+104*m;
    texture[k+2]=clamp(232-Math.abs(Math.sin(4*x+1.6*Math.cos(3*y)))*380,0,230);
    texture[k+3]=118+16*Math.sin(25*x+3.7*Math.sin(y))+11*Math.cos(10*x-4*y);
  }
}
async function readImage(file){
  const url=new URL('./assets/ocean/'+file,import.meta.url).href;
  let image,bitmap=false;
  try{
    if(typeof Image!=='undefined'){
      image=await new Promise((resolve,reject)=>{
        const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=url;
      });
    }else if(typeof createImageBitmap==='function'&&typeof fetch==='function'&&typeof OffscreenCanvas==='function'){
      const response=await fetch(url);
      if(!response.ok)return null;
      image=await createImageBitmap(await response.blob());bitmap=true;
    }else return null;
    const canvas=surfaceCanvas(sourceSize,sourceSize),ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0,image.width,image.height,0,0,sourceSize,sourceSize);
    return ctx.getImageData(0,0,sourceSize,sourceSize).data;
  }catch{return null;}
  finally{if(bitmap)image.close();}
}
export function prepareBoardMaterial(){
  if(preparation)return preparation;
  syntheticTexture();
  preparation=Promise.all([readImage('wave-spectra.png'),readImage('caustic.webp'),readImage('sand-albedo.webp')]).then(([waves,caustic,sand])=>{
    if(!waves||!caustic||!sand)return;
    for(let k=0;k<texture.length;k+=4){
      texture[k]=waves[k];texture[k+1]=waves[k+1];texture[k+2]=caustic[k];texture[k+3]=sand[k];
    }
    version++;
  });
  return preparation;
}
export const materialVersion=()=>version;
function idx(x,y){return 4*((((y|0)&mask)<<8)+((x|0)&mask));}
function hash(i,j){let x=Math.imul(i,374761393)+Math.imul(j,668265263);x=Math.imul(x^(x>>>13),1274126177);return ((x^(x>>>16))>>>0)/4294967295;}
function noise(x,y){
  const i=Math.floor(x),j=Math.floor(y);let u=x-i,v=y-j;u=u*u*(3-2*u);v=v*v*(3-2*v);
  return mix(mix(hash(i,j),hash(i+1,j),u),mix(hash(i,j+1),hash(i+1,j+1),u),v);
}
export function makeBathymetry(map,span){
  const n=152,step=span/(n-1),d=new Float32Array(n*n),light=new Float32Array(n*n),bed=new Float32Array(n*n),slopeX=new Float32Array(n*n),slopeY=new Float32Array(n*n);let max=0,min=Infinity;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=i*step-span/2,y=j*step-span/2,k=i+j*n;
    d[k]=waterDepth(map,x,y);
    const cloud=.56*noise(x*.018,y*.018)+.29*noise(x*.037+4,y*.037-3)+.15*noise(x*.094,y*.094);
    bed[k]=cloud;max=Math.max(max,d[k]);min=Math.min(min,d[k]);
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const dx=(d[j*n+Math.min(n-1,i+1)]-d[j*n+Math.max(0,i-1)])/(step*2);
    const dy=(d[Math.min(n-1,j+1)*n+i]-d[Math.max(0,j-1)*n+i])/(step*2);
    slopeX[j*n+i]=dx;slopeY[j*n+i]=dy;
    light[j*n+i]=clamp(.80+.48*dx-.64*dy+.085*(bed[j*n+i]-.5),.55,1.08);
  }
  function at(field,x,y){
    const i=clamp((x+span/2)/step,0,n-1.002),j=clamp((y+span/2)/step,0,n-1.002),k=(i|0)+(j|0)*n;
    return mix(mix(field[k],field[k+1],i%1),mix(field[k+n],field[k+n+1],i%1),j%1);
  }
  return {span,max,min,base:Math.ceil((max+6)/5)*5,d,light,bed,slopeX,slopeY,at};
}
// Box-filtered packed optical data, with a continuous phase over adjoining bathymetric faces.
function texel(x,y,ch){
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  const a=idx(i,j)+ch,b=idx(i+1,j)+ch,c=idx(i,j+1)+ch,d=idx(i+1,j+1)+ch;
  return mix(mix(texture[a],texture[b],u),mix(texture[c],texture[d],u),v)/255;
}
function smooth(a,b,value){
  const t=clamp((value-a)/(b-a),0,1);return t*t*(3-2*t);
}
// The table renderer alpha-composites over the projected, illuminated bathymetric mesh.
// Transmission is preintegrated through the optical path, independent of the table's depth scale.
function transmissionTable(clarity){
  const t=new Float32Array(2049),extinction=.020+.055*(1-clarity)**1.12;
  for(let k=0;k<t.length;k++)t[k]=Math.exp(-k*extinction/12);
  return t;
}
const transAt=(t,d)=>t[clamp(Math.round(d*12),0,2048)];
const scaled=(extent,factor)=>Math.max(40,Math.round(extent*clamp(Number.isFinite(factor)?factor:1,.05,1)));
const surfaceFields=new WeakMap();
function surfaceField(bath,n){
  const previous=surfaceFields.get(bath.d);
  if(previous?.n===n&&previous.version===version)return previous;
  const span=bath.span,depths=new Uint16Array(n*n),field=new Uint8Array(n*n*4);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=((i+.5)/n-.5)*span,y=((j+.5)/n-.5)*span,k=i+j*n;
    const d=bath.at(bath.d,x,y),local=bath.at(bath.bed,x,y),shelf=Math.exp(-d*.078);
    const cloud=clamp(.46+.36*Math.sin(.009*x+.013*y+local*1.7)+.38*(local-.5),0,1);
    const shallow=clamp(.05+.42*shelf+.28*(1-smooth(bath.min,bath.max,d))+.08*cloud,0,1);
    // Elongated gravity-capillary facets resolve at survey scale. Only facets in
    // the sun's reflection corridor contribute to the much narrower silver lobe.
    const along=.89*x+.46*y,across=-.46*x+.89*y;
    const a=texel(.39*along+local*10,1.47*across+.12*along,0)-.5;
    const b=texel(.64*along-.21*across+local*18,1.16*across+.19*along,1)-.5;
    const swell=.19*Math.sin(across*.29+.74*Math.sin(along*.073+across*.044))+.095*Math.sin(across*.48+along*.079);
    const lane=Math.exp(-((((x*.86-y*.42)/span-.10)*4.0)**2)),crest=smooth(.24,.54,.83*a-.47*b+swell);
    depths[k]=clamp(Math.round(d*1.18*12),0,2048);
    field[4*k]=Math.round(cloud*255);field[4*k+1]=Math.round(shallow*255);
    field[4*k+2]=clamp(Math.round(128+127*(.68*a-.57*b+swell)),0,255);
    field[4*k+3]=Math.round(255*(.075+.925*lane)*crest*crest);
  }
  const result={n,version,depths,field};surfaceFields.set(bath.d,result);return result;
}
export function makeTopTexture(bath,sky,clarity,hydro,sizeFactor=1){
  prepareBoardMaterial();
  const n=scaled(640,sizeFactor),c=surfaceCanvas(n,n),ctx=c.getContext('2d'),im=ctx.createImageData(n,n),out=im.data;
  const {depths,field}=surfaceField(bath,n),style=boardStyle(sky),tr=transmissionTable(clarity);
  const amplitude=hydro==='flat'?0:hydro==='swell'?1:.58,sun=getSkyPreset(sky).direct;
  const {light,deep,shoal}=style;
  for(let i=0;i<depths.length;i++){
    const k=i*4,cloud=field[k]/255,shallow=field[k+1]/255;
    const nz=(field[k+2]-128)*amplitude/127,spec=field[k+3]/255*.23*sun*amplitude;
    const reflection=clamp(.041+.018*cloud+.086*nz+.024*(1-clarity)+spec,.018,.30);
    const alpha=clamp(1-tr[depths[i]]*(1-reflection),.055,.95);
    const reflected=reflection/alpha,gloss=clamp(.35+.16*cloud+spec*3.+nz*.35,.14,.97);
    const radiance=.97+.055*cloud+.12*nz;
    for(let ch=0;ch<3;ch++){
      const body=mix(deep[ch],shoal[ch],shallow)*radiance;
      const skyColor=mix(shoal[ch],light[ch],gloss);
      out[k+ch]=mix(body,skyColor,reflected);
    }
    out[k+3]=Math.round(alpha*255);
  }
  ctx.putImageData(im,0,0);return c;
}
// Face orientation matches the four counterclockwise square perimeter edges.
export function sideWorld(index,t,r){
  if(index===0)return [-r+2*r*t,-r];
  if(index===1)return [r,-r+2*r*t];
  if(index===2)return [r-2*r*t,r];
  return [-r,r-2*r*t];
}
// Light reaching each sandy patch depends on local relief and the water column above it.
// Positions are in metres, so the sampled bottom in a face matches the horizontal seabed.
function floorProperties(out,k,x,y,z,facies,relief,gx,gy){
  const along=.87*x-.49*y,across=.49*x+.87*y;
  // Spatial derivatives of the surveyed depth steer deposited ribbons around the
  // actual shelves. The changing contour phase breaks the repetition of the sand waves.
  const grade=clamp(gx*.68-gy*.73,-.65,.65);
  const flow=across+.20*z+grade*13+2.8*Math.sin(along*.040+across*.012);
  const contour=.23*z+.023*across-.013*along+1.07*Math.sin(.015*along+.006*across)+.48*Math.sin(across*.033);
  const amber=.5+.5*Math.cos(contour),shell=smooth(.41,.95,amber);
  const grain=texel(1.69*along-.22*across,1.92*across+.13*along,3)-.59;
  const ripple=Math.cos(.77*flow+1.05*Math.sin(.078*along+.018*flow));
  const lee=smooth(.24,.95,ripple),broad=.5+.5*Math.cos(.19*flow+.055*along+.39*Math.sin(along*.024));
  // Sparse shell gravel lies along the steeper lee, in slender streaks rather than dark beds of noise.
  const gravel=clamp((.28+.41*broad+.28*facies)*smooth(.34,.92,1-amber)*(.36+.64*smooth(.025,.25,Math.abs(grade))),0,.59);
  const light=.92+.15*relief+.075*(shell-.5)+.33*grain+.077*(lee-.47)+.046*(broad-.5);
  const offset=z*.46+4.5*Math.sin(.033*along+.017*across);
  const ca=texel(1.82*along+offset,1.32*across+facies*9-z*.26,2);
  const cb=texel(-1.23*across+.20*along+z*.29,1.67*along+.61*across,2);
  const focus=Math.max(ca*ca,.72*cb*cb)*(.71+.29*shell);
  out[k]=Math.round(shell*255);out[k+1]=Math.round(gravel*255);
  out[k+2]=Math.round(light*160);out[k+3]=Math.round(focus*255);
}
const floorFields=new WeakMap();
function floorField(bath,n){
  const previous=floorFields.get(bath.d);if(previous?.n===n&&previous.version===version)return previous;
  const depths=new Uint16Array(n*n),field=new Uint8Array(n*n*4);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=(i/(n-1)-.5)*bath.span,y=(j/(n-1)-.5)*bath.span,k=i+j*n,d=bath.at(bath.d,x,y);
    floorProperties(field,k*4,x,y,d,bath.at(bath.bed,x,y),bath.at(bath.light,x,y),bath.at(bath.slopeX,x,y),bath.at(bath.slopeY,x,y));
    depths[k]=clamp(Math.round(d*12),0,2048);
  }
  const result={depths,field,n,version};floorFields.set(bath.d,result);return result;
}
const inward=[[0,1],[-1,0],[0,-1],[1,0]];
export function makeFaceTexture(bath,edge,sky,clarity,sizeFactor=1,hydro){
  prepareBoardMaterial();
  const w=scaled(576,sizeFactor),h=scaled(156,sizeFactor),c=surfaceCanvas(w,h),ctx=c.getContext('2d'),im=ctx.createImageData(w,h),out=im.data;
  const {base,span}=bath,style=boardStyle(sky),env=getSkyPreset(sky),tr=transmissionTable(clarity),bed=new Float32Array(3);
  const floor=floorImage(bath,sky,clarity,hydro,sizeFactor);
  const [nx,ny]=inward[edge],tangentX=ny,tangentY=-nx;
  const sunFacing=.5+.5*(nx*env.sunDirection[0]-ny*env.sunDirection[2]),illum=.96+.07*sunFacing;
  for(let i=0;i<w;i++){
    const [x,y]=sideWorld(edge,(i+.5)/w,span/2),depth=bath.at(bath.d,x,y),sed=bath.at(bath.bed,x,y);
    const along=x*tangentX+y*tangentY;
    for(let j=0;j<h;j++){
      const z=(j+.5)/h*base,k=(i+j*w)*4;
      if(z<=depth){
        // Intersect a downward refracted sightline with the interior shelf. The bottom
        // seen through the near wall sits several metres behind its exposed sediment cut.
        let distance=Math.max(0,(depth-z)*1.43);
        const hx=x+nx*distance+tangentX*distance*.12,hy=y+ny*distance+tangentY*distance*.12;
        const hitDepth=bath.at(bath.d,hx,hy);
        distance=Math.max(0,(hitDepth-z)*1.43);
        const bx=x+nx*distance+tangentX*distance*.12,by=y+ny*distance+tangentY*distance*.12;
        sampleFloor(floor,bx,by,bed);
        const pass=transAt(tr,distance*1.57),upper=Math.exp(-z*.095);
        const lightFoot=texel((along-z*.54)*.82+sed*19,(x*ny+y*nx)*.26+z*.34,2);
        const shafts=(hydro==='flat'?0:lightFoot*lightFoot)*upper*env.direct*.11;
        const skyReturn=(.11+.08*sunFacing)*upper;
        const bedLight=clamp(.32+pass*.59,0,.90);
        const t=clamp(.26+.48*(1-pass)+.075*(1-clarity),.28,.87);
        // Part of the bottom is drawn in this ray sample. The remaining transmittance
        // shows the actual geometry and passing instruments already rendered behind this face.
        const fraction=clamp((bedLight-(1-t)*.50)/t,0,.87);
        for(let ch=0;ch<3;ch++){
          const body=mix(style.deep[ch],style.side[ch],.45+.39*upper)*illum;
          const lit=mix(body,style.light[ch],skyReturn+shafts);
          out[k+ch]=mix(lit,bed[ch],fraction);
        }
        out[k+3]=Math.round(t*255);
      }else{
        const below=z-depth,grain=texel(along*1.52+z*.20,z*4.4+sed*21,3)-.59;
        const silt=smooth(1.4,7.5,below+.8*Math.sin(along*.035)+1.15*sed);
        const lenses=texel(along*.61+z*.30,z*4.1,2);
        const shell=.055*(1-smooth(.35,1.8,below))*lenses;
        const grade=illum*(.94+.07*(sed-.5)+grain*.19+shell);
        for(let ch=0;ch<3;ch++)out[k+ch]=mix(style.sand[ch],[161,160,141][ch],silt*.70)*grade;
        out[k+3]=255;
      }
    }
  }
  ctx.putImageData(im,0,0);return c;
}
// Reuse the baked seabed radiance for every interior ray. The cut face and visible
// geometry then share the exact same sand grains and caustic cells.
const floorCache=new WeakMap();
function floorImage(bath,sky,clarity=.76,hydro,sizeFactor=1){
  const key=[sky||'clear',clarity,hydro==='flat',sizeFactor,version].join('|');
  const existing=floorCache.get(bath.d);if(existing?.key===key)return existing;
  prepareBoardMaterial();
  const n=scaled(512,sizeFactor),c=surfaceCanvas(n,n),ctx=c.getContext('2d'),im=ctx.createImageData(n,n),out=im.data;
  const {sand}=boardStyle(sky),{field,depths}=floorField(bath,n),direct=hydro==='flat'?0:getSkyPreset(sky).direct;
  const losses=new Float32Array(2049),focusWeight=new Float32Array(losses.length);
  for(let i=0;i<losses.length;i++){
    const z=i/12;
    losses[i]=1-Math.exp(-z*(.022+.029*(1-clarity)));
    focusWeight[i]=direct*(.33+.35*clarity)*Math.exp(-z*(.031+.018*(1-clarity)));
  }
  for(let i=0;i<depths.length;i++){
    const k=i*4,shell=field[k]/255,gravel=field[k+1]/255,light=field[k+2]/160;
    const loss=losses[depths[i]],focus=focusWeight[depths[i]]*field[k+3]/255;
    out[k]=mix(sand[0]+12*shell,143,gravel)*(1-.40*loss)*(light+focus);
    out[k+1]=mix(sand[1]+13*shell,155,gravel)*(1-.12*loss)*(light+focus*.93);
    out[k+2]=mix(sand[2]+13*shell,142,gravel)*(1-.04*loss)*(light+focus*.76);
    out[k+3]=255;
  }
  ctx.putImageData(im,0,0);
  const result={key,canvas:c,pixels:out,resolution:n,worldScale:(n-1)/bath.span,worldOffset:(n-1)/2};
  floorCache.set(bath.d,result);return result;
}
function sampleFloor(image,x,y,out){
  const n=image.resolution,data=image.pixels;
  const u=clamp(x*image.worldScale+image.worldOffset,0,n-1.001),v=clamp(y*image.worldScale+image.worldOffset,0,n-1.001);
  const ix=u|0,iy=v|0,k=4*(ix+iy*n),fx=u-ix,fy=v-iy,stride=4*n;
  for(let ch=0;ch<3;ch++){
    out[ch]=mix(mix(data[k+ch],data[k+4+ch],fx),mix(data[k+stride+ch],data[k+stride+4+ch],fx),fy);
  }
}
export function makeFloorTexture(bath,sky,sizeFactor=1,clarity=.76,hydro){
  return floorImage(bath,sky,clarity,hydro,sizeFactor).canvas;
}
