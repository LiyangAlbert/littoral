// East, up, and negative north are the Three.js axes. All distances are in metres.
import * as THREE from './vendor/three.module.js';
import { MAPS, waterDepth } from './engine.mjs';
import {createSurfaceWaves} from './surface-wave.mjs';
import {seabedDepth} from './offshore-depth.mjs';
import { getSkyPreset } from './sky-presets.js';

const SUN = new THREE.Vector3(.46,.44,-.77).normalize();
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

const skyFunctions = `
uniform sampler2D skyAtlas;
uniform float skyReady;
uniform vec3 sunDir;
uniform float clock;
uniform float underwater;
uniform vec3 haze;
uniform vec3 mediumColor;
uniform vec3 solarColor;
uniform float directStrength;
const float PI=3.141592654;
// Six view-independent cube faces. Clamp within the face to avoid sampling its unrelated neighbour.
vec2 cubeUV(vec3 d){
  vec3 ab=abs(d);vec2 st;float face;
  if(ab.x>ab.y && ab.x>ab.z){face=d.x>0.?0.:1.;st=d.yz/ab.x;}
  else if(ab.y>ab.z){face=d.y>0.?2.:3.;st=d.xz/ab.y;}
  else{face=d.z>0.?4.:5.;st=d.xy/ab.z;}
  st=clamp(st*.5+.5,vec2(.5/448.),vec2(1.-.5/448.));
  return vec2((mod(face,3.)+st.x)/3.,(floor(face/3.)+st.y)/2.);
}
vec3 atmosphere(vec3 d,bool showDisc){
  if(skyReady>.5){
    vec3 lit=5.*pow(texture2D(skyAtlas,cubeUV(d)).rgb,vec3(2.25));
    // The directional BRDF handles the unresolved solar disc in surface reflection.
    return showDisc?lit:min(lit,vec3(1.8));
  }
  float up=max(0.,d.y),cs=max(0.,dot(d,sunDir));
  return mix(haze,haze*vec3(.19,.43,.84),pow(up,.45))
        +solarColor*directStrength*(.18*pow(cs,27.)+.22*pow(cs,320.));
}
`;

