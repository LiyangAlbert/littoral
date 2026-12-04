import * as THREE from './vendor/three.module.js';

const tau = 2 * Math.PI;
const upright = new THREE.Vector3(0, 1, 0);

function roofGeometry() {
  const a = [-.5, -.5, -.5], b = [.5, -.5, -.5], c = [0, .5, -.5];
  const d = [-.5, -.5, .5], e = [.5, -.5, .5], f = [0, .5, .5];
  const positions = [...a,...c,...b, ...d,...e,...f, ...a,...d,...f, ...a,...f,...c,
    ...b,...c,...f, ...b,...f,...e, ...a,...b,...e, ...a,...e,...d];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.computeVertexNormals();
  return geometry;
}

function batchFactory(root) {
  const pieces = new Map();
  const woodMetal = new THREE.MeshStandardMaterial({roughness:.86,metalness:.04,vertexColors:true});
  const coatedSteel = new THREE.MeshStandardMaterial({roughness:.58,metalness:.28,vertexColors:true});
  const roofing = new THREE.MeshStandardMaterial({roughness:.68,metalness:.18,vertexColors:true});
  const glass = new THREE.MeshStandardMaterial({roughness:.29,metalness:.24});
  const lantern = new THREE.MeshStandardMaterial({roughness:.3,emissive:0xeeb762,emissiveIntensity:.65});
  const objects = {
    box: [new THREE.BoxGeometry(1, 1, 1),woodMetal],
    window: [new THREE.BoxGeometry(1,1,1),glass],
    cylinder: [new THREE.CylinderGeometry(.5,.5,1,14),woodMetal],
    rod: [new THREE.CylinderGeometry(.5,.5,1,7),coatedSteel],
    cone: [new THREE.ConeGeometry(.5,1,16),woodMetal],
    taper: [new THREE.CylinderGeometry(.36,.5,1,24),woodMetal],
    roof: [roofGeometry(),roofing],
    lens: [new THREE.CylinderGeometry(.5,.5,1,16),lantern]
  };
  // Low-frequency occlusion on undersides is per vertex so coastal photo atlases
  // and the live renderer both retain the overhang and contact shading.
  for(const [geometry,material] of Object.values(objects)){
    if(!material.vertexColors)continue;
    const positions=geometry.getAttribute('position'),normals=geometry.getAttribute('normal');
    const tints=new Float32Array(positions.count*3);
    for(let i=0;i<positions.count;i++){
      const underside=Math.max(0,-normals.getY(i)),foot=Math.max(0,.42-positions.getY(i));
      const value=1-.105*underside-.046*foot;
      tints[i*3]=value;tints[i*3+1]=value;tints[i*3+2]=value+.009*underside;
    }
    geometry.setAttribute('color',new THREE.BufferAttribute(tints,3));
  }
  const temp = new THREE.Matrix4();
  const sz = new THREE.Vector3();
  function push(key,pos,quat,w,h,d,color) {
    if(!pieces.has(key)) pieces.set(key,[]);
    pieces.get(key).push([temp.compose(pos,quat,sz.set(w,h,d)).clone(),new THREE.Color(color)]);
  }
  function frame(x,north,base=0,bearing=0) {
    const a=bearing*Math.PI/180;
    const cos=Math.cos(a),sin=Math.sin(a);
    const q=new THREE.Quaternion().setFromAxisAngle(upright,-a);
    const at=(u,h,v)=>new THREE.Vector3(x+cos*u+sin*v,base+h,-north+sin*u-cos*v);
    function solid(type,u,h,v,w,height,length,color,tilt=0) {
      const orient = tilt ? q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),tilt)) : q;
      push(type,at(u,h,v),orient,w,height,length,color);
    }
    function strut(p0,p1,diameter,color,shape='rod') {
      const start=at(...p0),end=at(...p1);
      const direction=end.clone().sub(start);
      const height=direction.length();
      if(!height) return;
      const quat=new THREE.Quaternion().setFromUnitVectors(upright,direction.normalize());
      push(shape,start.lerp(end,.5),quat,diameter,height,diameter,color);
    }
    return {solid,strut,at};
  }
  function finish() {
    for(const [key,collection] of pieces) {
      const mesh=new THREE.InstancedMesh(...objects[key],collection.length);
      mesh.name='Harbor / '+key; mesh.castShadow=true; mesh.receiveShadow=true;
      for(let i=0;i<collection.length;i++){
        mesh.setMatrixAt(i,collection[i][0]);mesh.setColorAt(i,collection[i][1]);
      }
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor.needsUpdate=true;
      mesh.computeBoundingSphere();root.add(mesh);
    }
    for(const [key,[geo]] of Object.entries(objects)) if(!pieces.has(key)) geo.dispose();
  }
  return {frame,finish};
}

