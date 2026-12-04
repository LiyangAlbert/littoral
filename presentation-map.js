import {MAPS} from './engine.mjs';

// The ocean is unbounded. This tile covers the liner and the three survey
// launches throughout their recorded passage without changing its survey depths.
const wideOcean=Object.freeze({...MAPS.ocean,width:920,height:920});

export function presentationMap(state){
  const map=MAPS[state?.map]||MAPS.harbor;
  return map===MAPS.ocean&&state?.film?.id==='passage-film'?wideOcean:map;
}