const skyVertex=`
varying vec3 skyDirection;
void main(){
  skyDirection=position;
  vec4 clip=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position,1.);
  gl_Position=clip.xyww;
}`;
const skyFragment=`
varying vec3 skyDirection;
${skyFunctions}
void main(){
  vec3 d=normalize(skyDirection);
  vec3 color=atmosphere(d,true);
  if(underwater>.5)color=mediumColor;
  gl_FragColor=vec4(color,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// The packed chart is interpolated continuously on the GPU; outside the survey bounds the bed
// deepens to an offshore shelf. The operating area uses the engine's exact depth function.
const commonOcean=`
uniform sampler2D bathMap;
uniform sampler2D slopeMap;
uniform sampler2D lightMap;
uniform sampler2D sandMap;
uniform vec2 chartSize;
uniform float chartDepth;
uniform float oceanKind;
uniform vec3 bodyTint;
uniform float seaState;
uniform float clarity;
uniform vec2 wind;
uniform sampler2D shadowTex;
uniform mat4 shadowMatrix;
uniform float hasShadow;
uniform float shadowRadius;
`;
const depthFunctions=`
vec2 chartUV(vec2 p){return p/chartSize+.5;}
vec4 sampleChart(vec2 p) {
  vec2 uv=chartUV(p);
  vec4 c=texture2D(bathMap,clamp(uv,vec2(.001),vec2(.999)));
  float excess=length(max(abs(p)-chartSize*.5,0.));
  if(excess>0. && oceanKind>.5){
    vec2 q=vec2(p.x,-p.y);float bath;
    if(oceanKind<1.5){
      vec2 r=(q-vec2(-93.,99.))/vec2(108.,94.);
      bath=32.+4.7*sin(q.x/90.+.4)*cos(q.y/85.)+2.2*cos((q.x+q.y)/110.)-13.*exp(-dot(r,r));
    }else{
      vec2 rot=vec2(dot(q,vec2(.8,.6)),dot(q,vec2(-.6,.8)));
      vec2 a=(rot-vec2(33.,96.))/vec2(85.,26.),b=(rot-vec2(-125.,102.))/vec2(47.,21.),e=(rot-vec2(111.,-92.))/vec2(59.,26.);
      bath=max(.75,15.8+1.05*sin(q.x/52.+q.y/38.)-14.8*exp(-dot(a,a))-14.*exp(-dot(b,b))-12.8*exp(-dot(e,e)));
    }
    c.r=bath/chartDepth;
  }
  return c;
}
float castShade(vec3 p){
  if(hasShadow < .5)return 1.;
  vec4 q=shadowMatrix*vec4(p,1.);vec3 uv=q.xyz/q.w;
  if(any(lessThan(uv,vec3(0.)))||any(greaterThan(uv,vec3(1.))))return 1.;
  vec2 offset=vec2(shadowRadius,.76*shadowRadius);
  float a=unpackRGBAToDepth(texture2D(shadowTex,uv.xy+offset));
  float b=unpackRGBAToDepth(texture2D(shadowTex,uv.xy-offset));
  return .57+.215*step(uv.z-.0017,a)+.215*step(uv.z-.0017,b);
}`;
const waveFunctions=`
mat2 spin(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
vec3 gravityWave(vec2 p,vec2 dir,float k,float a,float ph,float t){
  float argument=k*dot(p,dir)-sqrt(9.81*k)*t+ph;
  return vec3(a*sin(argument),dir*(a*k*cos(argument)));
}
vec3 surfaceShape(vec2 p,float t,float height,vec4 spectrum) {
  vec2 dir=spectrum.xy;
  return height*(gravityWave(p,dir,spectrum.z,.34,spectrum.w,t)+
    gravityWave(p,spin(.64)*dir,spectrum.z*1.75,.14,spectrum.w*.5,t));
}`;

const waterVertex=`
uniform float clock;
uniform float seaState;
uniform vec2 wind;
uniform mat4 mirrorProjection;
uniform vec4 swell;
varying vec3 point;
varying vec2 gravitySlope;
varying vec4 mirrorCoord;
varying vec4 screenCoord;
${waveFunctions}
void main(){
  vec3 p=(modelMatrix*vec4(position,1.)).xyz;
  vec3 shape=surfaceShape(p.xz,clock,seaState,swell);
  p.y+=shape.x;
  point=p;
  gravitySlope=shape.yz;
  mirrorCoord=mirrorProjection*vec4(p,1.);
  screenCoord=projectionMatrix*viewMatrix*vec4(p,1.);
  gl_Position=screenCoord;
}`;

const bedFunctions=`
vec3 bottomPigment(vec2 p,vec4 data,float t){
   vec2 d=texture2D(slopeMap,p*.013).rg-.5;
   float sand=texture2D(sandMap,p*.077+d*.08).g;
   float sm=texture2D(slopeMap,p*.018+vec2(.17,.41)).a;
   float weed=smoothstep(.52,.79,data.g*.82+sm*.18);
   vec3 ground=mix(vec3(.62,.59,.39),vec3(.14,.25,.17),weed);
   ground*=.67+.63*sand;
   float a=texture2D(lightMap,p*.065+d*.13+vec2(t*.009,-t*.007)).r;
   float b=texture2D(lightMap,p*.092-d*.17+vec2(-t*.007,t*.009)).r;
   float focal=pow(max(a,b),2.)*(.34+.75*min(seaState,1.));
   float depth=data.r*chartDepth;
   return ground*bodyTint*(.94+focal*2.9*exp(-depth*.063)*smoothstep(.005,.12,seaState));
}`;

// First-order in-scattering in the water column. The integrated sunlight samples
// follow the illumination direction back to the moving surface caustic field.
const columnLight=`
vec3 forwardScatter(vec3 endPoint,float t) {
  vec3 ray=endPoint-cameraPosition;
  float path=min(length(ray),125.);
  vec3 viewDir=normalize(ray+vec3(.001,0.,0.));
  float phase=.22+.78*pow(max(dot(viewDir,sunDir),0.),3.);
  float density=mix(.056,.020,clarity);
  float total=0.;
  for(int i=0;i<6;i++){
    float travel=(float(i)+.5)*path/6.;
    vec3 pos=cameraPosition+travel*viewDir;
    float depth=max(0.,-pos.y),toSun=depth/max(.3,sunDir.y);
    vec2 source=pos.xz+sunDir.xz*toSun;
    float focused=texture2D(lightMap,source*.020+vec2(t*.003,-t*.002)).r;
    total+=(.20+.80*focused)*exp(-density*travel-toSun*.037);
  }
  return vec3(.10,.28,.27)*mix(vec3(1.),solarColor,.55)*directStrength*(path*density/6.)*phase*total*(1.-smoothstep(85.,210.,length(ray)));
}
`;

const waterFragment=`
#include <packing>
${commonOcean}
${skyFunctions}
${depthFunctions}
${bedFunctions}
uniform sampler2D reflectionMap;
uniform sampler2D reflectionDepth;
uniform mat4 mirrorProjection;
uniform mat4 mirrorInverse;
uniform vec2 reflectionPixel;
uniform sampler2D transmissionMap;
uniform float hasReflection;
uniform float hasTransmission;
uniform float sectionEnabled;
uniform vec4 sectionPlane;
varying vec3 point;
varying vec2 gravitySlope;
varying vec4 mirrorCoord;
varying vec4 screenCoord;
${columnLight}
void main(){
    if(sectionEnabled>.5 && dot(sectionPlane.xyz,point)+sectionPlane.w<0.)discard;
    vec2 p=point.xz;
    vec4 chart=sampleChart(p);
    float depth=chart.r*chartDepth;
    vec3 toEye=cameraPosition-point;
    float range=length(toEye);
    vec3 V=toEye/max(range,.001);
    vec2 dir=wind;
    vec2 ortho=vec2(-dir.y,dir.x);
    vec2 surface=vec2(dot(p,dir),dot(p,ortho));
    vec4 g1=texture2D(slopeMap,surface*.034+vec2(-clock*.019,clock*.0014));
    vec2 warp=(g1.ba-.5)*.042;
    vec4 g2=texture2D(slopeMap,surface*vec2(.092,.082)+warp+vec2(-clock*.033,clock*.010));
    vec2 fine=(texture2D(slopeMap,surface.yx*.20-warp+vec2(clock*.017,-clock*.04)).ba-.5)*2.;
    float microfade=1.-smoothstep(85.,560.,range);
    vec2 s1=(g1.rg-.5)*2.; vec2 s2=(g2.ba-.5)*2.;
    vec2 slope=(s1*.55+s2*.39+fine*.22*microfade)*(.24+.25*sqrt(seaState))*smoothstep(.001,.12,seaState);
    slope*=mix(1.,.30,smoothstep(400.,2600.,range));
    vec2 slopes=slope.x*dir+slope.y*ortho+gravitySlope;
    vec3 N=normalize(vec3(-slopes.x,1.,-slopes.y));
    if(underwater>.5)N=-N;
    float ndv=max(.015,dot(N,V));
    float fresnel=.021+(1.-.021)*pow(1.-ndv,5.);
    vec3 R=reflect(-V,N);
    vec3 litSky=atmosphere(normalize(vec3(R.x,abs(R.y),R.z)),false);
    if(hasReflection>.5 && underwater<.5){
      vec2 uv=mirrorCoord.xy/mirrorCoord.w;
      float depthSample=texture2D(reflectionDepth,uv).r;
      // The sampled mirror depth gives the object-to-water distance. Reflections stay
      // attached at the hull and disperse progressively toward the reflected superstructure.
      vec4 hit=mirrorInverse*vec4(uv,depthSample,1.);
      float travel=depthSample<.99997?clamp(length(hit.xyz/max(hit.w,1.e-6)-point),.03,65.):clamp(range*.24,2.,15.);
      vec2 objectSlope=gravitySlope+slope.x*dir*.52+slope.y*ortho*.52;
      vec3 flatRay=reflect(-V,vec3(0.,1.,0.)),rippleRay=reflect(-V,normalize(vec3(-objectSlope.x,1.,-objectSlope.y)));
      vec4 a=mirrorProjection*vec4(point+flatRay*travel,1.),b=mirrorProjection*vec4(point+rippleRay*travel,1.);
      vec2 shift=b.xy/max(b.w,.001)-a.xy/max(a.w,.001);
      vec2 coord=uv+clamp(shift,vec2(-.065),vec2(.065));
      float border=smoothstep(0.,.02,min(min(coord.x,coord.y),min(1.-coord.x,1.-coord.y)));
      float blur=clamp((.12+1.9*seaState)*travel/max(range,2.)*35.,.25,2.8);
      vec2 r=reflectionPixel*blur;
      // Premultiplied coverage survives trilinear downsampling at silhouette edges.
      vec4 object=texture2D(reflectionMap,coord)*.40;
      object+=(texture2D(reflectionMap,coord+vec2(r.x,r.y*.36))+texture2D(reflectionMap,coord-vec2(r.x,r.y*.36)))*.17;
      object+=(texture2D(reflectionMap,coord+vec2(-r.x*.31,r.y))+texture2D(reflectionMap,coord-vec2(-r.x*.31,r.y)))*.13;
      litSky=litSky*(1.-object.a*border)+object.rgb*border;
    }
    if(underwater>.5) {
      // Viewing the sky from the water column. Beyond the critical angle the lower
      // hemisphere is reflected back toward the seabed (Snell's window).
      vec3 airDir=refract(-V,N,1.333);
      float airLength=dot(airDir,airDir);
      float opticalPath=depth/max(.20,-R.y);
      vec2 bedPos=p+R.xz*opticalPath;
      vec3 bed=bottomPigment(bedPos,sampleChart(bedPos),clock);
      vec3 seaBody=mediumColor*vec3(1.35,1.28,1.17);
      vec3 bedT=exp(-vec3(.114,.051,.037)*opticalPath*mix(1.76,.73,clarity));
      vec3 reflected=seaBody*(1.-bedT)+bed*bedT;
      float rim=exp(-abs(ndv-.661)*19.);
      reflected+=vec3(.024,.10,.115)*rim+vec3(.008,.025,.027)*s1.y;
      vec3 col=reflected;
      if(airLength>.000001){
        vec3 aboveDir=normalize(airDir);
        vec3 air=atmosphere(aboveDir,true);
        float fs=.022+.978*pow(1.-clamp(aboveDir.y,0.,1.),5.);
        col=mix(air*.87,reflected,clamp(fs,.05,.98));
      }
      vec3 medium=mediumColor;
      vec3 viewT=exp(-vec3(.095,.043,.028)*range*mix(1.73,.69,clarity));
      col=mix(medium,col,viewT)+forwardScatter(point,clock);
      gl_FragColor=vec4(col,1.);
    }else{
      vec3 refractDir=refract(-V,N,1./1.333);
      float travelled=depth/max(.35,-refractDir.y);
      vec2 hit=p+refractDir.xz*travelled;
      vec4 bedChart=sampleChart(hit);travelled=mix(travelled,bedChart.r*chartDepth/max(.35,-refractDir.y),.56);
      vec3 T=exp(-vec3(.138,.061,.044)*travelled*mix(2.58,.65,clarity));
      float transmission=clamp(dot(T,vec3(.42,.44,.14))*.82,0.,.9);
      vec3 bottom=bottomPigment(hit,bedChart,clock);
      float shadow=castShade(point);
      vec3 scattering=mix(vec3(.008,.135,.165),vec3(.018,.235,.214),exp(-depth*.10));
      float openWater=smoothstep(9.,27.,depth);
      scattering*=bodyTint*(.9+.22*chart.b+.055*openWater*s1.x);
      // Surface glints follow the slope distribution; the broader lobe preserves the
      // soft warm sheen from low-frequency water even when capillaries are subpixel.
      vec3 H=normalize(sunDir+V);
      float ndh=max(0.,dot(H,N));
      float dotSun=max(0.,dot(N,sunDir));
      float sunF=.022+.978*pow(1.-max(0.,dot(V,H)),5.);
      float broad=pow(ndh,70.)*.24;
      float rough=mix(.040,.076,clamp(seaState+.12,0.,1.));
      // Integrate the slope distribution across a screen pixel at shallow sight angles.
      rough+=.043*smoothstep(55.,420.,range);
      float rough2=rough*rough;
      float denominator=ndh*ndh*(rough2-1.)+1.;
      float ggx=rough2/(PI*denominator*denominator);
      float glint=min(4.0,ggx*sunF*.70/(.30+ndv))+broad;
      vec3 sunColor=solarColor*directStrength*glint*dotSun*shadow*.78;
      vec3 residual=max(T-vec3(transmission),vec3(0.))*bottom;
      vec3 filtered=(vec3(1.)-T)*scattering*mix(.73,1.,shadow)+residual;
      if(hasTransmission>.5){
        vec2 screenUv=screenCoord.xy/screenCoord.w*.5+.5;
        vec2 offset=slopes*(.009+.014*min(depth*.1,1.));
        filtered=(vec3(1.)-T)*scattering+texture2D(transmissionMap,clamp(screenUv+offset,vec2(.001),vec2(.999))).rgb*T;
        transmission=0.;
      }
      float surfF=clamp(fresnel+(.032+.014*max(s1.x,0.))*microfade,0.,1.);
      float alpha=1.-(1.-surfF)*transmission;
      vec3 premul=(1.-surfF)*filtered+surfF*litSky+sunColor;
      vec3 col=premul/max(alpha,.02);
      // Thin, irregular lines of wash on the intertidal shelf.
      float foamWidth=mix(.26,.93,clamp(seaState,0.,1.));
      float foam=(1.-smoothstep(.06,foamWidth,depth))*(.44+.55*g2.r)*smoothstep(.0,.12,seaState);
      col=mix(col,vec3(.75,.87,.83),foam*.69);
      float hazeAmount=1.-exp(-pow(max(range-110.,0.)*.00041,1.42));
      col=mix(col,haze,hazeAmount*.88);
      gl_FragColor=vec4(col,mix(alpha,1.,max(hazeAmount,foam)));
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}`;

const bedVertex=`
varying vec3 point;
varying vec3 nrm;
void main() {
   point=(modelMatrix*vec4(position,1.)).xyz;
   nrm=normalize(mat3(modelMatrix)*normal);
   gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
}`;
const bedFragment=`
#include <packing>
${commonOcean}
${depthFunctions}
${bedFunctions}
uniform float clock;
uniform float underwater;
uniform vec3 sunDir;
uniform vec3 mediumColor;
uniform vec3 solarColor;
uniform float directStrength;
${columnLight}
varying vec3 point;
varying vec3 nrm;
void main(){
  vec4 chart=sampleChart(point.xz);
  vec3 color=bottomPigment(point.xz,chart,clock);
  float d=max(0.,-point.y),light=.63+.48*max(0.,dot(normalize(nrm),sunDir));
  float occlusion=castShade(point);
  vec3 incoming=mix(vec3(1.),vec3(.56,.92,.96),1.-exp(-d*.090));
  color*=incoming*light*(.65+.35*occlusion);
  if(underwater>.5){
    float path=length(cameraPosition-point);
    vec3 T=exp(-vec3(.082,.040,.030)*path*mix(2.0,.69,clarity));
    color=mix(mediumColor,color,T)+forwardScatter(point,clock);
  }
  gl_FragColor=vec4(color,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function gridGeometry(xs,zs,height=()=>0){
  const nx=xs.length,nz=zs.length,verts=new Float32Array(3*nx*nz);
  const indices=new Uint32Array(6*(nx-1)*(nz-1));
  for(let k=0,j=0;j<nz;j++)for(let i=0;i<nx;i++){
    verts[k++]=xs[i];verts[k++]=height(xs[i],zs[j]);verts[k++]=zs[j];
  }
  let k=0;
  for(let j=0;j<nz-1;j++)for(let i=0;i<nx-1;i++){
    const a=nx*j+i,b=a+1,c=a+nx,d=c+1;
    indices.set([a,c,b,b,c,d],k);k+=6;
  }
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(verts,3));
  geo.setIndex(new THREE.BufferAttribute(indices,1));geo.computeVertexNormals();geo.computeBoundingSphere();return geo;
}
function oceanGrid(count=146){
  const half=Math.floor(count/2);
  return Array.from({length:half*2+1},(_,i)=>{
    const u=(i-half)/half;
    const outer=clamp((Math.abs(u)-.82)/.18,0,1);
    return u*540 + Math.sign(u)*Math.pow(outer,3)*8500;
  });
}

function loadTile(loader,file,panorama=false){
  const texture=loader.load(new URL('./assets/ocean/'+file,import.meta.url).href);
  texture.colorSpace=THREE.NoColorSpace;
  texture.wrapS=THREE.RepeatWrapping;texture.wrapT=panorama?THREE.ClampToEdgeWrapping:THREE.RepeatWrapping;
  texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps=true;texture.anisotropy=2;
  return texture;
}
function bathymetry(id){
  const map=MAPS[id],width=map.width+240,height=map.height+240,limit=Math.max(52,map.depth*1.5),n=192;
  const bytes=new Uint8Array(n*n*4);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=((i+.5)/n-.5)*width,z=((j+.5)/n-.5)*height;
    const depth=seabedDepth(map,x,-z);
    const shelf=.50+.11*Math.sin(x*.038+z*.029+1.7*Math.sin(x*.019))+
      .14*Math.sin(x*.057-z*.069)+.095*Math.sin(z*.15+x*.093)+.055*Math.sin(x*.21+z*.119);
    const colorVariation=.50+.26*Math.sin(x*.011-z*.016)+.16*Math.cos(x*.039+z*.022);
    const k=(j*n+i)*4;bytes[k]=Math.round(clamp(depth/limit,0,1)*255);bytes[k+1]=Math.round(clamp(shelf,0,1)*255);
    bytes[k+2]=Math.round(clamp(colorVariation,0,1)*255);bytes[k+3]=255;
  }
  const texture=new THREE.DataTexture(bytes,n,n,THREE.RGBAFormat);
  texture.magFilter=texture.minFilter=THREE.LinearFilter;texture.needsUpdate=true;
  return {texture,size:new THREE.Vector2(width,height),depth:limit};
}

export function createMarineEnvironment(scene,mapId='harbor',{quality='high'}={}) {
  const loader=new THREE.TextureLoader();
  const tiles={slopeMap:loadTile(loader,'wave-spectra.png'),
    lightMap:loadTile(loader,'caustic.webp'),sandMap:loadTile(loader,'sand-albedo.webp')};
  const atlases=new Map(),environments=new Map(),direction=SUN.clone();
  let appearance=null,closed=false;
  const fogHaze=new THREE.Color(.73,.92,1.04);
  const atmosphereFog=new THREE.Fog(fogHaze,220,3300);
  const diveFog=new THREE.FogExp2(new THREE.Color(.014,.16,.194),.028);
  const black=new THREE.DataTexture(new Uint8Array([0,0,0,255]),1,1,THREE.RGBAFormat);
  black.needsUpdate=true;
  const wrap=value=>({value});
  const uniforms=Object.fromEntries(Object.entries(tiles).map(([k,t])=>[k,wrap(t)]));
  Object.assign(uniforms,{skyAtlas:wrap(black),skyReady:wrap(0),solarColor:wrap(new THREE.Vector3()),
    mediumColor:wrap(new THREE.Vector3()),bodyTint:wrap(new THREE.Vector3()),directStrength:wrap(1),sunDir:wrap(direction),clock:wrap(0),seaState:wrap(.24),clarity:wrap(.76),
    haze:wrap(fogHaze),wind:wrap(new THREE.Vector2(1,0)),swell:wrap(new THREE.Vector4()),underwater:wrap(0),
    bathMap:wrap(black),chartDepth:wrap(52),oceanKind:wrap(0),chartSize:wrap(new THREE.Vector2(1,1)),
    sectionEnabled:wrap(0),sectionPlane:wrap(new THREE.Vector4()),
    reflectionMap:wrap(black),reflectionDepth:wrap(black),reflectionPixel:wrap(new THREE.Vector2(1,1)),
    hasReflection:wrap(0),mirrorProjection:wrap(new THREE.Matrix4()),mirrorInverse:wrap(new THREE.Matrix4()),
    transmissionMap:wrap(black),hasTransmission:wrap(0),shadowTex:wrap(black),shadowMatrix:wrap(new THREE.Matrix4()),
    hasShadow:wrap(0),shadowRadius:wrap(.0008)});
  function setSky(id){
    const p=getSkyPreset(id);if(appearance===p)return;appearance=p;
    direction.fromArray(p.sunDirection);uniforms.solarColor.value.fromArray(p.sun);
    uniforms.mediumColor.value.fromArray(p.medium);uniforms.bodyTint.value.fromArray(p.body);
    uniforms.directStrength.value=p.direct;fogHaze.fromArray(p.haze);
    atmosphereFog.color.copy(fogHaze);diveFog.color.fromArray(p.medium);
    scene.environmentIntensity=p.ibl;
    if(!atlases.has(p.id)){
      const atlas=loader.load(new URL('./assets/ocean/sky-'+p.id+'.webp',import.meta.url).href,loaded=>{
        if(!closed&&appearance===p){uniforms.skyAtlas.value=loaded;uniforms.skyReady.value=1;}
      });
      atlas.flipY=false;atlas.colorSpace=THREE.NoColorSpace;atlas.minFilter=THREE.LinearFilter;atlas.magFilter=THREE.LinearFilter;
      atlas.generateMipmaps=false;atlases.set(p.id,atlas);
      const envMap=loader.load(new URL('./assets/ocean/env-'+p.id+'.webp',import.meta.url).href);
      envMap.mapping=THREE.EquirectangularReflectionMapping;envMap.colorSpace=THREE.SRGBColorSpace;
      environments.set(p.id,envMap);
    }
    const active=atlases.get(p.id);uniforms.skyReady.value=active.image?.width?1:0;
    uniforms.skyAtlas.value=active.image?.width?active:black;scene.environment=environments.get(p.id);
  }
  const sky = new THREE.Mesh(new THREE.SphereGeometry(7,48,24),
    new THREE.ShaderMaterial({uniforms,vertexShader:skyVertex,fragmentShader:skyFragment,
      side:THREE.BackSide,depthWrite:false,depthTest:false}));
  sky.frustumCulled=false;sky.renderOrder=-10000;sky.name='Maritime atmosphere';scene.add(sky);
  const grid=oceanGrid(quality==='low'?94:162);
  const water=new THREE.Mesh(gridGeometry(grid,grid),
    new THREE.ShaderMaterial({uniforms,vertexShader:waterVertex,fragmentShader:waterFragment,
      transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true}));
  water.name='Ocean surface';water.frustumCulled=false;water.renderOrder=1;scene.add(water);
  const bedMat=new THREE.ShaderMaterial({uniforms,vertexShader:bedVertex,fragmentShader:bedFragment});
  const seabed=new THREE.Mesh(new THREE.BufferGeometry(),bedMat);seabed.name='Surveyed seabed';scene.add(seabed);
  const gravelMat=new THREE.MeshStandardMaterial({color:0x819890,roughness:.89,metalness:0});
  const gravelGeometry=new THREE.IcosahedronGeometry(1,1);
  const rocks=new THREE.InstancedMesh(gravelGeometry,gravelMat,265);rocks.name='Submerged reef outcrops';rocks.receiveShadow=true;
  rocks.frustumCulled=false;scene.add(rocks);
  let activeMap=null,lastDir=null,bath=null,light=null,updates=0;
  function setMap(id){
    if(!MAPS[id]||activeMap===id)return;
    activeMap=id;bath?.texture.dispose();bath=bathymetry(id);
    uniforms.bathMap.value=bath.texture;uniforms.chartSize.value.copy(bath.size);uniforms.chartDepth.value=bath.depth;
    const m=MAPS[id],gridX=Array.from({length:132},(_,i)=>(i/131-.5)*(m.width+240));
    const gridZ=Array.from({length:116},(_,i)=>(i/115-.5)*(m.height+240));
    seabed.position.set(0,0,0);seabed.geometry.dispose();seabed.geometry=gridGeometry(gridX,gridZ,(x,z)=>-Math.max(.07,seabedDepth(m,x,-z)));
    uniforms.oceanKind.value=id==='ocean'?1:id==='shoal'?2:0;
    let randomSeed=1021;const rand=()=>((randomSeed=(Math.imul(randomSeed,1664525)+1013904223)>>>0)/4294967296);
    const transform=new THREE.Object3D(),color=new THREE.Color();let count=0;
    for(let g=0;id!=='ocean'&&g<115&&count<265;g++){
      const ox=(rand()-.5)*m.width,oz=(rand()-.5)*m.height,dep=waterDepth(m,ox,-oz);
      if(dep<1.1||dep>22&&rand()>.47)continue;
      const total=2+Math.floor(rand()*7);
      for(let j=0;j<total&&count<265;j++){
        const x=ox+(rand()-.5)*8,z=oz+(rand()-.5)*7,d=waterDepth(m,x,-z);
        if(d<.75)continue;
        const scale=.35+rand()**1.8*2.4;
        // The unit icosahedron lies inside its bounding sphere at every rotation.
        const footprint=scale*1.7;
        if(Math.abs(x)+footprint>m.width*.5||Math.abs(z)+footprint>m.height*.5)continue;
        transform.position.set(x,-d-.15,z);transform.rotation.set(rand()*.28,rand()*4,rand()*.32);
        transform.scale.set(scale*(1+rand()*.7),scale*.56,scale*(.7+rand()*.65));transform.updateMatrix();
        rocks.setMatrixAt(count,transform.matrix);color.setRGB(.54+rand()*.19,.67+rand()*.16,.52+rand()*.13);
        rocks.setColorAt(count,color);count++;
      }
    }
    rocks.count=count;rocks.instanceMatrix.needsUpdate=true;if(rocks.instanceColor)rocks.instanceColor.needsUpdate=true;
  }
  function setReflection(texture,matrix,depthTexture,width=1,height=1){
    uniforms.hasReflection.value=texture&&matrix?1:0;
    uniforms.reflectionMap.value=texture||black;uniforms.reflectionDepth.value=depthTexture||black;
    if(matrix){uniforms.mirrorProjection.value.copy(matrix);uniforms.mirrorInverse.value.copy(matrix).invert();uniforms.reflectionPixel.value.set(1/width,1/height);}
  }
  function setSectionPlane(plane){
    uniforms.sectionEnabled.value=plane?1:0;
    if(plane)uniforms.sectionPlane.value.copy(plane);
  }
  function setRefraction(texture){uniforms.transmissionMap.value=texture||black;uniforms.hasTransmission.value=texture?1:0;}
  const waves=createSurfaceWaves();
  function surfaceY(east,north,t=uniforms.clock.value,height=uniforms.seaState.value){
    return waves.height(east,north,t,height);
  }
  function update(state,camera,options={}){
    setMap(state.map);setSky(options.sky);
    // The dense inner grid follows the observer. All optical and wave coordinates remain in world space.
    water.position.set(Math.round(camera.position.x/20)*20,0,Math.round(camera.position.z/20)*20);
    const m=MAPS[activeMap];
    const outside=Math.abs(camera.position.x)>m.width*.5||Math.abs(camera.position.z)>m.height*.5;
    const trackBed=uniforms.oceanKind.value||camera.position.y<0||outside||seabed.position.x!==0||seabed.position.z!==0;
    if(trackBed&&(Math.abs(camera.position.x-seabed.position.x)>120||Math.abs(camera.position.z-seabed.position.z)>120)){
      const centerX=Math.round(camera.position.x/96)*96,centerZ=Math.round(camera.position.z/96)*96;
      const positions=seabed.geometry.getAttribute('position');
      for(let i=0;i<positions.count;i++)positions.setY(i,-Math.max(.07,seabedDepth(m,centerX+positions.getX(i),-centerZ-positions.getZ(i))));
      positions.needsUpdate=true;seabed.position.set(centerX,0,centerZ);seabed.geometry.computeVertexNormals();seabed.geometry.computeBoundingSphere();
    }
    const env=state.env||{};waves.set(env,state.seed);
    const swell=waves.value;uniforms.swell.value.set(swell.e,-swell.n,swell.k,swell.phase);
    uniforms.clock.value=state.time||0;uniforms.seaState.value=Math.max(0,env.waveHeight||0);
    uniforms.clarity.value=clamp(Number.isFinite(options.clarity)?options.clarity:.76,.2,1);
    const direction=env.windDir??115;
    if(direction!==lastDir){const rad=direction*Math.PI/180;uniforms.wind.value.set(Math.sin(rad),-Math.cos(rad));lastDir=direction;}
    const surface=surfaceY(camera.position.x,-camera.position.z);
    const submerged=camera.position.y<surface-.07;
    uniforms.underwater.value=submerged?1:0;
    diveFog.density=(.063-.046*uniforms.clarity.value)*(1.+Math.max(0,-camera.position.y)*.012);
    if(scene.fog!==(submerged?diveFog:atmosphereFog))scene.fog=submerged?diveFog:atmosphereFog;
    if(updates++%60===0){
      scene.traverse(obj=>{if(obj.isDirectionalLight && obj.castShadow)light=obj;});
    }
    const shadow=light?.shadow;
    if(shadow?.map?.texture && light.castShadow){
      uniforms.hasShadow.value=1;uniforms.shadowTex.value=shadow.map.texture;
      uniforms.shadowMatrix.value.copy(shadow.matrix);uniforms.shadowRadius.value=1.3/Math.max(1,shadow.mapSize.width);
    }else uniforms.hasShadow.value=0;
    // Leave clouds centered in camera space for all projections, including reflection renders.
    rocks.visible=true;
  }
  function dispose(){
    closed=true;
    for(const o of [water,sky,seabed,rocks]){
      scene.remove(o);o.material.dispose();o.geometry.dispose();if(o.isInstancedMesh)o.dispose();
    }
    bath?.texture.dispose();Object.values(tiles).forEach(t=>t.dispose());black.dispose();
    if(scene.fog===atmosphereFog||scene.fog===diveFog)scene.fog=null;
    if([...environments.values()].includes(scene.environment))scene.environment=null;
    for(const t of [...atlases.values(),...environments.values()])t.dispose();
  }
  setMap(mapId);setSky('clear');scene.fog=atmosphereFog;
  return {water,seabed,rocks,sky,sunDirection:direction,setMap,update,surfaceY,setReflection,setRefraction,setSectionPlane,dispose};
}
