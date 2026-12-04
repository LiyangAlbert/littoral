// The two long-wave components use the same ENU heading, period, amplitudes and phase as hull motion.
const tau=2*Math.PI,gravity=9.81,rad=tau/360;
export const defaultWavePeriod=tau/Math.sqrt(gravity*.24);
export function createSurfaceWaves(){
 let angle,period,seed;
 const value={e:0,n:1,e2:0,n2:1,k:.24,k2:.42,omega:0,omega2:0,phase:0};
 function set(env,seedValue){
  const heading=env.waveDir??env.windDir??115,seconds=Math.max(2,Math.min(20,env.wavePeriod||defaultWavePeriod));
  if(angle!==heading){angle=heading;value.e=Math.sin(angle*rad);value.n=Math.cos(angle*rad);value.e2=Math.sin(angle*rad+.64);value.n2=Math.cos(angle*rad+.64);}
  if(period!==seconds){period=seconds;value.omega=tau/period;value.k=value.omega*value.omega/gravity;value.k2=1.75*value.k;value.omega2=Math.sqrt(gravity*value.k2);}
  if(seed!==seedValue){seed=seedValue;value.phase=((Math.imul(seed|0,1664525)+1013904223)>>>0)/4294967296*tau;}
 }
 function height(east,north,t,amplitude){
  const w=value;
  return amplitude*(.34*Math.sin(w.k*(east*w.e+north*w.n)-w.omega*t+w.phase)+
    .14*Math.sin(w.k2*(east*w.e2+north*w.n2)-w.omega2*t+w.phase*.5));
 }
 set({},0);
 return {set,height,value};
}