const colors = {
  stone:0x797a6e, concrete:0xc4bea8, iron:0x494c46, black:0x303a39, glass:0x416674,
  white:0xfff2d9, red:0xa14733, wood:0x635c4d, slate:0x5e7175, blue:0x899b99,
  ochre:0xb48c4c, lamp:0xffe1a2,green:0x718077, accent:0xe0af52
};

function pier(factory,dock,main,excludes) {
  const {solid,strut,at}=factory.frame(dock.x,dock.y,0,dock.bearing);
  const w=dock.width,l=dock.length,p=colors;
  solid('box',0,1.55,0,w,.8,l,0x817d70);
  solid('box',0,2,0,w+.15,.16,l+.1,0xc5bda3);
  for(const side of [-1,1]){
    solid('box',side*(w/2-.05),2.1,0,.16,.09,l,0xe4dcc7);
    solid('box',side*(w/2+.08),1.6,0,.24,.45,l,0x777b71);
    solid('box',side*(w/2+.115),1.36,0,.21,.075,l,0x535e57);
    for(let v=-l/2+2;v<l/2;v+=5.3){
      const u=side*(w/2-.36);
      const tide=.22+.08*Math.sin(v*.83+side*.77);
      solid('cylinder',u,(-3.9+tide)/2,v,.65,3.9+tide,.65,0x485951);
      solid('cylinder',u,tide+.115,v,.65,.23,.65,0x647069);
      solid('cylinder',u,(1.53+tide)/2,v,.65,1.07-tide,.65,p.wood);
      // A recessed mounting plate and raised rubber ribs break up the wet fender.
      solid('box',side*(w/2+.14),.75,v,.38,1.6,.72,p.black);
      for(const dv of [-.19,.19])solid('box',side*(w/2+.336),.78,v+dv,.056,1.36,.078,0x46514d);
      solid('box',side*(w/2+.23),1.53,v,.25,.08,.79,0x637068);
      solid('cylinder',u,2.27,v,.37,.37,.37,0x4e524c);
      solid('cylinder',u,2.46,v,.49,.12,.49,0x5d605a);
    }
  }
  for(let v=-l/2+1.5;v<l/2;v+=3.4)
    solid('box',0,2.09,v,w-.3,.022,.028,0x8c8c7c);
  for(const v of [-l*.22,l*.3]){
    for(const u of [-.29,.29]) strut([w/2+.27,-.23,v+u],[w/2+.27,2.51,v+u],.075,0xd6a754);
    for(let h=.06;h<2.5;h+=.35) strut([w/2+.27,h,v-.29],[w/2+.27,h,v+.29],.065,0xcdaa66);
  }
  // Compact service crane on the main quay. Braced truss, cable, and hook.
  if(main){
    const center=-l*.02, foot=-w*.20, z=2.1;
    solid('box',foot,z+.14,center,2.8,.28,3.2,p.iron);
    solid('cylinder',foot,z+.58,center,2.22,.65,2.22,p.ochre);
    for(const a of [-.83,.83])for(const b of [-.94,.94])
      strut([foot+a,z+.83,center+b],[foot+a*.55,z+5.65,center+b*.55],.22,0xbd9958);
    for(const a of [-.83,.83]) {
      strut([foot+a,z+1.08,center-.94],[foot+a*.55,z+5.45,center+.53],.11,p.iron);
      strut([foot+a,z+1.08,center+.94],[foot+a*.55,z+5.45,center-.53],.11,p.iron);
    }
    solid('box',foot,z+5.89,center,2.6,.48,2.8,p.ochre);
    solid('box',foot+.56,z+6.77,center-.38,1.15,1.47,1.43,0x9c9e89);
    solid('window',foot+.56,z+6.98,center+.34,.84,.72,.032,0x34505a);
    solid('box',foot+.56,z+7.55,center-.38,1.29,.13,1.56,p.iron);
    const start=[foot-.12,z+6.22,center+.2],end=[foot+4.5,z+10.64,center+3.7];
    for(const side of [-.32,.32])
      strut([start[0]+side,start[1],start[2]],[end[0]+side*.30,end[1],end[2]],.15,0xc6a061);
    strut([start[0],start[1]+.84,start[2]],[end[0],end[1]+.22,end[2]],.15,0xccaa6b);
    for(let j=0;j<6;j++){
      const u=j/6,v=(j+1)/6;
      const point=(t,height)=>[start[0]+(end[0]-start[0])*t,start[1]+(end[1]-start[1])*t+height,start[2]+(end[2]-start[2])*t];
      strut(point(u,(j%2)*.49),point(v,((j+1)%2)*.49),.085,p.iron);
    }
    strut(end,[end[0],z+3.2,end[2]],.045,p.black);
    solid('box',end[0],z+3.03,end[2],.26,.39,.33,p.ochre);
  }
  for(let v=-l/2;v<=l/2;v+=w*.86){
    const point=at(0,0,v);excludes.push({x:point.x,north:-point.z,r:w*.86});
  }
}

