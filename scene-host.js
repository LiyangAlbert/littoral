// Keep the last tabletop frame visible until the immersive renderer has actually drawn.
import { createBoardScene } from './board-scene.js';
import { createScenePreload,seaAssetKey } from './scene-preload.js';

const tableViews=new Set(['board','section','diagram']);
const nextPaint=callback=>requestAnimationFrame(()=>requestAnimationFrame(callback));

export function createSceneHost({onSelect,onPlace,onCameraChange,onError}) {
  const tableLayer=document.getElementById('table-layer'), seaLayer=document.getElementById('seascape-layer');
  const status=document.getElementById('scene-loading'), title=document.getElementById('scene-load-title');
  const count=document.getElementById('scene-load-count'), meter=document.getElementById('scene-load-meter');
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  const verticalScales={board:1,section:1.4,diagram:1};
  let view='board',lastTable=view,tableActive=true,lastState,lastOptions,sea,placing=false;
  let waiting=false,scheduled=false,layerAnimation=null,revision=0,warmScheduled=false,idle=0;
  let waitMs=0,lastCheck=0,loadSignature='',resourceKey='',firstTableDraw=false,rendererGeneration=0;
  const preload=createScenePreload(updateProgress);

  function callbacks(table) {
    const generation=rendererGeneration;
    const active=()=>tableActive===table&&(table||generation===rendererGeneration);
    return {
      onSelect(id){if(active())onSelect?.(id);},
      onPlace(x,y){if(active()&&placing)onPlace?.(x,y);},
      isPlacing:()=>active()&&placing,
      onCameraChange(info){if(active())onCameraChange(info);},
      onError(error){if(!table&&generation===rendererGeneration)fail(error);}
    };
  }
  let table;
  function tabletop(){
    if(!table){
      table=createBoardScene(document.getElementById('board'),callbacks(true));
      table.setPlacement(placing);
    }
    return table;
  }
  const current=()=>tableActive?tabletop():sea;
  function clearTransition(){
    layerAnimation?.cancel();layerAnimation=null;
    tableLayer.style.pointerEvents='';
  }
  function fadeTable(from,to,finished){
    if(reducedMotion.matches||!tableLayer.animate){finished?.();return;}
    const a=tableLayer.animate([{opacity:from},{opacity:to}],{duration:240,easing:'ease-in-out'});
    layerAnimation=a;
    a.onfinish=()=>{if(layerAnimation!==a)return;layerAnimation=null;finished?.();};
  }
  function reveal(){
    waiting=false;status.hidden=true;tableLayer.setAttribute('inert','');
    fadeTable(1,0,()=>{if(!tableActive)tableLayer.hidden=true;});
  }
  function discardSea(){
    const previous=sea;sea=null;rendererGeneration++;
    try{previous?.destroy?.();}catch{/* A lost context can already have destroyed its resources. */}
    const canvas=seaLayer.querySelector('#sea') || document.getElementById('sea');
    if(canvas)seaLayer.replaceChildren(canvas.cloneNode(false));
  }
  function fail(reason){
    if(tableActive){discardSea();return;}
    setView(lastTable);discardSea();
    onCameraChange({view:lastTable,renderer:'tabletop'});onError?.(reason);
  }
  function markProgress(text,note,progress){
    const signature=[text,note,progress?.done,progress?.total].join('|');
    if(status.hidden)status.hidden=false;
    if(signature===loadSignature)return;
    loadSignature=signature;title.textContent=text;count.textContent=note;
    if(progress){meter.max=progress.total;meter.value=progress.done;}
    else meter.removeAttribute('value');
  }
  function updateProgress(p){
    if(tableActive||!waiting)return;
    const runtime=preload.runtime();
    if(runtime?.error){fail(runtime.error);return;}
    const text=sea?'正在绘制首帧':'正在准备海域实景';
    if(!p.total||p.done>=p.total){
      markProgress(sea?text:'正在初始化渲染器',p.failed?'使用备用材质':'首帧准备中',null);
    }else{
      markProgress(text,'资源 '+p.done+' / '+p.total,p);
    }
    if(!runtime?.value||sea||scheduled)return;
    const token=revision;scheduled=true;
    // Paint the status first, even when every dependency was already cached.
    nextPaint(()=>{
      if(token!==revision||tableActive)return;
      scheduled=false;
      try{
        sea=runtime.value.createScene(document.getElementById('sea'),callbacks(false));
        if(token!==revision||tableActive){discardSea();return;}
        sea.setView(view);updateProgress(preload.progress());render();
      }catch(error){fail(error);}
    });
  }
  function idleWarm(){
    if(warmScheduled||idle||!firstTableDraw||!tableActive||document.hidden)return;
    const connection=navigator.connection;
    if(connection?.saveData||['slow-2g','2g'].includes(connection?.effectiveType))return;
    warmScheduled=true;
    nextPaint(()=>{
      warmScheduled=false;
      if(!tableActive||document.hidden||idle)return;
      const start=()=>{
        idle=0;
        if(!tableActive||document.hidden||!lastState)return;
        preload.prepare(lastState,lastOptions,false);
      };
      idle='requestIdleCallback' in window?window.requestIdleCallback(start,{timeout:1800}):setTimeout(start,280);
    });
  }
  function render(state=lastState,options=lastOptions){
    lastState=state;lastOptions=options;
    if(!state)return;
    const key=seaAssetKey(state,options);
    if(tableActive){
      tabletop().render(state,{...options,verticalScale:verticalScales[view]});
      if(!firstTableDraw||resourceKey!==key){firstTableDraw=true;resourceKey=key;idleWarm();}
      return;
    }
    if(waiting){
      const now=performance.now();
      if(!document.hidden)waitMs+=Math.min(500,Math.max(0,now-lastCheck));
      lastCheck=now;
      if(waitMs>18000){fail(new Error('首帧载入超时'));return;}
    }
    if(resourceKey!==key||waiting){
      resourceKey=key;preload.prepare(state,options,true);
      if(tableActive)return;
    }
    if(!sea)return;
    try{
      sea.render(state,options);
      const stats=sea?.getStats?.();
      if(waiting&&stats?.frames>0){
        // Software may still be drawing its procedural stand-ins while the maps arrive.
        if(stats.ready!==false)reveal();
      }
    }catch(error){fail(error);}
  }
  function setView(next){
    const wasTable=tableActive;
    view=next;tableActive=tableViews.has(next);
    if(tableActive)lastTable=next;
    if(wasTable!==tableActive){
      revision++;scheduled=false;clearTransition();
      if(tableActive){
        waiting=false;status.hidden=true;
        tableLayer.hidden=false;tableLayer.removeAttribute('inert');seaLayer.hidden=true;
        preload.suspend();resourceKey='';fadeTable(.86,1);
      }else{
        waiting=true;waitMs=0;lastCheck=performance.now();loadSignature='';
        tableLayer.style.pointerEvents='none';tableLayer.setAttribute('inert','');seaLayer.hidden=false;
        markProgress('正在准备海域实景','读取资源',null);
      }
    }
    if(tableActive){tableLayer.classList.remove('boot-seascape');tabletop().setView(next);render();return;}
    if(sea){try{sea.setView(next);}catch(error){fail(error);return;}}
    render();
  }
  document.addEventListener('visibilitychange',()=>{
    lastCheck=performance.now();
    if(document.hidden && tableActive)preload.suspend();
    if(!document.hidden && tableActive)idleWarm();
  });
  return {
    render,setView,
    setOrbit(pose){if(tableActive){tabletop().setOrbit(pose);render();}},
    getVerticalScale(mode=view){return verticalScales[mode];},
    setVerticalScale(value){
      if(tableActive&&Number.isFinite(value)){
        verticalScales[view]=Math.max(.6,Math.min(2.4,Math.round(value*10)/10));render();
      }
    },
    zoom(factor){current()?.zoom(factor);render();},
    resetCamera(){current()?.resetCamera();current()?.setView(view);render();},
    getStats(){return current()?.getStats?.();},
    setPlacement(active){placing=Boolean(active);table?.setPlacement(placing);},
    focus(){(tableActive?tableLayer:seaLayer).querySelector('canvas')?.focus({preventScroll:true});}
  };
}
