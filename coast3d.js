import * as THREE from './vendor/three.module.js';
import {MAPS} from './engine.mjs';
import {terrainHeight,coastalAppearance,boundedLandRadius} from './coastal-height.mjs';
export {terrainHeight} from './coastal-height.mjs';
import {buildPort} from './port3d.js';
import {buildVegetation} from './coast-vegetation.js';

const TAU=Math.PI*2;
function landGeometry(i,mapId){
  const pos=[],col=[],normals=[],idx=[];
  const nr=Math.ceil(Math.max(i.rx,i.ry)*.59),na=Math.max(88,Math.ceil(Math.max(i.rx,i.ry)*1.8));
  const color=new THREE.Color();
  function vertex(x,n,h){
    const e=.75,dx=(terrainHeight(i,x+e,n)-terrainHeight(i,x-e,n))/(2*e);
    const dn=(terrainHeight(i,x,n+e)-terrainHeight(i,x,n-e))/(2*e),len=Math.hypot(dx,dn,1);
    const surface=coastalAppearance(i,x,n,mapId,Math.hypot(dx,dn));
    const [r,g,b]=surface.color;color.setRGB(r/255,g/255,b/255,THREE.SRGBColorSpace);
    pos.push(x,h,-n);col.push(color.r,color.g,color.b);
    // Analytic surface-gradient normals remain continuous across radial mesh seams.
    normals.push(-dx/len,1/len,dn/len);
  }
  for(let k=0;k<=nr;k++){
    const radial=k===0?1.025:Math.max(.009,1-(k-1)/(nr-1)*.991);
    for(let j=0;j<na;j++){
      const a=TAU*j/na,rad=boundedLandRadius(i,a,mapId,radial);
      const x=i.x+rad*Math.cos(a),n=i.y+rad*Math.sin(a);
      vertex(x,n,terrainHeight(i,x,n));
    }
  }
  for(let k=0;k<nr;k++)for(let j=0;j<na;j++){
    const a=k*na+j,b=k*na+(j+1)%na,c=a+na,d=b+na;
    if((k+j)%2===0)idx.push(a,b,c,b,d,c);
    else idx.push(a,b,d,a,d,c);
  }
  const center=pos.length/3;vertex(i.x,i.y,terrainHeight(i,i.x,i.y));
  for(let j=0;j<na;j++)idx.push(nr*na+j,nr*na+(j+1)%na,center);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));geo.setIndex(idx);geo.computeBoundingSphere();
  return geo;
}
function rockMaterial(texture){
  const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.93,metalness:0});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.uRock={value:texture};
    shader.vertexShader=shader.vertexShader.replace('#include <common>',
      '#include <common>\nvarying vec3 vCoastPoint; varying vec3 vCoastNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoastPoint=position; vCoastNormal=normal;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
      '#include <common>\nvarying vec3 vCoastPoint; varying vec3 vCoastNormal; uniform sampler2D uRock;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 p=vCoastPoint,coastNormal=normalize(vCoastNormal);
        vec3 n=pow(abs(coastNormal),vec3(4.));
        n/=max(.001,n.x+n.y+n.z);
        vec3 grains=texture2D(uRock,vec2(p.z*.061,p.y*.119+p.z*.011)).rgb*n.x
                   +texture2D(uRock,p.xz*vec2(.060,.075)).rgb*n.y
                   +texture2D(uRock,vec2(p.x*.061,p.y*.119+p.x*.013)).rgb*n.z;
        vec3 coastPatch=texture2D(uRock,p.xz*.025+vec2(.011,-.008)*p.y).rgb;
        float coastFace=1.-smoothstep(.63,.965,abs(coastNormal.y));
        float mineral=clamp((grains.r-.51)*1.43+(grains.b-.48)*.23+(coastPatch.r-.51)*.42,-.66,.65);
        float drift=clamp((grains.g-.49)*.52+(coastPatch.g-.49)*.25,-.33,.30);
        float oxide=(coastPatch.b-.48)*(.05+.24*coastFace);
        diffuseColor.rgb*=vec3(1.+mix(drift,mineral,coastFace))+vec3(oxide,-.19*oxide,-.72*oxide);
        float coastWet=1.-smoothstep(.12,.90,p.y+.10*(grains.b-.5));
        float coastRelief=mix(grains.g*.057,grains.r*.245+coastPatch.r*.17,coastFace);
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor=mix(roughnessFactor,.60+grains.g*.10,coastWet);
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec3 coastDx=dFdx(-vViewPosition),coastDy=dFdy(-vViewPosition);
        vec3 coastAxis1=cross(coastDy,normal),coastAxis2=cross(normal,coastDx);
        float coastArea=dot(coastDx,coastAxis1);
        if(abs(coastArea)>1e-7){
          normal=normalize(abs(coastArea)*normal-sign(coastArea)*
            (dFdx(coastRelief)*coastAxis1+dFdy(coastRelief)*coastAxis2));
        }
      `);
  };
  mat.customProgramCacheKey=()=>'pelagic-triplanar-granite-3';
  return mat;
}
export function createCoast(mapId,options={}){
  const map=typeof mapId==='object'?mapId:(MAPS[mapId]||MAPS.harbor);
  const seed=map.id==='harbor'?853:map.id==='strait'?1134:321;
  const root=new THREE.Group();root.name=map.name+' · Coast';
  if(!map.islands.length){
    root.userData={land:[],heightAt:()=>-2.4,dispose:()=>root.removeFromParent()};
    return root;
  }
  const textures=[],loader=options.loader||new THREE.TextureLoader();
  const stone=loader.load(new URL('./assets/coast-stone.jpg',import.meta.url).href);
  stone.wrapS=stone.wrapT=THREE.RepeatWrapping;stone.anisotropy=4;
  textures.push(stone);
  const surface=rockMaterial(stone);
  const terrains=[];
  for(const island of map.islands){
    const m=new THREE.Mesh(landGeometry(island,map.id),surface);
    m.name='Coastal limestone';m.castShadow=true;m.receiveShadow=true;terrains.push(m);root.add(m);
  }
  const heightAt=(x,n)=>{
    let h=-2.4;
    for(const island of map.islands)h=Math.max(terrainHeight(island,x,n),h);
    return h;
  };
  const excludes=buildPort(root,map,(x,n)=>Math.max(0,heightAt(x,n)));
  buildVegetation(root,map,heightAt,excludes,loader,textures,seed);
  root.userData.land=terrains;
  root.userData.heightAt=heightAt;
  root.userData.dispose=()=>{
    const materials=new Set(),geometries=new Set();
    root.traverse(obj=>{
      if(obj.geometry)geometries.add(obj.geometry);
      if(obj.material)for(const m of(Array.isArray(obj.material)?obj.material:[obj.material]))materials.add(m);
      if(obj.isInstancedMesh)obj.dispose();
    });
    geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());
    root.removeFromParent();
  };
  return root;
}
