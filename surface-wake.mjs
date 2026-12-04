// World-space wake from historical transom positions. Nothing depends on camera,
// draw cadence or previous calls, including on a seek into the middle of a film.
const radians=Math.PI/180, rowsMax=64, nodesMax=144;
const clamp01=x=>Math.max(0,Math.min(1,x));

export function createSurfaceWake(){
  const array=n=>new Float64Array(n);
  const ex=array(nodesMax),north=array(nodesMax),distance=array(nodesMax);
  const tx=array(nodesMax),ty=array(nodesMax);
  const wake={count:0,length:0,opacity:0,x:array(rowsMax),y:array(rowsMax),
    nx:array(rowsMax),ny:array(rowsMax),width:array(rowsMax)};
  return function sample(v,rows=28,outlineScale=1,time=Infinity){
    // Authored clips use ground motion for their moored shots. Live vessels use speed through water.
    const forwardSpeed=Math.max(0,v.navStatus==='film'?(v.sog??0):(v.speed??v.sog??0));
    const gain=clamp01((forwardSpeed-.06)/2.2);
    wake.opacity=gain*gain*(3-2*gain);
    wake.count=0;wake.length=0;
    if(!wake.opacity||v.type==='uav'||v.type==='auv')return wake;
    const l=(v.length||12)*outlineScale,b=(v.beam||3)*outlineScale,stern=l*.475;
    const heading=(v.heading||0)*radians,fx=Math.sin(heading),fy=Math.cos(heading);
    const reach=l*(.35+Math.min(2.75,forwardSpeed*.38));
    ex[0]=v.x-stern*fx;north[0]=v.y-stern*fy;distance[0]=0;
    tx[0]=-fx;ty[0]=-fy;
    let nodes=1,lastX=fx,lastY=fy;
    const trail=v.trail||[],first=Math.max(0,trail.length-(nodesMax-2));
    for(let i=trail.length-1;i>=first;i--){
      const q=trail[i];
      // A displayed pose can sit between physics ticks. Its next logged point is still in the future.
      if(q.time!=null&&q.time>=time-1e-8)continue;
      if(!Number.isFinite(q.x)||!Number.isFinite(q.y))continue;
      if(Number.isFinite(q.heading)){
        const angle=q.heading*radians;lastX=Math.sin(angle);lastY=Math.cos(angle);
      }else{
        // Older integrations may supply only x/y. Prefer a historic tangent independent of the camera or frame rate.
        const older=trail[i-1],next=i+1<trail.length?trail[i+1]:v;
        const a=older||q,c=older?q:next,dx=c.x-a.x,dy=c.y-a.y,len=Math.hypot(dx,dy);
        if(len>.02){lastX=dx/len;lastY=dy/len;}
      }
      const x=q.x-stern*lastX,y=q.y-stern*lastY;
      const delta=Math.hypot(x-ex[nodes-1],y-north[nodes-1]);
      if(delta<.015)continue;
      ex[nodes]=x;north[nodes]=y;distance[nodes]=distance[nodes-1]+delta;nodes++;
      if(distance[nodes-1]>reach+l*.5)break;
    }
    // A moving vessel can enter the observation already underway. Continue its
    // oldest course astern until enough measured track is available.
    const last=nodes-1;
    ex[nodes]=ex[last]-lastX*(reach+1);north[nodes]=north[last]-lastY*(reach+1);
    distance[nodes]=distance[last]+reach+1;tx[nodes]=-lastX;ty[nodes]=-lastY;
    for(let i=1;i<nodes;i++){
      const da=distance[i]-distance[i-1],db=distance[i+1]-distance[i];
      const ax=(ex[i]-ex[i-1])/da,ay=(north[i]-north[i-1])/da;
      const bx=(ex[i+1]-ex[i])/db,by=(north[i+1]-north[i])/db;
      tx[i]=(ax+bx)*.5;ty[i]=(ay+by)*.5;
    }
    const count=Math.max(2,Math.min(rowsMax,Math.round(rows)));
    for(let i=0,k=0;i<count;i++){
      const u=i/(count-1),s=reach*u;
      while(k<nodes-1&&distance[k+1]<s)k++;
      const span=distance[k+1]-distance[k],f=(s-distance[k])/span,f2=f*f;
      const blend=f2*(3-2*f),a=f*(1-f)*(1-f),bT=f2*(f-1);
      const dx=ex[k+1]-ex[k],dy=north[k+1]-north[k];
      wake.x[i]=ex[k]+blend*dx+span*(a*tx[k]+bT*tx[k+1]);
      wake.y[i]=north[k]+blend*dy+span*(a*ty[k]+bT*ty[k+1]);
      const deriv=6*f*(1-f)/span,s0=1-4*f+3*f2,s1=3*f2-2*f;
      const vx=dx*deriv+s0*tx[k]+s1*tx[k+1],vy=dy*deriv+s0*ty[k]+s1*ty[k+1];
      const length=Math.hypot(vx,vy);
      wake.nx[i]=length>.001?-vy/length:(i?wake.nx[i-1]:fy);
      wake.ny[i]=length>.001?vx/length:(i?wake.ny[i-1]:-fx);
      wake.width[i]=b*.40+s*.195;
    }
    wake.length=reach;wake.count=count;
    return wake;
  };
}
