import {MAPS} from './engine.mjs';
import {prepareBoardMaterial,makeBathymetry,makeTopTexture,makeFaceTexture,makeFloorTexture} from './board-material.js';

let mapId,bath;
const decoded=prepareBoardMaterial();
self.onmessage=async({data})=>{
  const {id,map,base,options:{sky,clarity,hydro}}=data;
  try{
    await decoded;
    const definition=MAPS[map];
    const span=Number.isFinite(data.span)&&data.span>0?data.span:Math.max(definition.width,definition.height);
    if(map!==mapId||span!==bath.span){
      bath=makeBathymetry(definition,span);mapId=map;
    }
    if(Number.isFinite(base))bath.base=base;
    const [image,floorTexture,...faces]=await Promise.all([
      makeTopTexture(bath,sky,clarity,hydro),makeFloorTexture(bath,sky,1,clarity,hydro),
      ...[0,1,2,3].map(edge=>makeFaceTexture(bath,edge,sky,clarity,1,hydro))
    ].map(canvas=>createImageBitmap(canvas)));
    self.postMessage({id,textures:{image,faces,floorTexture}},[image,...faces,floorTexture]);
  }catch(error){self.postMessage({id,error:error?.message||'Optical texture bake failed'});}
};
