import * as THREE from './vendor/three.module.js';
import {coastalAppearance, terrainHeight, noise, mapEdgeDistance, boundedLandRadius} from './coastal-height.mjs';

const TAU=Math.PI*2;
function sequence(seed){
  return ()=>{seed|=0;seed=seed+0x6d2b79f5|0;let a=Math.imul(seed^seed>>>15,1|seed);a=a+Math.imul(a^a>>>7,61|a)^a;return((a^a>>>14)>>>0)/4294967296;};
}

// Lobes and forks are genuine closed surfaces. The two mesh layers of a woody
// plant use the same local axes so its branching scaffold is visible between leaves.
function surface(){
  const positions=[],colors=[],uvs=[],indices=[];
  return {
    vertex(x,y,z,color,u,v){positions.push(x,y,z);colors.push(color.r,color.g,color.b);uvs.push(u,v);return positions.length/3-1;},
    tri(a,b,c){indices.push(a,b,c);},
    quad(a,b,c,d){indices.push(a,b,c,b,d,c);},
    finish(){
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
      g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
      g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();return g;
    }
  };
}

function hummock(shape,center,scales,rng,tone,complexity=9){
  const [cx,cy,cz]=center,[w,h,d]=scales,rows=5,lon=complexity;
  const phase=rng()*TAU,p2=rng()*TAU,lean=(rng()-.18)*.26;
  const grid=[];const color=new THREE.Color();
  for(let j=0;j<=rows;j++){
    const lat=-Math.PI*.5+(Math.PI*j/rows),height=Math.sin(lat),ring=Math.max(.022,Math.cos(lat)),ids=[];
    for(let k=0;k<lon;k++){
      const a=k/lon*TAU;
      const outer=1+.12*Math.sin(3*a+phase+height)+.12*Math.sin(5*a+p2-height*.8)+.055*Math.cos(7*a-phase*.4);
      const x=cx+w*(Math.cos(a)*ring*outer+lean*(height+1)*.5),z=cz+d*Math.sin(a)*ring*outer;
      const y=cy+h*(height+.12*Math.sin(a*3+phase+lat*.7)*ring+.065*Math.cos(a*5-p2)*ring);
      const variation=.78+.21*(height*.5+.5)+.08*Math.cos(a*3+p2)+rng()*.075;
      color.copy(tone).multiplyScalar(variation);
      ids.push(shape.vertex(x,y,z,color,x*1.33+z*.31,y*1.43+z*1.07));
    }
    grid.push(ids);
  }
  for(let k=1;k<lon-1;k++){
    shape.tri(grid[0][0],grid[0][k],grid[0][k+1]);
    shape.tri(grid[rows][0],grid[rows][k+1],grid[rows][k]);
  }
  for(let j=0;j<rows;j++)for(let k=0;k<lon;k++){
    const n=(k+1)%lon;shape.quad(grid[j][k],grid[j+1][k],grid[j][n],grid[j+1][n]);
  }
}

function branch(shape,a,b,r0,r1){
  const A=new THREE.Vector3(...a),B=new THREE.Vector3(...b);
  const axis=new THREE.Vector3().subVectors(B,A).normalize(),u=new THREE.Vector3(0,0,1).cross(axis).normalize();
  const v=new THREE.Vector3().crossVectors(axis,u),sides=6,color=new THREE.Color(),ids=[];
  for(const [end,r] of [[A,r0],[B,r1]]){
    const ring=[];
    for(let i=0;i<sides;i++){
      const theta=i/sides*TAU,p=end.clone().addScaledVector(u,r*Math.cos(theta)).addScaledVector(v,r*Math.sin(theta));
      color.setHex(i%3===1?0x8b8270:i%3===2?0x736c59:0x635e50);
      ring.push(shape.vertex(p.x,p.y,p.z,color,i/sides,p.y));
    }
    ids.push(ring);
  }
  for(let i=0;i<sides;i++){
    const n=(i+1)%sides;shape.quad(ids[0][i],ids[0][n],ids[1][i],ids[1][n]);
  }
}

function broadleaf(seed){
  const rng=sequence(seed),leaves=surface(),wood=surface();
  const palette=[0x768c69,0x889a70,0x738d6f,0x93a079],color=new THREE.Color();
  const crook=[.13,1.12,-.05];branch(wood,[0,-.10,0],crook,.19,.11);
  for(let j=0;j<6;j++){
    const angle=j*2.40+rng()*.44,d=.55+rng()*.65,tip=[.39+d*Math.cos(angle),2.04+rng()*.68,d*Math.sin(angle)];
    const bend=[.15+.34*Math.cos(angle),1.47+rng()*.25,.35*Math.sin(angle)];
    branch(wood,crook,bend,.087,.063);branch(wood,bend,tip,.064,.026);
    for(let k=0;k<2;k++){
      const q=angle+(k===0?-.59:.48),leaf=[tip[0]+.42*Math.cos(q),tip[1]+.15+rng()*.36,tip[2]+.41*Math.sin(q)];
      branch(wood,tip,leaf,.032,.012);color.setHex(palette[Math.floor(rng()*palette.length)]);
      hummock(leaves,leaf,[.51+.31*rng(),.42+.24*rng(),.44+.28*rng()],rng,color,11);
    }
  }
  return [leaves.finish(),wood.finish()];
}

