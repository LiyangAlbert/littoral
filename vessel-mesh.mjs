import {buildContainerCarrier,carrierPaint} from './container-carrier.mjs';
import {buildSurveyDeck,buildMicroSampler,buildResearchDeck} from './civilian-craft.mjs';

/* Metre-based civilian vessel meshes. Bow +X, port +Y, elevation +Z. */
export function buildVessel(variant = 'amber', fine = true) {
  const faces = [];
  let part = 'hull';
  const materials = {
    bottom:'#6e382d', keel:'#26353a', boot:'#25343a', hull:'#dde3db',
    cream:'#f3f0d9', wall:'#dce6e4', metal:'#9eafae', bright:'#ebefdd',
    roof:'#e8e4d1', accent: ({amber:'#ee9a24',teal:'#1eaeab',blue:'#488abe'})[variant] || '#ee9a24',
    accentDark:({amber:'#bd6725',teal:'#277975',blue:'#365d85'})[variant] || '#bd6725',
    deck:'#657273', tread:'#404f51', rubber:'#233333', seal:'#243c40', glass:'#315761',
    sheen:'#54818a', mast:'#9eaaa3', dark:'#46565b', lamp:'#faf6db', red:'#cd5144',
    green:'#449b75', cargoRed:'#ab664c', cargoBlue:'#50748a', cargoGreen:'#778d7e',
    cargoSand:'#b6a58a', orange:'#f19235', navy:'#304b5a', hold:'#8b9897',
  };
  function face(points, m) {faces.push({p:points, m, part});}
  function strip(a,b,m) { for(let i=0;i<a.length;i++) { const j=(i+1)%a.length; face([a[i],a[j],b[j],b[i]],m); } }
  function block(x,y,z,dx,dy,dz,m, bevel=0) {
    if(!bevel) {const a=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>[x+u*dx/2,y+v*dy/2,z-dz/2]);const b=a.map(([u,v,w])=>[u,v,w+dz]);strip(a,b,m);face(b,m);face(a.slice().reverse(),m);return;}
    const bx=Math.min(dx*.2,bevel),by=Math.min(dy*.2,bevel);
    const a=[[-dx/2+bx,-dy/2],[dx/2-bx,-dy/2],[dx/2,-dy/2+by],[dx/2,dy/2-by],[dx/2-bx,dy/2],[-dx/2+bx,dy/2],[-dx/2,dy/2-by],[-dx/2,-dy/2+by]].map(([u,v])=>[x+u,y+v,z-dz/2]);
    const b=a.map(([u,v,w])=>[u,v,w+dz]);strip(a,b,m);face(b,m);face(a.slice().reverse(),m);
  }
  function tube(a,b,r,m,sides=6,r2=r) {
    let d=b.map((e,i)=>e-a[i]);let n=Math.hypot(...d);if(n<1e-8)return;d=d.map(e=>e/n);
    const cross=(u,v)=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    let u=cross(d,Math.abs(d[2])<.8?[0,0,1]:[0,1,0]);n=Math.hypot(...u);u=u.map(e=>e/n);const v=cross(d,u);
    const ring=(p,radius)=>Array.from({length:sides},(_,i)=>p.map((q,j)=>q+radius*(u[j]*Math.cos(i*Math.PI*2/sides)+v[j]*Math.sin(i*Math.PI*2/sides))));
    const lo=ring(a,r),hi=ring(b,r2);strip(lo,hi,m);face(hi,m);face(lo.slice().reverse(),m);
  }
  function vertical(x,y,z,h,r,m,s=8,r2=r){tube([x,y,z],[x,y,z+h],r,m,s,r2);}
  function rail(points,r=.032,m='metal'){ for(let i=1;i<points.length;i++)tube(points[i-1],points[i],r,m,5); }
  // Transverse hull sections are interpolated from keel through chine to gunwale.
  function hull(sections, levels, mats, top) {
    const rings=levels.map(([z,w])=>[
      ...sections.map(([x,y,s])=>[x,y*w,z+s]), ...sections.slice().reverse().map(([x,y,s])=>[x,-y*w,z+s])
    ]);
    for(let j=0;j<rings.length-1;j++)strip(rings[j+1],rings[j],mats[j]);
    face(rings.at(-1).slice().reverse(),top);
    face(rings[0],'keel');
    part = 'fittings';
  }
  if(variant==='freighter'){
    // Normalized 12 m mesh, uniformly scaled to the cargo hull length by the viewer.
    hull([[-6,.64,0],[-5.75,.90,0],[-4.8,1.05,0],[-2,1.08,0],[2.85,1.08,0],[4.7,.85,.03],[5.6,.45,.1],[6,.025,.17]],[[-.44,.55],[-.23,.88],[.10,.99],[.47,1],[.55,1],[.60,.98]],['bottom','bottom','navy','orange','metal'],'deck');
    for (const side of [-1,1]){
      rail([[-5.8,side*.80,.84],[-4.9,side*1.05,.84], [2.85,side*1.08,.84],[4.7,side*.85,.88],[5.65,side*.40,.98],[5.93,side*.05,1.00]],.016);
      for(let x=-5.5;x<5.2;x+=.56){const w=x< -5?.89:x>4?.80:1.055;vertical(x,side*w,.56,.27,.012,'metal',4);}
    }
    for(let i=0;i<5;i++)for(let row=0;row<2;row++) {
      const x=-2.65+i*1.43,y=(row-.5)*.78,ht= .60;
      const colors = ['cargoRed','cargoSand','cargoBlue','cargoGreen','cargoRed','cargoBlue','cargoSand'];
      for(let k=0;k<(i===4&&row===1?1:2);k++){
        const z=.64+(k+.5)*ht, m=colors[(i*3+row*2+k)%7];
        block(x,y,z,1.33,.72,ht-.025,m,.018);
        if(fine)for (let a=-.57;a<.64;a+=.12)for(const s of [-1,1])block(x+a,y+s*.364,z,.018,.02,ht-.06,m);
      }
    }
    block(-4.68,0,1.02,1.05,1.43,.86,'wall',.07);
    block(-4.73,.02,1.72,.93,1.48,.69,'cream',.065);
    block(-4.64,0,2.13,1.07,1.7,.31,'wall',.06);
    for(const s of [-1,1]){
      for(let i=0;i<3;i++)block(-5.02+i*.31,s*.851,2.14,.248,.018,.19,'glass');
      for(let i=0;i<5;i++)block(-5.08+i*.20,s*.745,1.71,.107,.024,.15,'seal');
    }
    for(let j=-2;j<=2;j++)block(-4.09,j*.28,2.14,.018,.232,.19,'glass');
    block(-4.65,0,2.33,1.17,1.76,.10,'accentDark',.06);
    vertical(-4.64,0,2.38,.68,.029,'mast');rail([[-4.64,-.48,2.76],[-4.64,.48,2.76]],.021);
    block(-5.55,.12,1.44,.43,.49,1,'orange',.05);block(-5.55,.12,1.98,.47,.52,.10,'rubber',.05);
    vertical(4.98,0,.80,.99,.03,'mast');
    block(4.77,0,.81,.46,.44,.30,'dark');
  } else {
    const batch={
      add:(points,material)=>face(points,material),
      box:([x,y,z],[length,beam,height],material)=>block(x,y,z,length,beam,height,material),
      cylinder:(a,b,r1,r2,material,count)=>tube(a,b,r1,material,count,r2)
    };
    Object.assign(materials,{joint:'#aebbb7',weatherDeck:'#859692',oceanTools:'#688d88',ochre:'#ce9b5a',bronze:'#9e8352',rope:'#bbaf87'});
    if(variant==='ultra'){Object.assign(materials,carrierPaint);buildContainerCarrier(batch);}
    else if(variant==='heavy'){
      hull([[-6,.64,0],[-5.75,.9,0],[-4.8,1.05,0],[-2,1.08,0],[2.85,1.08,0],[4.7,.85,.03],[5.6,.45,.1],[6,.025,.17]],
        [[-.44,.55],[-.23,.88],[.10,.99],[.47,1],[.55,1],[.60,.98]],['bottom','bottom','navy','wall','metal'],'deck');
      buildResearchDeck(batch);
    }else{
      Object.assign(materials,{hull:'#f1f2ed',wall:'#ecefea',roof:'#f1f3ef',cream:'#e5eae6',deck:'#e1e8e3',
        keel:'#99aaaa',bottom:'#a9b5b5',boot:'#b2bebd',accent:'#d3dbd7',rubber:'#c4ccc8',antiSlip:'#d5ddd7',hullBlue:'#e9ede9'});
      if(variant==='micro')buildMicroSampler(batch);
      else{
        hull([[-6,1.34,.02],[-5.75,1.54,.005],[-4.2,1.68,0],[-1,1.72,0],[1.4,1.66,.02],[3.05,1.48,.09],[4.55,1.07,.22],[5.5,.48,.36],[6,.035,.48]],
          [[-.79,.30],[-.57,.62],[-.24,.89],[-.07,.95],[.29,1],[.59,1.018],[.69,1.02],[.84,1],[.98,.96]],
          ['keel','bottom','boot','hull','hull','cream','rubber','wall'],'deck');
        buildSurveyDeck(batch);
      }
    }
  }
  return {faces,materials};
}
