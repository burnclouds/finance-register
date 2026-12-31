// SVG charts. They draw the cents they are given and total nothing. The content security policy allows no inline
// styles, so colours and line styles come from classes in app.css. Floating point is for places on the page only.

import { money } from '../wording.js';
import { el } from './dom.js';

const WIDTH = 320;
const HEIGHT = 178;
const GUTTER = 46;
const TOP = 8;
const BOTTOM = 154;

function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children.flat(Infinity).filter(c => c !== false && c !== null && c !== undefined));
  return node;
}

const text = (x, y, content, anchor = 'middle') => svg('text', { x, y, class: 'tick', 'text-anchor': anchor }, content);

// Short enough for the gutter: $950, $1.2k, -$3M.
function compact(cents) {
  const size = Math.abs(cents) / 100;
  const [by, unit] = size >= 1e9 ? [1e9, 'B'] : size >= 1e6 ? [1e6, 'M'] : size >= 1e3 ? [1e3, 'k'] : [1, ''];
  return `${cents < 0 ? '-' : ''}$${Number((size / by).toFixed(2))}${unit}`;
}

// The hairlines, zero among them, and where a value falls.
function scaleOf(values) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const rough = (high - low || 100) / 3;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = ten * [1, 2, 5, 10].find(n => n * ten >= rough);
  const bottom = Math.floor(low / step);
  const top = Math.max(Math.ceil(high / step), bottom + 1);
  const y = value => BOTTOM - (value - bottom * step) / ((top - bottom) * step) * (BOTTOM - TOP);
  const lines = Array.from({ length: top - bottom + 1 }, (_, i) => (bottom + i) * step);
  return {
    y,
    lines: lines.map(value => [
      svg('line', { x1: GUTTER, x2: WIDTH, y1: y(value), y2: y(value), class: value === 0 ? 'axis' : 'grid' }),
      text(GUTTER - 4, y(value) + 4, compact(value), 'end'),
    ]),
  };
}

// A mark that opens its figure: {key, label, open}.
function opening(mark, ...shapes) {
  const node = svg('g', { class: 'mark', role: 'button', tabindex: '-1', 'data-key': mark.key, 'aria-label': mark.label },
    svg('title', {}, mark.label), shapes);
  node.addEventListener('click', () => mark.open());
  return node;
}

// One tab stop for a chart; the arrow keys, Home and End move within it; Enter and Space open.
function roving(marks, opens) {
  const tabOn = at => marks.forEach((node, i) => node.setAttribute('tabindex', i === at ? '0' : '-1'));
  tabOn(0);
  marks.forEach((node, i) => {
    node.addEventListener('focus', () => tabOn(i));
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        opens[i]();
        return;
      }
      const to = { ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0,
        End: marks.length - 1 }[event.key];
      if (to === undefined) return;
      event.preventDefault();
      const next = marks[Math.max(0, Math.min(marks.length - 1, to))];
      tabOn(marks.indexOf(next));
      next.focus();
    });
  });
}

const swatch = (kind, i) => svg('svg', { viewBox: '0 0 20 10', class: 'swatch', 'aria-hidden': 'true' },
  kind === 'bar' ? svg('rect', { x: 5, y: 1, width: 9, height: 8, class: `bar s${i}` })
    : [svg('path', { d: 'M0 5h20', class: `trend s${i}` }), svg('circle', { cx: 10, cy: 5, r: 3, class: `dot s${i}` })]);

function box(kind, { title, series, note }, drawn) {
  return el('div', { class: 'chart-box' },
    el('h4', {}, title),
    series.length > 1 && el('p', { class: 'legend' },
      series.map((name, i) => el('span', {}, swatch(kind, i), name))),
    drawn,
    note && el('p', { class: 'note' }, note));
}

function frame(title, lines, marks, ticks, opens) {
  roving(marks.map(m => m.node), opens);
  return svg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, class: 'chart', role: 'group', 'aria-label': title },
    lines, marks.map(m => m.node), ticks);
}

// Groups of bars, one group for each period. `groups` are {tick, marks}; a mark is null where there is nothing, or
// {cents, key, label, open} with its place in `marks` saying which series it is. A negative value hangs below zero.
export function barChart({ title, series, groups, note }) {
  const scale = scaleOf(groups.flatMap(g => g.marks.map(m => m?.cents ?? 0)));
  const slot = (WIDTH - GUTTER) / groups.length;
  const wide = Math.min(24, slot * 0.8 / series.length);
  const every = Math.ceil(groups.length / (slot >= 14 ? 31 : 6));
  const marks = [];
  const zero = scale.y(0);
  groups.forEach((group, at) => {
    const left = GUTTER + at * slot + (slot - wide * series.length) / 2;
    group.marks.forEach((mark, i) => {
      if (!mark || !Number.isSafeInteger(mark.cents)) return;
      // A recorded nothing still shows, and can be opened.
      const tall = Math.max(1.5, Math.abs(scale.y(mark.cents) - zero));
      const y = mark.cents < 0 ? zero : zero - tall;
      const x = left + i * wide;
      marks.push({ open: mark.open, node: opening(mark,
        svg('rect', { x, y: TOP, width: wide, height: BOTTOM - TOP, class: 'hit' }),
        svg('rect', { x: x + 0.75, y, width: Math.max(1, wide - 1.5), height: tall, class: `bar s${i}` })) });
    });
  });
  const ticks = groups.map((g, at) => at % every === 0
    && text(GUTTER + (at + 0.5) * slot, BOTTOM + 16, g.tick));
  return box('bar', { title, series, note },
    frame(title, scale.lines, marks, ticks, marks.map(m => m.open)));
}

// A line for each series over the same periods. `points[series][at]` is null where there is nothing, which breaks the
// line, or a mark as for bars.
export function lineChart({ title, series, ticks, points, note }) {
  const scale = scaleOf(points.flat().map(m => m?.cents ?? 0));
  const step = (WIDTH - GUTTER - 16) / Math.max(1, ticks.length - 1);
  const x = at => (ticks.length > 1 ? GUTTER + 8 + at * step : (GUTTER + WIDTH) / 2);
  const small = ticks.length > 24;
  const paths = [];
  const marks = [];
  points.forEach((line, i) => {
    let d = '';
    let pen = 'M';
    line.forEach((mark, at) => {
      if (!mark || !Number.isSafeInteger(mark.cents)) {
        pen = 'M';
        return;
      }
      const y = scale.y(mark.cents);
      d += `${pen}${x(at).toFixed(2)} ${y.toFixed(2)}`;
      pen = 'L';
      const wide = Math.max(4, Math.min(24, step));
      marks.push({ open: mark.open, node: opening(mark,
        svg('rect', { x: x(at) - wide / 2, y: y - 10, width: wide, height: 20, class: 'hit' }),
        svg('circle', { cx: x(at), cy: y, r: small ? 2 : 4, class: `dot s${i}` })) });
    });
    if (d) paths.push(svg('path', { d, class: `trend s${i}` }));
  });
  const every = Math.ceil(ticks.length / (ticks.every(t => t.length < 3) ? 12 : 5));
  const labels = ticks.map((tick, at) => at % every === 0
    && text(tick.length > 3 ? Math.min(x(at), WIDTH - 16) : x(at), BOTTOM + 16, tick));
  return box('line', { title, series, note },
    frame(title, [scale.lines, paths], marks, labels, marks.map(m => m.open)));
}

// The words of a mark: "March 2026 (so far), spending: $26.00".
export const markLabel = (when, what, cents) => `${when}, ${what}: ${money(cents)}`;