function warehouse(factory,dock,heightAt,excludes) {
  const direction=dock.bearing*Math.PI/180, offset=dock.length*.30;
  const seaward=heightAt(dock.x+Math.sin(direction)*offset,dock.y+Math.cos(direction)*offset)<heightAt(dock.x-Math.sin(direction)*offset,dock.y-Math.cos(direction)*offset)?1:-1;
  const site={x:dock.x+Math.sin(direction)*offset*seaward,n:dock.y+Math.cos(direction)*offset*seaward,max:2.11};
  const {solid,strut}=factory.frame(site.x,site.n,site.max,dock.bearing);
  const p=colors,w=Math.min(5.8,dock.width-.8),l=Math.min(13.2,dock.length*.36),h=3.5;
  solid('box',0,.10,0,w+.4,.22,l+.45,p.concrete);
  solid('box',0,h*.5+.15,0,w,h,l,0xb8b3a0);
  solid('roof',0,h+.92,0,w+.87,1.64,l+.86,0x637a78);
  solid('box',0,h+1.74,0,.16,.15,l+.98,0x7f8f89);
  for(let i=-l/2+.35;i<l/2;i+=1.05){
    strut([-w/2-.43,h+.10,i],[0,h+1.74,i],.045,0x7f8c81);
    strut([0,h+1.74,i],[w/2+.43,h+.1,i],.045,0x748680);
  }
  for(const side of [-1,1]){
    for(let z=-l*.34;z<l*.5;z+=2.25){
      solid('box',side*(w/2+.025),2.69,z,.08,1.28,1.69,p.white);
      solid('window',side*(w/2+.086),2.69,z,.05,.96,1.38,p.glass);
      solid('box',side*(w/2+.1),2.69,z,.06,1.04,.056,p.white);
    }
    solid('box',0,1.52,side*(l/2+.02),3.65,2.98,.11,p.iron);
    solid('box',0,1.53,side*(l/2+.09),3.29,2.7,.08,0x828980);
    for(let h=.43;h<2.9;h+=.27)solid('box',0,h,side*(l/2+.14),3.2,.036,.026,0xa1a696);
  }
  excludes.push({x:site.x,north:site.n,r:10.4});
}

