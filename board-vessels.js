// Projected 3D miniatures for the local tabletop and the two cross-domain vehicles.
// A miniature uses the same dimensional mesh as the immersive WebGL scene.
import {Matrix3,Vector3} from './vendor/three.module.js';
import {createVessel3D,disposeVessel3D} from './ships3d.js';
import {getSkyPreset} from './sky-presets.js';

const meshes=new Map(),images=new Map(),RAD=Math.PI/180;
const bound=(x,a,b)=>Math.max(a,Math.min(b,x));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=v=>{const n=Math.hypot(...v)||1;return v.map(x=>x/n);};
const quant=(n,q)=>Math.round(n/q)*q;
const srgb=x=>x<=.0031308?12.92*x:1.055*Math.pow(x,1/2.4)-.055;
function shape(v,showKeel){
  const key=[v.type,v.variant,v.length,v.beam,v.height,v.draft,showKeel].join('|');
  if(meshes.has(key))return meshes.get(key);
  const unitV=createVessel3D({...v,x:0,y:0,z:0,heading:0,pitch:0,roll:0,r:0,turnRate:0,speed:0,sog:0},{includeLivery:false});
  unitV.updateMatrixWorld(true);
  const surf=v.type!=='auv'&&v.type!=='uav',verts=[],faces=[],indices=new Map(),rotors=[];
  function index(p){
    const k=p.map(n=>Math.round(n*1e5)).join(',');
    if(!indices.has(k)){indices.set(k,verts.length);verts.push(p);}
    return indices.get(k);
  }
  function addPoly(ps,col,n,finish){
    for(let i=1;i<ps.length-1;i++)faces.push({a:index(ps[0]),b:index(ps[i]),c:index(ps[i+1]),color:col,n,finish});
  }
  const pos=new Vector3(),normal=new Vector3(),nM=new Matrix3();
  unitV.traverse(m=>{
    const geom=m.geometry;
    if(!geom?.attributes?.color)return;
    if(m.userData.rotor!==undefined){
      pos.set(0,0,0).applyMatrix4(m.matrixWorld);rotors.push([-pos.z,-pos.x,pos.y]);return;
    }
    const p=geom.attributes.position,ns=geom.attributes.normal,colors=geom.attributes.color;
    nM.getNormalMatrix(m.matrixWorld);
    const finish=m.name.endsWith('glass')?2:m.name.endsWith('metal')?1:0;
    for(let i=0;i<p.count;i+=3){
      const pp=[],nn=[0,0,0];
      for(let j=0;j<3;j++){
        pos.fromBufferAttribute(p,i+j).applyMatrix4(m.matrixWorld);pp.push([-pos.z,-pos.x,pos.y]);
        normal.fromBufferAttribute(ns,i+j).applyNormalMatrix(nM);nn[0]-=normal.z;nn[1]-=normal.x;nn[2]+=normal.y;
      }
      const color=[colors.getX(i),colors.getY(i),colors.getZ(i)];
      if(surf&&!showKeel){
        const water=[];
        for(let k=0;k<3;k++){
          const a=pp[k],b=pp[(k+1)%3];
          if(a[2]>=0)water.push(a);
          if((a[2]<0)!==(b[2]<0)){const t=a[2]/(a[2]-b[2]);water.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,0]);}
        }
        if(water.length>2)addPoly(water,color,unit(nn),finish);
      }else addPoly(pp,color,unit(nn),finish);
    }
  });
  disposeVessel3D(unitV);
  const model={key,verts,faces,rotors};
  if(meshes.size>19)meshes.delete(meshes.keys().next().value);meshes.set(key,model);return model;
}
function createSurface(ctx,w,h){
  if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(w,h);
  if(typeof document!=='undefined'){const cv=document.createElement('canvas');cv.width=w;cv.height=h;return cv;}
  return new ctx.canvas.constructor(w,h);
}
function makeImage(ctx,model,axisX,axisY,light,lighting,res,key,water,mirrored){
  const px=[],py=[],pz=[],toEye=unit(cross(axisX,axisY)).map(n=>mirrored?n:-n);
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const p of model.verts){
    const x=dot(p,axisX)*res,y=dot(p,axisY)*res;px.push(x);py.push(y);pz.push(dot(p,toEye));
    minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
  }
  minX=Math.floor(minX)-2;minY=Math.floor(minY)-2;
  const w=Math.max(1,Math.ceil(maxX)-minX+3),h=Math.max(1,Math.ceil(maxY)-minY+3);
  const cv=createSurface(ctx,w,h),g=cv.getContext('2d');if(!g)return null;
  const data=g.createImageData(w,h),rgba=data.data,z=new Float32Array(w*h);z.fill(-Infinity);
  for(let i=0;i<px.length;i++){px[i]-=minX;py[i]-=minY;}
  const tint=[1,3,5].map(n=>parseInt(lighting.lightColor.slice(n,n+2),16)/255);
  for(const f of model.faces){
    const {a,b,c}=f,x=px[a],y=py[a],dx=px[b]-x,dy=py[b]-y,ex=px[c]-x,ey=py[c]-y,area=dx*ey-dy*ex;
    if(Math.abs(area)<.065)continue;
    const normalFace=dot(f.n,toEye)<0?-1:1,diff=Math.max(0,dot(f.n,light)*normalFace),orient=f.n[2]*normalFace;
    const ambient=.34+.16*bound(orient+.6,0,1.2)+.14*lighting.ambient;
    const direct=diff*.51*lighting.intensity;
    const gloss=f.finish?(1-Math.abs(dot(f.n,toEye)))**2:0;
    const opacity=f.finish===2?.23+.24*gloss:f.finish===1?.10+.17*gloss:0;
    const reflected=orient>.65?[.31,.47,.54]:[.10,.245,.30];
    const caustic=water?.94+.14*Math.sin(model.verts[a][0]*8.6+model.verts[a][1]*3.1+model.verts[a][2]*4.5):1;
    const col=f.color.map((v,j)=>{
      const linear=v*(ambient+direct*tint[j])*(1-opacity)+reflected[j]*opacity;
      return 255*srgb(Math.max(0,water?linear*caustic*[.61,.88,.95][j]+[.009,.041,.046][j]:linear));
    });
    const loX=Math.max(0,Math.floor(Math.min(x,px[b],px[c]))),hiX=Math.min(w-1,Math.ceil(Math.max(x,px[b],px[c])));
    const loY=Math.max(0,Math.floor(Math.min(y,py[b],py[c]))),hiY=Math.min(h-1,Math.ceil(Math.max(y,py[b],py[c])));
    for(let sy=loY;sy<=hiY;sy++)for(let sx=loX;sx<=hiX;sx++){
      const xx=sx+.5-x,yy=sy+.5-y,u=(xx*ey-yy*ex)/area,vv=(dx*yy-dy*xx)/area;
      if(u<0||vv<0||u+vv>1)continue;
      const depth=pz[a]+u*(pz[b]-pz[a])+vv*(pz[c]-pz[a]),i=sy*w+sx;
      if(depth<z[i])continue;
      z[i]=depth;rgba[i*4]=col[0];rgba[i*4+1]=col[1];rgba[i*4+2]=col[2];rgba[i*4+3]=255;
    }
  }
  g.putImageData(data,0,0);
  const output={cv,x:minX/res,y:minY/res,w:w/res,h:h/res};
  if(images.size>=120)images.delete(images.keys().next().value);images.set(key,output);return output;
}
function orientation(v){
  const h=(Number(v.heading)||0)*RAD,p=(Number(v.pitch)||0)*RAD,r=(Number(v.roll)||0)*RAD;
  const base=[Math.sin(h),Math.cos(h),0],side=[-Math.cos(h),Math.sin(h),0];
  const f=[base[0]*Math.cos(p),base[1]*Math.cos(p),Math.sin(p)],u=[-base[0]*Math.sin(p),-base[1]*Math.sin(p),Math.cos(p)];
  return [f,side.map((x,i)=>x*Math.cos(r)+u[i]*Math.sin(r)),u.map((x,i)=>x*Math.cos(r)-side[i]*Math.sin(r))];
}
/**
 * Draw a dimensioned miniature and return its selection bounds in CSS pixels.
 * project(east,north,up) includes the board camera and the scene's height scale.
 */
