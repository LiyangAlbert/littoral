const names={clear:'晴朗',overcast:'阴天',breeze:'海风',squall:'阵风'};
const settings=[
  ['windSpeed','风速','m/s',0,20,.1],['windDir','风向','°',0,359,1],
  ['waveDir','浪向','°',0,359,1],['wavePeriod','主波周期','s',2,20,.1],
  ['currentVariation','流场空间变化','%',0,1,.01]
];
function create(tag,style,text){const e=document.createElement(tag);if(style)e.className=style;if(text!==undefined)e.textContent=text;return e;}
function numberInput(value,label,min,max,step){const e=create('input');e.type='number';e.setAttribute('aria-label',label);e.value=value;e.min=min;e.max=max;e.step=step;e.required=true;return e;}
export function initEnvironmentControls({getState,setEnvironment,setWeather,notify}) {
  const picks=document.getElementById('weather-picks'),waves=document.getElementById('wave-wind'),profile=document.getElementById('water-profile');
  for(const [id,name] of Object.entries(names)){
    const b=create('button','',name);b.type='button';b.dataset.weather=id;b.onclick=()=>setWeather(id);picks.append(b);
  }
  const sliders=settings.map(([key,label,unit,min,max,step])=>{
    const field=create('div','slider-field'),caption=create('label','',label),out=create('output'),input=create('input');
    input.type='range';input.id='weather-'+key;caption.htmlFor=input.id;out.htmlFor=input.id;
    Object.assign(input,{min,max,step});input.oninput=()=>setEnvironment({[key]:input.valueAsNumber});
    field.append(caption,out,input);waves.append(field);return {input,out,key,unit};
  });
  const table=create('div','profile-rows'),legend=create('div','profile-row profile-legend');
  for(const t of ['深度 / m','流速 / m·s⁻¹','流向 / °',''])legend.append(create('span','',t));
  const actions=create('div','studio-actions'),add=create('button','quiet','添加水层'),apply=create('button','quiet','应用剖面');
  const msg=create('p','profile-caption','表层取上方流速与流向。水层之间按东、北分量插值。');
  const feedback=create('p','studio-error');feedback.setAttribute('role','status');
  actions.append(add,apply);profile.append(msg,legend,table,actions,feedback);
  function row(data){
    const r=create('div','profile-row');
    const depth=numberInput(data.depth,'水层深度',.01,12000,.01),speed=numberInput(data.speed,'水层流速',0,3,.01),direction=numberInput(data.direction,'水层流向',0,360,1);
    const remove=create('button','remove-row','×');remove.type='button';remove.setAttribute('aria-label','移除此水层');remove.onclick=()=>r.remove();r.append(depth,speed,direction,remove);table.append(r);
  }
  add.onclick=()=>{if(table.children.length>=16){feedback.textContent='最多可编辑 16 个水层。';return;}
    const last=table.lastElementChild?.querySelector('input')?.valueAsNumber||0;
    row({depth:last+10,speed:Number((getState().env.currentSpeed*.65).toFixed(2)),direction:getState().env.currentDir});};
  apply.onclick=()=>{try{
    const values=Array.from(table.children,tr=>{const [d,s,h]=tr.querySelectorAll('input');if(![d,s,h].every(el=>el.checkValidity()))throw Error('请核对各水层的深度、速度和方向。');return {depth:d.valueAsNumber,speed:s.valueAsNumber,direction:h.valueAsNumber};}).sort((a,b)=>a.depth-b.depth);
    if(values.some((v,i)=>i&&v.depth===values[i-1].depth))throw Error('每一层需要使用不同的深度。');
    setEnvironment({currentProfile:values});feedback.textContent='';notify('水下洋流剖面已应用');
  }catch(e){feedback.textContent=e.message;}};
  let lastProfile;
  return {sync(force=false){
    const s=getState(),env=s.env;
    for(const {input,out,key,unit} of sliders){const v=env[key];if(!Number.isFinite(v))continue;input.value=v;input.style.setProperty('--fill',100*(v-input.min)/(input.max-input.min)+'%');out.textContent=(unit==='%'?Math.round(v*100):unit==='°'?Math.round(v):v.toFixed(1))+(unit==='°'||unit==='%'?'':' ')+unit;}
    for(const b of picks.children)b.setAttribute('aria-pressed',String(b.dataset.weather===s.weather));
    const values=env.currentProfile||[],signature=JSON.stringify(values);
    if(force||signature!==lastProfile){lastProfile=signature;table.replaceChildren();values.forEach(row);feedback.textContent='';}
  }};
}
