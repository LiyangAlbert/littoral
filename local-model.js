// Enabled by the loopback launcher. No external network addresses are accepted.
export function localController({observe,step,pause,notify,closeDialog}) {
  const url=new URL(location.href);
  const session=new URLSearchParams(url.hash.slice(1)).get('pelagic-session');
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.searchParams.get('local-model')!=='1'||!session)return null;
  let flight=null;
  function stop(message='') {
    if(!flight)return;
    flight.abort.abort();clearTimeout(flight.timer);flight.strip.remove();flight=null;
    pause();if(message)notify(message);
  }
  function start() {
    stop();pause();closeDialog();
    const strip=document.createElement('div');strip.className='pl-replay pl-local-live';
    const msg=document.createElement('span');msg.textContent='连接本地 Python 模型…';
    const end=document.createElement('button');end.type='button';end.className='pl-button';end.textContent='结束模型驾驶';
    end.onclick=()=>stop('本地模型已断开，仿真已暂停。');
    strip.append(msg,end);document.body.append(strip);
    const sessionState={strip,abort:new AbortController(),timer:0,count:0};
    flight=sessionState;
    const tick=async()=>{
      if(flight!==sessionState)return;
      const start=performance.now();
      try{
        const response=await fetch('/__pelagic_model/action',{
          method:'POST',mode:'same-origin',cache:'no-store',signal:sessionState.abort.signal,
          headers:{'Content-Type':'application/json','X-Pelagic-Session':session},body:JSON.stringify(observe())
        });
        if(!response.ok){
          const error=await response.json().catch(()=>({}));
          throw new Error(error.error||'HTTP '+response.status);
        }
        const result=await response.json();if(flight!==sessionState)return;
        if(!result.actions||typeof result.actions!=='object'||Array.isArray(result.actions))throw new Error('动作格式错误。');
        const state=step(result.actions,1);
        sessionState.count++;
        msg.textContent='Python 驾驶 · '+sessionState.count+' 步 · '+state.time.toFixed(1)+' s';
        sessionState.timer=setTimeout(tick,Math.max(0,100-(performance.now()-start)));
      }catch(error){
        if(flight===sessionState)stop('本地模型停止 · '+error.message);
      }
    };
    tick();
  }
  window.addEventListener('pagehide',()=>stop());
  return {start,stop,get active(){return Boolean(flight);}};
}
