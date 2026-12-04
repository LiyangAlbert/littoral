import {createSurfaceWake} from './surface-wake.mjs';

const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>(x=clamp(x))*x*(3-2*x);
const noise=new Uint8Array(65536);
for(let i=0,seed=2901;i<noise.length;i++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;noise[i]=seed>>>24;
}
function grain(x,y){
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  const a=(j&255)<<8,b=((j+1)&255)<<8,l=i&255,r=(i+1)&255;
  return ((noise[a+l]+(noise[a+r]-noise[a+l])*u)*(1-v)+(noise[b+l]+(noise[b+r]-noise[b+l])*u)*v)/255;
}

// Perspective-correct, CPU-rasterized foam. One bounded transparent layer is shared
// across the fleet. World-space sampling keeps texture attached to the water and
// independent of quality tiers, atlas selection, zoom and display refresh rate.
export function createSoftwareWake(){
  const sample=createSurfaceWake(),texture=document.createElement('canvas'),rows=[];
  const layer=texture.getContext('2d');let image=null,pixels=null,w=0,h=0;
  let minX,minY,maxX,maxY,sx,sy,frame,project,t,near,amplitude,frequency;
  function vertex(e,n,z,u,v,offsetX=0,offsetY=0){
    const p=project(e,n,z);
    return {e,n,z,u,v,offsetX,offsetY,x:(p.x+offsetX)*sx,y:(p.y+offsetY)*sy,d:p.depth};
  }
  function triangle(a,b,c){
    const cross=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
    if(Math.abs(cross)<.0001)return;
    const x0=Math.max(0,Math.floor(Math.min(a.x,b.x,c.x))),x1=Math.min(w-1,Math.ceil(Math.max(a.x,b.x,c.x)));
    const y0=Math.max(0,Math.floor(Math.min(a.y,b.y,c.y))),y1=Math.min(h-1,Math.ceil(Math.max(a.y,b.y,c.y)));
    if(x0>x1||y0>y1)return;
    minX=Math.min(minX,x0);minY=Math.min(minY,y0);maxX=Math.max(maxX,x1);maxY=Math.max(maxY,y1);
    const da=1/a.d,db=1/b.d,dc=1/c.d;
    const jx=(c.y-a.y)/cross,jy=(a.x-c.x)/cross,kx=(a.y-b.y)/cross,ky=(b.x-a.x)/cross;
    for(let y=y0;y<=y1;y++){
      let j=(x0+.5-a.x)*jx+(y+.5-a.y)*jy,k=(x0+.5-a.x)*kx+(y+.5-a.y)*ky;
      for(let x=x0;x<=x1;x++,j+=jx,k+=kx){
        const i=1-j-k;if(i<-.00001||j<-.00001||k<-.00001)continue;
        const ia=i*da,jb=j*db,kc=k*dc,depth=1/(ia+jb+kc);
        const u=clamp((a.u*ia+b.u*jb+c.u*kc)*depth),v=(a.v*ia+b.v*jb+c.v*kc)*depth;
        const e=(a.e*ia+b.e*jb+c.e*kc)*depth*frequency,n=(a.n*ia+b.n*jb+c.n*kc)*depth*frequency;
        const swell=grain(e*.35+t*.09,n*.35),fleck=grain(e*1.7+swell,n*1.7-t*.13);
        const r=Math.abs(v+(swell-.5)*.14);
        const arm=(r-.72-(swell-.5)*.17)/(.11+.045*u),core=r/(.29+.19*u);
        const strength=.55*Math.exp(-core*core)+.31*Math.exp(-arm*arm);
        const mottling=.055+.945*smooth((.62*fleck+.38*swell-.25)/.61);
        const fade=(1-u)*(1-u)*(1-smooth((u-.78)/.22))*(1-smooth((r-.88)/.12));
        const alpha=Math.round(232*amplitude*strength*fade*mottling);
        const index=4*(y*w+x);
        if(alpha<=pixels[index+3])continue;
        pixels[index]=183+54*fleck;pixels[index+1]=221+25*fleck;pixels[index+2]=213+26*fleck;pixels[index+3]=alpha;
      }
    }
  }
  function clipped(a,b,c){
    if(a.d>=near&&b.d>=near&&c.d>=near){triangle(a,b,c);return;}
    if(a.d<near&&b.d<near&&c.d<near)return;
    const polygon=[];let last=c;
    for(const p of [a,b,c]){
      if((last.d>=near)!==(p.d>=near)){
        const f=(near-last.d)/(p.d-last.d),mix=key=>last[key]+(p[key]-last[key])*f;
        polygon.push(vertex(mix('e'),mix('n'),mix('z'),mix('u'),mix('v'),mix('offsetX'),mix('offsetY')));
      }
      if(p.d>=near)polygon.push(p);
      last=p;
    }
    for(let i=2;i<polygon.length;i++)triangle(polygon[0],polygon[i-1],polygon[i]);
  }
  function vessel(v,surfaceY){
    if(v.type==='auv'||v.type==='uav')return;
    const wake=sample(v,v.type==='cargo'?32:24,1,t);
    if(!wake.count)return;
    const length=v.length||12,beam=v.beam||3,hull=project(v.x,v.y,v.heave||0);
    const radius=length*.6+wake.length+wake.width[wake.count-1]+2;
    if(hull.depth+radius<near)return;
    if(hull.depth>radius+near){
      const m=frame.focal*radius/(hull.depth-radius);
      if(hull.x < -m||hull.x>frame.width+m||hull.y < -m||hull.y>frame.height+m)return;
    }
    amplitude=wake.opacity;frequency=1/(.40+.12*beam);
    const correction=[],pitch=Math.sin((v.pitch||0)*Math.PI/180),roll=Math.sin((v.roll||0)*Math.PI/180);
    for(let i=0;i<wake.count;i++){
      const u=i/(wake.count-1),row=rows[i]||(rows[i]=[]);
      for(let j=0;j<3;j++){
        const side=j-1,dist=side*wake.width[i],e=wake.x[i]+wake.nx[i]*dist,n=wake.y[i]+wake.ny[i]*dist;
        const z=surfaceY(e,n)+.035;
        if(i===0){
          // Canvas hulls are orthographic portraits projected at their centres. Match this
          // local projection only at the transom, then smoothly recover true perspective.
          const p=project(e,n,z),lip=project(e,n,(v.heave||0)-length*.475*pitch-dist*roll);
          const ratio=lip.depth/Math.max(near,hull.depth),valid=v.variant!=='ultra'&&hull.depth>near&&lip.depth>near;
          correction[j]=[valid?hull.x+(lip.x-hull.x)*ratio-p.x:0,valid?hull.y+(lip.y-hull.y)*ratio-p.y:0];
        }
        const stick=(1-smooth(u*wake.length/(length*.55)));
        row[j]=vertex(e,n,z,u,side,correction[j][0]*stick,correction[j][1]*stick);
      }
      if(!i)continue;
      const prev=rows[i-1];
      for(let j=0;j<2;j++){clipped(prev[j],prev[j+1],row[j]);clipped(prev[j+1],row[j+1],row[j]);}
    }
  }
  return function draw(ctx,vessels,camera,time,surfaceY){
    frame=camera;project=camera.project;near=camera.near||.23;t=time;
    const scale=Math.min(.82,528/camera.width,448/camera.height);
    const nw=Math.max(1,Math.round(camera.width*scale)),nh=Math.max(1,Math.round(camera.height*scale));
    if(w!==nw||h!==nh){texture.width=w=nw;texture.height=h=nh;image=layer.createImageData(w,h);pixels=image.data;}
    else pixels.fill(0);
    sx=w/camera.width;sy=h/camera.height;minX=w;minY=h;maxX=maxY=-1;
    for(const v of vessels)vessel(v,surfaceY);
    if(maxX<minX)return;
    const x=Math.max(0,minX-1),y=Math.max(0,minY-1),width=Math.min(w,maxX+2)-x,height=Math.min(h,maxY+2)-y;
    // Reset the complete source: Canvas filtering may read neighbouring texels outside the source rectangle.
    layer.putImageData(image,0,0);
    ctx.save();ctx.imageSmoothingEnabled=true;ctx.drawImage(texture,x,y,width,height,x/sx,y/sy,width/sx,height/sy);ctx.restore();
  };
}
