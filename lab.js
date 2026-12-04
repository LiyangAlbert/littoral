import { localController } from './local-model.js';
import {actionSpec, checkedFrames, checkConfig, checkTicks, validateCommands} from './control-protocol.mjs';
import { DT, MAPS, SCENARIOS, HYDRO } from './engine.mjs';
import { policies, runTrial, csvText, traceRow, validateSequence, saveTrial, readTrials } from './experiments.mjs';

const choices = obj => Object.entries(obj).map(([id, value]) => [id,value.name]);
const maps=choices(MAPS), scenarios=choices(SCENARIOS), waters=choices(HYDRO);
const mapsName=Object.fromEntries(maps);
const policyName = Object.fromEntries(policies);
const item = (tag, css, text) => {
  const node = document.createElement(tag);
  if (css) node.className = css;
  if (text !== undefined) node.textContent = text;
  return node;
};
const num = (value, digits=1) => Number.isFinite(value) ? value.toFixed(digits) : '—';
const tSeconds = value => Number.isFinite(value) ? num(value, 1) + ' s' : '—';
function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = item('a');
  link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function makeSelect(label, values, current) {
  const field = item('label', 'pl-field');
  field.append(item('span','',label));
  const sel = item('select');
  for (const [value, caption] of values) {
    const option = item('option','',caption); option.value = value;
    sel.append(option);
  }
  if ([...sel.options].some(o=>o.value===String(current))) sel.value=String(current);
  field.append(sel);
  return { field, sel };
}
function makeSeed(value) {
  const field = item('label', 'pl-field');
  field.append(item('span','','随机种子'));
  const input=item('input'); input.type='number'; input.step='1'; input.min='0';
  input.max='2147483647'; input.value=String(value ?? 1);
  field.append(input);
  return { field, input };
}
function button(label, kind, fn) {
  const b = item('button', 'pl-button' + (kind ? ' pl-' + kind : ''), label);
  b.type='button'; b.onclick=fn; return b;
}
function range(label, min, max, value) {
  const field = item('label','pl-slider'), top = item('span','pl-slider-header');
  const out = item('output','',num(value,2));
  top.append(item('span','',label),out);
  const input = item('input'); input.type='range'; input.min=min; input.max=max;
  input.step=.01; input.value=value;
  input.oninput=()=>{out.textContent=num(+input.value,2);};
  field.append(top,input); return {field,input};
}
function disclosure(title, ...children) {
  const fold = item('details','pl-fold');
  fold.append(item('summary','',title), ...children);
  return fold;
}
function codeBlock(lines) {
  const pre=item('pre','pl-code'); pre.append(item('code','',lines)); return pre;
}
function drawChart(canvas, run) {
  const cssWidth=Math.max(260, canvas.getBoundingClientRect().width || 560);
  const height=140, dpr=Math.min(2,window.devicePixelRatio||1);
  canvas.width=Math.round(cssWidth*dpr); canvas.height=Math.round(height*dpr);
  const ctx=canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr,dpr);
  const values=run.trace.filter(row=>row[1]===(run.config.controlledId??'USV-01'));
  if (!values.length) return;
  const left=38,right=cssWidth-16,top=14,bottom=height-25;
  const peak=Math.max(1,Math.ceil(run.maxSpeed));
  ctx.font='500 11px '+getComputedStyle(canvas).fontFamily;
  for(let i=0;i<=2;i++){
    const y=bottom-(bottom-top)*i/2;
    ctx.strokeStyle='rgba(67,86,73,.15)';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    ctx.fillStyle='#58665c';ctx.fillText(num(peak*i/2,1),5,y+4);
  }
  const t0=values[0][0], t1=values[values.length-1][0];
  const points=values.map(row=>[left+(right-left)*(row[0]-t0)/(t1-t0||1),
                                bottom-(bottom-top)*row[6]/peak]);
  const gradient=ctx.createLinearGradient(0,top,0,bottom);
  gradient.addColorStop(0,'rgba(67,120,99,.16)');gradient.addColorStop(1,'rgba(67,120,99,.015)');
  ctx.beginPath();ctx.moveTo(left,bottom);
  for(const [x,y] of points)ctx.lineTo(x,y);
  ctx.lineTo(right,bottom);ctx.closePath();ctx.fillStyle=gradient;ctx.fill();
  ctx.strokeStyle='#46725f';ctx.lineWidth=1.65;ctx.beginPath();
  points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();
  ctx.fillStyle='#58665c';ctx.fillText('0 s',left,height-6);
  ctx.textAlign='right';ctx.fillText(Math.round(t1-t0)+' s',right,height-6);
}
export function initLab({engine, onExperimentView, getSettings=()=>({}), onReset, onStep, onStepBatch, onEnvironment, onWeather, onShowField, setRunning=()=>{}, notify=()=>{}}) {
  const dialog=document.getElementById('lab-dialog'), body=document.getElementById('lab-body');
  if(!dialog||!body) throw new Error('LITTORAL lab dialog is missing.');
  const status=item('div','pl-status'); status.setAttribute('role','status');
  const notice=message=>{status.textContent=message;};
  const tabs=item('div','pl-tabs'); tabs.setAttribute('aria-label','仿真实验面板');
  const panel=item('div','pl-panel');
  body.replaceChildren(tabs,panel,status);
  let selected='model', liveRefresh=()=>{}, batchBusy=false, batchPct=0;
  let loadedFrames=null, playback=null, recording=false, recorded=[], lastRecorded=-1, recordTimer;
  let runs=[], currentRun=null, modelId='USV-01';
  let simOptions=null, historyStarted=false;
  function restoreRuns() {
    if(historyStarted)return;
    historyStarted=true;
    try {runs=readTrials(window.localStorage);currentRun=runs[0]??null;}catch{}
  }
  const lastPose=()=>engine.observe();
  function options() {
    const setup=engine.configuration();
    const settings=getSettings() || {};
    return {...setup,...(settings.sky?{sky:settings.sky}:{})};
  }
  function capture(observation) {
    if(!recording || lastRecorded===observation.time) return;
    if(observation.time<lastRecorded){recording=false;notice('仿真时钟已重置，已结束本次记录。');return;}
    for(const v of observation.vessels)recorded.push(traceRow(observation.time,v));
    lastRecorded=observation.time;
    if(recorded.length>=100000){recording=false;notice('本次记录已达到 100,000 行，请导出 CSV。');}
  }
  function refresh() {
    if(dialog.open)liveRefresh();
    if(recording)capture(lastPose());
    if(!dialog.open&&!recording&&recordTimer){clearInterval(recordTimer);recordTimer=null;}
  }
  function timer() {if(!recordTimer)recordTimer=setInterval(refresh,200);}
  function stopPlayback(message) {
    if(!playback)return;
    cancelAnimationFrame(playback.raf); playback.strip.remove(); playback=null;
    if(message){notice(message);notify(message);}
  }
  function reset(config={}) {
    setRunning(false);
    const result=onReset ? onReset(config) : engine.reset(config);
    setRunning(false);
    const observation=result?.vessels ? result : lastPose();
    capture(observation);liveRefresh();return observation;
  }
  function step(actions={}, n=1) {
    checkTicks(n);
    validateCommands(actions,new Map(engine.state.vessels.map(v=>[v.id,v])));
    setRunning(false);
    const result=onStep ? onStep(actions,n) : engine.step(actions,n);
    const observation=result?.vessels ? result : lastPose();
    capture(observation);liveRefresh();return observation;
  }
  const local=localController({observe:lastPose,step,pause:()=>setRunning(false),notify,closeDialog:()=>dialog.close()});
  const api={
    observe:lastPose,
    configuration:()=>engine.configuration(),
    controlSpec:()=>actionSpec(engine.state.vessels),
    currentAt:(x,y,z=0)=>engine.currentAt(x,y,z),
    showField:(kind='depth',depth=0)=>onShowField?.(kind,depth),
    setEnvironment(params){if(onEnvironment)return onEnvironment(params);engine.setEnvironment(params);return lastPose();},
    setWeather(id){if(onWeather)return onWeather(id);engine.setWeather(id);return lastPose();},
    forecast(actions={},n=1){
      checkTicks(n);validateCommands(actions,new Map(engine.state.vessels.map(v=>[v.id,v])));
      return engine.forecast(actions,n);
    },
    stepBatch(frames){
      checkedFrames(frames,engine.state.vessels);stopPlayback();local?.stop();setRunning(false);
      if(onStepBatch){
        const result=onStepBatch(frames);const observation=result?.vessels?result:lastPose();
        capture(observation);liveRefresh();return observation;
      }
      for(const frame of frames)engine.step(frame.actions,frame.ticks);
      const observation=lastPose();capture(observation);liveRefresh();return observation;
    },
    reset(config={}) {checkConfig(config);stopPlayback();local?.stop();return reset(config);},
    step(actions={},n=1) {stopPlayback();local?.stop();return step(actions,n);},
    pause(){stopPlayback();local?.stop();setRunning(false);},
    play(){stopPlayback();local?.stop();setRunning(true);},
    get dt(){return DT;}
  };
  window.LittoralLab=api;
  window.PelagicLab=api;
  function startReplay(){
    if(!loadedFrames)return;
    stopPlayback();local?.stop();
    reset({fleet:null,mission:null,...loadedFrames.config});
    const frames=loadedFrames.frames;
    const strip=item('div','pl-replay');strip.setAttribute('role','status');
    const msg=item('span','','正在回放动作序列');
    const cancel=button('停止回放','',()=>stopPlayback('动作回放已停止。'));
    strip.append(msg,cancel);document.body.append(strip);dialog.close();
    let ix=0, remaining=frames[0].ticks,tick=0, previous=performance.now(),pending=0;
    playback={strip,raf:0};
    const animate=now=>{
      if(!playback)return;
      pending+=Math.min(.4,(now-previous)/1000);previous=now;
      while(pending+1e-9>=DT&&ix<frames.length){
        step(frames[ix].actions,1);pending-=DT;tick++;remaining--;
        if(remaining===0){ix++;if(frames[ix])remaining=frames[ix].ticks;}
      }
      msg.textContent='动作回放  '+tSeconds(tick*DT)+' / '+tSeconds(loadedFrames.ticks*DT);
      if(ix>=frames.length){stopPlayback('动作序列回放完成。');return;}
      playback.raf=requestAnimationFrame(animate);
    };
    playback.raf=requestAnimationFrame(animate);
  }
  function section(title) {return item('h3','pl-heading',title);}
  function renderModel() {
    const obs=lastPose();
    const first=item('section','pl-card');
    const fields=item('div','pl-cols');
    const available=obs.vessels;
    if(!available.some(v=>v.id===modelId))modelId=available[0].id;
    if(local){
      const box=item('section','pl-card'),row=item('div','pl-actions');
      box.append(section('本地 Python 控制器'),item('p','pl-desc','本机模型读取当前编队观测并逐步控制场景。'));
      row.append(button(local.active?'结束模型驾驶':'连接 Python 模型','primary',()=>{
        if(local.active){local.stop('本地模型已断开。');render();}else{stopPlayback();local.start();}
      }));box.append(row);panel.append(box);
    }
    const select=makeSelect('受控载具',available.map(v=>[v.id,(v.name || v.id)+' · '+v.id]), modelId);
    select.sel.onchange=()=>{modelId=select.sel.value;render();};
    const ticks=makeSelect('动作保持时间',[[1,'0.1 s · 1 步'],[5,'0.5 s · 5 步'],[10,'1 s · 10 步'],[50,'5 s · 50 步']],5);
    fields.append(select.field,ticks.field);
    const boat=available.find(v=>v.id===modelId)??available[0];
    const thr=range('推进指令',0,1,Math.max(0,boat?.throttle??.48));
    const rud=range('舵向指令',-1,1,boat?.rudder??0);
    const sliders=item('div','pl-cols');sliders.append(thr.field,rud.field);
    const spatial=boat.type==='uav'||boat.type==='auv';
    const vertical=spatial?range('升降指令',-1,1,boat.vertical??0):null;
    if(vertical){sliders.classList.add('pl-spatial');sliders.append(vertical.field);}
    const metrics=item('div','pl-metrics');
    const display={};
    const measures=[['time','仿真时间'],['heading','航向'],['sog','水平对地速度'],['cog','对地航迹角']];
    if(spatial)measures.push(['z',boat.type==='auv'?'潜深':'高度'],['vz','垂向速度']);
    for(const [key,label] of measures){
      const cell=item('div','');const value=item('b','pl-value');
      cell.append(item('span','',label),value);metrics.append(cell);display[key]=value;
    }
    liveRefresh=()=>{
      const state=lastPose(),current=state.vessels.find(v=>v.id===select.sel.value);
      if(!current)return;
      display.time.textContent=tSeconds(state.time);
      display.heading.textContent=num(current.heading,1)+'°'; display.sog.textContent=num(current.sog,2)+' m/s';
      display.cog.textContent=num(current.cog,1)+'°';
      if(spatial){
        display.z.textContent=num(boat.type==='auv'?-current.z:current.z,2)+' m';
        display.vz.textContent=num(current.vz,2)+' m/s';
      }
    };
    const controls=item('div','pl-actions');
    controls.append(button('执行一步','primary',()=>{
      const cmd={throttle:+thr.input.value,rudder:+rud.input.value};
      if(vertical)cmd.vertical=+vertical.input.value;
      api.step({[select.sel.value]:cmd},+ticks.sel.value);
      notice('动作已执行，仿真时钟暂停。');
    }),button('恢复自动驾驶','',()=>{
      stopPlayback();local?.stop();engine.setControl(select.sel.value,'auto');setRunning(true);liveRefresh();
      notice(select.sel.value+' 已由内置控制器接管。');
    }));
    first.append(fields,sliders,controls,disclosure('实时观测',metrics));panel.append(first);
    const rec=item('section','pl-card');
    const recBtns=item('div','pl-actions');
    const recButton=button(recording?'结束记录':'记录航迹','',()=>{
      recording=!recording;
      if(recording){recorded=[];lastRecorded=-1;capture(lastPose());timer();}
      recButton.textContent=recording?'结束记录':'记录航迹';
      exportData.disabled=!recorded.length;
      notice(recording?'已开始记录当前场景，关闭面板后继续采样。':'已记录 '+recorded.length+' 行载具状态。');
    });
    const exportData=button('导出记录 CSV','',()=>download('pelagic-live-track.csv',csvText(recorded),'text/csv;charset=utf-8'));
    exportData.disabled=!recorded.length;
    const pick=item('input','pl-file');pick.type='file';pick.accept='application/json,.json';
    const upload=button('载入动作 JSON','',()=>pick.click());
    const replay=button('回放动作','',startReplay);replay.disabled=!loadedFrames;
    pick.onchange=async()=>{
      try {
        const file=pick.files?.[0];if(!file)return;
        if(file.size>1048576)throw new Error('动作文件需小于 1 MB。');
        const data=JSON.parse(await file.text());
        loadedFrames=validateSequence(data,lastPose().vessels.map(v=>v.id),engine.configuration());
        replay.disabled=false;notice('已载入 '+loadedFrames.frames.length+' 帧，共 '+tSeconds(loadedFrames.ticks*DT)+'。');
      }catch(error){loadedFrames=null;replay.disabled=true;notice('读取失败 · '+error.message);}
      pick.value='';
    };
    recBtns.append(recButton,exportData);
    const rpBtns=item('div','pl-actions');rpBtns.append(upload,replay,pick);
    for(const [label,actions] of [['航迹记录',recBtns],['动作回放',rpBtns]]){
      const line=item('div','pl-inline-row');line.append(section(label),actions);rec.append(line);
    }
    panel.append(rec);
    const apiCard=item('section','pl-card');
    const actions=item('div','pl-actions'), sdk=item('a','pl-button','下载 SDK');
    sdk.href='./pelagic-sdk.zip';sdk.download='pelagic-sdk.zip';
    actions.append(sdk,button('接口说明','',()=>switchTab('guide')));
    const line=item('div','pl-inline-row');line.append(section('模型接口'),actions);
    apiCard.append(line,disclosure('浏览器调用示例',codeBlock("const {vessels} = LittoralLab.controlSpec();\nconst boat = vessels[0];\nconst obs = LittoralLab.step({[boat.id]: {throttle: 0.45, rudder: 0.1}}, 5);")));
    panel.append(apiCard);
    liveRefresh();
  }
  function renderRuns() {
    const card=item('section','pl-card'), box=item('div','pl-formgrid');
    const opts=simOptions??{...options(),seconds:60,policy:'auto'};
    const map=makeSelect('地图',maps,opts.map), mode=makeSelect('任务',scenarios,opts.scenario);
    const water=makeSelect('水文条件',[['current','沿用主场景水文'],...waters],opts.env?'current':opts.hydro), seed=makeSeed(opts.seed);
    const seconds=makeSelect('仿真时长',[[30,'30 秒'],[60,'60 秒'],[180,'180 秒'],[300,'300 秒']],opts.seconds);
    const policy=makeSelect('主测载具控制策略',policies,opts.policy);
    box.append(map.field,mode.field,water.field,seed.field,seconds.field,policy.field);
    const form=item('form');form.append(box);
    const buttonRun=button(batchBusy?'运行中…':'运行实验','primary',null);
    buttonRun.type='submit';buttonRun.disabled=batchBusy;
    const actionrow=item('div','pl-actions');
    const progress=item('span','pl-note');
    actionrow.append(buttonRun,progress);form.append(actionrow);
    const collect=()=>{
      const setup=options(), sameScene=setup.map===map.sel.value && setup.scenario===mode.sel.value;
      const current=water.sel.value==='current'?setup:null;
      return {...(sameScene?{fleet:setup.fleet,mission:setup.mission,layout:setup.layout}:{}),
        map:map.sel.value,scenario:mode.sel.value,hydro:current?.hydro??water.sel.value,
        ...(current?{env:current.env,weather:current.weather}:{}),
        predictiveYield:setup.predictiveYield,seed:+seed.input.value,seconds:+seconds.sel.value,policy:policy.sel.value};
    };
    form.oninput=()=>{simOptions=collect();};
    form.onsubmit=async event=>{
      event.preventDefault();if(batchBusy||!form.reportValidity())return;
      const cfg=collect();simOptions={...cfg};batchBusy=true;batchPct=0;buttonRun.disabled=true;
      buttonRun.textContent='实验运行中…';progress.textContent='0%';
      try{
        const result=await runTrial(cfg,f=>{batchPct=Math.round(f*100);progress.textContent=batchPct+'%';});
        runs=[result,...runs].slice(0,8);currentRun=result;
        const msg='实验完成，已采样 '+result.trace.length+' 行载具状态。';
        try{saveTrial(window.localStorage,result);notice(msg);}catch{notice(msg+' 当前浏览器仅在本次会话中保存记录。');}
      }catch(error){notice('实验未完成 · '+error.message);}
      finally{batchBusy=false;if(selected==='experiments')render();}
    };
    liveRefresh=()=>{if(batchBusy)progress.textContent=batchPct+'%';};liveRefresh();
    card.append(form);panel.append(card);
    if(!runs.length) {
      const empty=item('p','pl-empty','暂无实验记录');
      panel.append(empty);return;
    }
    const history=item('section','pl-card'), historyTop=item('div','pl-band');
    historyTop.append(section('实验对比'),item('span','pl-tag','最近 '+runs.length+' 次'));history.append(historyTop);
    const scroll=item('div','pl-tablewrap'), table=item('table','pl-table');
    const thead=table.createTHead(), head=thead.insertRow();
    for(const label of ['运行配置','种子','时长','航程 ¹','平均对地速度 ¹','最近载具间距','接触次数'])head.append(item('th','',label));
    const tbody=table.createTBody();
    for(const run of runs){
      const row=tbody.insertRow();if(currentRun===run)row.className='pl-active';
      const sel=button(mapsName[run.config.map]+' · '+policyName[run.config.policy],'link',()=>{currentRun=run;render();});
      row.insertCell().append(sel);
      for(const value of [run.config.seed,run.config.seconds+' s',num(run.distance)+' m',num(run.speed,2)+' m/s',num(run.minGap)+' m',run.contacts]){
        row.insertCell().textContent=value;
      }
    }
    scroll.append(table);history.append(scroll,disclosure('指标说明',item('p','pl-desc','¹ 航程与平均速度取自主测载具，默认选用首艘无人艇。最近载具间距为三维空间中载具中心的最小距离。每台载具的连续接触计为一次。')));
    panel.append(history);
    if(currentRun){
      const result=currentRun, detail=item('section','pl-card'), band=item('div','pl-band');
      const leader=result.config.controlledId??'USV-01';
      band.append(section(leader+' 对地速度'),item('span','pl-tag','m/s'));detail.append(band);
      const canvas=item('canvas','pl-chart');canvas.setAttribute('role','img');canvas.setAttribute('aria-label',leader+' 的对地速度随时间变化');
      const c=result.config, e={...HYDRO[c.hydro],...c.env};
      detail.append(item('p','pl-note',SCENARIOS[c.scenario].name+' · '+HYDRO[c.hydro].name+' · 流速 '+num(e.currentSpeed,2)+' m/s · 流向 '+num(e.currentDir,0)+'°'),canvas);
      const actions=item('div','pl-actions');
      actions.append(button('导出全队航迹 CSV','',()=>download('pelagic-track-'+result.config.seed+'.csv', csvText(result.trace),'text/csv;charset=utf-8')),
        button('导出实验配置','',()=>download('pelagic-trial-'+result.config.seed+'.json',JSON.stringify(result.config,null,2),'application/json')),
        button('载入场景初态','',()=>{const {seconds,policy,controlledId,...config}=result.config;api.reset(config);
          notice('已载入所选实验的初始状态。');dialog.close();notify('已载入实验初态，当前暂停。');}));
      detail.append(actions);panel.append(detail);requestAnimationFrame(()=>drawChart(canvas,result));
    }
  }
  function guide() {
    const files=item('section','pl-card');
    const makeFile=(name,filename,blurb)=>{
      const a=item('a','pl-download');
      a.href='./'+filename;a.download=filename;
      const copy=item('span','pl-download-copy');
      copy.append(item('strong','',name),item('small','',blurb));
      const icon=item('span','pl-download-icon');
      icon.setAttribute('aria-hidden','true');a.append(copy,icon);
      return a;
    };
    if(!document.querySelector('meta[name="pelagic-offline"]')){
      files.append(makeFile('下载离线工作台','pelagic-workbench.zip','三维场景与本地 Python 模型驾驶'));
    }
    files.append(makeFile('下载 SDK 与示例','pelagic-sdk.zip','Node.js、Python 与 Gymnasium'));
    panel.append(files);
    const docs=item('section','pl-card pl-docs');
    const note=text=>item('p','pl-desc',text);
    docs.append(disclosure('任务选择与驾驶',
      note('多艇追逃和预置捕捉均可拖动时间轴。预置捕捉中，三艘无人艇待机后记录途经巨轮的影像。首页「航行模式」可直接切换回放、自动航行、手动驾驶或模型控制。'),
      note('协同会合中，三艘无人艇和一艘调查船分别前往约定站位。四艘船须同时到位、减速并持续驻留 8 秒。'),
      note('打开初始布设，选择载具并点击水面，或输入东、北坐标与航向。空中设备可设置高度，水下设备可设置潜深。布设文件可以保存后再次导入。'),
      note('极简模式下可在图层中叠加水深或流速热图。流速取自所选深度的实际水流场，可与模型读取的 currentAt(x,y,z) 比对。'),
      note('相机面板可选斜俯、正上方或低角。拖动旋转，滚轮或双指捏合缩放。沙盘和极简视图默认按 1.0× 显示垂向距离，剖面默认 1.4×，三种视图可分别调整。空格键控制播放，H 键收起界面。')));
    docs.append(disclosure('离线部署与训练',
      note('解压离线工作台后，Windows 双击 start.bat，macOS 或 Linux 运行 python3 serve.py。模型接入页可连接本机 model.py 的 act(observation)。'),
      note('使用 Python 标准库示例构建自定义编队并导出回放文件。Gymnasium 适配器支持自定义设备编号，每个训练环境拥有独立时钟、初始状态和随机种子。'),
      codeBlock('node example.mjs\npython example_fleet.py\npython -m pip install gymnasium numpy')));
    docs.append(disclosure('浏览器模型接口',
      note('configuration() 返回初始配置和布设。forecast() 从当前状态推演并返回结果。step() 将动作应用于场景，每个物理步长为 0.1 秒。'),
      codeBlock("const config = {map:'ocean', scenario:'waypoints', seed:17,\n  fleet:[{id:'Scout',type:'usv',variant:'micro',x:0,y:0}],\n  env:{waveHeight:0.15,currentSpeed:0.35,currentDir:60},\n  mission:{kind:'waypoints',points:[{x:40,y:65}],radius:12,dwell:2,timeout:200}};\nLittoralLab.reset(config);\nconst actions = {Scout:{throttle:0.35,rudder:0.08}};\nconst spec = LittoralLab.controlSpec();\nconst flow = LittoralLab.currentAt(0,0,-8);\nLittoralLab.showField('current',8);\nconst obs = LittoralLab.stepBatch([{actions,ticks:20}]);")));
    docs.append(disclosure('动作序列 JSON',note('在模型面板中载入 JSON 并回放。ticks 指定每组动作保持的物理步数。'),
      codeBlock('{\n  "config": { "scenario": "survey", "seed": 17 },\n  "frames": [{ "ticks": 10, "actions": { "USV-01": { "throttle": 0.48, "rudder": 0.1 } } }]\n}')));
    docs.append(disclosure('可达范围与预测礼让',
      note('可达范围图层在所选时域（默认 12 秒）内采样恒定推进、恒定舵向轨迹。邻艇按当前对地速度和航迹向外推，显示通过水深、岸线和船间距检查的终点。'),
      note('伴航与交会场景支持候选轨迹预测礼让。可用 reset 配置的 predictiveYield 字段进行开关对照。艇体与水动力参数未经实船试验标定，模型控制接口用于仿真实验。')));
    const grid=item('dl','pl-glossary');
    for(const [term,desc] of [['x / y / z','东向、北向、向上坐标，m。水下 z 为负'],['heading / cog','航向 / 对地航迹角，由正北顺时针计，°'],['speed / sog','相对介质速度 / 水平对地速度，m/s'],['vz / vertical','垂向速度（m/s）和升降指令 [−1, 1]，向上为正'],['turnRate','艏摇角速度，°/s'],['throttle / rudder','推进 [0, 1] / 归一化舵向 [−1, 1]']]){
      grid.append(item('dt','',term),item('dd','',desc));
    }
    docs.append(disclosure('观测字段与单位',grid));panel.append(docs);
  }
  function render() {
    panel.replaceChildren();liveRefresh=()=>{};
    for(const b of tabs.children){b.classList.toggle('pl-chosen',b.dataset.tab===selected);b.setAttribute('aria-pressed',String(b.dataset.tab===selected));}
    if(selected==='model')renderModel();else if(selected==='experiments')renderRuns();else guide();
  }
  function switchTab(tab) {
    selected=['model','experiments','guide'].includes(tab)?tab:'model';
    if(selected!=='guide')onExperimentView?.();
    const heading=document.getElementById('lab-title');
    if(heading)heading.textContent={model:'模型接入',experiments:'实验记录',guide:'使用指南'}[selected];
    status.textContent='';
    render();body.scrollTop=0;
  }
  for(const [id,text] of [['model','模型接入'],['experiments','实验台'],['guide','使用指南']]){
    const b=button(text,'tab',()=>switchTab(id));b.dataset.tab=id;tabs.append(b);
  }
  const close=document.getElementById('close-lab');
  if(close)close.addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',event=>{if(event.target!==dialog)return;
    const rect=dialog.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close();
  });
  const handle={open(tab='model',vesselId){
    if(vesselId&&lastPose().vessels.some(v=>v.id===vesselId))modelId=vesselId;
    restoreRuns();switchTab(tab);if(!dialog.open)dialog.showModal();
    if(selected==='experiments'&&currentRun){const canvas=panel.querySelector('canvas');if(canvas)requestAnimationFrame(()=>drawChart(canvas,currentRun));}
    timer();
  }};
  if(local)queueMicrotask(()=>handle.open('model'));
  return handle;
}
