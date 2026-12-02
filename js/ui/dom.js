// Tiny DOM helpers. Text always goes in as textContent, never as markup.
import { STEP_BAR, STEP_CODE, STEP_LABEL } from '../core/model.js';
import { tr } from '../core/i18n.js';

/** h('div.a.b', {attrs, on: {click}}, ...children) */
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) {
    kids.unshift(props);
    props = null;
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

const SVGNS = 'http://www.w3.org/2000/svg';
/** The gate drill's solid ink star. */
export function star(color = 'currentColor') {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('viewBox', '0 0 20 20');
  s.setAttribute('class', 'star');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', tr('Gate drill'));
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 10 : 4.5;
    const a = ((-90 + i * 36) * Math.PI) / 180;
    pts.push(`${(10 + r * Math.cos(a)).toFixed(2)},${(10 + r * Math.sin(a)).toFixed(2)}`);
  }
  const p = document.createElementNS(SVGNS, 'polygon');
  p.setAttribute('points', pts.join(' '));
  p.setAttribute('fill', color);
  s.append(p);
  return s;
}

/** The drill's pattern as a barcode: one bar per move, its code underneath; [current] in red. */
export function moveStrip(pattern, { unit = 12, bar = 34, current = null } = {}) {
  const el = h('div.strip', { role: 'img', 'aria-label': pattern.map((s) => tr(STEP_LABEL[s])).join(', ') });
  pattern.forEach((s, i) => {
    el.append(h(`div.bar${i === current ? '.now' : ''}`, h('i', { style: `width:${(unit * STEP_BAR[s] * 1.6).toFixed(1)}px;height:${bar}px` }), h('em', STEP_CODE[s])));
  });
  return el;
}
export function setStripCurrent(el, i) {
  [...el.children].forEach((c, j) => c.classList.toggle('now', j === i));
}

export function toast(text, ms = 2600) {
  const t = h('div.toast', { role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}
