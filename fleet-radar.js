const SVG = 'http://www.w3.org/2000/svg';
const RADIUS = 56;
const PREFERENCE_KEY = 'littoral.fleet-radar.expanded';

// Chart symbols face north before the vessel's clock-wise heading is applied.
const symbols = {
  usv: {name:'无人艇', color:'#39786c', path:'M0 -4.7 3.1 3.4 0 2.1 -3.1 3.4Z'},
  cargo: {name:'货船', color:'#986e43', path:'M0 -6.5 2.7 -3.4 2.7 4.3Q2.7 5.4 1.6 5.4H-1.6Q-2.7 5.4 -2.7 4.3V-3.4Z'},
  auv: {name:'水下无人系统', color:'#7276a1', path:'M0 -5.1Q2.7 -3.4 1.5 2.4L3.3 4.5 0 3.7 -3.3 4.5 -1.5 2.4Q-2.7 -3.4 0 -5.1Z'},
  uav: {name:'空中无人系统', color:'#437a98', path:'M0 -5.4 1.1 -2.1 4.5 1.2 4.5 2.2 1 1.3 .8 3.1 2 4.4 0 3.8 -2 4.4 -.8 3.1 -1 1.3 -4.5 2.2 -4.5 1.2 -1.1 -2.1Z'}
};

function node(tag, attributes = {}) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  return el;
}

function dial() {
  const svg = node('svg', {class:'fleet-radar-dial', viewBox:'-76 -71 152 142', role:'img'});
  const grid = node('g', {'aria-hidden':'true', fill:'none'});
  grid.append(node('circle', {r:RADIUS, fill:'#e5eee9', 'fill-opacity':'.65'}));
  for (const r of [RADIUS / 3, RADIUS * 2 / 3, RADIUS]) {
    grid.append(node('circle', {r, stroke:'#78988b', 'stroke-width':r === RADIUS ? '.85' : '.65',
      'stroke-opacity':r === RADIUS ? '.69' : '.43'}));
  }
  grid.append(node('path', {d:'M-55 0H55M0 -55V55',stroke:'#7f9a8d','stroke-width':'.7',
    'stroke-opacity':'.48','stroke-dasharray':'1.6 3'}));
  for (let bearing = 0; bearing < 360; bearing += 15) {
    const cardinal = bearing % 90 === 0;
    grid.append(node('path', {d:cardinal ? 'M0 -53.5V-59.4' : 'M0 -56V-58.3',
      transform:'rotate('+bearing+')', stroke:cardinal?'#678277':'#9ab1a5', 'stroke-width':cardinal?'1.1':'.7'}));
  }
  const labels = node('g', {'text-anchor':'middle','dominant-baseline':'central',
    'font-family':'var(--numeric-font, system-ui)', 'font-size':'8.5', 'font-weight':'550', fill:'#657e72'});
  for (const [name,x,y] of [['N',0,-66],['E',66,0],['S',0,66],['W',-66,0]]) {
    const label = node('text', {x,y});
    if (name === 'N') {label.setAttribute('fill','#325f50');label.setAttribute('font-weight','700');}
    label.textContent = name;
    labels.append(label);
  }
  grid.append(labels);
  const contacts = node('g');
  svg.append(grid, contacts);
  return {svg, contacts};
}

function radarRange(radius) {
  const distance = Math.max(20, radius);
  const unit = 10 ** Math.floor(Math.log10(distance));
  const step = [1,2,5,10].find(n => n * unit >= distance);
  return step * unit;
}

function newContact(id, layer) {
  const g = node('g', {'data-vessel-id':id});
  const title = node('title');
  const ring = node('circle', {r:'8', fill:'none', stroke:'#437363', 'stroke-opacity':'.77', 'stroke-width':'1'});
  const mark = node('path', {stroke:'#fcfcf7', 'stroke-width':'.85', 'stroke-linejoin':'round'});
  g.append(title,ring,mark);
  layer.append(g);
  return {g,title,ring,mark};
}

