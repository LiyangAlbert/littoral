// Rectilinear ENU samples. All depths exposed by this presentation module are positive down.
import {waterDepth} from './engine.mjs';

export const fieldPalettes={
  depth:[[242,242,213],[181,221,205],[108,182,183],[60,133,159],[49,91,128],[43,62,99]],
  current:[[245,241,215],[223,219,173],[182,198,157],[126,175,151],[69,142,139],[40,98,115]]
};
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const gridCount=81,textureSize=241;
const scales={};
function colorLookup(kind){
  if(scales[kind])return scales[kind];
  const stops=fieldPalettes[kind],table=new Uint32Array(256);
  for(let j=0;j<256;j++){
    const u=(stops.length-1)*j/255,i=Math.min(stops.length-2,Math.floor(u));
    const [r,g,b]=stops[i].map((a,c)=>Math.round(lerp(a,stops[i+1][c],u-i)));
    table[j]=(0xff000000|(b<<16)|(g<<8)|r)>>>0;
  }
  return scales[kind]=table;
}
function colorRange(lo,hi,kind){
  if(!Number.isFinite(lo))return [0,1];
  if(hi-lo<1e-6)return [0,Math.max(kind==='depth'?1:.1,hi)];
  const desired=(hi-lo)/5,base=10**Math.floor(Math.log10(desired));
  const step=[1,2,2.5,5,10].map(f=>f*base).find(n=>n>=desired*.999);
  return [Math.max(0,Math.floor((lo+1e-8)/step)*step),Math.ceil((hi-1e-8)/step)*step];
}
function contourSegments(samples,n,span,levels){
  const groups=levels.map(value=>({value,lines:[]}));
  const spacing=span/(n-1),edgePairs=[[0,1],[1,2],[2,3],[3,0]];
  for(let j=0;j<n-1;j++)for(let i=0;i<n-1;i++){
    const k=j*n+i,v=[samples[k],samples[k+1],samples[k+n+1],samples[k+n]];
    if(v.some(s=>!Number.isFinite(s)))continue;
    const x=i*spacing-span/2,y=j*spacing-span/2;
    const points=[[x,y],[x+spacing,y],[x+spacing,y+spacing],[x,y+spacing]];
    for(const {value,lines} of groups){
      const crosses=[];
      for(const [a,b] of edgePairs)if((v[a]<value)!==(v[b]<value)){
        const u=(value-v[a])/(v[b]-v[a]);
        crosses.push([lerp(points[a][0],points[b][0],u),lerp(points[a][1],points[b][1],u)]);
      }
      if(crosses.length===2)lines.push(crosses);
      if(crosses.length===4){
        const signCenter=(v[0]+v[1]+v[2]+v[3])/4<value;
        if(signCenter===(v[0]<value)){lines.push([crosses[0],crosses[1]],[crosses[2],crosses[3]]);}
        else lines.push([crosses[0],crosses[3]],[crosses[1],crosses[2]]);
      }
    }
  }
  return groups;
}

// Scalar values, wet mask, projection texture and contours all share the same samples.
export function sampleScientificField(map,kind,depth,currentAt){
  if(!fieldPalettes[kind])return null;
  const n=gridCount,span=Math.max(map.width,map.height),half=span/2,spacing=span/(n-1);
  const values=new Float32Array(n*n),depths=new Float32Array(n*n),arrows=[];
  const cut=kind==='current'?Math.max(0,depth):0;
  let min=Infinity,max=-Infinity,maxDepth=0;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const k=j*n+i,x=i*spacing-half,y=j*spacing-half;
    const inside=map.unbounded||(Math.abs(x)<=map.width/2&&Math.abs(y)<=map.height/2);
    const bed=inside?waterDepth(map,x,y):0;
    depths[k]=bed;maxDepth=Math.max(maxDepth,bed);
    if(bed<=.02||bed+1e-5<cut){values[k]=NaN;continue;}
    let scalar=bed;
    if(kind==='current'){
      const velocity=currentAt?.(x,y,-cut);
      scalar=velocity?Math.hypot(velocity.x,velocity.y):NaN;
      if(i%10===5&&j%10===5&&scalar>1e-5)
        arrows.push({x,y,dx:velocity.x/scalar,dy:velocity.y/scalar,value:scalar});
    }
    values[k]=scalar;
    if(Number.isFinite(scalar)){min=Math.min(min,scalar);max=Math.max(max,scalar);}
  }
  const [low,high]=colorRange(min,max,kind);
  const size=textureSize,packed=new Uint32Array(size*size),colors=colorLookup(kind);
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const sx=(n-1)*i/(size-1),sy=(n-1)*j/(size-1);
    const ix=Math.min(n-2,Math.floor(sx)),iy=Math.min(n-2,Math.floor(sy)),k=iy*n+ix;
    const u=sx-ix,v=sy-iy,coeff=[(1-u)*(1-v),u*(1-v),(1-u)*v,u*v],indexes=[k,k+1,k+n,k+n+1];
    let weighted=0,wetWeight=0,bed=0;
    for(let c=0;c<4;c++){
      const index=indexes[c];bed+=coeff[c]*depths[index];
      if(Number.isFinite(values[index])){weighted+=coeff[c]*values[index];wetWeight+=coeff[c];}
    }
    if(wetWeight<.5||bed<Math.max(.02,cut))continue;
    const t=clamp((weighted/wetWeight-low)/(high-low),0,1);
    packed[j*size+i]=colors[Math.round(t*255)];
  }
  const levels=Array.from({length:5},(_,i)=>low+(i+1)*(high-low)/6);
  return {kind,depth:cut,n,span,values,depths,texture:{w:size,h:size,packed},
    arrows,contours:kind==='depth'?contourSegments(values,n,span,levels):[],
    legend:{kind,low,high,depth:cut,maxDepth,empty:!Number.isFinite(min)}};
}
