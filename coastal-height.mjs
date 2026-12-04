import {landRadius, MAPS} from './engine.mjs';

const saturate=v=>Math.max(0,Math.min(1,v));
const smooth=(a,b,x)=>{const t=saturate((x-a)/(b-a));return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
const blend=(a,b,t)=>a.map((v,k)=>mix(v,b[k],t));

function hash(x,y){
  let n=Math.imul(x,1597334677)^Math.imul(y,3812015801);
  n=Math.imul(n^(n>>>13),1274126177);
  return ((n^(n>>>16))>>>0)/4294967296;
}
export function noise(x,y){
  const i=Math.floor(x),j=Math.floor(y);
  let u=x-i,v=y-j;u=u*u*(3-2*u);v=v*v*(3-2*v);
  return mix(mix(hash(i,j),hash(i+1,j),u),mix(hash(i,j+1),hash(i+1,j+1),u),v);
}
export function rockNoise(x,n){
  return noise(x*.055+8,n*.037-2)*.53+noise(x*.13,n*.10)*.27+noise(x*.28,n*.23-6)*.14+noise(x*.75,n*.61)*.06;
}

const profiles={
  harbor:{id:'harbor',height:.76,cliffs:.31,beach:.247,green:[109,136,104],dry:[174,177,132],granite:[135,149,149],rock:[203,199,182],sand:[235,218,177],wood:.83},
  strait:{id:'strait',height:.91,cliffs:.44,beach:.128,green:[116,139,113],dry:[165,172,134],granite:[118,139,149],rock:[196,199,189],sand:[216,207,180],wood:.57},
  islands:{id:'islands',height:.55,cliffs:.19,beach:.324,green:[117,148,115],dry:[186,188,139],granite:[144,158,148],rock:[206,203,177],sand:[240,226,184],wood:.66}
};
const mapOfIsland=new WeakMap(),structureOfIsland=new WeakMap();
for(const id of Object.keys(profiles))for(const island of MAPS[id].islands)mapOfIsland.set(island,MAPS[id]);
function owner(island,mapOrId){return typeof mapOrId==='string'?MAPS[mapOrId]:mapOrId||mapOfIsland.get(island);}
export function coastalProfile(island,mapOrId){return profiles[owner(island,mapOrId)?.id]||profiles.harbor;}

export function mapEdgeDistance(mapOrId,x,n){
  const m=typeof mapOrId==='string'?MAPS[mapOrId]:mapOrId;
  return !m||m.unbounded?Infinity:Math.min(m.width*.5-Math.abs(x),m.height*.5-Math.abs(n));
}

/** Polar radius of the surveyed waterline (or a scaled mesh ring) inside the chart. */
export function boundedLandRadius(i,a,mapOrId,radialFactor=1){
  const radius=landRadius(i,a)*radialFactor,m=owner(i,mapOrId);
  if(!m||m.unbounded)return radius;
  const ux=Math.cos(a),un=Math.sin(a);
  const bx=Math.abs(ux)<1e-9?Infinity:((ux>0?m.width*.5:-m.width*.5)-i.x)/ux;
  const bn=Math.abs(un)<1e-9?Infinity:((un>0?m.height*.5:-m.height*.5)-i.y)/un;
  const limit=Math.min(bx,bn)-.035,join=Math.max(0,.64-Math.abs(radius-limit));
  // A short rounded join prevents a tall straight cut where a cape grazes the chart edge.
  return Math.max(0,Math.min(limit,radius)-join*join/2.56);
}
export function coastalEdgeDistance(i,x,n,mapOrId){
  const dx=x-i.x,dn=n-i.y;return boundedLandRadius(i,Math.atan2(dn,dx),mapOrId)-Math.hypot(dx,dn);
}

function structure(i){
  let s=structureOfIsland.get(i);if(s)return s;
  const phase=i.phase,angle=(i.rx<i.ry?Math.PI*.45:0)+.32*Math.sin(1.8+phase);
  s={strikeX:Math.cos(angle),strikeN:Math.sin(angle),lee:Math.atan2(-i.y,-i.x)+.31*Math.sin(phase*2.27),profile:coastalProfile(i),map:owner(i),
    span:Math.max(i.rx,i.ry),width:Math.min(i.rx,i.ry),offset:.14*Math.sin(phase+1.5),saddle:.24*Math.cos(.9+phase*1.7)};
  structureOfIsland.set(i,s);return s;
}
function shore(i,x,n){
  const dx=x-i.x,dn=n-i.y,s=structure(i),a=Math.atan2(dn,dx);
  const radius=boundedLandRadius(i,a,s.map),t=1-Math.hypot(dx,dn)/Math.max(radius,.001);
  const lee=.5+.5*Math.cos(a-s.lee);
  const pocket=.26*Math.cos(2*a-.7*i.phase)+.12*Math.sin(3*a+.72*i.phase);
  const cove=smooth(.16,.91,lee*.77+pocket+.11),beach=.018+s.profile.beach*(.14+.86*cove);
  return {dx,dn,s,t,a,cove,beach};
}
function geometry(i,x,n,q){
  const {dx,dn,s,t,cove,beach}=q;
  if(t<=0)return Math.max(-2.4,.78*t*s.width);
  const p=s.profile;
  const u=(dx*s.strikeX+dn*s.strikeN)/s.span,v=(-dx*s.strikeN+dn*s.strikeX)/s.width;
  // Two offset spurs share a strike and are separated by a shallow col. Neither
  // summit is forced to coincide with the island's centre or its shoreline rings.
  const bend=.17*Math.sin(2.9*u+i.phase)+s.offset+.11*u;
  const ridge=Math.exp(-Math.pow((v-bend)/.47,2));
  const spur=Math.exp(-Math.pow((v+.38+.22*u)/.29,2)-Math.pow((u-.24)/.60,2));
  const saddle=Math.exp(-Math.pow((u-s.saddle)/.22,2)-Math.pow((v-bend)/.45,2));
  const landform=.32+.50*ridge+.21*spur-.20*saddle+.09*u;
  const broad=noise(x*.031+i.phase,n*.027-i.phase),fine=rockNoise(x,n);
  const berm=beach*s.width*(.059+.043*broad)*smooth(0,beach,t);
  const dunes=(p.id==='strait'?.13:.48)*cove*smooth(beach*.45,beach*.96,t)*(1-smooth(beach*1.04,beach+.15,t));
  // Exposed bedding forms ledges above the tidal platform. Sheltered sand grades
  // gently into the saddle. The strike coordinates keep the terraces from circling the island.
  const platform=beach*.70+.018,ledgeTop=platform+.075+.079*cove;
  const headland=smooth(platform,ledgeTop,t)*(1-smooth(.36,.84,t));
  const cliff=p.cliffs*(.16+.84*(1-cove))*(.66+.29*ridge+.24*broad);
  const rise=smooth(beach*.73,.63,t);
  const crest=p.height*i.height*(rise*landform+cliff*headland);
  const strata=1-Math.abs(Math.sin((dx*s.strikeX+dn*s.strikeN)*.077+v*4.1+fine*1.15));
  const exposed=(1-cove)*smooth(platform*.85,ledgeTop,t)*(1-smooth(.68,.91,t));
  const joint=(.4-strata*strata)*exposed*i.height*.055;
  const relief=(fine-.49)*i.height*(.092+.11*(1-cove))*smooth(beach+.014,beach+.20,t);
  const ground=berm+dunes+crest+joint+relief;
  const ceiling=i.height*Math.sqrt(t)*.98,band=Math.min(.8,ceiling*.09);
  const join=Math.max(0,band-Math.abs(ground-ceiling));
  const smoothGround=Math.min(ground,ceiling)-join*join/(4*band);
  const strike=dx*s.strikeX+dn*s.strikeN,cross=-dx*s.strikeN+dn*s.strikeX;
  const weathered=smooth(beach*.76,beach+.14,t);
  const breakField=noise(strike*.061+i.phase,cross*.054+5.8);
  const bedding=noise(strike*.043+11,cross*.055-i.phase);
  const fissure=1-smooth(.018,.133,Math.abs(breakField+.15*(fine-.5)-.49));
  const gully=fissure*(.039+.067*bedding)*i.height;
  const spacing=2.6+2.75*bedding;
  const bed=(smoothGround+strike*(.075+.065*broad)+cross*.035+1.72*bedding)/spacing;
  const fraction=bed-Math.floor(bed);
  const bench=spacing*(smooth(.46,.70,fraction)-fraction);
  const bluff=smooth(.085,.27,t)*(1-smooth(.70,.93,t));
  const fracture=bench*(.23+.66*(1-cove)*bluff)*smooth(.21,.72,bedding)
    +(breakField-.49)*(.035+.060*(1-cove))*i.height;
  return Math.min(ceiling,Math.max(.003,smoothGround+weathered*(fracture-gully)));
}
export function terrainHeight(i,x,n){
  if(Math.abs(x-i.x)>i.rx*1.19+3||Math.abs(n-i.y)>i.ry*1.19+3)return -2.4;
  return geometry(i,x,n,shore(i,x,n));
}
/** Dry-rock, strand, scrub and marsh habitat weights with sRGB surface albedo. */
export function coastalAppearance(i,x,n,mapOrId,slopeOverride){
  const q=shore(i,x,n),{s,t,beach,cove}=q,p=mapOrId?coastalProfile(i,mapOrId):s.profile,h=geometry(i,x,n,q),e=.60;
  const slope=Number.isFinite(slopeOverride)?slopeOverride:Math.hypot(terrainHeight(i,x+e,n)-terrainHeight(i,x-e,n),terrainHeight(i,x,n+e)-terrainHeight(i,x,n-e))/(2*e);
  const broad=noise(x*.046+i.phase,n*.041-i.phase),grain=rockNoise(x,n);
  const strike=x*s.strikeX+n*s.strikeN,cross=-x*s.strikeN+n*s.strikeX;
  const heather=noise(strike*.046+11+i.phase,cross*.15+2.8*broad);
  const mottle=noise(strike*.30-i.phase,cross*.21+8);
  const shoreSand=1-smooth(beach*.70,beach+.055+.037*(broad-.45),t);
  const sand=saturate(shoreSand*(.29+.71*cove)*(1-.70*smooth(.15,1.04,slope)));
  const wet=(1-smooth(.01,.49+.26*cove,h))*(.63+.27*shoreSand);
  const inland=smooth(beach+.010,beach+.124,t),openSlope=1-smooth(.38,1.23,slope);
  const thinSoil=noise(strike*.083+4.2+i.phase,cross*.095-5.6+.75*broad)*.64+
    noise(x*.21-11,n*.16)*.21+grain*.15;
  const outcrop=smooth(.53,.75,thinSoil);
  const grass=saturate(inland*openSlope*(.77+.27*broad+.22*heather)*(1-.86*outcrop));
  const saltmarsh=cove*inland*(1-smooth(.8,2.9,h))*openSlope*smooth(.22,.72,broad);
  const grove=grass*smooth(.32,.75,noise(x*.040+23+i.phase,n*.039+6)*.54+heather*.46)*p.wood;
  const scrub=grass*smooth(.27,.68,.54*heather+.30*broad+.16*grain);
  const rock=saturate((1-grass)*(1-sand));
  const fold=noise(strike*.094+i.phase, cross*.081+h*.11);
  const shale=smooth(.27,.70,.46*fold+.36*thinSoil+.18*mottle);
  let color=blend(p.rock,[87,103,109],.11+.83*shale);
  const face=smooth(.16,.74,slope)*rock;
  // Light intrusive sheets cut across darker folded rock. Oxide seepage follows
  // the cross-joints, while vegetation and wind-blown sand interrupt the seams.
  const dip=h*(.71+.16*broad)+strike*.154+cross*.053+3.2*fold;
  const fabric=.5+.5*Math.cos(dip);
  const quartz=smooth(.66,.94,fabric)*smooth(.26,.64,thinSoil);
  const jointField=noise(strike*.12+i.phase,cross*.10+h*.045)+.23*(mottle-.5);
  const crack=1-smooth(.020,.093,Math.abs(jointField-.47));
  color=blend(color,[219,213,191],quartz*(.22+.63*face));
  color=blend(color,[69,83,87],face*crack*(.43+.47*shale));
  const stain=smooth(.55,.78,fold)*smooth(.26,.62,broad)*(1-quartz);
  color=blend(color,[156,123,92],stain*(.36+.29*face));
  const lichens=smooth(.54,.78,mottle*.53+heather*.28+thinSoil*.19);
  color=blend(color,[154,163,107],lichens*(1-smooth(.34,1.08,slope))*.49);
  const moist=smooth(.31,.70,.50*heather+.29*broad+.21*grain);
  let heath=blend([177,170,110],[78,111,78],moist);
  const blooming=smooth(.56,.79,noise(strike*.11+3+i.phase,cross*.073-5)*.70+.30*heather);
  heath=blend(heath,[136,112,116],blooming*(.37+.42*moist));
  heath=blend(heath,[85,131,117],.74*saltmarsh);
  heath=blend(heath,p.green,.13);
  color=blend(color,heath,grass);
  const beachColor=blend(p.sand,[154,154,139],.05+.27*(1-cove)+.22*smooth(.48,.76,mottle));
  color=blend(color,beachColor,sand);
  color=blend(color,[137,145,136],wet*(.44+.12*(1-cove)));
  const value=.895+.109*grain+.098*mottle;
  return {color:color.map(v=>Math.round(Math.min(255,v*value))),grass,sand,wet,rock,grove,scrub,saltmarsh,slope,cove};
}
