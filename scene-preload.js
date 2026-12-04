// The image pool is shared with the software renderer. Keep only this map and sky resident.
const images = new Map();
export function getPreparedImage(href) { return images.get(href); }

const modules = {
  runtime: () => import('./scene.js'),
  water: () => import('./water-software.js'),
  ships: () => import('./ships-software.js'),
  coast: () => import('./coast-software.js')
};
const skies = new Set(['clear','cloud','sunset','overcast']);
const coasts = new Set(['harbor','strait','islands']);
const preparedRosters=new WeakMap();
export function seaAssetKey(state,options) {
  const fleet=state?.vessels?.length?state.vessels:undefined;
  let models=fleet&&preparedRosters.get(fleet);
  if(models===undefined){
    models=fleet?[...new Set(fleet.flatMap(v=>{
      if(v.type==='usv')return [v.variant==='micro'?'micro':'survey'];
      if(v.type==='cargo')return [['heavy','ultra'].includes(v.variant)?v.variant:'cargo'];
      return [];
    }))].sort().join('+'):'cargo+survey';
    if(fleet)preparedRosters.set(fleet,models);
  }
  return [state?.map||'ocean',skies.has(options?.sky)?options.sky:'clear',models].join('/');
}
const hrefFor = path => new URL('./assets/'+path, import.meta.url).href;

function loadModule(factory){
  let timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('渲染模块载入超时')),14000);});
  return Promise.race([Promise.resolve().then(factory),timeout]).finally(()=>clearTimeout(timer));
}

function fetchImage(path, signal, foreground) {
  return new Promise((resolve,reject) => {
    const img=new Image(), href=hrefFor(path);
    img.decoding='async';
    img.fetchPriority=foreground?'auto':'low';
    if(!path.startsWith('vessels/') && path!=='ocean/waves-software.png')img.crossOrigin='anonymous';
    const finish=(error) => {
      clearTimeout(timeout);
      signal.removeEventListener('abort',cancel);
      img.onload=null;img.onerror=null;
      if(error){img.removeAttribute?.('src');reject(error);}else resolve(img);
    };
    const cancel=()=>finish(new DOMException('已取消','AbortError'));
    const timeout=setTimeout(()=>finish(new Error('材质载入超时')),9000);
    img.onload=()=>finish();
    img.onerror=()=>finish(new Error('材质无法载入'));
    signal.addEventListener('abort',cancel,{once:true});
    img.src=href;
  });
}

export function createScenePreload(onProgress) {
  const results=new Map(), inflight=new Map();
  let desired=[], signature='', foreground=false, runtimeFailures=0;
  function progress(){
    let done=0, failed=0;
    for(const id of desired){const r=results.get(id);if(r){done++;if(r.error)failed++;}}
    return {done,failed,total:desired.length};
  }
  function pump(){
    for(const id of desired){
      if(inflight.size>=2)break;
      if(results.has(id)||inflight.has(id))continue;
      const controller=new AbortController();
      const request=modules[id]
        ? loadModule(id==='runtime'&&runtimeFailures?()=>import('./scene.js?retry='+runtimeFailures):modules[id])
        : fetchImage(id,controller.signal,foreground);
      inflight.set(id,controller);
      request.then(value=>{
        if(controller.signal.aborted||!desired.includes(id))return;
        if(!modules[id])images.set(hrefFor(id),value);
        results.set(id,modules[id]?{value}:{});
      },error=>{
        if(!controller.signal.aborted&&desired.includes(id)){
          results.set(id,{error});
          if(id==='runtime')runtimeFailures++;
        }
      }).finally(()=>{
        inflight.delete(id);
        onProgress(progress());
        pump();
      });
    }
  }
  function prepare(state,options,active=false) {
    const map=state?.map||'ocean', sky=skies.has(options?.sky)?options.sky:'clear';
    const key=seaAssetKey(state,options);
    const silhouettes=key.split('/')[2].split('+').filter(Boolean).map(model=>'vessels/'+model+'-15.webp');
    if(key===signature && active===foreground)return;
    signature=key;
    // A new user request can retry a transient failure. An idle preload failure is quiet.
    if(active&&!foreground)for(const [id,r] of results)if(r.error)results.delete(id);
    foreground=active;
    desired=['runtime','ocean/sky-'+sky+'.webp','ocean/waves-software.png',
      ...silhouettes,'ocean/wave-spectra.png','water','ships',
      'ocean/env-'+sky+'.webp','ocean/caustic.webp','ocean/sand-albedo.webp'];
    if(coasts.has(map))desired.push('coast','coast-stone.jpg','coast-groundcover.webp');
    for(const [id,controller] of inflight)if(!desired.includes(id)&&!modules[id])controller.abort();
    for(const id of results.keys()){
      if(!desired.includes(id)&&!modules[id]){results.delete(id);images.delete(hrefFor(id));}
    }
    onProgress(progress());
    pump();
  }
  function suspend(){
    desired=[];signature='';foreground=false;
    for(const [id,controller] of inflight)if(!modules[id])controller.abort();
  }
  return {prepare,suspend,progress,runtime:()=>results.get('runtime')};
}
