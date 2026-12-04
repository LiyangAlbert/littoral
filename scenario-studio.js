import {MarineSim,variantsForType} from './engine.mjs';
const types={usv:'无人艇',auv:'水下无人器',uav:'空中无人机',cargo:'货船'};
const variants={micro:'小型',standard:'标准',heavy:'大型',ultra:'超大型货船 · 240 m'};
const kinds={rendezvous:'协同会合',waypoints:'航点采样',area:'区域覆盖',buoys:'航标观测'};
function el(tag,css,text){const n=document.createElement(tag);if(css)n.className=css;if(text!==undefined)n.textContent=text;return n;}
function button(text,css='quiet'){const n=el('button',css,text);n.type='button';return n;}
function select(options,value,label){const n=el('select');n.setAttribute('aria-label',label);for(const [id,title] of Object.entries(options))n.add(new Option(title,id));n.value=value;return n;}
export function createScenarioStudio({getConfig,apply,notify}){
  const dialog=el('dialog','sc-studio');dialog.setAttribute('aria-labelledby','studio-title');document.body.append(dialog);
  const header=el('header'),title=el('h2','','场景编排'),close=button('×','sc-close');title.id='studio-title';close.setAttribute('aria-label','关闭场景编排');close.onclick=()=>dialog.close();header.append(title,close);
  const body=el('div','sc-body'),line=el('div','sc-line'),count=el('small'),rows=el('div','sc-fleet'),add=el('div','sc-add');
  line.append(el('h3','','载具清单'),count);
  const missionLine=el('div','sc-line'),kind=select({'':'场景默认',...kinds},'','任务条件');missionLine.append(el('h3','','任务条件'),kind);
  const controls=el('div','sc-params'),numbers={};
  for(const [key,name,value,min,max] of [['radius','站点半径 / m',12,0.1,999],['dwell','连续停留 / s',3,0,99999],['timeout','时限 / s',240,.1,99999]]){
    const label=el('label','',name),n=el('input');n.type='number';n.step='any';n.min=min;n.max=max;n.value=value;n.required=true;numbers[key]=n;label.append(n);controls.append(label);
  }
  kind.onchange=()=>{controls.hidden=!kind.value;};
  const advanced=el('details'),summary=el('summary','','完整配置 · JSON'),raw=el('textarea'),sync=button('从表单更新'),use=button('应用 JSON'),imp=button('导入文件'),exp=button('导出配置');
  raw.setAttribute('aria-label','完整场景 JSON');raw.spellcheck=false;
  const file=el('input');file.type='file';file.accept='.json,application/json';file.hidden=true;
  const fileActions=el('div','studio-actions');fileActions.append(sync,use,imp,exp,file);
  advanced.append(summary,el('p','sc-help','可设置各艇的初始坐标、采样点、时间窗与分层洋流。'),raw,fileActions);
  const help=el('p','sc-note','新增载具会分配到可航位置。应用后，可在「初始布设」中逐艇点选位置或输入坐标。');
  const err=el('p','studio-error');err.setAttribute('role','status');
  const footer=el('footer'),cancel=button('取消'),ok=button('应用场景','main-action');cancel.onclick=()=>dialog.close();footer.append(cancel,ok);
  body.append(line,rows,add,help,el('hr','sc-divider'),missionLine,controls,advanced,err);
  dialog.append(header,body,footer);
  let base,records=[],rosterChanged=false,rawDirty=false,missionTouched=false,templateKind='';
  const message=e=>{err.textContent=e?.message||String(e);};
  function draw(){
    rows.replaceChildren();count.textContent=records.length+' / 16';
    for(const rec of records){
      const tr=el('div','sc-vessel'),id=el('input'),type=select(types,rec.type,'载具类型'),variant=select(Object.fromEntries(variantsForType(rec.type).map(id=>[id,variants[id]])),rec.variant||'standard','载具规格');
      id.setAttribute('aria-label','载具编号');id.maxLength=32;id.value=rec.id;
      const rm=button('×','remove-row');rm.setAttribute('aria-label','移除 '+rec.id);rm.disabled=records.length===1;
      id.oninput=()=>{rec.id=id.value.trim();rosterChanged=true;};
      type.onchange=()=>{rec.type=type.value;delete rec.z;delete rec.name;if(!variantsForType(rec.type).includes(rec.variant))rec.variant='standard';rosterChanged=true;draw();};
      variant.onchange=()=>{
        rec.variant=variant.value;
        if(rec.variant==='ultra'){delete rec.x;delete rec.y;delete rec.heading;delete rec.name;}
        rosterChanged=true;
      };
      rm.onclick=()=>{records=records.filter(item=>item!==rec);rosterChanged=true;draw();};
      tr.append(id,type,variant,rm);rows.append(tr);
    }
    for(const b of add.children)b.disabled=records.length>=16;
  }
  for(const [type,name] of Object.entries(types)){
    const b=button('＋ '+name);b.onclick=()=>{
      let i=1,id;do{id=type.toUpperCase()+'-'+String(i++).padStart(2,'0');}while(records.some(v=>v.id===id));
      records.push({id,type,variant:'standard'});rosterChanged=true;draw();};add.append(b);
  }
  function collect(){
    const cfg=structuredClone(base);
    if(rosterChanged){
      cfg.fleet=records.map(v=>({...v}));cfg.layout=[];
    }
    if(kind.value){
      if(Object.values(numbers).some(n=>!n.checkValidity()))throw Error('请输入有效的站点半径、停留时间和时限。');
      const previous=cfg.mission?.kind===kind.value?cfg.mission:{};
      if(missionTouched||kind.value!==templateKind||cfg.mission){
        const values=Object.fromEntries(Object.entries(numbers).map(([k,n])=>[k,n.valueAsNumber]));
        cfg.mission={...previous,kind:kind.value,...values};
      }
    }else if(missionTouched)cfg.mission=null;
    return cfg;
  }
  controls.addEventListener('input',()=>{missionTouched=true;});
  kind.addEventListener('change',()=>{missionTouched=true;});
  function rawSync(){raw.value=JSON.stringify(collect(),null,2);rawDirty=false;}
  raw.oninput=()=>{rawDirty=true;};
  advanced.ontoggle=()=>{if(advanced.open&&!rawDirty){try{rawSync();}catch(e){message(e);}}};
  sync.onclick=()=>{try{rawSync();err.textContent='';}catch(e){message(e);}};
  function loadRaw(){const value=JSON.parse(raw.value);if(!value||Array.isArray(value)||typeof value!=='object'||!value.map||!value.scenario)throw Error('完整配置需要包含 map 和 scenario。');return {fleet:null,mission:null,layout:[],...value};}
  function accept(cfg){new MarineSim(cfg);apply(cfg);dialog.close();notify('场景配置已应用');}
  use.onclick=()=>{try{accept(loadRaw());}catch(e){message(e);}};
  ok.onclick=()=>{try{accept(rawDirty?loadRaw():collect());}catch(e){message(e);}};
  exp.onclick=()=>{try{const cfg=rawDirty?loadRaw():collect();new MarineSim(cfg);const url=URL.createObjectURL(new Blob([JSON.stringify(cfg,null,2)],{type:'application/json'}));
    const a=el('a');a.href=url;a.download='littoral-scene.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}catch(e){message(e);}};
  imp.onclick=()=>file.click();file.onchange=async()=>{
    const f=file.files?.[0];file.value='';if(!f)return;
    try{if(f.size>160000)throw Error('配置文件限 160 KB。');const text=await f.text();if(!dialog.open)return;raw.value=text;rawDirty=true;new MarineSim(loadRaw());err.textContent='配置已读入，点击「应用 JSON」载入。';}catch(e){message(e);}
  };
  return {open(){
    base=structuredClone(getConfig());const init=new MarineSim(base).state;
    records=init.vessels.map(v=>({id:v.id,name:v.name,type:v.type,variant:v.variant||'standard',x:v.x,y:v.y,z:v.z??0,heading:v.heading}));
    templateKind=base.mission?.kind||init.mission?.kind||'';kind.value=templateKind;controls.hidden=!kind.value;
    const def=base.mission||{},first=init.mission?.points?.[0]||{};
    numbers.radius.value=def.radius??first.radius??12;numbers.dwell.value=def.dwell??first.dwell??3;numbers.timeout.value=def.timeout??init.mission?.timeout??240;
    rosterChanged=false;rawDirty=false;missionTouched=false;advanced.open=false;err.textContent='';draw();rawSync();dialog.showModal();kind.dispatchEvent(new Event('input',{bubbles:false}));
  }};
}
