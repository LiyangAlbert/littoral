// The numerical chart ends at its survey rectangle. Beyond a coast, extend the
// underwater terrain smoothly through a short continental shelf into open sea.
import {waterDepth} from './engine.mjs';

export function seabedDepth(map,east,north){
  if(!map.islands.length)return waterDepth(map,east,north);
  const outside=Math.max(0,Math.abs(east)-map.width/2,Math.abs(north)-map.height/2);
  const offshore=Math.max(48,map.depth*1.55);
  if(outside>=110)return offshore;
  const depth=waterDepth(map,east,north);
  if(!outside)return depth;
  const t=outside/110,blend=t*t*(3-2*t);
  return depth+(offshore-depth)*blend;
}