function lighthouse(factory,map,heightAt,excludes) {
  // A seaward shoulder, near enough to the bay for its silhouette to read clearly.
  const mainland = map.id==='harbor'?map.islands[2]:map.id==='strait'?map.islands[0]:map.islands[3];
  let site=null;
  for(let i=0;i<110;i++){
    const a=-Math.PI*.78+Math.sin(i*2.32)*.91, r=.28+(i%9)*.032;
    const x=mainland.x+Math.cos(a)*mainland.rx*r,n=mainland.y+Math.sin(a)*mainland.ry*r;
    const h=heightAt(x,n);if(h<1)continue;
    const samples=Array.from({length:8},(_,j)=>heightAt(x+Math.cos(j*tau/8)*3,n+Math.sin(j*tau/8)*3));
    const score=h*.78 - (Math.max(...samples)-Math.min(...samples))*1.04 - Math.abs(r-.42)*5;
    if(!site || score>site.score)site={x,n,h,top:Math.max(h,...samples),score};
  }
  if(!site) return;
  const p=colors,{x,n,top}=site;
  const {solid,strut}=factory.frame(x,n,top);
  solid('cylinder',0,-1.01,0,6.8,2.6,6.8,p.stone);
  solid('cylinder',0,.34,0,6.6,.20,6.6,p.concrete);
  solid('cylinder',0,.77,0,4.97,.74,4.97,0xc6c4ac);
  solid('taper',0,6.23,0,4.7,10.35,4.7,0xf0ebd7);
  solid('taper',0,11.41,0,3.40,.40,3.40,0xb68b73);
  solid('cylinder',0,11.78,0,3.74,.38,3.74,0xe3d4b8);
  solid('cylinder',0,12.08,0,4.63,.23,4.63,p.iron);
  solid('cylinder',0,12.26,0,4.48,.15,4.48,0xc4b79c);
  for(let i=0;i<22;i++){
    const a=i/22*tau,b=(i+1)/22*tau,r=2.11;
    const uu=r*Math.cos(a),v=r*Math.sin(a),u2=r*Math.cos(b),v2=r*Math.sin(b);
    strut([uu,12.30,v],[uu,13.17,v],.069,p.iron);
    for(const h of [12.75,13.17])strut([uu,h,v],[u2,h,v2],.087,p.iron);
  }
  solid('cylinder',0,12.58,0,2.86,.42,2.86,p.red);
  solid('lens',0,13.52,0,1.74,1.58,1.74,p.lamp);
  for(let i=0;i<12;i++){
    const a=i/12*tau,b=(i+1)/12*tau,r=1.30;
    strut([r*Math.cos(a),12.79,r*Math.sin(a)],[r*Math.cos(a),14.38,r*Math.sin(a)],.089,p.iron);
    strut([r*Math.cos(a),13.54,r*Math.sin(a)],[r*Math.cos(b),13.54,r*Math.sin(b)],.06,p.iron);
  }
  solid('cylinder',0,14.39,0,2.97,.22,2.97,0x803e34);
  solid('cone',0,15.01,0,3.18,1.15,3.18,0xb65e46);
  solid('rod',0,15.85,0,.105,.67,.105,0x6c5d4a);
  solid('rod',0,16.15,0,.23,.17,.23,0xb7a26c);
  solid('box',0,1.68,-2.14,1.15,2.35,.17,0x63736c);
  for(let i=0;i<3;i++){
    const height=3.92+i*2.55, r=2.2-.061*height;
    solid('window',0,height,-r,.53,.91,.17,p.glass);
    solid('box',0,height-.46,-r-.02,.69,.1,.32,p.white);
  }
  excludes.push({x,north:n,r:6.9});
  // Place the keeper's cottage on a dry shoulder, with a short footpath to the tower.
  let cottage=null;
  for(let j=0;j<24;j++){
    const angle=j*tau/24;
    const cx=x+Math.cos(angle)*10.3,cn=n+Math.sin(angle)*10.3;
    const levels=[[-2.6,-2],[-2.6,2],[2.6,-2],[2.6,2],[0,0]].map(([a,b])=>heightAt(cx+a,cn+b));
    const lo=Math.min(...levels),hi=Math.max(...levels);
    if(lo<1 || hi-lo>3.1)continue;
    const score=hi-lo+Math.abs(hi-top)*.2;
    if(!cottage||score<cottage.score)cottage={cx,cn,lo,hi,score};
  }
  if(cottage){
    const {cx,cn,lo,hi}=cottage;
    const base=hi+.04;
    const {solid:piece}=factory.frame(cx,cn,base);
    const plinth=base-lo+.3;
    piece('box',0,-plinth/2,0,5.7,plinth,4.8,0x8c8c7b);
    piece('box',0,1.19,0,5.2,2.38,4.3,0xe8ddc6);
    piece('roof',0,3.14,0,5.75,1.52,4.89,0x9c6550);
    piece('box',-.97,3.70,.5,.46,1.43,.62,0xa18572);
    piece('box',-.97,4.43,.5,.57,.14,.73,p.iron);
    piece('box',.5,1,-2.17,1.04,2.00,.11,0x526864);
    for(const u of [-1.45,1.76]){
      piece('window',u,1.39,-2.18,.73,.89,.09,p.glass);
      piece('box',u,.91,-2.21,.9,.12,.16,p.white);
    }
    for(const side of [-1,1])for(const v of [-.96,.99]){
      piece('window',side*2.62,1.42,v,.1,.8,.8,p.glass);
      piece('box',side*2.64,1.0,v,.16,.10,1,p.white);
    }
    for(let k=1;k<=9;k++){
      const t=k/12;
      const px=x+(cx-x)*t,pn=n+(cn-n)*t;
      const ground=heightAt(px,pn);
      factory.frame(px,pn,ground).solid('cylinder',0,.055,0,1.65,.19,1.65,0xacaa90);
    }
    excludes.push({x:cx,north:cn,r:5.1});
  }
}

/** Add static port structures and return vegetation-exclusion discs in map coordinates. */
export function buildPort(root,map,heightAt) {
  const factory=batchFactory(root), exclusions=[];
  for(let i=0;i<map.docks.length;i++) pier(factory,map.docks[i],i===0 && map.id==='harbor',exclusions);
  if(map.docks.length) warehouse(factory,map.docks[0],heightAt,exclusions);
  lighthouse(factory,map,heightAt,exclusions);
  factory.finish();
  return exclusions;
}
