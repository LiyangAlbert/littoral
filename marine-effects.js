import * as T from './vendor/three.module.js';
import {MAPS,waterDepth} from './engine.mjs';
import {createSurfaceWake} from './surface-wake.mjs';
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)), TAU=2*Math.PI;
const wakeVS=`
varying vec2 vUv,waterXY;
void main(){vUv=uv;waterXY=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
`;
const wakeFS=`
uniform float time,drive;uniform sampler2D foam;varying vec2 vUv,waterXY;
void main(){
 float u=vUv.y,a=abs(2.*vUv.x-1.);
 float flow=texture2D(foam,waterXY*.048+vec2(time*.012,-time*.008)).r;
 float speck=texture2D(foam,waterXY*.125+vec2(flow*.19-time*.017,time*.009)).g;
 float rim=.73+.09*sin(dot(waterXY,vec2(.23,.18))-time*.50)+.09*(flow-.5);
 float arm=exp(-pow((a-rim)/(.085+.052*u),2.))*(.30+.7*flow);
 float crossRib=sin(dot(waterXY,vec2(.31,-.28))-a*4.-time*.68+flow*3.);
 float wisps=exp(-pow((a-.47-.14*crossRib)/.18,2.))*.42;
 float body=exp(-a*a/(.036+.27*u))*(.46+speck*.83);
 float wake=(arm+body+wisps)*pow(1.-u,1.25)*(.26+.74*smoothstep(.14,.8,speck))*drive;
 float opacity=clamp(wake*(1.-smoothstep(.95,1.,a))*(1.-smoothstep(.91,1.,u)),0.,.92);

 gl_FragColor=vec4(mix(vec3(.51,.74,.73),vec3(.89,.97,.93),speck),opacity);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;
function foamNoise(){
 let seed=991;const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
 const n=128,field=new Float32Array(n*n);for(let i=0;i<field.length;i++)field[i]=rand();
 function val(x,y){return field[((Math.floor(x)+n)%n)+n*((Math.floor(y)+n)%n)];}
 function sample(x,y){
  const ix=Math.floor(x),iy=Math.floor(y),a=x-ix,b=y-iy;
  const u=a*a*(3-2*a),v=b*b*(3-2*b);
  return (1-v)*((1-u)*val(ix,iy)+u*val(ix+1,iy))+v*((1-u)*val(ix,iy+1)+u*val(ix+1,iy+1));
 }
 const d=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=4*(y*n+x);d[i]=(sample(x*.25,y*.25)*.55+sample(x*.5,y*.5)*.27+sample(x,y)*.18)*255;
  d[i+1]=(sample(x*.5+15,y*.5+21)*.63+sample(x+18,y+29)*.37)*255;d[i+2]=d[i];d[i+3]=255;
 }
 const tx=new T.DataTexture(d,n,n,T.RGBAFormat);tx.wrapS=tx.wrapT=T.RepeatWrapping;
 tx.magFilter=T.LinearFilter;tx.minFilter=T.LinearMipmapLinearFilter;tx.generateMipmaps=true;tx.needsUpdate=true;return tx;
}
function buoyMesh(color){
 const layout=[[.56,-.28],[.69,.06],[.62,.21],[.32,.64],[.22,.71],[.18,1.11],[.13,1.16],[.09,2.23],[.21,2.26],[.16,2.47],[.01,2.63]];
 const g=new T.LatheGeometry(layout.map(v=>new T.Vector2(v[0],v[1])),12);
 const colors=[],c=new T.Color();
 for(let i=0;i<g.attributes.position.count;i++){
  const h=g.attributes.position.getY(i);c.set(h<-.05?'#293b3c':h>.85&&h<1.14?'#ece3cd':h>2.28?'#f4e8b0':color);colors.push(c.r,c.g,c.b);
 }
 g.setAttribute('color',new T.Float32BufferAttribute(colors,3));return new T.Mesh(g,new T.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.71,metalness:.12}));
}
function lineBatch(cap,mat){
 const arr=new Float32Array(cap*3),g=new T.BufferGeometry();
 const attr=new T.BufferAttribute(arr,3).setUsage(T.DynamicDrawUsage);g.setAttribute('position',attr);g.setDrawRange(0,0);
 const mesh=new T.LineSegments(g,mat);mesh.frustumCulled=false;mesh.renderOrder=5;
 return {mesh,attr,arr,n:0,point(x,y,z){if(this.n>=cap)return;arr.set([x,y,z],this.n++*3);},finish(){g.setDrawRange(0,this.n);attr.needsUpdate=true;}};
}
function createWake(v,noise){
 const rows=36, cols=7,pos=new Float32Array(rows*cols*3),uv=[],idx=[];
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
  uv.push(i/(cols-1),j/(rows-1));
  if(i+1<cols&&j+1<rows){const k=j*cols+i;idx.push(k,k+cols,k+1,k+cols,k+cols+1,k+1);}
 }
 const g=new T.BufferGeometry(),attr=new T.BufferAttribute(pos,3).setUsage(T.DynamicDrawUsage);
 g.setAttribute('position',attr);g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(idx);
 const mat=new T.ShaderMaterial({vertexShader:wakeVS,fragmentShader:wakeFS,uniforms:{time:{value:0},drive:{value:1},foam:{value:noise}},transparent:true,side:T.DoubleSide,forceSinglePass:true,depthTest:true,depthWrite:false});
 const mesh=new T.Mesh(g,mat);mesh.frustumCulled=false;mesh.renderOrder=3;
 const sample=createSurfaceWake();
 function update(v,t,env,amp){
  const wake=sample(v,rows,1,t);mesh.visible=wake.count>0;
  if(!mesh.visible)return;
  for(let j=0;j<rows;j++){
   for(let i=0;i<cols;i++){
    const lateral=(2*i/(cols-1)-1)*wake.width[j];
    const x=wake.x[j]+wake.nx[j]*lateral,y=wake.y[j]+wake.ny[j]*lateral;
    attr.setXYZ(j*cols+i,x,env.surfaceY(x,y,t,amp)+.035,-y);
   }
  }
  attr.needsUpdate=true;mat.uniforms.time.value=t;mat.uniforms.drive.value=wake.opacity;
 }
 return {mesh,update,dispose(){g.dispose();mat.dispose();mesh.removeFromParent();}};
}
function convexHull(pts){
 const data=pts.filter(v=>Number.isFinite(v.x)&&Number.isFinite(v.y)).sort((a,b)=>a.x-b.x||a.y-b.y);
 const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
 function half(items){const out=[];for(const p of items){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=0)out.pop();out.push(p)}return out.slice(0,-1);}
 return half(data).concat(half(data.reverse()));
}
export function createMarineEffects(scene){
 const root=new T.Group();scene.add(root);const foam=foamNoise(),systems=new Map();
 const makeLine=(co,alpha)=>new T.LineBasicMaterial({color:co,transparent:true,opacity:alpha,depthWrite:false,fog:true,toneMapped:false});
 const flow=lineBatch(1600,makeLine('#a9ede6',.77)),reach=lineBatch(128,makeLine('#ffd587',.94)),race=lineBatch(1800,makeLine('#acede4',.75));
 root.add(flow.mesh,reach.mesh,race.mesh);
 const reachG=new T.BufferGeometry(),rattr=new T.Float32BufferAttribute(new Float32Array(576),3);reachG.setAttribute('position',rattr);reachG.setDrawRange(0,0);
 const fill=new T.Mesh(reachG,new T.MeshBasicMaterial({color:'#efb966',transparent:true,opacity:.15,side:T.DoubleSide,depthWrite:false,toneMapped:false}));fill.frustumCulled=false;fill.renderOrder=4;root.add(fill);
 const ptG=new T.BufferGeometry(),pattr=new T.Float32BufferAttribute(new Float32Array(192),3);ptG.setAttribute('position',pattr);ptG.setDrawRange(0,0);
 const dots=new T.Points(ptG,new T.PointsMaterial({color:'#ffdfa6',size:.7,sizeAttenuation:true,depthWrite:false}));dots.frustumCulled=false;dots.renderOrder=6;root.add(dots);
 const buoys=[[-115,-38,'#c95943'],[-139,28,'#84b786'],[126,-44,'#b44f38'],[141,55,'#69935f']].map(([x,y,color])=>{const mesh=buoyMesh(color);root.add(mesh);return {x,y,mesh}});
 let worldKey;
 const seg=(b,p,q)=>{b.point(...p);b.point(...q);}, wave=(e,x,y,t,a)=>e.surfaceY(x,y,t,a)+.13;
 function update(s,o,env,submerged){
  const t=s.time,amp=s.env.waveHeight||0,vs=s.vessels,selected=vs.find(v=>v.id===o.selected)||vs[0],map=MAPS[s.map];
  const ids=new Map(vs.map(v=>[v.id,v.type]));
  for(const [id,sys] of systems)if(ids.get(id)!==sys.type){sys.wake?.dispose();sys.line.mesh.geometry.dispose();sys.line.mesh.material.dispose();sys.line.mesh.removeFromParent();systems.delete(id);}
  for(const v of vs){
   let sys=systems.get(v.id);
   const surface=v.type!=='uav'&&v.type!=='auv';
   if(!sys){const wake=surface?createWake(v,foam):null,line=lineBatch(420,makeLine(v.color||'#91cbd2',.8));
    root.add(line.mesh);if(wake)root.add(wake.mesh);sys={wake,line,type:v.type};systems.set(v.id,sys);}
   sys.wake?.update(v,t,env,amp);sys.line.mesh.material.color.set(v.color||'#8ecbd0');
   sys.line.n=0;if(o.trails!==false&&submerged===(v.type==='auv')){let last=null;for(const q of v.trail||[]){const p=[q.x,surface?wave(env,q.x,q.y,t,amp):(q.z??v.z??0),-q.y];if(last)seg(sys.line,last,p);last=p;}}
   sys.line.finish();
  }
  flow.n=reach.n=race.n=0;let rn=0,pn=0;const waterPoint=q=>[q.x,wave(env,q.x,q.y,t,amp)+.04,-q.y];
  if(o.flow&&!submerged){
   const cx=map.unbounded?Math.round((o.viewCenter?.x||0)/33)*33:0,cy=map.unbounded?Math.round((o.viewCenter?.y||0)/33)*33:0;
   for(let x=cx-map.width*.46;x<cx+map.width*.48;x+=33)for(let y=cy-map.height*.44;y<cy+map.height*.46;y+=33){
    if(waterDepth(map,x,y)<1)continue;
    const d=s.env.currentDir*Math.PI/180,p=o.currentAt?.(x,y)||{x:s.env.currentSpeed*Math.sin(d),y:s.env.currentSpeed*Math.cos(d)},len=Math.hypot(p.x,p.y);if(len<.02)continue;
    const gain=Math.min(17,8+3.5/len),nx=p.x/len,ny=p.y/len,a=waterPoint({x,y}),b=waterPoint({x:x+p.x*gain,y:y+p.y*gain});
    seg(flow,a,b);seg(flow,b,[b[0]-nx*1.9+ny*.95,b[1],b[2]+ny*1.9+nx*.95]);seg(flow,b,[b[0]-nx*1.9-ny*.95,b[1],b[2]+ny*1.9-nx*.95]);
   }
  }
  if(o.reach&&selected&&o.envelope?.length&&submerged===(selected.type==='auv')){
   const pos=q=>selected.type==='auv'||selected.type==='uav'?[q.x,q.z??selected.z??0,-q.y]:waterPoint(q);
   const pts=o.envelope,hull=convexHull([selected,...pts]).map(pos);
   for(let i=0;i<hull.length;i++)seg(reach,hull[i],hull[(i+1)%hull.length]);
   for(let i=1;i<hull.length-1;i++)for(const p of [hull[0],hull[i],hull[i+1]])rattr.setXYZ(rn++,...p);
   for(const ep of pts){const p=pos(ep);pattr.setXYZ(pn++,p[0],p[1]+.06,p[2]);}
  }
  if(s.race&&!submerged)for(const team of s.race.teams||[])for(const g of team.gates||[]){
   const r=s.race.gateRadius||8;
   for(let j=0;j<30;j++)if(j%3!==2)seg(race,waterPoint({x:g.x+r*Math.cos(j*TAU/30),y:g.y+r*Math.sin(j*TAU/30)}),waterPoint({x:g.x+r*Math.cos((j+1)*TAU/30),y:g.y+r*Math.sin((j+1)*TAU/30)}));
  }
  flow.finish();reach.finish();race.finish();reachG.setDrawRange(0,rn);rattr.needsUpdate=true;ptG.setDrawRange(0,pn);pattr.needsUpdate=true;
  for(const b of buoys){if(worldKey!==s.map)b.mesh.visible=!!map.islands?.length&&waterDepth(map,b.x,b.y)>1.8;b.mesh.position.set(b.x,env.surfaceY(b.x,b.y,t,amp),-b.y);b.mesh.rotation.z=Math.sin(t*1.1+b.x)*amp*.09;}
  worldKey=s.map;
 }
 return {root,update,dispose(){for(const s of systems.values())s.wake?.dispose();root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});root.removeFromParent();foam.dispose();}};
}
