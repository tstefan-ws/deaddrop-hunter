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
