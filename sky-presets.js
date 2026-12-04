// Directions point from the surface toward the light in east/up/−north axes. Radiance is linear.
function lighting(id,direction,values){
  const length=Math.hypot(...direction);
  return Object.freeze({id,sunDirection:direction.map(v=>v/length),...values});
}
export const SKY_PRESETS=Object.freeze({
  clear:lighting('clear',[.46,.44,-.77],{
    lightColor:'#fff0cf',intensity:2.05,ambient:1.2,fogColor:'#c2dfec',seaColor:'#18718a',shallowColor:'#55b3ac',
    chartDeep:'#24677e',chartShallow:'#76bcba',haze:[.61,.84,1.06],horizon:[.67,.86,.98],
    sun:[1.09,.90,.63],body:[.99,1,1],medium:[.008,.095,.147],shaft:[125,209,222],direct:1,ibl:.54
  }),
  cloud:lighting('cloud',[.46,.44,-.77],{
    lightColor:'#fff4dc',intensity:1.60,ambient:1.47,fogColor:'#c5d4da',seaColor:'#327c89',shallowColor:'#68a7a1',
    chartDeep:'#396f7b',chartShallow:'#87b4ad',haze:[.64,.77,.88],horizon:[.64,.78,.87],
    sun:[1.02,.87,.70],body:[1.05,.91,.88],medium:[.011,.086,.124],shaft:[142,207,209],direct:.71,ibl:.55
  }),
  sunset:lighting('sunset',[.55,.12,-.83],{
    lightColor:'#ffb777',intensity:1.66,ambient:.90,fogColor:'#d9a398',seaColor:'#526f83',shallowColor:'#799b91',
    chartDeep:'#505d75',chartShallow:'#a6a69b',haze:[1.12,.44,.33],horizon:[.97,.43,.35],
    sun:[2.04,.73,.22],body:[1.28,.61,.69],medium:[.018,.052,.085],shaft:[247,172,123],direct:1.06,ibl:.45
  }),
  overcast:lighting('overcast',[-.35,.65,-.68],{
    lightColor:'#deebf4',intensity:.49,ambient:1.30,fogColor:'#a6b4bf',seaColor:'#466770',shallowColor:'#7d9e99',
    chartDeep:'#465e6a',chartShallow:'#90a9a5',haze:[.46,.53,.62],horizon:[.44,.53,.60],
    sun:[.67,.76,.90],body:[.92,.68,.70],medium:[.012,.054,.076],shaft:[125,163,175],direct:.095,ibl:.43
  })
});
export function getSkyPreset(id){return Object.hasOwn(SKY_PRESETS,id)?SKY_PRESETS[id]:SKY_PRESETS.clear;}
