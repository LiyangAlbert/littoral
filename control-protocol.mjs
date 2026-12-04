// Shared model-facing validation for browser playback, in-process policies and the JSONL bridge.
import {DT} from './engine.mjs';

const object = x => Object.prototype.toString.call(x) === '[object Object]';

export function checkConfig(config) {
  if (!object(config)) throw new TypeError('config must be an object');
  return config;
}
const signed = Object.freeze([-1, 1]), unit = Object.freeze([0, 1]);
const surface = Object.freeze({throttle:unit, rudder:signed});
const spatial = Object.freeze({...surface, vertical:signed});
const limits = vessel => ['auv','uav'].includes(vessel.type) ? spatial : surface;

export function actionSpec(vessels) {
  return {dt:DT, coordinates:'ENU', heading:'degrees clockwise from north',
    vessels:vessels.map(v => ({id:v.id, type:v.type, variant:v.variant ?? 'standard',
      channels:limits(v), maxSpeed:v.maxSpeed, length:v.length, beam:v.beam, draft:v.draft,
      height:v.height??(v.type==='cargo'?8:2.8),...(v.keelMargin?{keelMargin:v.keelMargin}:{})}))};
}

export function validateCommands(actions, roster) {
  if (!object(actions)) throw new TypeError('actions must be keyed by vessel ID');
  for (const [id, command] of Object.entries(actions)) {
    const vehicle = roster.get(id);
    if (!vehicle || !object(command)) throw new TypeError('Invalid vessel action: '+id);
    const spec = limits(vehicle);
    for (const [field, value] of Object.entries(command)) {
      if (!Object.hasOwn(spec,field)) throw new RangeError('Unsupported action: '+id+'.'+field);
      const [min,max] = spec[field];
      if (!Number.isFinite(value) || value < min || value > max) {
        throw new RangeError(id+'.'+field+' must be a finite number in ['+min+', '+max+']');
      }
    }
  }
  return actions;
}

export function checkTicks(ticks, max=10000) {
  if (!Number.isInteger(ticks) || ticks < 1 || ticks > max) throw new RangeError('ticks must be an integer in [1, '+max+']');
  return ticks;
}

export function checkedFrames(frames, vessels, maxTicks=10000) {
  if (!Array.isArray(frames) || frames.length === 0) throw new RangeError('frames must be a nonempty array');
  const roster = new Map(vessels.map(v => [v.id,v]));
  let total = 0;
  for (const frame of frames) {
    if (!object(frame)) throw new TypeError('Invalid control frame');
    total += checkTicks(frame.ticks,maxTicks);
    if (total > maxTicks) throw new RangeError('Total ticks exceed '+maxTicks);
    validateCommands(frame.actions,roster);
  }
  return total;
}
