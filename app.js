import { MarineSim, MAPS, SCENARIOS, DT } from './engine.mjs';
import {createChaseFilm,createPassageFilm,passageFleet} from './chase-film.js';
import { createSceneHost } from './scene-host.js';
import { initStyledSelects } from './select-control.js';
import { initLayoutEditor } from './layout-editor.js';
import {initEnvironmentControls} from './environment-controls.js';
import {createScenarioStudio} from './scenario-studio.js';
import { initLab } from './lab.js';
import { initMaps } from './maps.js';
import { createFieldControls } from './field-controls.js';
import { createFleetRadar } from './fleet-radar.js';

const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const orbitPresets=all('[data-orbit-angle]');
const icon = window.pelagicIcon;
const fleetRadar = createFleetRadar($('fleet-radar'));
const sim = new MarineSim({map:'ocean', scenario:'rendezvous', hydro:'ripple', seed:1});
const films={
  'chase-film':{name:'多艇追逃 · 回放',play:'播放追逃',phases:{departure:'三艇出发',formation:'海上追逐',alongside:'接近领航船',marked:'电子标记已记录'}},
  'passage-film':{name:'预置捕捉 · 回放',play:'播放回放',map:'ocean',phases:{waiting:'三艇待机',passing:'巨轮通过',marked:'影像已标记',departure:'标记完成 · 巨轮驶离'}}
};
let film=null,lastFilmId='chase-film',liveSession=null;
function enableFilm(id,map){
  const spec=films[id],passage=id==='passage-film';
  const display=new MarineSim({map:spec.map??map,scenario:passage?'survey':'rendezvous',...(passage?{fleet:passageFleet()}:{}),
    hydro:sim.state.hydro,weather:sim.state.weather,env:sim.state.env,seed:sim.state.seed});
  const clip=passage?createPassageFilm(display):createChaseFilm(display);
  if(!film)liveSession={selected,history};
  film={id,spec,display,clip};
  lastFilmId=id;
  display.state.env=sim.state.env;
}
function displayState(){return film?film.display.state:sim.state;}
function syncFilmWater(){
  if(!film)return;
  const state=film.display.state;
  state.hydro=sim.state.hydro;state.weather=sim.state.weather;
  film.clip.apply(state.time);
}
function displayVessel(id){return film?film.display.vessel(id):sim.vessel(id);}
const thumbnails = {
  'USV-01':'survey-amber', 'USV-02':'survey-teal', 'USV-03':'survey-blue', 'USV-04':'survey-teal', 'CARGO-01':'freighter', 'AUV-01':'auv', 'UAV-01':'uav'
};
const fallbackThumb={usv:'survey-amber',cargo:'freighter',auv:'auv',uav:'uav'};
function thumbnail(v){
  if(v.type==='usv'&&v.variant==='micro')return 'micro';
  if(v.type==='cargo'&&['heavy','ultra'].includes(v.variant))return v.variant;
  return Object.hasOwn(thumbnails,v.id)?thumbnails[v.id]:fallbackThumb[v.type];
}
const fleetIdentity=vs=>JSON.stringify(vs.map(v=>[v.id,v.type,v.variant,v.name,v.color]));
const colorFor=v=>Object.hasOwn(chartColors,v.id)?chartColors[v.id]:({usv:'#377d77',cargo:'#63788a',auv:'#797599',uav:'#977346'})[v.type];
const modeNames = {auto:'自动',manual:'手动',model:'模型'};
const envFields = [
  {id:'current-speed',key:'currentSpeed',format:n=>n.toFixed(2)+' <small>m/s</small>'},
  {id:'current-dir',key:'currentDir',format:n=>String(Math.round(n)).padStart(3,'0')+'° <small>'+['N','NE','E','SE','S','SW','W','NW'][Math.round(n/45)%8]+'</small>'},
  {id:'wave-height',key:'waveHeight',format:n=>n.toFixed(2)+' <small>m</small>'}
];
let fleetKey='',horizon=12,clarity=.85,activePanel=null,flatRenderer=false;
let selected='USV-01', view='board', running=false, rate=1, metric='sog', accum=0, immersive=false;
let sky='clear', layoutOverride=[], editor, selectUI, lastReal='iso';
let environmentTools,studio;
let history=[], scene, envelope=[], envelopeAt=-1, chooseMaps, lab, toastTimer;
const layers={trails:false,labels:true,flow:false,reach:false,grid:false};
const scientific=createFieldControls(drawScene,()=>{if(view!=='diagram')changeView('diagram');else{showPanel(null);drawScene();}});
const panelNames={environment:'水文环境',fleet:'编队与驾驶',layers:'显示图层',telemetry:'运动遥测',camera:'相机视角'};
const tableViews=new Set(['board','section','diagram']);
const weatherSky={clear:'clear',overcast:'overcast',breeze:'cloud',squall:'overcast'};
const viewNames={board:'沙盘视角',diagram:'极简示意',iso:'自由视角',top:'垂直俯视',follow:'跟随载具',underwater:'水下观察',section:'水体剖面'};
const chartColors={'USV-01':'#a56c31','USV-02':'#378a88','USV-03':'#597c45','USV-04':'#556c90','CARGO-01':'#657889','UAV-01':'#92724f','AUV-01':'#7472a1'};
function showPanel(id) {
  if(id && id!=='camera' && editor?.active && !editor.finish())return;
  activePanel=id;
  const sheet=$('tool-sheet');sheet.hidden=!id;sheet.classList.toggle('camera-sheet',id==='camera');
  all('[data-panel]').forEach(b=>{
    const opened=!!id&&b.dataset.panel===id;b.classList.toggle('active',opened);b.setAttribute('aria-expanded',String(opened));
  });
  all('.sheet-pane').forEach(p=>p.hidden=p.id!=='pane-'+id);
  if(id){$('sheet-title').textContent=panelNames[id];sheet.scrollTop=0;}
  if(id==='telemetry')requestAnimationFrame(drawChart);
}
function focusMode(on) {
  if(on && editor?.active && !editor.finish())return;
  immersive=on;showPanel(null);$('viewer').classList.toggle('focus-mode',on);$('restore-ui').hidden=!on;
  if(on)scene?.focus();
  else fleetRadar.update(displayState(),selected);
  drawScene();
}
all('[data-panel]').forEach(b=>b.onclick=()=>showPanel(activePanel===b.dataset.panel?null:b.dataset.panel));
all('[data-close-panel]').forEach(b=>b.onclick=()=>showPanel(null));
$('hide-ui').onclick=()=>focusMode(true);$('restore-ui').onclick=()=>focusMode(false);
$('stage').addEventListener('pointerdown',()=>{if(activePanel)showPanel(null);});
document.addEventListener('pointerdown',e=>{
  if(activePanel&&!e.target.closest('#tool-sheet,[data-panel],.ps-menu,dialog'))showPanel(null);
});
function updateClarity() {
  clarity=Number($('clarity').value);$('clarity-out').textContent=Math.round(clarity*100)+'%';
  $('clarity').style.setProperty('--fill',((clarity-.2)/.8*100)+'%');drawScene();
}
$('clarity').oninput=updateClarity;
function notify(message) {
  $('toast').textContent=message;$('toast').classList.add('visible');clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),2300);
}
function settings() {
  return {...sim.configuration(),sky};
}
function sample() {
  const s=displayState();
  if(history.at(-1)?.t===s.time)return;
  history.push({t:s.time,values:s.vessels.map(v=>({sog:v.sog,heading:v.heading,turnRate:v.turnRate}))});
  while(history.length>1 && history[0].t<s.time-60)history.shift();
}
function drawChart() {
  if(activePanel!=='telemetry')return;
  const canvas=$('chart'), bounds=canvas.getBoundingClientRect();
  const units={sog:'m/s',heading:'°',turnRate:'°/s'};
  if($('chart-unit'))$('chart-unit').textContent=units[metric];
  if(!bounds.width || !bounds.height)return;
  const w=bounds.width,h=bounds.height,dpr=Math.min(2,devicePixelRatio||1);
  const pixelW=Math.round(w*dpr),pixelH=Math.round(h*dpr);
  if(canvas.width!==pixelW||canvas.height!==pixelH){canvas.width=pixelW;canvas.height=pixelH;}
  const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const left=34,top=9,right=w-10,bottom=h-19,span=Math.max(1,right-left);
  const data=history.flatMap(row=>row.values.map(v=>v[metric]));
  let lo=0,hi=1,digits=0;
  if(metric==='heading'){hi=360;}
  else if(metric==='turnRate'){hi=Math.max(2,Math.ceil(Math.max(...data.map(Math.abs),0)/2)*2);lo=-hi;}
  else {lo=Math.max(0,Math.floor(Math.min(...data,1.8)*2)/2-.5);hi=Math.ceil(Math.max(...data,3)*2)/2+.5;digits=1;}
  const end=Math.max(60,displayState().time),start=end-60;
  const fromX=t=>left+(t-start)/60*span;
  const fromY=v=>bottom-(v-lo)/(hi-lo)*(bottom-top);
  ctx.font='500 10.5px '+getComputedStyle(canvas).fontFamily;ctx.lineWidth=1;
  for(let i=0;i<=3;i++){
    const y=top+(bottom-top)*i/3;
    ctx.strokeStyle='#c6d3cc';ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(left,y+.5);ctx.lineTo(right,y+.5);ctx.stroke();
    ctx.fillStyle='#61736c';ctx.textAlign='right';ctx.fillText((hi-i*(hi-lo)/3).toFixed(digits),left-7,y+3);
  }
  const tickSpacing=w<360?15:10;
  for(let t=Math.ceil(start/tickSpacing)*tickSpacing;t<=end;t+=tickSpacing){
    const x=fromX(t);ctx.strokeStyle='#d1dcd6';ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();
    ctx.fillStyle='#61736c';ctx.textAlign=x>right-12?'right':x<left+10?'left':'center';ctx.fillText(t.toFixed(0)+'s',x,h-3);
  }
  ctx.setLineDash([]);
  displayState().vessels.forEach((v,i)=>{
    ctx.lineWidth=v.id===selected?1.95:1.6;ctx.strokeStyle=colorFor(v);ctx.beginPath();
    let prev;
    history.forEach((row,j)=>{
      const value=row.values[i][metric],x=fromX(row.t),y=fromY(value);
      if(j===0||(metric==='heading' && Math.abs(value-prev)>180))ctx.moveTo(x,y);else ctx.lineTo(x,y);
      prev=value;
    });ctx.stroke();
    const last=history.at(-1);if(last){ctx.fillStyle=colorFor(v);ctx.beginPath();ctx.arc(fromX(last.t),fromY(last.values[i][metric]),2.2,0,Math.PI*2);ctx.fill();}
  });
}
function buildFleet() {
  $('fleet-list').replaceChildren();$('chart-legend').replaceChildren();
  for(const v of displayState().vessels){
    const btn=document.createElement('button');btn.className='ship-row';btn.dataset.vessel=v.id;
    btn.innerHTML='<img class="ship-thumb" alt=""><span class="row-name"><strong></strong><small></small></span><span class="row-right"><i></i><span></span></span>';
    btn.querySelector('img').src='assets/'+thumbnail(v)+'.webp';
    btn.querySelector('strong').textContent=v.id;btn.querySelector('small').textContent=v.name;
    btn.addEventListener('click',()=>selectVessel(v.id));$('fleet-list').append(btn);
    const key=document.createElement('span'),swatch=document.createElement('i');
    swatch.style.background=colorFor(v);key.append(swatch,document.createTextNode(v.id));
    $('chart-legend').append(key);
  }
  const unit=document.createElement('span');unit.className='chart-unit';unit.id='chart-unit';$('chart-legend').append(unit);
  fleetKey=fleetIdentity(displayState().vessels);

}
function renderEnv() {
  const e=sim.state.env;
  for(const field of envFields){
    const input=$(field.id),value=e[field.key];input.value=value;
    input.style.setProperty('--fill',100*(input.value-input.min)/(input.max-input.min)+'%');
    $(field.id+'-out').innerHTML=field.format(value);
  }
  all('[data-hydro]').forEach(b=>{const a=b.dataset.hydro===sim.state.hydro;b.classList.toggle('active',a);b.setAttribute('aria-pressed',a)});
}
function renderRun() {
  const state=displayState(),atStart=state.time===0,atEnd=film&&state.time>=film.clip.duration;
  $('clock-label').textContent=film?'回放时间':'仿真时间';
  $('film-seek-wrap').hidden=!film;
  if(film){
    $('film-seek').max=film.clip.duration;
    $('film-seek-label').textContent=film.id==='passage-film'?'预置捕捉回放进度':'追逃回放进度';
  }
  const reachControl=document.querySelector('[data-layer="reach"]');
  reachControl.disabled=Boolean(film);
  reachControl.parentElement.title=film?'在仿真任务中查看可达范围':'';
  $('horizon-control').hidden=Boolean(film)||!layers.reach;
  $('step').title=film?'回放前进 0.1 秒':'单步推进';
  $('reset').title=film?'回到回放起点':'重置仿真';
  $('step').setAttribute('aria-label',$('step').title);
  $('reset').setAttribute('aria-label',$('reset').title);
  const name=running?'pause':'play', title=film?(running?'暂停回放':atEnd?'重新播放':atStart?film.spec.play:'继续回放'):(running?'暂停推演':atStart?'开始推演':'继续推演');
  const run=$('run');run.innerHTML=icon(name)+'<span>'+title+'</span>';
  run.classList.toggle('running',running);run.title=title+' · 空格';run.setAttribute('aria-label',title);
  $('live-badge').classList.toggle('paused',!running);
  $('live-badge').querySelector('span').textContent=film?(running?'回放中':atEnd?'回放结束':atStart?'待播放':'已暂停'):(running?'推演中':atStart?'待开始':'已暂停');
}
function setRunning(value) {
  running=Boolean(value);accum=0;renderRun();
}
function selectVessel(id) {
  if(!displayState().vessels.some(v=>v.id===id))return;
  selected=id;envelopeAt=-1;refreshInspection();drawScene();drawChart();
}
function refreshInspection() {
  const s=displayState(),v=displayVessel(selected);
  if(!immersive)fleetRadar.update(s,selected);
  const arrival=s.arrival, mission=$('mission-progress');
  mission.hidden=(!arrival&&!s.mission)||immersive||(arrival&&s.time<=0&&!s.mission);
  if(arrival&&!mission.hidden){
    const phases={inbound:'货船进场',holding:'停靠观测',complete:'核验完成'};
    mission.textContent=(phases[arrival.phase]||'到港核验')+(arrival.phase==='holding'?' · '+Math.floor(arrival.dwell)+' / '+arrival.requiredDwell+' s':'');
  }
  if(s.mission&&!immersive){
    const m=s.mission;
    if(m.kind==='rendezvous'){
      const status=m.status==='success'?'会合核验完成':m.status==='timeout'?'已到时限':m.phase==='holding'?'共同驻留 '+Math.floor(m.hold)+' / '+m.dwell+' s':'到位 '+m.onStation+' / '+m.required;
      mission.hidden=s.step===0;
      mission.textContent=status;
    }else{
      const label=({waypoints:'航点采样',area:'区域覆盖',buoys:'航标观测'})[m.kind]||'采样';
      mission.textContent=label+' · '+m.completed+' / '+m.required+(m.status==='success'?' · 完成':m.status==='timeout'?' · 已到时限':'');
    }
  }
  if(film){
    mission.hidden=immersive||(s.time===0&&film.id==='chase-film');
    mission.textContent=film.spec.phases[s.film.phase];
    updatePlayhead(s.time);
    $('film-seek').setAttribute('aria-valuetext',Math.floor(s.time)+' 秒，共 '+film.clip.duration+' 秒');
  }
  const hud=$('race-hud');hud.hidden=!s.race;
  if(s.race){
    const scores=s.race.teams.map(team=>'<span><i style="background:'+team.color+'"></i>'+team.name+' <b>'+team.score+'</b></span>').join('');
    if(hud.dataset.last!==scores){hud.innerHTML=scores;hud.dataset.last=scores;}
  }
  const clock=Math.floor(s.time);$('sim-clock').textContent=[Math.floor(clock/3600),Math.floor(clock/60)%60,clock%60].map(n=>String(n).padStart(2,'0')).join(':');
  const motor=100*v.power,helm=100*v.helm;
  $('motor-value').textContent=Math.round(motor)+'%';

  $('helm-value').textContent=(Math.round(helm)>0?'+':'')+Math.round(helm)+'%';
  $('m-speed').textContent=v.sog.toFixed(2);const elevated=v.type==='uav'||v.type==='auv';
  $('hud-secondary').textContent=elevated?(v.type==='auv'?'深度':'高度'):'航向';
  $('m-heading').textContent=elevated?Math.abs(v.z).toFixed(1):v.heading.toFixed(1);
  $('heading-unit').textContent=elevated?'m':'°';
  $('m-cog').textContent=v.cog.toFixed(1);
  const drift=((v.cog-v.heading+540)%360)-180;$('m-rudder').textContent=(drift>=0?'+':'')+drift.toFixed(1);
  $('stage-coords').textContent='E '+v.x.toFixed(1)+'  /  N '+v.y.toFixed(1)+'  /  Z '+(v.z||0).toFixed(1)+' m';
  $('inspect-name').textContent=v.name;$('detail-name').textContent=v.name;$('data-vessel').textContent=v.id;
  $('art-id').textContent=v.id;$('hull-size').textContent=v.length.toFixed(1)+' × '+v.beam.toFixed(1)+' m';
  const src='assets/'+thumbnail(v)+'.webp';if($('inspect-img').getAttribute('src')!==src)$('inspect-img').src=src;
  const shownMode=film?'film':v.mode;
  for(const control of [$('control-mode'),$('home-nav-mode')]){
    if(control.value!==shownMode){control.value=shownMode;selectUI?.sync(control);}
  }
  $('vertical-controls').hidden=!elevated;
  $('manual-controls').hidden=v.mode!=='manual';$('drive-values').textContent='油门 '+Math.round(v.throttle*100)+'%  ·  舵量 '+Math.round(v.rudder*100)+'%'+(elevated?'  ·  垂向 '+Math.round((v.vertical||0)*100)+'%':'');
  all('[data-vessel]').forEach(b=>{
    const boat=displayVessel(b.dataset.vessel),active=boat.id===selected;b.classList.toggle('selected',active);
    b.setAttribute('aria-pressed',active);const right=b.querySelector('.row-right');
    right.lastElementChild.textContent=film?'回放':boat.contact?'接触':boat.navStatus==='yield'?'礼让':modeNames[boat.mode];right.firstElementChild.style.background=boat.contact?'#e4927c':boat.navStatus==='yield'?'#efbc70':boat.mode==='auto'?'#79caaa':'#efbc70';
  });
}
function syncVerticalScale(mode) {
  const value=scene?.getVerticalScale(mode);
  if(!Number.isFinite(value))return;
  const range=$('vertical-scale'), formatted=value.toFixed(1);
  range.value=formatted;
  range.setAttribute('aria-valuetext',formatted+' 倍');
  range.style.setProperty('--fill',((value-.6)/1.8*100)+'%');
  $('vertical-scale-out').textContent=formatted+'×';
}
function showCameraMode(next) {
  view=next;scientific.show(next==='diagram');
  const tabletop=tableViews.has(next),display=next==='diagram'?'diagram':tabletop?'board':'sea';
  if(!tabletop)lastReal=next;
  $('viewer').classList.toggle('tabletop',tabletop);
  $('board-lens').hidden=!tabletop;
  if(tabletop)syncVerticalScale(next);
  all('[data-display]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.display===display)));
  all('[data-view]').forEach(b=>{const active=b.dataset.view===next;b.classList.toggle('active',active);b.setAttribute('aria-pressed',active)});
  $('view-name').textContent=flatRenderer&&next==='top'?'轻量海图':viewNames[next];$('under-depth').hidden=next!=='underwater';
  $('viewer').classList.toggle('underwater',next==='underwater');$('viewer').classList.toggle('map-view',next==='top');
}
function changeView(next) {
  if(flatRenderer&&!tableViews.has(next)&&next!=='follow')next='top';
  showCameraMode(next);scene?.setView(next);showPanel(null);drawScene();
}
function drawScene() {
  if(!scene)return;
  if(!film&&!immersive&&layers.reach&&(envelopeAt<0 || sim.state.time-envelopeAt>=.6)){
    envelope=sim.envelope(selected,horizon);envelopeAt=sim.state.time;
  }
  const shown=immersive?{trails:false,labels:false,flow:false,reach:false,grid:false}:layers;
  const state=displayState(),water=film?.display??sim;
  scene.render(state,{...shown,selected,horizon,clarity,sky,alpha:running&&!film?Math.max(0,Math.min(1,accum/DT)):1,running,focus:immersive,field:scientific.settings,onFieldLegend:scientific.legend,onFieldProbe:scientific.probe,currentAt:(x,y,z=0)=>water.currentAt(x,y,z),envelope:!film&&shown.reach?envelope:[]});
}
function renderSceneSelection(){
  const s=displayState(),map=MAPS[s.map];
  if(!s.vessels.some(v=>v.id===selected))selected=s.vessels[0].id;
  if(fleetIdentity(s.vessels)!==fleetKey)buildFleet();
  $('scenario').value=film?film.id:s.scenario;
  $('map-title').textContent=map.name;
  $('map-english').textContent=({ocean:'OPEN OCEAN',shoal:'TIDAL SHOAL',harbor:'HARBOR',strait:'STRAIT',islands:'ARCHIPELAGO'})[map.id];
  envelopeAt=-1;accum=0;sample();
  renderEnv();environmentTools?.sync(true);renderSky();renderRun();refreshInspection();selectUI?.sync();drawChart();drawScene();
}
function reset(config) {
  const observation=sim.reset(config);
  film=null;liveSession=null;
  layoutOverride=(sim.options.layout||[]).map(row=>({...row}));
  if(config?.sky&&['clear','cloud','sunset','overcast'].includes(config.sky))sky=config.sky;
  else if(config?.weather&&Object.hasOwn(weatherSky,config.weather))sky=weatherSky[config.weather];
  history=[];renderSceneSelection();
  return observation;
}
function openFilm(id,map){
  enableFilm(id,map);
  history=[];renderSceneSelection();
}
function enterSimulation(){
  if(!film)return;
  setRunning(false);
  film=null;
  selected=liveSession.selected;history=liveSession.history;liveSession=null;
  renderSceneSelection();
}
function updatePlayhead(time){
  const seek=$('film-seek'),tenth=time.toFixed(1);
  if(seek.dataset.tenth===tenth&&seek.dataset.duration===String(film.clip.duration))return;
  seek.dataset.tenth=tenth;seek.dataset.duration=String(film.clip.duration);
  seek.value=tenth;seek.style.setProperty('--seek-progress',(100*time/film.clip.duration).toFixed(2)+'%');
}
function seekFilm(seconds){
  if(!film)return;
  const backwards=seconds<film.display.state.time;
  film.clip.apply(seconds);
  if(backwards)history=[];
  sample();refreshInspection();drawChart();drawScene();
}
function advanceModel(actions,ticks) {
  enterSimulation();
  sim.step(actions,1);
  for(let i=1;i<ticks;i++){
    if(sim.state.step%5===0)sample();
    sim.tick();
  }
  if(sim.state.step%5===0)sample();
}
function finishModelStep(){
  sample();refreshInspection();drawChart();drawScene();return sim.observe();
}
function modelStep(actions={},n=1) {
  advanceModel(actions,n);
  return finishModelStep();
}
function modelBatch(frames) {
  enterSimulation();
  for(const frame of frames)advanceModel(frame.actions,frame.ticks);
  return finishModelStep();
}
function adjustManual(key) {
  const v=sim.vessel(selected);if(v.mode!=='manual')return;
  const clamp=(n,l,h)=>Math.max(l,Math.min(h,n));
  if(key==='w'||key==='s')v.throttle=clamp(v.throttle+(key==='w'?.08:-.08),0,1);
  if(key==='a'||key==='d')v.rudder=clamp(v.rudder+(key==='d'?.12:-.12),-1,1);
  if(key==='x')v.rudder=0;
  if(v.type==='uav'||v.type==='auv'){
    if(key==='r'||key==='f')v.vertical=clamp((v.vertical||0)+(key==='r'?.15:-.15),-1,1);
    if(key==='v')v.vertical=0;
  }
  refreshInspection();
}
function syncLayers(){
  all('[data-layer]').forEach(input=>{layers[input.dataset.layer]=input.checked});
  $('horizon-control').hidden=!layers.reach;envelopeAt=-1;drawScene();
}
$('horizon').onchange=()=>{horizon=Number($('horizon').value);envelopeAt=-1;drawScene();};
const select=$('scenario');
select.replaceChildren(...Object.entries({...films,...SCENARIOS}).map(([key,s])=>new Option(s.name,key)));
openFilm(lastFilmId,sim.state.map);
scene=createSceneHost({
  onSelect(id){
    if(editor?.active)editor.choose(id);
    else selectVessel(id);
  },
  onPlace(x,y){if(editor?.active)editor.place(x,y);},
  onError(){notify('实景暂不可用，已返回'+viewNames[view]+'。');},
  onCameraChange:info=>{
  if(!info)return;
  if(info.renderer){
    $('render-mode').textContent=({tabletop:'三维沙盘',canvas:'二维海图',webgl:'WebGL 2',software3d:'兼容三维'})[info.renderer]||'三维';
    $('viewer').classList.toggle('software-renderer',info.renderer==='software3d');
  }
  if(info.renderer==='canvas'&&!flatRenderer){
    flatRenderer=true;view='top';$('viewer').classList.add('map-view');$('view-name').textContent='轻量海图';
    all('[data-view]').forEach(b=>{b.disabled=!['top','follow'].includes(b.dataset.view);if(tableViews.has(b.dataset.view))b.disabled=false;if(b.disabled)b.title='此视角需要三维渲染';});
  }
  if(info.view in viewNames && info.view!==view)showCameraMode(info.view);
  if(info.renderer==='tabletop'&&Number.isFinite(info.angle)){
    for(const button of orbitPresets){
      const pressed=String(Math.abs(info.angle-Number(button.dataset.orbitAngle))<.65);
      if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);
    }
  }
  const bearing=typeof info==='number'?info:info.heading;
  if(Number.isFinite(bearing)){
    const yaw=bearing*Math.PI/180, elevation=(info.angle??90)*Math.PI/180;
    const north=info.bearing??Math.atan2(-Math.sin(yaw),Math.cos(yaw)*Math.sin(elevation))*180/Math.PI;
    $('compass-arrow').style.transform='rotate('+north+'deg)';
  }
  if(Number.isFinite(info.depth))$('depth-number').textContent=info.depth.toFixed(1)+' m';
}});
function stopControllers() {window.PelagicLab?.pause();}
function loadScenario(changes) {
  stopControllers();
  editor?.close();
  try{
    const id=changes.scenario??film?.id;
    if(id&&Object.hasOwn(films,id)){
      const map=changes.map??displayState().map,required=films[id].map;
      if(changes.map&&required&&required!==map){
        openFilm('chase-film',map);
        notify('已载入'+MAPS[map].name+' · 多艇追逃回放');
      }else{
        openFilm(id,map);
        if(required&&map!==required)notify('巨轮回放已切换至'+MAPS[required].name);
      }
    }else{
      const previous=settings();
      if(changes.scenario){previous.fleet=null;previous.mission=null;previous.map=displayState().map;}
      else if(changes.map&&!previous.fleet&&previous.mission){
        const preset=new MarineSim({map:previous.map,scenario:previous.scenario}).configuration();
        if(JSON.stringify(preset.mission)===JSON.stringify(previous.mission))previous.mission=null;
      }
      reset({...previous,...changes,layout:[]});
    }
    scene.resetCamera();changeView(view);return true;
  }catch(e){$('scenario').value=film?film.id:sim.state.scenario;selectUI?.sync();notify(e.message);return false;}
}
function renderSky(){
  all('[data-sky]').forEach(b=>{
    const on=b.dataset.sky===sky;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));
  });
}
all('[data-sky]').forEach(b=>b.onclick=()=>{sky=b.dataset.sky;renderSky();drawScene();});
all('[data-display]').forEach(b=>b.onclick=()=>changeView(b.dataset.display==='sea'?lastReal:b.dataset.display));
lab=initLab({engine:sim,onExperimentView:enterSimulation,getSettings:settings,onShowField:scientific.select,onReset:config=>{
  if(editor?.active)editor.close();
  return reset(config);
},onStep:modelStep,onStepBatch:modelBatch,onEnvironment:params=>{enterSimulation();return applyEnvironment(params);},onWeather:id=>{enterSimulation();return applyWeather(id);},setRunning:on=>{if(on)enterSimulation();setRunning(on);},notify});
chooseMaps=initMaps({getMap:()=>displayState().map,onSelect:map=>{
  const changingFilm=Boolean(film?.spec.map&&film.spec.map!==map);
  if(loadScenario({map})&&!changingFilm)notify('已载入'+MAPS[map].name);
}});
editor=initLayoutEditor($('layout-editor'),{
  getState:()=>sim.state,getLayout:()=>layoutOverride.map(row=>({...row})),select:selectVessel,notify,
  onActive(active) {
    if(active){
      if(film)notify('已回到'+SCENARIOS[sim.state.scenario].name+'，可布设并驾驶载具');
      enterSimulation();stopControllers();showPanel(null);
      if(sim.state.step>0)reset(settings());
      if(view==='follow'||view==='underwater')changeView('iso');
    }
    $('viewer').classList.toggle('is-placing',active);
    $('open-layout').setAttribute('aria-expanded',String(active));
    scene.setPlacement(active);
  },
  onChange:layout=>reset({...settings(),layout}),
  onDefault:()=>reset({...settings(),layout:[]}),
  onStudio:openStudio,onStart:()=>setRunning(true)
});
$('open-layout').onclick=()=>editor.active?editor.finish():editor.open(selected);
$('nav-work').addEventListener('click',()=>{if($('lab-dialog').open)$('lab-dialog').close();showPanel(null);});
all('[data-lab]').forEach(b=>b.onclick=()=>{if(!editor.finish())return;showPanel(null);lab.open(b.dataset.lab,selected);});
$('change-map').onclick=()=>{if(!editor.finish())return;showPanel(null);chooseMaps.open();};
$('reset').onclick=()=>{stopControllers();if(film){seekFilm(0);renderRun();notify('已回到回放起点');}else{reset(settings());editor.active&&editor.refresh(selected);notify('已回到初始布设');}};
$('scenario').onchange=()=>loadScenario({scenario:$('scenario').value});
$('run').onclick=()=>{if(!editor.finish())return;const next=!running;stopControllers();if(next&&film&&film.display.state.time>=film.clip.duration)seekFilm(0);setRunning(next);};
$('step').onclick=()=>{if(!editor.finish())return;if(film){setRunning(false);seekFilm(film.display.state.time+DT);}else window.PelagicLab.step({},1);renderRun();};
$('film-seek').oninput=e=>{if(!film)return;setRunning(false);seekFilm(e.target.valueAsNumber);renderRun();};
$('rate').onchange=()=>{rate=Number($('rate').value);};
function applyEnvironment(params){
  sim.setEnvironment(params);syncFilmWater();renderEnv();environmentTools?.sync();envelopeAt=-1;drawScene();return sim.observe();
}
function applyWeather(id){
  sim.setWeather(id);syncFilmWater();sky=weatherSky[id]||sky;
  renderSky();renderEnv();environmentTools?.sync();envelopeAt=-1;drawScene();return sim.observe();
}
environmentTools=initEnvironmentControls({getState:()=>sim.state,setEnvironment:applyEnvironment,setWeather:applyWeather,notify});
studio=createScenarioStudio({getConfig:settings,apply:config=>{stopControllers();reset(config);scene.resetCamera();},notify});
function openStudio(){if(editor?.active&&!editor.finish())return;enterSimulation();stopControllers();showPanel(null);studio.open();}
all('[data-studio]').forEach(b=>b.onclick=openStudio);
all('[data-hydro]').forEach(b=>b.onclick=()=>{sim.setHydro(b.dataset.hydro);syncFilmWater();renderEnv();environmentTools.sync(true);envelopeAt=-1;drawScene();});
for(const field of envFields)$(field.id).oninput=()=>{applyEnvironment({[field.key]:Number($(field.id).value)});};
all('[data-layer]').forEach(i=>i.onchange=syncLayers);
all('[data-view]').forEach(b=>b.onclick=()=>changeView(b.dataset.view));
for(const button of orbitPresets){
  button.addEventListener('click',()=>scene.setOrbit({pitch:Number(button.dataset.orbitAngle)}));
}
$('vertical-scale').addEventListener('input',e=>{
  scene.setVerticalScale(e.currentTarget.valueAsNumber);
  syncVerticalScale(view);
});

