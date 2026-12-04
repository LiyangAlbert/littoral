import { MarineSim, DT, MAPS } from './engine.mjs';
import {checkedFrames} from './control-protocol.mjs';

export const policies = [
  ['auto', '内置协同航行'],
  ['waypoint', '比例航向控制'],
  ['fixed', '定舵巡航'],
];

function controls(policy, observation, id) {
  if (policy === 'auto') return {};
  const vessel = observation.vessels.find(v => v.id === id);
  let rudder = 0;
  if (policy === 'waypoint' && vessel.waypoint) {
    const bearing = Math.atan2(vessel.waypoint.x - vessel.x, vessel.waypoint.y - vessel.y) * 180 / Math.PI;
    const error = ((bearing - vessel.heading + 540) % 360) - 180;
    rudder = Math.max(-1, Math.min(1, error / 40));
  }
  return { [vessel.id]: { throttle: 0.48, rudder } };
}

export function traceRow(t,v){
  return [t,v.id,v.x,v.y,v.heading,v.speed,v.sog,v.turnRate,v.throttle,v.rudder,
    +Boolean(v.collided),v.z??0,v.vz??0,v.vertical??0,v.pitch??0,v.roll??0,v.type];
}
export async function runTrial(config, onProgress = () => {}) {
  const { seconds, policy, controlledId, ...options } = config;
  if (!Number.isFinite(seconds) || seconds < DT || seconds > 3600) throw new RangeError('仿真时长应在 0.1 至 3600 秒之间');
  if (!policies.some(([id]) => id === policy)) throw new RangeError('未知控制策略');
  const env = new MarineSim(options);
  let obs = env.observe();
  const duration = Math.round(seconds / DT);
  const sampleTicks = Math.round(1 / DT);
  const trace = [];
  let lastGap = Infinity;
  let minGap = Infinity;
  let contacts = 0;
  const previousContacts = new Set();
  const leader = controlledId ? obs.vessels.find(v => v.id === controlledId) :
    obs.vessels.find(v => v.id === 'USV-01') ?? obs.vessels.find(v => v.type === 'usv') ?? obs.vessels[0];
  if (!leader) throw new RangeError('所选设备不在本次实验的编队中');
  const initialConfig=env.configuration();
  let previous = { x: leader.x, y: leader.y };
  let distance = 0;
  const sample = () => {
    for (const v of obs.vessels) {
      trace.push(traceRow(obs.time,v));
    }
  };
  sample();
  for (let tick = 0; tick < duration; tick++) {
    obs = env.step(controls(policy, obs, leader.id), 1);
    const vessel = obs.vessels.find(v => v.id === leader.id);
    distance += Math.hypot(vessel.x - previous.x, vessel.y - previous.y);
    previous = { x: vessel.x, y: vessel.y };
    lastGap = Infinity;
    for (let i = 0; i < obs.vessels.length; i++) {
      const a = obs.vessels[i];
      if (a.collided && !previousContacts.has(a.id)) contacts++;
      if (a.collided) previousContacts.add(a.id); else previousContacts.delete(a.id);
      for (let j = i + 1; j < obs.vessels.length; j++) {
        const b = obs.vessels[j];
        lastGap = Math.min(lastGap, Math.hypot(a.x - b.x, a.y - b.y, (a.z||0)-(b.z||0)));
      }
    }
    minGap = Math.min(minGap, lastGap);
    if ((tick + 1) % sampleTicks === 0 || tick + 1 === duration) sample();
    if ((tick + 1) % 80 === 0) {
      onProgress((tick + 1) / duration);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  const values = trace.filter(row => row[1] === leader.id);
  return { config: { ...config, ...initialConfig, controlledId:leader.id }, distance, minGap:Number.isFinite(minGap)?minGap:null, contacts, trace,
    speed: distance / (duration * DT), maxSpeed: Math.max(...values.map(row => row[6])) };
}

export function csvText(trace) {
  const header = 'time_s,vessel,east_m,north_m,heading_deg,medium_speed_m_s,ground_speed_m_s,yaw_deg_s,throttle,rudder,contact,z_m,vertical_speed_m_s,vertical_cmd,pitch_deg,roll_deg,platform_type';
  return [header, ...trace.map(row => [...row,...Array(Math.max(0,17-row.length)).fill('')].map(val => typeof val === 'number' ?
    (Number.isInteger(val) ? val : val.toFixed(5)) : val).join(','))].join('\r\n');
}

export function validateSequence(sequence, _vesselIds, defaults={}) {
  if (!sequence || !Array.isArray(sequence.frames) || !sequence.frames.length) {
    throw new Error('JSON 需包含非空 frames 数组。');
  }
  const supplied = sequence.config ?? {};
  if (typeof supplied !== 'object' || Array.isArray(supplied)) throw new TypeError('config 格式错误。');
  // Apply partial reset through the engine so presets, fleet changes and authored mission defaults
  // follow the same inheritance/validation rules as the live view.
  // Older saved snapshots omitted null fleet/mission fields. Restoring one on a customized
  // roster of the same map and scenario must reproduce its original lineup.
  const snapshot = ['map','scenario','hydro','seed','layout','env'].every(k=>Object.hasOwn(supplied,k));
  const sim = new MarineSim(snapshot ? supplied : defaults);
  if (!snapshot && Object.keys(supplied).length) sim.reset(supplied);
  const ticks = checkedFrames(sequence.frames,sim.state.vessels,6000);
  return {config:sim.configuration(), frames:structuredClone(sequence.frames), ticks};
}

const HISTORY_PREFIX = 'pelagic:trial:v1:';
const HISTORY_LIMIT = 8;
function historyKeys(storage) {
  return Array.from({length: storage.length}, (_, i) => storage.key(i))
    .filter(key => key?.startsWith(HISTORY_PREFIX)).sort().reverse();
}
export function readTrials(storage) {
  const runs=[];
  for (const key of historyKeys(storage).slice(0,HISTORY_LIMIT)) {
    try {
      const run=JSON.parse(storage.getItem(key));
      if (run && Array.isArray(run.trace) && Object.hasOwn(MAPS,run.config?.map) &&
        Number.isFinite(run.distance) && Number.isFinite(run.speed)) runs.push(run);
    } catch {}
  }
  return runs;
}
export function saveTrial(storage, run) {
  const prior=historyKeys(storage);
  const key=HISTORY_PREFIX+Date.now().toString().padStart(16,'0')+'-'+crypto.randomUUID();
  const value=JSON.stringify(run);
  while(true){
    try {storage.setItem(key,value);break;}
    catch(error) {
      if(error.name!=='QuotaExceededError'||!prior.length)throw error;
      storage.removeItem(prior.pop());
    }
  }
  for(const excess of historyKeys(storage).slice(HISTORY_LIMIT))storage.removeItem(excess);
}
