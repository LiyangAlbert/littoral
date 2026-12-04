const names = {usv:'水面无人艇',auv:'水下无人器',uav:'空中无人机',cargo:'货船'};
const paths = {
  usv:'M3 12.5 6 10V7.5h7l2 2.5h3.5l-2.5 4.5H5Z M7 16.7h7.8',
  cargo:'m2.5 11.5 16.8-.5-2.4 4.2H5.6z M5.1 10.7V6.2h3.1v4 M10.2 10.5V8.2h3v2.4 M14.5 10.4V7.6h3v2.9',
  auv:'M2 10.8c4.9-3.2 10.5-3.1 14-.4l2.6-2.6v6l-2.6-2.3c-4.2 2.9-8.9 2.9-14-.7Z M9.5 8.4 11 6.1h2L12.7 8',
  uav:'m7.1 7.7 6.2 5.6m0-5.6-6.2 5.6 M8.4 10.5l2-1.7 2 1.7-2 1.7z M6.1 7.5c2.7 0 3.1-2.8 0-2.8s-3.1 2.8 0 2.8Z M14.8 7.5c2.7 0 3.1-2.8 0-2.8s-3.1 2.8 0 2.8Z M6.1 16.3c2.7 0 3.1-2.9 0-2.9s-3.1 2.9 0 2.9Z M14.8 16.3c2.7 0 3.1-2.9 0-2.9s-3.1 2.9 0 2.9Z',
  close:'m6.1 6.1 8.6 8.6m0-8.6-8.6 8.6',
  reset:'M4.6 10a6 6 0 1 1 .6 3.2 M3.8 6.2v4.5h4.5',
  import:'M10.5 3.7v9m-3.1-3.2 3.1 3.2 3.1-3.2 M4.1 13.7v3.6h12.8v-3.6',
  export:'M10.5 13.1V4.2m-3.1 3.2 3.1-3.2 3.1 3.2 M4.1 13.7v3.6h12.8v-3.6',
  pointer:'m5.3 3.6 10.2 7.6-4.6.9-2.5 4.5z',
  play:'m7.1 4.8 9.2 5.7-9.2 5.7z'
};
function make(tag,css,text) {
  const el = document.createElement(tag);
  if (css) el.className=css;
  if (text!==undefined) el.textContent=text;
  return el;
}
function glyph(name) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 21 21');svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',paths[name] || paths.usv);svg.append(path);
  return svg;
}
function iconButton(name,label) {
  const el=make('button','pe-icon');
  el.type='button';el.title=label;el.setAttribute('aria-label',label);el.append(glyph(name));return el;
}
const cleanNumber=n=>Math.round(n*1000)/1000;

