import {makeTopTexture,makeFaceTexture,makeFloorTexture} from './board-material.js';

function makeTextures(bath,options,factor) {
  const {sky,hydro,clarity}=options;
  return {
    image:makeTopTexture(bath,sky,clarity,hydro,factor),
    faces:[0,1,2,3].map(edge=>makeFaceTexture(bath,edge,sky,clarity,factor,hydro)),
    floorTexture:makeFloorTexture(bath,sky,factor,clarity,hydro)
  };
}
function release(textures) {
  if(!textures)return;
  for(const image of [textures.image,...textures.faces,textures.floorTexture]) image?.close?.();
}

// A new slider or map choice replaces the queued request. Only one bake is in flight.
export function createBoardBaker(onReady) {
  const cache=new Map();
  let worker, inFlight=null, desired=null, revision=0, serial=0, closed=false, workerFailed=false;
  let fallbackTimer;
  const canOffload=typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined'&&typeof createImageBitmap==='function';
  function install(job,textures,clarity=job.options.clarity) {
    Object.assign(job.terrain,textures,{bakedClarity:clarity});
    revision++;
  }
  function remember(job,textures) {
    cache.set(job.key,{textures,clarity:job.options.clarity});
    while(cache.size>4){
      const oldest=cache.keys().next().value;
      release(cache.get(oldest).textures);cache.delete(oldest);
    }
  }
  function scheduleFallback(job) {
    // Short separate passes leave time for input on browsers without an offscreen worker.
    const {sky,hydro,clarity}=job.options,bath=job.terrain.bath;
    const textures={faces:[]},factor=.65;
    const passes=[
      ()=>{textures.image=makeTopTexture(bath,sky,clarity,hydro,factor);},
      ...[0,1,2,3].map(edge=>()=>{textures.faces[edge]=makeFaceTexture(bath,edge,sky,clarity,factor,hydro);}),
      ()=>{textures.floorTexture=makeFloorTexture(bath,sky,factor,clarity,hydro);}
    ];
    function advance() {
      if(closed||desired!==job)return;
      passes.shift()();
      if(passes.length)fallbackTimer=setTimeout(advance,12);
      else {remember(job,textures);install(job,textures);onReady?.();}
    }
    clearTimeout(fallbackTimer);
    fallbackTimer=setTimeout(advance,150);
  }
  function schedule() {
    if(closed||!desired||inFlight||cache.has(desired.key))return;
    if(!worker){
      worker=new Worker(new URL('./board-bake-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{
        const job=inFlight;
        if(closed||!job||job.id!==data.id){release(data.textures);return;}
        inFlight=null;
        if(data.error){disableWorker();return;}
        if(desired?.key===job.key){
          remember(job,data.textures);install(desired,data.textures,job.options.clarity);onReady?.();
        }else release(data.textures);
        schedule();
      };
      worker.onerror=disableWorker;
    }
    inFlight=desired;
    worker.postMessage({id:inFlight.id,map:inFlight.terrain.map.id,span:inFlight.terrain.bath.span,base:inFlight.terrain.bath.base,options:inFlight.options});
  }
  function disableWorker() {
    workerFailed=true;worker?.terminate();worker=null;inFlight=null;
    if(!closed&&desired&&!cache.has(desired.key))scheduleFallback(desired);
  }
  function apply(terrain,options,key) {
    if(closed||desired?.terrain===terrain&&desired.key===key)return revision;
    const oldTerrain=desired?.terrain;
    clearTimeout(fallbackTimer);
    desired={terrain,options,key,id:++serial};
    if(cache.has(key)){
      const hit=cache.get(key);cache.delete(key);cache.set(key,hit);install(desired,hit.textures,hit.clarity);
    }else {
      if(oldTerrain!==terrain||!terrain.image)install(desired,makeTextures(terrain.bath,options,.28));
      if(!canOffload||workerFailed)scheduleFallback(desired);
      else try{schedule();}catch{disableWorker();}
    }
    return revision;
  }
  return {apply,dispose(){
    closed=true;worker?.terminate();clearTimeout(fallbackTimer);
    for(const entry of cache.values())release(entry.textures);
    cache.clear();desired=null;inFlight=null;
  }};
}