$('zoom-in').onclick=()=>{scene.zoom(1.18);drawScene();};$('zoom-out').onclick=()=>{scene.zoom(1/1.18);drawScene();};
$('recenter').onclick=()=>{scene.resetCamera();showPanel(null);};
$('fullscreen').onclick=async()=>{
  const v=$('viewer');
  if(document.fullscreenElement){await document.exitFullscreen();return;}
  if(v.classList.contains('expanded')){v.classList.remove('expanded');return;}
  try {await v.requestFullscreen();}catch{v.classList.add('expanded');}
};
function changeNavigation(mode,fromHome){
  if(editor?.active&&!editor.finish()){refreshInspection();return;}
  if(mode==='film'){loadScenario({scenario:lastFilmId});return;}
  const previousVessel=selected,wasFilm=Boolean(film),resume=running;
  stopControllers();enterSimulation();
  if(wasFilm&&sim.state.vessels.some(v=>v.id===previousVessel))selected=previousVessel;
  sim.setControl(selected,mode);refreshInspection();
  if(mode==='model'){showPanel(null);lab.open('model',selected);return;}
  if(fromHome||resume)setRunning(true);
  if(mode==='manual'){
    notify(selected+' 手动驾驶 · W/S 油门，A/D 舵向');
    if(fromHome)showPanel('fleet');
    scene.focus();
  }else if(wasFilm)notify(SCENARIOS[sim.state.scenario].name+' · '+selected+' 自动航行');
  drawScene();
}
$('control-mode').onchange=e=>changeNavigation(e.currentTarget.value,false);
$('home-nav-mode').onchange=e=>changeNavigation(e.currentTarget.value,true);
all('[data-drive]').forEach(b=>b.onclick=()=>adjustManual(b.dataset.drive));
all('[data-metric]').forEach(b=>b.onclick=()=>{metric=b.dataset.metric;all('[data-metric]').forEach(c=>{c.classList.toggle('active',c===b);c.setAttribute('aria-pressed',c===b);});drawChart();});
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&activePanel){showPanel(null);return;}
  if(e.key==='Escape'&&$('viewer').classList.contains('focus-mode')){focusMode(false);return;}
  if(e.key==='Escape'&&$('viewer').classList.contains('expanded')){$('viewer').classList.remove('expanded');return;}
  if(document.querySelector('dialog[open],.ps-menu:not([hidden])')||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('input,select,textarea,[contenteditable="true"]'))return;
  if(e.code==='KeyH'&&!e.repeat){focusMode(!$('viewer').classList.contains('focus-mode'));return;}
  if(e.target.closest('button,a'))return;
  if(e.code==='Space'){e.preventDefault();if(!e.repeat)$('run').click();return;}
  const key=e.key.toLowerCase();if('wasdxrfv'.includes(key)&&key.length===1&&!film&&sim.vessel(selected).mode==='manual'){e.preventDefault();adjustManual(key);}
});
let last=performance.now(),uiAt=0,chartAt=0,lastFrameCount=0,fpsAt=last;
function frame(now){
  requestAnimationFrame(frame);
  if(document.hidden){last=now;return;}
  const elapsed=Math.min(1.0,Math.max(0,(now-last)/1000));last=now;
  if(running&&film){
    const s=film.clip.apply(film.display.state.time+elapsed*rate);
    updatePlayhead(s.time);
    if(!history.length||s.time-history.at(-1).t>=.4)sample();
    if(s.time>=film.clip.duration){setRunning(false);refreshInspection();}
  }else if(running){
    // Slow renders should leave time for camera input, even at 16×. Each simulated tick still runs in order.
    accum=Math.min(accum+elapsed*rate,Math.max(.75,rate*.55));
    const deadline=performance.now()+7;
    while(accum+1e-9>=DT){
      sim.tick();accum=Math.max(0,accum-DT);if(sim.state.step%5===0)sample();
      if(performance.now()>=deadline)break;
    }
  }
  drawScene();
  if(now-uiAt>200){refreshInspection();uiAt=now;}
  if(now-chartAt>270){drawChart();chartAt=now;}
  if(now-fpsAt>850){
    const count=scene?.getStats?.().frames;
    $('fps').textContent=Number.isFinite(count)?Math.round(Math.max(0,count-lastFrameCount)*1000/(now-fpsAt))+' FPS':'';
    lastFrameCount=count??0;fpsAt=now;
  }
}
document.addEventListener('visibilitychange',()=>{last=performance.now();accum=0;});
window.addEventListener('resize',drawChart);
selectUI=initStyledSelects();environmentTools.sync(true);changeView('iso');updateClarity();renderRun();refreshInspection();drawChart();requestAnimationFrame(frame);
