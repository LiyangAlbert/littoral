// Screen-space annotations shared by the perspective, map and tabletop cameras.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const intersects=(a,b,pad=2)=>a.x<b.x+b.w+pad&&a.x+a.w>b.x-pad&&a.y<b.y+b.h+pad&&a.y+a.h>b.y-pad;
const contains=(b,p)=>b&&p.x>b.x&&p.x<b.x+b.w&&p.y>b.y&&p.y<b.y+b.h;

const overlaySelector='.mast,.overlay:not(.sheet),.sheet,#layout-editor';
const overlayCache=new WeakMap();
function interfaceBounds(canvas){
  const workspace=canvas.closest?.('.workspace');
  if(!workspace)return [];
  const now=performance.now(),cached=overlayCache.get(canvas);
  if(cached&&now-cached.time<200)return cached.bounds;
  const origin=canvas.getBoundingClientRect(),bounds=[];
  for(const node of workspace.querySelectorAll(overlaySelector)){
    if(node.hidden)continue;
    const rect=node.getBoundingClientRect();
    if(rect.width&&rect.height)bounds.push({x:rect.left-origin.left,y:rect.top-origin.top,w:rect.width,h:rect.height});
  }
  overlayCache.set(canvas,{time:now,bounds});
  return bounds;
}

function caption(ctx,id,width){
  const full=String(id);
  if(ctx.measureText(full).width<=width)return full;
  const glyphs=Array.from(full);let lo=0,hi=glyphs.length;
  while(lo<hi){
    const middle=Math.ceil((lo+hi)/2);
    if(ctx.measureText(glyphs.slice(0,middle).join('')+'…').width<=width)lo=middle;
    else hi=middle-1;
  }
  return glyphs.slice(0,lo).join('')+'…';
}

function writeTag(ctx,rect,text,ink,anchor,port){
  // The leader ends at the ship outline so the deck stays visible.
  if(Math.hypot(anchor.x-port.x,anchor.y-port.y)>3){
    ctx.beginPath();ctx.moveTo(anchor.x,anchor.y);ctx.lineTo(port.x,port.y);
    ctx.globalAlpha=.65;ctx.strokeStyle=ink;ctx.lineWidth=.85;ctx.stroke();ctx.globalAlpha=1;
  }
  ctx.fillStyle=ink;ctx.fillText(text,rect.x+rect.w/2,rect.y+rect.h/2+.5);
}

export function drawVesselAnnotations(ctx,entries,{width,height,style='water',tracked=null,contrast}){
  if(!entries.length||width<35||height<28)return [];
  const controls=interfaceBounds(ctx.canvas),placed=[],occupied=entries.map(e=>e.bounds).filter(Boolean);
  const ordered=entries.slice().sort((a,b)=>Number(!!b.selected)-Number(!!a.selected)||(a.depth??0)-(b.depth??0));
  const maxLabels=Math.max(10,Math.ceil(width*height/12000));
  ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.setLineDash([]);
  for(const entry of ordered){
    const {id,point:p,bounds:b,selected,depth}=entry;
    if(id===tracked||!p||p.visible===false||p.x<3||p.y<3||p.x>width-3||p.y>height-3)continue;
    if(Number.isFinite(depth)&&entries.some(o=>o!==entry&&o.depth<depth-1&&contains(o.bounds,p)))continue;
    const paper=style==='diagram',size=width<520?10.5:paper?11:11.5;
    ctx.font=(selected?'600 ':'500 ')+size+'px system-ui, "Segoe UI", sans-serif';
    const text=caption(ctx,id,Math.min(140,width*.32));
    const w=Math.ceil(ctx.measureText(text).width)+(paper?6:14),h=paper?17:20,gap=paper?3:5;
    // Give each label the smallest available offset from its visible silhouette.
    const box=b||{x:p.x-2,y:p.y-2,w:4,h:4},cx=clamp(p.x,box.x,box.x+box.w),cy=clamp(p.y,box.y,box.y+box.h);
    const east=box.x+box.w,base=box.y+box.h;
    const candidates=[
      [cx-w/2,box.y-h-gap], [east+gap,cy-h/2], [box.x-w-gap,cy-h/2], [cx-w/2,base+gap],
      [cx+7,box.y-h-gap-3], [cx-w-7,box.y-h-gap-3], [east+gap,base+gap], [box.x-w-gap,base+gap],
      [cx+9,box.y-h-gap-18], [cx-w-9,box.y-h-gap-18]
    ];
    let best;
    for(const [left,top] of candidates){
      const r={x:Math.round(left),y:Math.round(top),w,h,id};
      if(r.x<3||r.y<3||r.x+w>width-3||r.y+h>height-3)continue;
      if(placed.some(q=>intersects(r,q,3))||controls.some(q=>intersects(r,q,3))||occupied.some(q=>intersects(r,q,1)))continue;
      const anchor={x:clamp(r.x+w/2,box.x,east),y:clamp(r.y+h/2,box.y,base)};
      const port={x:clamp(anchor.x,r.x+3,r.x+w-3),y:clamp(anchor.y,r.y,r.y+h)};
      const light=contrast.evaluate(r,id);
      if(!best||light.score>best.light.score)best={r,light,anchor,port};
      if(light.score>=4.5)break;
    }
    if(best){
      const {r,light,anchor,port}=best;
      writeTag(ctx,r,text,contrast.remember(id,light),anchor,port);placed.push(r);
    }
    if(placed.length>=maxLabels)break;
  }
  ctx.restore();return placed;
}
