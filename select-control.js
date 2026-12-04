// Keep native selects as the form state while drawing their menu within the active dialog.
let installed = null;
let nextId = 0;
const editors = new WeakMap();
const selector = 'select:not([multiple]):not([data-native])';

function make(tag, css, text) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text !== undefined) el.textContent = text;
  return el;
}
function fieldName(select) {
  const labelled = select.getAttribute('aria-labelledby');
  if (labelled) {
    const name = labelled.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
    if (name) return name;
  }
  if (select.getAttribute('aria-label')) return select.getAttribute('aria-label');
  const label = select.labels?.[0];
  if (label) return [...label.childNodes].filter(node =>
    node !== select && !node.classList?.contains('ps-select')
  ).map(node => node.textContent.trim()).join(' ').trim();
  return select.title || '';
}
function unavailable(option) {
  return option.disabled || option.hidden || option.parentElement?.disabled || option.parentElement?.hidden;
}
const mapIcons = {ocean:'water', shoal:'shoal', harbor:'harbor', strait:'strait', islands:'islands'};
const badgeColors = {clear:'sky-clear',cloud:'sky-cloud',sunset:'sky-sunset',overcast:'sky-overcast'};
function appearance(value) {
  if (Object.hasOwn(mapIcons,value)) return 'ps-map ps-' + mapIcons[value];
  if (Object.hasOwn(badgeColors,value)) return 'ps-swatch ps-' + badgeColors[value];
  return '';
}
const mapPaths = {
  water:'M2 7q2-1.8 4 0t4 0 4 0 M2 10.5q2-1.8 4 0t4 0 4 0',
  shoal:'m2 10 3-1.5 3 .5 3-2 3 1 M2 6.5q2-1.8 4 0t4 0 4 0',
  harbor:'M2.4 11.8h11.2 M4 9.4V5l3.2-2.1L11 5v4.4 M6.5 9.4V7h2.2v2.4',
  strait:'m2 5 2.7 1.5.8 2.1L3 11.5m11-7-3 2.8-.3 1.7 2.2 2.7',
  islands:'M2 10.5 5.5 6l2.2 2.5L10.5 4l3.5 6.5Z'
};
function addMark(row, value) {
  const style = appearance(value);
  if (!style) return;
  const mark = make('span', 'ps-mark ' + style);
  mark.setAttribute('aria-hidden','true');
  if (mapIcons[value]) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 16 16');
    const path = document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',mapPaths[mapIcons[value]]);
    svg.append(path); mark.append(svg);
  }
  row.append(mark);
}