function scrub(seed){
  const rng=sequence(seed),shape=surface(),palette=[0x788962,0x889975,0x97a278,0x899671,0x7e997f];
  const tone=new THREE.Color();
  for(let k=0;k<5;k++){
    const a=k*2.4+rng()*.81,r=k===0?0:.34+.2*rng(),h=.24+.12*rng();
    tone.setHex(palette[Math.floor(rng()*palette.length)]);
    hummock(shape,[r*Math.cos(a),.09+h*.39,r*.83*Math.sin(a)],[.48+.29*rng(),h,.40+.22*rng()],rng,tone);
  }
  return shape.finish();
}

function outcrop(seed){
  const rng=sequence(seed),shape=surface(),n=11,theta=rng()*TAU,verts=[],color=new THREE.Color();
  const edge=Array.from({length:n},()=>.85+.27*rng());
  for(const [y,rad] of [[-.52,.64],[-.22,1],[.19,.95],[.40,.65],[.49,.10]]){
    const ring=[];
    for(let j=0;j<n;j++){
      const a=j*TAU/n,x=Math.cos(a)*rad*edge[j]-.23*y,z=Math.sin(a)*rad*edge[j],lift=y+.11*x-.065*z+.055*Math.sin(a*3+theta);
      color.setHex(0xb9b9a8).lerp(new THREE.Color(0x8f9b97),.27+.23*Math.sin(2*a+theta));
      color.multiplyScalar(.82+.13*(lift+.5)+.1*rng());
      ring.push(shape.vertex(x,lift,z,color,x+lift,z));
    }
    verts.push(ring);
  }
  for(let k=1;k<n-1;k++){
    shape.tri(verts[0][0],verts[0][k],verts[0][k+1]);
    shape.tri(verts[4][0],verts[4][k+1],verts[4][k]);
  }
  for(let j=0;j<verts.length-1;j++)for(let k=0;k<n;k++){
    const next=(k+1)%n;shape.quad(verts[j][k],verts[j+1][k],verts[j][next],verts[j+1][next]);
  }
  return shape.finish();
}

function sedge(seed){
  const rng=sequence(seed),shape=surface(),c=new THREE.Color();
  for(let j=0;j<14;j++){
    const a=j*2.4,dx=Math.cos(a),dz=Math.sin(a),r=.21*rng(),x=r*dx,z=r*dz,h=.34+.31*rng(),w=.020+.028*rng();
    const lean=.16+.24*rng(),mid=.43*lean;
    c.setHex(j%4===0?0xc6b979:j%4===1?0x8b9a72:0xa5ae82);
    const a0=shape.vertex(x-w*dz,0,z+w*dx,c,0,0),b0=shape.vertex(x+w*dz,0,z-w*dx,c,1,0);
    const a1=shape.vertex(x+mid*dx-w*.53*dz,h*.73,z+mid*dz+w*.53*dx,c,0,.7);
    const b1=shape.vertex(x+mid*dx+w*.53*dz,h*.73,z+mid*dz-w*.53*dx,c,1,.7);
    const tip=shape.vertex(x+lean*dx+.11,h,z+lean*dz,c,.5,1);
    shape.quad(a0,b0,a1,b1);shape.tri(a1,b1,tip);
  }
  return shape.finish();
}