export function initLayoutEditor(mount,actions) {
  const {getState,getLayout,select,onChange,onStart,onDefault,onActive,notify}=actions;
  let active=false,chosen='',dirty=false,rosterKey='',revision=0;
  const fields={};
  mount.classList.add('pe-panel');mount.hidden=true;
  const header=make('div','pe-head');
  const heading=make('h2','','初始布设'), closeBtn=iconButton('close','收起布设');
  header.append(heading,closeBtn);
  const subtitle=make('p','pe-hint');subtitle.append(glyph('pointer'),document.createTextNode('点按水面放置所选载具，拖动旋转视角。'));
  const roster=make('div','pe-roster');roster.setAttribute('role','group');roster.setAttribute('aria-label','选择布设载具');
  const form=make('form','pe-position');form.noValidate=true;
  const row=make('div','pe-position-head');
  const caption=make('strong','','初始位置'), type=make('small','pe-type');
  row.append(caption,type);
  const coords=make('div','pe-coords');
  for(const [key,label,unit] of [['x','东向 E','m'],['y','北向 N','m'],['heading','航向','°'],['z','高度','m']]){
    const wrap=make('label','pe-field'), title=make('span','',label), control=make('span','pe-numeric');
    const input=make('input');input.type='number';input.step='any';input.required=true;input.inputMode='decimal';
    input.setAttribute('aria-label','初始'+label);
    const suffix=make('small','',unit);control.append(input,suffix);wrap.append(title,control);coords.append(wrap);
    fields[key]={wrap,title,input};input.addEventListener('input',()=>{dirty=true;apply.hidden=false;error.textContent='';});
  }
  const apply=make('button','pe-apply','应用坐标');apply.type='submit';apply.hidden=true;
  const error=make('p','pe-error');error.setAttribute('role','status');error.setAttribute('aria-live','polite');
  form.append(row,coords,apply,error);
  const footer=make('div','pe-foot'),files=make('div','pe-files');
  const reset=iconButton('reset','恢复默认布设'), load=iconButton('import','导入布设 JSON'), save=iconButton('export','导出布设 JSON');
  const fileInput=make('input');fileInput.type='file';fileInput.accept='application/json,.json';fileInput.hidden=true;
  files.append(reset,load,save,fileInput);
  const start=make('button','pe-start');start.type='button';start.append(glyph('play'),document.createTextNode('开始运行'));
  const studio=make('button','studio-open','编排载具与任务');studio.type='button';studio.onclick=()=>actions.onStudio?.();
  footer.append(files,start);mount.replaceChildren(header,subtitle,roster,form,studio,footer);

  function state(){return getState();}
  function current(){return state().vessels.find(v=>v.id===chosen);}
  function sayError(reason){error.textContent=reason?.message || String(reason);return false;}
  function liveLayout() {
    return state().vessels.map(v=>({
      id:v.id,x:v.x,y:v.y,z:v.z??0,heading:v.heading
    }));
  }
  function syncFields() {
    const v=current();if(!v)return;
    for(const key of ['x','y','heading','z']){
      const number=v[key] ?? 0;
      fields[key].input.value=String(cleanNumber(key==='z' && v.type==='auv'?-number:number));
    }
    const vertical=v.type==='uav'||v.type==='auv';
    fields.z.wrap.hidden=!vertical;fields.z.input.disabled=!vertical;
    fields.z.title.textContent=v.type==='auv'?'潜深':'高度';
    fields.z.input.setAttribute('aria-label',v.type==='auv'?'初始潜深':'初始高度');
    fields.z.input.min=v.type==='auv'?'.6':'1.5';
    if(v.type==='uav')fields.z.input.max='120';else fields.z.input.removeAttribute('max');
    type.textContent=(names[v.type] || '载具')+' · '+v.id;
    dirty=false;apply.hidden=true;error.textContent='';
  }
  function refresh(id) {
    if(!active)return;
    const vessels=state().vessels;if(!vessels.length)return;
    chosen=vessels.some(v=>v.id===(id??chosen))?(id??chosen):vessels[0].id;
    const key=vessels.map(v=>v.id+'/'+v.type+'/'+v.name).join('|');
    if(rosterKey!==key){
      rosterKey=key;
      roster.replaceChildren();
      for(const v of vessels){
        const b=make('button','pe-unit');b.type='button';b.dataset.unit=v.id;b.setAttribute('aria-label',(v.name||names[v.type])+' '+v.id);
        const icon=make('span','pe-unit-icon pe-'+v.type);icon.append(glyph(v.type));
        const copy=make('span','pe-unit-copy');copy.append(make('span','pe-unit-name',v.name||names[v.type]),make('small','',v.id));
        b.append(icon,copy);b.onclick=()=>choose(v.id);roster.append(b);
      }
    }
    for(const b of roster.children)b.setAttribute('aria-pressed',String(b.dataset.unit===chosen));
    syncFields();
  }
  function send(layout) {
    try{
      const result=onChange(layout);
      if(result===false)throw new Error('布设未能应用，请检查坐标与载具间距。');
      refresh(chosen);
      return true;
    }catch(e){return sayError(e);}
  }
  function commit(point=null) {
    if(!current() || (!dirty && !point))return true;
    const v=current(),entry={id:v.id};
    for(const key of ['x','y','heading','z']){
      if((key==='x'||key==='y') && point){entry[key]=cleanNumber(point[key]);continue;}
      if(key==='z' && fields.z.input.disabled){entry.z=0;continue;}
      const input=fields[key].input;
      const value=input.valueAsNumber;
      if(!Number.isFinite(value) || !input.validity.valid) {
        input.setAttribute('aria-invalid','true');input.focus({preventScroll:true});
        return sayError('请检查'+fields[key].title.textContent+'的取值。');
      }
      input.removeAttribute('aria-invalid');
      entry[key]=key==='z' && v.type==='auv'?-value:key==='heading'?((value%360)+360)%360:value;
    }
    const layout=(getLayout?.()||[]).filter(p=>p.id!==chosen).map(p=>({...p}));
    layout.push(entry);
    return send(layout);
  }
  function choose(id) {
    if(!active || !state().vessels.some(v=>v.id===id))return false;
    if(id!==chosen){
      if(dirty && !commit())return false;
      chosen=id;refresh(id);select?.(id);
    }
    return true;
  }
  function close(){
    if(!active)return;
    active=false;revision++;dirty=false;mount.hidden=true;mount.classList.remove('pe-active');onActive?.(false);
  }
  function open(id){
    if(active){if(id)choose(id);return;}
    active=true;revision++;onActive?.(true);mount.hidden=false;mount.classList.add('pe-active');refresh(id);select?.(chosen);
  }
  function place(x,y) {
    if(!active || !Number.isFinite(x) || !Number.isFinite(y))return false;
    return commit({x,y});
  }
  form.addEventListener('submit',e=>{e.preventDefault();commit();});
  closeBtn.onclick=close;
  function finish() {
    if(!active)return true;
    if(!commit())return false;
    close();return true;
  }
  start.onclick=()=>{if(finish())onStart?.();};
  reset.onclick=()=>{
    try{onDefault();refresh();notify?.('已恢复默认布设');}catch(e){sayError(e);}
  };
  save.onclick=()=>{
    if(!commit())return;
    const {map,scenario}=state();
    const data={map,scenario,layout:liveLayout()};
    const href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const link=make('a');link.href=href;link.download='pelagic-'+map+'-'+scenario+'-layout.json';
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),1500);
  };
  load.onclick=()=>fileInput.click();
  fileInput.onchange=async()=>{
    const file=fileInput.files?.[0], before=revision, map=state().map, scenario=state().scenario;
    fileInput.value='';
    if(!file)return;
    try{
      if(file.size>65536)throw new Error('布设文件需小于 64 KB。');
      let data;
      try{data=JSON.parse(await file.text());}catch{throw new Error('文件不是有效的布设 JSON。');}
      if(!active || revision!==before || state().map!==map || state().scenario!==scenario)return;
      if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(data.layout))throw new Error('布设文件需要包含 layout 数组。');
      if(('map' in data && data.map!==map)||('scenario' in data && data.scenario!==scenario))throw new Error('文件对应其他海域或任务，请切换场景后再导入。');
      if(send(data.layout))notify?.('布设已导入');
    }catch(e){sayError(e);}
  };
  return {open,close,finish,refresh,place,choose,get active(){return active;},get selected(){return chosen;}};
}
