// Hand-made SVG charts. Values are written on the bars that matter, so nothing depends on hover.
import { h, s } from './dom.js';
import { ts, fmtDate, fmtNum } from './fmt.js';

const DAY = 86400000;
const WEEK = 7 * DAY;
const weekStart = (t) => { const d = Math.floor(t / DAY); return (d - ((d + 3) % 7)) * DAY; }; // Monday, UTC
const label = (t) => fmtDate(new Date(t).toISOString(), false);

/** Changes per week, oldest first. `weeks` limits the range; the end is the later of endIso and the last event. */
export function weeklyBins(events, endIso, weeks) {
  const times = events.map((e) => ts(e.timestamp)).filter(Number.isFinite);
  if (!times.length) return [];
  const end = Math.max(Number.isFinite(ts(endIso)) ? ts(endIso) : 0, ...times);
  const last = weekStart(end);
  let first = weekStart(Math.min(...times));
  if (weeks) first = last - (weeks - 1) * WEEK;
  const step = (last - first) / WEEK > 60 ? 4 * WEEK : WEEK;
  const n = Math.floor((last - first) / step) + 1;
  const bins = Array.from({ length: n }, (_, i) => ({ start: first + i * step, count: 0, step }));
  for (const t of times) {
    const i = Math.floor((t - first) / step);
    if (i >= 0 && i < n) bins[i].count += 1;
  }
  return bins;
}

/** Bar chart of changes per week (per four weeks for long histories). Returns null when there is nothing to draw. */
export function activityChart(events, opts = {}) {
  const bins = weeklyBins(events, opts.endIso, opts.weeks);
  if (!bins.length) return null;
  const n = bins.length;
  const max = Math.max(1, ...bins.map((b) => b.count));
  const peak = bins.findIndex((b) => b.count === max);
  const W = 416; const top = 30; const base = 152; const H = 178;
  const slot = Math.min(W / n, 34);
  const left = (W - slot * n) / 2;
  const bar = Math.max(2, Math.min(12, slot * 0.62));
  const mid = (i) => left + (i + 0.5) * slot;
  const y = (v) => base - (v / max) * (base - top);
  const unit = bins[0].step === WEEK ? 'week' : 'four weeks';

  const svg = s('svg', {
    class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `${opts.title || 'Changes'} per ${unit}, ${label(bins[0].start)} to ${label(bins[n - 1].start)}. The peak was ${max} from ${label(bins[peak].start)}; the latest has ${bins[n - 1].count}.`,
  });
  bins.forEach((b, i) => {
    const height = b.count ? Math.max(3, base - y(b.count)) : 1;
    svg.append(s('g', null,
      s('rect', { class: i === peak || i === n - 1 ? 'bar key' : 'bar', x: (mid(i) - bar / 2).toFixed(1), y: (base - height).toFixed(1), width: bar.toFixed(1), height: height.toFixed(1), rx: Math.min(5, bar / 2, height / 2).toFixed(1) }),
      s('title', null, `From ${label(b.start)}: ${fmtNum(b.count)}`)));
  });
  const anchor = (x) => (x < 26 ? 'start' : x > W - 26 ? 'end' : 'middle');
  const value = (i) => svg.append(s('text', { class: 'val', x: mid(i), y: y(bins[i].count) - 7, 'text-anchor': anchor(mid(i)) }, fmtNum(bins[i].count)));
  value(peak);
  if (n - 1 !== peak && mid(n - 1) - mid(peak) > 34) value(n - 1);
  // Dates: both ends, plus the peak where it has room.
  const date = (i, a) => svg.append(s('text', { class: 'tick', x: a === 'start' ? Math.max(0, mid(i) - bar / 2) : a === 'end' ? Math.min(W, mid(i) + bar / 2) : mid(i), y: H - 4, 'text-anchor': a }, label(bins[i].start)));
  if (n === 1) date(0, 'middle');
  else {
    const roomy = slot * n > 130;
    if (roomy) date(0, 'start');
    date(n - 1, roomy ? 'end' : 'middle');
    if (mid(peak) - mid(0) > 92 && mid(n - 1) - mid(peak) > 92) date(peak, 'middle');
  }
  return h('figure', { class: 'chart-fig' }, svg, opts.caption ? h('figcaption', null, opts.caption) : null);
}

