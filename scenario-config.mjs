// Environmental headings are ENU nautical bearings (clockwise from north, direction of travel).
const RAD=Math.PI/180;
const angle=n=>((n%360)+360)%360;
export const BASE_PERIOD=2*Math.PI/Math.sqrt(9.81*.24);
export const WEATHER={
  clear:{id:'clear',name:'晴朗',env:{currentSpeed:.24,currentDir:68,windSpeed:2.2,windDir:75,waveHeight:.12,waveDir:72,wavePeriod:3.8}},
  overcast:{id:'overcast',name:'阴天',env:{currentSpeed:.52,currentDir:92,windSpeed:5.8,windDir:127,waveHeight:.39,waveDir:116,wavePeriod:5.3}},
  breeze:{id:'breeze',name:'海风',env:{currentSpeed:.82,currentDir:118,windSpeed:8.0,windDir:92,waveHeight:.67,waveDir:102,wavePeriod:6.7}},
  squall:{id:'squall',name:'阵风',env:{currentSpeed:1.38,currentDir:146,windSpeed:14,windDir:155,waveHeight:1.25,waveDir:147,wavePeriod:8.4}}
};
export function numberIn(value,min,max,label){
  if(!Number.isFinite(value)||value<min||value>max)throw new RangeError(label+' 应在 '+min+' 至 '+max+' 之间');
  return value;
}
export function record(value,label){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError(label+' 格式错误');
  return value;
}
function currentProfile(values){
  if(!Array.isArray(values)||values.length>16)throw new RangeError('水下流层最多 16 层');
  let prior=0;
  return values.map((raw,i)=>{
    record(raw,'水下流层');
    const depth=numberIn(raw.depth,.01,12000,'流层深度');
    if(depth<=prior)throw new RangeError('流层需按递增深度排列');
    prior=depth;
    const speed=numberIn(raw.speed,0,3,'水下流速');
    if(!Number.isFinite(raw.direction))throw new TypeError('流向无效 · '+(i+1));
    return {depth,speed,direction:angle(raw.direction)};
  });
}
export function normalizeEnvironment(env){
  record(env,'环境');
  const ranges={currentSpeed:[0,3],windSpeed:[0,20],waveHeight:[0,1.5],wavePeriod:[2,20],currentVariation:[0,1]};
  const result={};
  for(const [k,v] of Object.entries(env)){
    if(k==='currentProfile'){result[k]=currentProfile(v);continue;}
    if(['windDir','currentDir','waveDir'].includes(k)&&Number.isFinite(v)){result[k]=angle(v);continue;}
    if(!Object.hasOwn(ranges,k))throw new TypeError('无效环境字段 · '+k);
    result[k]=numberIn(v,...ranges[k],k);
  }
  return result;
}
export function depthCurrent(water,env,z=0){
  if(z>=0)return water;
  const layers=env.currentProfile;
  if(!layers?.length){
    const damping=.42+.58*Math.exp(z/19),turn=-.10*(1-damping),c=Math.cos(turn),s=Math.sin(turn);
    return {x:damping*(water.x*c+water.y*s),y:damping*(water.y*c-water.x*s)};
  }
  let x=water.x,y=water.y,d=0;
  for(const layer of layers){
    const a=layer.direction*RAD,tx=layer.speed*Math.sin(a),ty=layer.speed*Math.cos(a);
    if(-z<=layer.depth){
      const mix=(-z-d)/(layer.depth-d);
      return {x:x+(tx-x)*mix,y:y+(ty-y)*mix};
    }
    x=tx;y=ty;d=layer.depth;
  }
  return {x,y};
}
export const VARIANTS=Object.freeze(['micro','standard','heavy','ultra']);
const ordinaryVariants=Object.freeze(VARIANTS.slice(0,3));
export const variantsForType=type=>type==='cargo'?VARIANTS:ordinaryVariants;
export const TYPES=['usv','cargo','auv','uav'];
const scales={usv:[.32,1,1.5],cargo:[.54,1,1.85],auv:[.53,1,1.85],uav:[.53,1,1.68]};
export function resizeHull(h,variant){
  if(variant==='ultra'){
    if(h.type!=='cargo')throw new RangeError('超大型规格仅适用于货船');
    // Illustrative loaded deep-sea carrier. All dimensions enter hydrography and collision checks in metres.
    return {...h,variant,length:240,beam:36,draft:11.8,height:42,nominalScale:240/h.length,
      maxSpeed:9,accel:.052,radius:310,lag:16,engineLag:22,helmSlew:.055,keelMargin:1.2};
  }
  const scale=scales[h.type][VARIANTS.indexOf(variant)];
  let {length,beam,draft}=h;
  length*=scale;beam*=scale;draft*=scale;
  if(h.type==='usv'&&variant==='micro'){length=4.2;beam=1.84;draft=.36;}
  if(h.type==='cargo'&&variant==='heavy'){length=92;beam=17.2;draft=4.9;}
  let height=(h.height??(h.type==='cargo'?8:2.8))*scale;
  if(h.type==='usv'&&variant==='micro')height=.78;
  if(h.type==='cargo'&&variant==='heavy')height=17.5;
  return {...h,variant,length,beam,draft,height,accel:h.accel/Math.sqrt(scale),radius:h.radius*scale,lag:h.lag*Math.sqrt(scale),maxSpeed:h.maxSpeed*(scale**.2),
    ...(h.maxVertical?{maxVertical:h.maxVertical*scale**-.17}:{}),
    nominalScale:scale};
}
export function normalizeFleet(fleet){
  if(!Array.isArray(fleet)||!fleet.length||fleet.length>16)throw new RangeError('编队须有 1 至 16 台载具');
  const ids=new Set();
  return fleet.map(raw=>{
    record(raw,'载具');
    if(typeof raw.id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(raw.id)||ids.has(raw.id))throw new RangeError('设备编号须唯一且由字母开头 · '+raw.id);
    ids.add(raw.id);
    if(!TYPES.includes(raw.type))throw new RangeError('未知载具类型 · '+raw.id);
    const variant=raw.variant??'standard';
    if(!variantsForType(raw.type).includes(variant))throw new RangeError(variant==='ultra'?'超大型规格仅适用于货船 · '+raw.id:'未知规格 · '+raw.id);
    const entry={id:raw.id,type:raw.type,variant};
    if(raw.name!==undefined){
      if(typeof raw.name!=='string'||!raw.name.trim()||raw.name.length>48||/[<>\u0000-\u001f]/.test(raw.name))throw new TypeError('设备名称无效 · '+raw.id);
      entry.name=raw.name.trim();
    }
    for(const key of ['x','y','z','heading'])if(raw[key]!==undefined){
      if(!Number.isFinite(raw[key]))throw new TypeError('无效初始位置或角度 · '+raw.id);
      if(key==='x'||key==='y')numberIn(raw[key],-1e7,1e7,'布设坐标');
      entry[key]=key==='heading'?angle(raw[key]):raw[key];
    }
    return entry;
  });
}
export const PRESET_FLEETS={
  rendezvous:[
    {id:'USV-01',type:'usv',x:-99,y:-65,heading:45},
    {id:'USV-02',type:'usv',x:-43,y:-75,heading:30},
    {id:'USV-03',type:'usv',x:10,y:-78,heading:28},
    {id:'CARGO-01',type:'cargo',name:'海湾调查船',x:50,y:-95,heading:28}
  ],
  waypoints:[{id:'USV-01',type:'usv',variant:'micro',x:-95,y:-75,heading:83}],
  coverage:[{id:'USV-01',type:'usv',variant:'micro',x:-84,y:-82,heading:30},{id:'AUV-01',type:'auv',x:9,y:-85,z:-5,heading:18},{id:'UAV-01',type:'uav',x:64,y:-83,z:24,heading:325}],
  buoys:[{id:'USV-01',type:'usv',variant:'micro',x:-77,y:-70,heading:60},{id:'USV-02',type:'usv',x:57,y:-75,heading:325},{id:'UAV-01',type:'uav',x:24,y:-35,z:22,heading:33}]
};