export function initStyledSelects() {
  if (installed) return installed;
  const controls = new Set();
  let open = null;
  let query = '', typedAt = 0;
  function hide(focus = false) {
    if (!open) return;
    const current = open;
    open = null;
    current.trigger.setAttribute('aria-expanded','false');
    current.trigger.removeAttribute('aria-activedescendant');
    current.trigger.removeAttribute('aria-controls');
    current.menu.remove();
    if (focus && current.trigger.isConnected) current.trigger.focus({preventScroll:true});
  }
  function enabledRows() {return open?.rows.filter(r => !unavailable(r.option)) || [];}
  function activate(row, scroll = true) {
    if (!open || !row) return;
    open.active?.el.classList.remove('ps-pointed');
    open.active = row; row.el.classList.add('ps-pointed');
    open.trigger.setAttribute('aria-activedescendant',row.el.id);
    if (scroll) row.el.scrollIntoView({block:'nearest'});
  }
  function move(by) {
    const rows = enabledRows();
    if (!rows.length) return;
    let ix = rows.indexOf(open.active);
    ix = ix < 0 ? (by > 0 ? 0 : rows.length-1) : Math.max(0,Math.min(rows.length-1,ix+by));
    activate(rows[ix]);
  }
  function choose(row) {
    if (!open || !row || unavailable(row.option)) return;
    const record = open;
    const sel = record.select;
    const changed = sel.selectedIndex !== row.option.index;
    sel.selectedIndex = row.option.index;
    hide(true); record.sync();
    if (changed) {
      sel.dispatchEvent(new Event('input',{bubbles:true}));
      sel.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }
  function position() {
    if (!open) return;
    const {trigger,menu} = open;
    const box = trigger.getBoundingClientRect();
    if (!box.width || !box.height) {hide(); return;}
    const gap = 5, padding = 7;
    const vw = document.documentElement.clientWidth;
    const vh = window.visualViewport?.height || document.documentElement.clientHeight;
    const topEdge = window.visualViewport?.offsetTop || 0;
    const bottomEdge = topEdge + vh;
    const below = bottomEdge - box.bottom - gap - padding;
    const above = box.top - topEdge - gap - padding;
    const desired = Math.min(310,menu.scrollHeight+2);
    const goUp = below < desired && above > below;
    menu.style.maxHeight = Math.max(45,Math.min(310,goUp ? above : below)) + 'px';
    menu.style.minWidth = Math.min(vw-2*padding,Math.max(box.width,trigger.closest('.rate-input')?86:136)) + 'px';
    const rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(padding,Math.min(box.left,vw-padding-rect.width)) + 'px';
    menu.style.top = (goUp ? box.top-gap-rect.height : box.bottom+gap) + 'px';
  }
  function show(record) {
    const {select,trigger} = record;
    if (select.disabled) return;
    if (open?.select === select) {hide(); return;}
    hide(); record.sync();
    const menu = make('div','ps-menu');
    const id = 'ps-list-' + ++nextId;
    menu.id = id; menu.setAttribute('role','listbox');
    const name = trigger.getAttribute('aria-label');
    if (name) menu.setAttribute('aria-label',name);
    menu.addEventListener('pointerdown',event => event.preventDefault());
    const rows = [];
    let group = null;
    for (const option of select.options) {
      if (option.hidden || option.parentElement?.hidden) continue;
      const parent = option.parentElement;
      if (parent.tagName === 'OPTGROUP' && parent !== group) menu.append(make('div','ps-group',parent.label));
      group = parent;
      const el = make('div','ps-option');
      el.id = id + '-' + option.index;
      el.setAttribute('role','option');
      el.setAttribute('aria-selected',String(option.selected));
      if (unavailable(option)) el.setAttribute('aria-disabled','true');
      addMark(el,option.value);
      el.append(make('span','ps-option-text',option.label),make('i','ps-check'));
      const row = {option,el}; rows.push(row);
      el.addEventListener('pointermove',() => {if (!unavailable(option)) activate(row,false);});
      el.addEventListener('click',event => {event.stopPropagation();choose(row);});
      menu.append(el);
    }
    const host = select.closest('dialog[open]') || document.fullscreenElement || document.body;
    if (typeof menu.showPopover === 'function') menu.setAttribute('popover','manual');
    host.append(menu); if (menu.showPopover) menu.showPopover();
    open = {...record,menu,rows,active:null};
    trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-controls',id);
    position();
    activate(rows.find(r => r.option.selected && !unavailable(r.option)) || enabledRows()[0]);
  }
  function keydown(e,record) {
    const {select} = record;
    if (select.disabled || e.ctrlKey || e.metaKey || e.isComposing) return;
    const active = open?.select === select;
    if (e.key === 'Tab') {if (active) hide();return;}
    if (e.key === 'Escape') {
      if (!active) return;
      e.preventDefault(); e.stopPropagation(); hide(true); return;
    }
    if (!['Enter',' ','ArrowDown','ArrowUp','Home','End'].includes(e.key) && (e.key.length !== 1 || e.altKey)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Enter' || e.key === ' ') {
      if (active) choose(open.active); else show(record);
      return;
    }
    if (!active) show(record);
    if (!open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (active) move(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    const rows = enabledRows();
    if (e.key === 'Home' || e.key === 'End') {activate(rows[e.key==='Home'?0:rows.length-1]);return;}
    const time = performance.now();
    query = time-typedAt<600 ? query+e.key.toLocaleLowerCase() : e.key.toLocaleLowerCase(); typedAt = time;
    activate(rows.find(r => r.option.label.trim().toLocaleLowerCase().startsWith(query)));
  }
  function enhance(select) {
    if (select.size>1 || !select.matches(selector)) return;
    if (editors.has(select)) {
      const record=editors.get(select);
      if(record.trigger.previousElementSibling!==select)select.after(record.trigger);
      controls.add(record);record.sync();return;
    }
    const trigger = make('button','ps-select');
    trigger.type = 'button';
    trigger.setAttribute('role','combobox');trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','false');
    const caption = make('span','ps-caption'), caret = make('i','ps-caret');
    caret.setAttribute('aria-hidden','true');trigger.append(caption,caret);
    const record = {select,trigger,caption,sync(){
      const option = select.options[select.selectedIndex];
      const text = option?.label || '';
      if (caption.textContent!==text) caption.textContent = text;
      const name = fieldName(select) || text;
      if (trigger.getAttribute('aria-label')!==name) trigger.setAttribute('aria-label',name);
      if (trigger.disabled !== select.disabled) trigger.disabled = select.disabled;
      if (trigger.hidden !== select.hidden) trigger.hidden = select.hidden;
      if (open?.select === select && (select.hidden || select.disabled || !select.isConnected)) hide();
    }};
    editors.set(select,record);controls.add(record);
    select.classList.add('ps-native'); select.setAttribute('aria-hidden','true');
    trigger.addEventListener('click',event=>{event.preventDefault();show(record);});
    trigger.addEventListener('keydown',event=>keydown(event,record));
    select.addEventListener('input',record.sync);select.addEventListener('change',record.sync);
    select.after(trigger);record.sync();
  }
  function discover(root) {
    if (root.matches?.(selector)) enhance(root);
    root.querySelectorAll?.(selector).forEach(enhance);
  }
  function sync(root=document) {
    if (root instanceof HTMLSelectElement) {enhance(root);return;}
    for (const r of controls) {
      if (!r.select.isConnected) {controls.delete(r);if(open?.select===r.select)hide();continue;}
      if (root===document || root.contains(r.select)) r.sync();
    }
  }
  const observer = new MutationObserver(changes=>{
    let removed=false;
    const dirty=new Set();
    for(const change of changes){
      const el=change.target.nodeType===1 ? change.target : change.target.parentElement;
      if (open && change.attributeName==='hidden' && el.hidden && el.contains(open.trigger))hide();
      const select=el?.closest?.('select');
      if (select) dirty.add(select);
      if (change.type==='childList'){
        for (const node of change.addedNodes) {
          if(node.nodeType===1 && !node.matches('.ps-select,.ps-menu') && !node.closest('.ps-menu'))discover(node);
        }
        if(!removed)removed=[...change.removedNodes].some(n=>n.nodeType===1&&(n.tagName==='SELECT'||n.querySelector?.('select')));
      }
    }
    for(const sel of dirty){if(sel.isConnected)enhance(sel);if(open?.select===sel)hide();}
    if(removed)sync();
  });
  discover(document);
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','selected','label','hidden','aria-label']});
  document.addEventListener('pointerdown',event=>{if(open && !open.menu.contains(event.target) && !open.trigger.contains(event.target))hide();},true);
  document.addEventListener('focusin',event=>{if(open && event.target!==open.trigger && !open.menu.contains(event.target))hide();});
  document.addEventListener('close',()=>hide(),true);
  document.addEventListener('cancel',event=>{if(open){event.preventDefault();hide(true);}},true);
  document.addEventListener('scroll',event=>{if(open && !open.menu.contains(event.target))position();},true);
  window.addEventListener('resize',position);
  window.visualViewport?.addEventListener('resize',position);
  installed={sync,close:()=>hide()};return installed;
}