/** A bar whose length is relative to `max`, for one row of a list. */
export function spanBar(value, max) {
  const w = Math.max(5, (value / Math.max(1, max)) * 100);
  return s('svg', { class: 'span-bar', viewBox: '0 0 100 12', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    s('rect', { x: 0, y: 0, width: w.toFixed(1), height: 12 }));
}

/** Changes per day (per week for long periods), with a readout for the bar under the pointer. */
export function periodChart(events, endIso, days) {
  const step = days > 31 ? WEEK : DAY;
  const end = ts(endIso);
  const last = step === WEEK ? weekStart(end) : Math.floor(end / DAY) * DAY;
  const n = step === WEEK ? Math.ceil(days / 7) : days;
  const bins = Array.from({ length: n }, (_, i) => ({ start: last - (n - 1 - i) * step, count: 0 }));
  for (const e of events) {
    const i = Math.floor((ts(e.timestamp) - bins[0].start) / step);
    if (i >= 0 && i < n) bins[i].count += 1;
  }
  const max = Math.max(1, ...bins.map((b) => b.count));
  const nice = [2, 4, 6, 10, 20, 30, 40, 60, 80, 100, 150, 200, 300, 400, 600, 1000].find((v) => v >= max) || Math.ceil(max / 1000) * 1000;
  // Drawn close to its real size, so the labels stay readable on a phone.
  const narrow = window.matchMedia('(max-width: 720px)').matches;
  const W = narrow ? 320 : 640; const H = narrow ? 200 : 250; const L = narrow ? 34 : 40; const T = 10; const B = H - 34;
  const slot = (W - L) / n;
  const bar = Math.min(34, Math.max(3, slot - Math.max(2, slot * 0.28)));
  const y = (v) => B - (v / nice) * (B - T);
  const name = (b) => (step === WEEK ? `Week of ${label(b.start)}` : label(b.start));
  const say = (b, i) => `${name(b)}: ${fmtNum(b.count)} ${b.count === 1 ? 'change' : 'changes'}${i === n - 1 ? ' so far' : ''}`;
  const top = bins.reduce((m, b, i) => (b.count > bins[m].count ? i : m), 0);
  const rest = `Busiest, ${name(bins[top]).replace('Week', 'week')}: ${fmtNum(bins[top].count)}`;
  const readout = h('p', { class: 'readout', 'aria-live': 'polite' }, rest);

  const svg = s('svg', { class: 'plot', viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: '0', 'aria-label': `Contract changes per ${step === WEEK ? 'week' : 'day'}. ${rest}. Use the left and right arrow keys to read each bar.` });
  for (const v of [0, nice / 2, nice]) {
    svg.append(s('line', { class: 'grid', x1: L, x2: W, y1: y(v), y2: y(v) }), s('text', { x: L - 8, y: y(v) + 5, 'text-anchor': 'end' }, fmtNum(v)));
  }
  const marks = bins.map((b, i) => {
    const x = L + i * slot + (slot - bar) / 2;
    const top4 = Math.min(4, bar / 2, B - y(b.count));
    const mark = b.count ? s('path', { class: 'mark', d: `M${x} ${B}V${y(b.count) + top4}q0 ${-top4} ${top4} ${-top4}h${bar - 2 * top4}q${top4} 0 ${top4} ${top4}V${B}z` }) : s('path', { class: 'mark', d: '' });
    const hit = s('rect', { class: 'hit', x: L + i * slot, y: 0, width: slot, height: B });
    hit.addEventListener('pointerenter', () => pick(i));
    svg.append(mark, hit);
    return mark;
  });
  let at = -1;
  function pick(i) {
    at = i;
    marks.forEach((m, k) => m.classList.toggle('on', k === i));
    svg.classList.toggle('picking', i >= 0);
    readout.textContent = i >= 0 ? say(bins[i], i) : rest;
  }
  svg.addEventListener('pointerleave', () => pick(-1));
  svg.addEventListener('blur', () => pick(-1));
  svg.addEventListener('keydown', (ev) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (!by) return;
    ev.preventDefault();
    pick(at < 0 ? (by > 0 ? 0 : n - 1) : Math.min(n - 1, Math.max(0, at + by)));
  });
  const ticks = n <= 7 && !narrow ? bins.map((_, i) => i) : narrow ? [0, n - 1] : [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1];
  for (const i of ticks) {
    const edge = i === n - 1 && (narrow || n > 7);
    svg.append(s('text', { x: edge ? W : i === 0 && narrow ? L : L + (i + 0.5) * slot, y: H - 8, 'text-anchor': edge ? 'end' : i === 0 && (narrow || n > 7) ? 'start' : 'middle' }, label(bins[i].start)));
  }
  return h('div', { class: 'plot-box' }, readout, svg,
    h('details', null, h('summary', null, 'Show as a table'), h('table', null,
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, step === WEEK ? 'Week starting' : 'Day (UTC)'), h('th', { scope: 'col', class: 'num' }, 'Changes'))),
      h('tbody', null, bins.slice().reverse().map((b) => h('tr', null, h('td', null, label(b.start)), h('td', { class: 'num' }, fmtNum(b.count))))))));
}

/** Labelled horizontal bars from zero, longest first. */
export function barList(rows) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return h('ul', { class: 'bars' }, rows.map((r) => h('li', null,
    r.href ? h('a', { href: r.href }, r.label) : h('span', null, r.label), h('strong', null, fmtNum(r.n)),
    s('svg', { viewBox: '0 0 100 8', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, s('rect', { class: 'mark', width: Math.max(0.6, (r.n / max) * 100).toFixed(1), height: 8 })))));
}
