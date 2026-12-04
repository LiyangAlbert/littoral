import { MAPS } from './engine.mjs';

const mapDescriptions = {
  ocean:'无陆地 · 无物理边界',
  shoal:'无陆地 · 水下沙脊与浅滩',
  harbor:'近岸码头与港池',
  strait:'双岬间的狭窄航道',
  islands:'浅礁与分散岛屿'
};

function createElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function initMaps({ getMap, onSelect }) {
  const dialog = createElement('dialog', 'sea-map-picker');
  dialog.setAttribute('aria-labelledby', 'sea-map-title');
  const form = createElement('form', 'sea-map-sheet');
  const head = createElement('header', 'sea-map-head');
  const h = createElement('h2', '', '选择海域');
  h.id = 'sea-map-title';
  const close = createElement('button', 'sea-map-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', '关闭海域选择');
  close.addEventListener('click', () => dialog.close());
  head.append(h, close);

  const group = createElement('div', 'sea-map-options');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', '仿真海域');
  const openArea=createElement('div','sea-map-open');
  const coastGroup=createElement('details','sea-map-coastal');
  const coastHeading=createElement('summary','','近岸地图');
  const coasts=createElement('div','sea-map-coast-list');
  coastGroup.append(coastHeading,coasts);
  group.append(openArea,coastGroup);
  let pending = null;
  const choices = new Map();
  for (const id of ['ocean','shoal','harbor','strait','islands']) {
    const map=MAPS[id];
    if(!map)continue;
    const description = mapDescriptions[id];
    const label = createElement('label', 'sea-map-card');
    const radio = createElement('input', 'sea-map-radio');
    Object.assign(radio, {type: 'radio', name: 'pelagic-map', value: id});
    radio.setAttribute('aria-label', map.name);
    radio.addEventListener('change', () => { if (radio.checked) {pending = id; update();} });

    const preview = createElement('div', 'sea-map-preview');
    const img = createElement('img', 'sea-map-image');
    img.src = new URL('./assets/map-' + id + '.webp', import.meta.url).href;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    const selector = createElement('span', 'sea-map-choice');
    selector.setAttribute('aria-hidden','true');
    preview.append(img);

    const summary = createElement('div', 'sea-map-copy');
    const title = createElement('strong', '', map.name);
    const desc = createElement('p', '', description);
    const size = createElement('span', 'sea-map-size', map.unbounded?'无限海面':map.width + ' × ' + map.height + ' m');
    const line=createElement('div','sea-map-name');line.append(title,size);
    summary.append(line,desc);
    label.append(radio,preview,summary,selector);
    (map.islands.length?coasts:openArea).append(label);
    choices.set(id, {label,radio});
  }

  const footer = createElement('footer', 'sea-map-actions');
  const note = createElement('span', 'sea-map-note');
  const cancel = createElement('button', 'sea-map-cancel', '取消');
  cancel.type = 'button';
  cancel.addEventListener('click', () => dialog.close());
  const apply = createElement('button', 'sea-map-apply', '载入海域');
  apply.type = 'submit';
  footer.append(note, cancel, apply);
  const update = () => {
    const active = getMap();
    for (const [id, {label,radio}] of choices) {
      radio.checked = id === pending;
      label.classList.toggle('chosen', radio.checked);
    }
    note.textContent = pending === active ? '' : '载入后回到初始布设';
    apply.disabled = pending === active;
  };
  form.append(head, group, footer);
  dialog.append(form);
  document.body.append(dialog);
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (pending && pending !== getMap()) onSelect(pending);
    dialog.close();
  });
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  return {
    open() {
      pending = getMap();
      if (!choices.has(pending)) pending = choices.keys().next().value;
      coastGroup.open=!!MAPS[pending]?.islands.length;update();
      if (!dialog.open) dialog.showModal();
      choices.get(pending)?.radio.focus({preventScroll: true});
    },
    destroy() { dialog.remove(); }
  };
}
