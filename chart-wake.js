import {createSurfaceWake} from './surface-wake.mjs';

// Chart symbols and tabletop miniatures may be enlarged. Only these two
// renderers use a graphic stern offset. The sampled track stays in world metres.
export function createChartWake(){
  const sample=createSurfaceWake();
  const edges=[];
  return function paint(ctx,v,project,outlineScale,time,sternDistance){
    if(v.type!=='cargo'&&v.type!=='usv')return;
    const wake=sample(v,v.type==='cargo'?28:20,outlineScale,time);
    if(!wake||wake.count<2||!(wake.opacity>.001))return;
    const hd=v.heading*Math.PI/180;
    const dx=sternDistance==null?0:v.x-sternDistance*Math.sin(hd)-wake.x[0];
    const dy=sternDistance==null?0:v.y-sternDistance*Math.cos(hd)-wake.y[0];
    for(let i=0;i<wake.count;i++){
      const u=i/(wake.count-1),attachment=(1-u)**2;
      const x=wake.x[i]+dx*attachment,y=wake.y[i]+dy*attachment;
      const half=wake.width[i],nx=wake.nx[i]*half,ny=wake.ny[i]*half;
      const left=project(x-nx,y-ny,.035),right=project(x+nx,y+ny,.035);
      edges[i]={left,right,visible:left.visible!==false&&right.visible!==false&&
        Number.isFinite(left.x+left.y+right.x+right.y)};
    }
    ctx.save();
    ctx.fillStyle='#e4faf2';ctx.strokeStyle='#f2fff8';ctx.lineCap='round';
    for(let i=1;i<wake.count;i++){
      const a=edges[i-1],b=edges[i];
      if(!a.visible||!b.visible)continue;
      const u=(i-.5)/(wake.count-1),fade=wake.opacity*(1-u)**1.35;
      ctx.globalAlpha=.20*fade;
      ctx.beginPath();ctx.moveTo(a.left.x,a.left.y);ctx.lineTo(b.left.x,b.left.y);
      ctx.lineTo(b.right.x,b.right.y);ctx.lineTo(a.right.x,a.right.y);ctx.closePath();ctx.fill();
      const width=Math.hypot(a.right.x-a.left.x,a.right.y-a.left.y);
      ctx.globalAlpha=.70*fade;ctx.lineWidth=Math.min(2.2,Math.max(.64,width*.055))*(1-.38*u);
      ctx.beginPath();ctx.moveTo(a.left.x,a.left.y);ctx.lineTo(b.left.x,b.left.y);
      ctx.moveTo(a.right.x,a.right.y);ctx.lineTo(b.right.x,b.right.y);ctx.stroke();
    }
    ctx.restore();
  };
}
