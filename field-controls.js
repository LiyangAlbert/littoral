import {fieldPalettes} from './scientific-layers.js';

export function createFieldControls(onChange,openDiagram){
  const card=document.getElementById('field-card'), depth=document.getElementById('field-depth');
  const range=document.getElementById('field-range'), caption=document.getElementById('field-caption');
  const ticks=document.getElementById('field-ticks'), bedSlider=document.getElementById('field-depth-row');
  const output=document.getElementById('field-depth-output'), shade=document.getElementById('field-shade');
  const empty=document.getElementById('field-empty'), choices=[...card.querySelectorAll('[data-science]')];
  const settings={kind:'none',depth:0},readout=document.getElementById('field-probe');
  let probeStamp='';
  function updateChoice(kind){
    settings.kind=kind;
    choices.forEach(b=>b.setAttribute('aria-pressed',String(kind===b.dataset.science)));
    readout.hidden=true;probeStamp='';
    range.hidden=kind==='none';bedSlider.hidden=kind!=='current';
    if(kind!=='none'){
      shade.style.background='linear-gradient(to right,'+fieldPalettes[kind].map(c=>'rgb('+c.join(',')+')').join(',')+')';
      caption.textContent=kind==='depth'?'海床水深':'洋流速度';
      document.getElementById('field-unit').textContent=kind==='depth'?'m':'m/s';
    }
  }
  for(const b of choices)b.addEventListener('click',()=>{updateChoice(b.dataset.science);onChange();});
  depth.addEventListener('input',()=>{
    settings.depth=Number(depth.value);output.textContent=settings.depth+' m';onChange();
  });
  document.getElementById('open-field').addEventListener('click',()=>{
    if(settings.kind==='none')updateChoice('depth');
    openDiagram();card.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  });
  updateChoice('none');
  return {
    settings,
    select(kind='depth',level=0){
      if(!['none','depth','current'].includes(kind))throw new RangeError('Unknown scientific layer');
      if(!Number.isFinite(level)||level<0)throw new RangeError('Slice depth must be a finite nonnegative number');
      const requested=kind==='current'?Math.round(level):0;
      settings.depth=requested;depth.value=String(requested);output.textContent=requested+' m';
      updateChoice(kind);openDiagram();
      const actual=Math.min(requested,Number(depth.max));
      if(settings.depth!==actual){settings.depth=actual;onChange();}
      depth.value=String(actual);output.textContent=actual+' m';
      return {...settings};
    },
    probe(result){
      if(!result||result.kind!==settings.kind||!Number.isFinite(result.value)){readout.hidden=true;probeStamp='';return;}
      const position='E '+Math.round(result.x)+'  N '+Math.round(result.y)+' m';
      const value=result.kind==='depth'?result.value.toFixed(1)+' m':result.value.toFixed(2)+' m/s';
      const key=position+value;
      if(key===probeStamp)return;
      readout.children[0].textContent=position;readout.children[1].textContent=value;readout.hidden=false;probeStamp=key;
    },
    show(visible){card.hidden=!visible;},
    legend(field){
      if(!field||field.kind!==settings.kind)return;
      const maxDepth=Math.floor(field.maxDepth);
      depth.max=String(maxDepth);
      if(settings.depth>maxDepth){settings.depth=maxDepth;depth.value=String(maxDepth);output.textContent=maxDepth+' m';}
      empty.hidden=!field.empty;
      ticks.hidden=shade.hidden=field.empty;
      if(!field.empty){
        const format=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:field.kind==='depth'?1:3});
        const values=[field.low,(field.low+field.high)*.5,field.high];
        for(let i=0;i<3;i++)ticks.children[i].textContent=format.format(values[i]);
      }
    }
  };
}