export function createFleetRadar(root) {
  const toggle = root.querySelector('[data-radar-toggle]');
  const body = root.querySelector('[data-radar-body]');
  const screen = root.querySelector('[data-radar-screen]');
  const rangeLabel = root.querySelector('[data-radar-range]');
  const countLabel = root.querySelector('[data-radar-count]');
  const {svg,contacts} = dial();
  screen.replaceChildren(svg);
  const markers = new Map();
  const viewport = window.matchMedia?.('(max-width: 760px), (max-height: 540px)');
  let preference;
  try {
    const saved = window.localStorage.getItem(PREFERENCE_KEY);
    if (saved === '1' || saved === '0') preference = saved === '1';
  } catch {}
  let expanded, state, selectedId, summary;
  let lastState, lastTime, lastSelection;
  function paint() {
    if (!expanded || !state || document.hidden || root.closest('[hidden],.focus-mode')) return;
    // Paused views refresh their HUD regularly; a live layout edit can still move a
    // vessel without advancing the clock, so compare the actual chart inputs too.
    if (lastState === state && lastTime === state.time && lastSelection === selectedId &&
        state.vessels.length === markers.size && state.vessels.every(v => {
          const m = markers.get(v.id);
          return m && m.x === v.x && m.y === v.y && m.heading === v.heading &&
            m.length === v.length && m.name === v.name && m.type === v.type;
        })) return;
    lastState = state;lastTime = state.time;lastSelection = selectedId;
    const vessels = state.vessels.filter(v => Number.isFinite(v.x) && Number.isFinite(v.y));
    const center = vessels.find(v => v.id === selectedId) ?? vessels[0];
    let extent = 0;
    for (const v of vessels) {
      extent = Math.max(extent, Math.hypot(v.x-center.x, v.y-center.y) + (v.length || 0) / 2);
    }
    const range = radarRange(extent * 1.13);
    const scale = RADIUS / range;
    const seen = new Set();
    for (const v of vessels) {
      seen.add(v.id);
      let m = markers.get(v.id);
      if (!m) {m = newContact(v.id,contacts);markers.set(v.id,m);}
      m.x = v.x;m.y = v.y;m.heading = v.heading;m.length = v.length;m.name = v.name;
      const type = Object.hasOwn(symbols,v.type) ? v.type : 'usv';
      const symbol = symbols[type];
      if (m.type !== type) {
        m.type = type;
        m.g.setAttribute('data-kind',type);
        m.mark.setAttribute('d',symbol.path);
        m.mark.setAttribute('fill',symbol.color);
      }
      const selected = v === center;
      if (m.selected !== selected) {
        m.selected = selected;
        m.g.setAttribute('data-selected',String(selected));
        m.ring.setAttribute('display',selected ? 'inline' : 'none');
      }
      const title = [symbol.name,v.name,v.id].filter(Boolean).join(' · ');
      if (m.label !== title) {m.label = title;m.title.textContent = title;}
      // A north-up chart uses positive world north toward the top of the SVG.
      const x = ((v.x-center.x) * scale).toFixed(2);
      const y = ((center.y-v.y) * scale).toFixed(2);
      const heading = Number.isFinite(v.heading) ? v.heading.toFixed(1) : '0';
      const transform = 'translate('+x+' '+y+') rotate('+heading+')';
      if (m.transform !== transform) {m.transform = transform;m.g.setAttribute('transform',transform);}
    }
    for (const [id,m] of markers) {
      if (!seen.has(id)) {m.g.remove();markers.delete(id);}
    }
    if (center && contacts.lastElementChild !== markers.get(center.id).g) contacts.append(markers.get(center.id).g);
    const distance = range >= 1000 ? (range / 1000)+' km' : range+' m';
    const count = String(vessels.length);
    if (rangeLabel && rangeLabel.textContent !== distance) rangeLabel.textContent = distance;
    if (countLabel && countLabel.textContent !== count) countLabel.textContent = count;
    const label = center
      ? '北向朝上，以 '+center.id+' 为中心，半径 '+distance+'，显示 '+count+' 个载具'
      : '北向朝上，当前海域暂无载具';
    if (label !== summary) {summary = label;svg.setAttribute('aria-label',label);}
  }
  function show(open) {
    expanded = open;
    root.dataset.expanded = String(open);
    body.hidden = !open;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.setAttribute('aria-label',open ? '收起雷达' : '展开雷达');
    toggle.title = open ? '收起雷达' : '展开雷达';
    if (open) paint();
  }
  toggle.addEventListener('click',() => {
    preference = !expanded;
    try {window.localStorage.setItem(PREFERENCE_KEY,preference ? '1' : '0');} catch {}
    show(preference);
  });
  const resize = () => {if (preference === undefined) show(!viewport.matches);};
  if (viewport?.addEventListener) viewport.addEventListener('change',resize);
  else viewport?.addListener?.(resize);
  if (body.id) toggle.setAttribute('aria-controls',body.id);
  show(preference ?? !viewport?.matches);
  return {update(nextState,nextSelected) {state = nextState;selectedId = nextSelected;paint();}};
}