export function drawBoardVessel(ctx,v,project,opts={}){
  const xyz=[v.x||0,v.y||0,Number(v.z)||0],p=project(...xyz);
  if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.visible===false||p.depth!=null&&p.depth<.05)return null;
  const size=Math.max(.001,opts.exaggeration??opts.unitScale??1),vertical=opts.verticalScale??size;
  const ori=orientation(v),axis=ori.map((dir,j)=>{
    const a=xyz.map((n,i)=>n+dir[i]*.35*(j===2?vertical:size)),q=project(...a);
    return [(q.x-p.x)/.35,(q.y-p.y)/.35];
  });
  const ax=axis.map(q=>q[0]),ay=axis.map(q=>q[1]),scale=Math.max(Math.hypot(...ax),Math.hypot(...ay),.01);
  const axQ=ax.map(n=>quant(n/scale,.034)),ayQ=ay.map(n=>quant(n/scale,.034));
  const lighting=getSkyPreset(opts.sky||'clear'),sd=lighting.sunDirection;
  const light=ori.map(d=>quant(dot(d,[sd[0],-sd[2],sd[1]]),.16));
  const model=shape(v,!!opts.showKeel);
  const len=Math.max(v.length||2,v.beam||1),target=bound(Math.round(scale*len*1.48/32)*32,64,384),res=target/len;
  const water=opts.medium==='water';
  const key=[model.key,lighting.id,water,!!opts.mirrored,...axQ,...ayQ,...light,target].join('|');
  let stamp=images.get(key);if(!stamp)stamp=makeImage(ctx,model,axQ,ayQ,light,lighting,res,key,water,opts.mirrored);
  if(!stamp)return null;
  const x=p.x+stamp.x*scale,y=p.y+stamp.y*scale,w=stamp.w*scale,h=stamp.h*scale;
  if(opts.mirrored){
    if(!stamp.frame)stamp.frame=[0,0,stamp.cv.width,stamp.cv.height,-stamp.x*res,-stamp.y*res];
    const basis={x:p.x,y:p.y,xx:scale,xy:0,yx:0,yy:scale};
    opts.reflections.draw(ctx,stamp.cv,stamp.frame,basis,res,opts.camera,v,opts.time||0,opts.wave||0,opts.elevation);
    return null;
  }
  ctx.save();ctx.imageSmoothingEnabled=true;ctx.drawImage(stamp.cv,x,y,w,h);
  if(model.rotors.length){
    const time=opts.time||0,r=(v.beam||1.35)*.158;
    const at=(f,l,z)=>({x:p.x+ax[0]*f+ax[1]*l+ax[2]*z,y:p.y+ay[0]*f+ay[1]*l+ay[2]*z});
    model.rotors.forEach(([f,l,z],i)=>{
      const pt=at(f,l,z);ctx.save();ctx.translate(pt.x,pt.y);ctx.transform(ax[0],ay[0],ax[1],ay[1],0,0);
      ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.fillStyle='rgba(70,86,87,.14)';ctx.fill();
      ctx.rotate(time*(i%2?56:-56)+i*.57);
      for(let j=0;j<2;j++){
        ctx.beginPath();ctx.moveTo(r*.06,-r*.054);ctx.quadraticCurveTo(r*.54,-r*.13,r*.97,-r*.037);
        ctx.quadraticCurveTo(r*1.05,r*.014,r*.84,r*.072);ctx.lineTo(r*.1,r*.055);ctx.closePath();
        ctx.fillStyle='rgba(46,60,65,.78)';ctx.fill();ctx.rotate(Math.PI);
      }
      ctx.restore();
    });
  }
  ctx.restore();
  return {x:p.x,y:p.y,radius:Math.max(w,h)*.5,bounds:{x,y,width:w,height:h}};
}