export function buildVegetation(root,map,heightAt,excludes,loader,textures,seed){
  const rng=sequence(seed),mats=[[],[],[]],trees=[[],[],[]],stones=[[],[],[]],grasses=[];
  const texture=loader.load(new URL('./assets/coast-groundcover.webp',import.meta.url).href);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.anisotropy=4;textures.push(texture);
  const obj=new THREE.Object3D(),tint=new THREE.Color();
  const simpleMat=()=>new THREE.MeshStandardMaterial({vertexColors:true,roughness:.95});
  const leafMat=()=>new THREE.MeshStandardMaterial({vertexColors:true,map:texture,roughness:.95});
  function clear(x,n,r){return mapEdgeDistance(map,x,n)>r&&!excludes.some(p=>Math.hypot(p.x-x,p.north-n)<p.r+r);}
  function place(list,x,n,y,sx,sy,sz,yaw,color,ground=null){
    obj.position.set(x,y,-n);obj.rotation.set(0,yaw,0);
    if(ground){
      const dx=terrainHeight(ground,x+.5,n)-terrainHeight(ground,x-.5,n);
      const north=terrainHeight(ground,x,n+.5)-terrainHeight(ground,x,n-.5);
      const normal=new THREE.Vector3(-dx,1,north).normalize();
      obj.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),normal));
    }
    obj.scale.set(sx,sy,sz);obj.updateMatrix();
    list.push([obj.matrix.clone(),color.clone()]);
  }
  function batch(list,geo,mat,name){
    if(!list.length){geo.dispose();mat.dispose();return;}
    const mesh=new THREE.InstancedMesh(geo,mat,list.length);mesh.name=name;
    list.forEach(([matrix,color],i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,color);});
    mesh.castShadow=mesh.receiveShadow=true;mesh.computeBoundingSphere();root.add(mesh);
  }
  for(const i of map.islands){
    const area=Math.PI*i.rx*i.ry, strike=.35+.35*Math.sin(i.phase), canopies=[];
    const cap=Math.ceil(area*(map.id==='strait'?.00074:map.id==='islands'?.0009:.0016));
    const trials=Math.ceil(area*.225);
    for(let j=0;j<trials;j++){
      const x=i.x+(rng()*2-1)*i.rx*1.1,n=i.y+(rng()*2-1)*i.ry*1.08;
      const h=terrainHeight(i,x,n);
      if(h<.34||Math.abs(h-heightAt(x,n))>.3||!clear(x,n,1.25))continue;
      const z=coastalAppearance(i,x,n,map.id);
      const patch=noise(x*.040+i.phase,n*.059-5),density=.28+.66*patch;
      if(canopies.length<cap&&h>2.1&&z.grove>.22&&z.slope<.57&&rng()<z.grove*.24
        &&canopies.every(p=>(p[0]-x)**2+(p[1]-n)**2>7)){
        const s=(.76+rng()*.67)*(map.id==='islands'?.84:1),yaw=strike+(rng()-.5)*2.6;
        if(!clear(x,n,3.2*s))continue;
        tint.setRGB(.88+.20*rng(),.91+.16*rng(),.83+.20*rng());
        place(trees[j%3],x,n,h-.14,s,s*(.93+.18*rng()),s*(.90+.17*rng()),yaw,tint);canopies.push([x,n]);continue;
      }
      if(z.scrub>.095&&rng()<z.scrub*(.45+density*.90)){
        const w=.84+1.92*rng(),d=w*(.58+.35*rng()),a=strike+(rng()-.5)*1.4;
        if(!clear(x,n,w*1.55))continue;
        const level=.78+.26*rng();
        tint.setRGB(level*(.96+.10*rng()),level*(.97+.08*rng()),level*(.86+.19*rng()));
        place(mats[j%3],x,n,h-.08,w,.68+.74*rng(),d,a,tint,i);
      }else if(z.slope<.40&&z.sand<.88&&rng()<(.03+z.saltmarsh*.65+z.grass*.105)){
        tint.setRGB(.86+.16*rng(),.91+.12*rng(),.84+.14*rng());
        const scale=.64+.53*rng();place(grasses,x,n,h-.04,scale,scale,scale,rng()*TAU,tint);
      }
    }
    const strands=9+Math.ceil((i.rx+i.ry)*.21);
    for(let j=0;j<strands;j++){
      const a=rng()*TAU,r=boundedLandRadius(i,a,map),cx=i.x+(r-rng()*5)*Math.cos(a),cn=i.y+(r-rng()*5)*Math.sin(a);
      const lee=coastalAppearance(i,cx,cn,map.id,0).cove,angle=strike+(rng()-.5)*.68;
      for(let k=0;k<(lee>.65?3:7);k++){
        const along=(rng()-.5)*(4+3*rng()),across=(rng()-.5)*2.8;
        const x=cx+Math.cos(angle)*along-Math.sin(angle)*across,n=cn+Math.sin(angle)*along+Math.cos(angle)*across;
        const h=terrainHeight(i,x,n);if(h<-.20||h>i.height*.40||Math.abs(h-heightAt(x,n))>.23)continue;
        const size=(.25+1.55*rng()**2.1)*(1-.46*lee)*(map.id==='strait'?1.18:1),length=size*(1.04+.56*rng());
        if(!clear(x,n,length*1.45))continue;
        tint.setRGB(.90+.17*rng(),.91+.15*rng(),.90+.14*rng());
        place(stones[k%3],x,n,h-.02,size,.32+.66*size,length,Math.PI*.5-angle+(rng()-.5)*.52,tint);
      }
    }
  }
  for(let k=0;k<3;k++){
    const [crown,bark]=broadleaf(734+k*73);
    batch(trees[k],crown,leafMat(),'Wind-pruned broadleaf foliage');
    batch(trees[k],bark,simpleMat(),'Coastal broadleaf forked wood');
    batch(mats[k],scrub(744+k*139),leafMat(),'Maritime heather and salt scrub');
    batch(stones[k],outcrop(975+k*65),simpleMat(),'Bedded shore granite');
  }
  const grassMat=simpleMat();grassMat.side=THREE.DoubleSide;
  batch(grasses,sedge(652),grassMat,'Dune sedges and marram grass');
}
