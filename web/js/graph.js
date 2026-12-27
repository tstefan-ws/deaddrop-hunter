// How an operator's wallets, contracts and addresses connect, drawn as columns read left to right.
// Contracts that lead to the same place fold into one card, and addresses fold by host, so an
// operator with forty contracts still fits. Pointing at a card lights up everything it leads to.
import { h, s } from './dom.js';
import { defang, shortHex, fmtNum, chainLabel, sanitize, ts, iocName } from './fmt.js';
import { ROLE_NAMES } from './ui.js';

const enc = encodeURIComponent;
const CARD = 48; const GAP = 14; const TOP = 44; const PAD = 20; const LINK = 100;
const WIDTH = { funder: 196, wallet: 196, contract: 206, address: 292 };
// Phones: narrower cards, shorter links, and columns that start at the top instead of the middle.
const NARROW = { funder: 164, wallet: 164, contract: 172, address: 292 };
const NARROW_LINK = 40;
const TITLES = { funder: 'Sends funds', wallet: 'Wallets', contract: 'Contracts', address: 'Addresses' };
const MAX_ROWS = 12;

const hostOf = (v) => v.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/|?#:]/)[0].toLowerCase();
const clip = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const uniq = (list) => [...new Set(list)];

/** Cards and links for one operator. `open` holds the ids of folded groups the reader has opened. */
export function buildClusterGraph(d, cluster, open = new Set()) {
  const contracts = d.contracts.filter((c) => c.cluster_id === cluster.id);
  const own = new Set(contracts.map((c) => c.address));
  const nodes = new Map();
  const links = new Map();
  const link = (a, b, live) => { const k = `${a}>${b}`; const old = links.get(k); links.set(k, { a, b, live: live || !!(old && old.live) }); };

  // addresses, one card per host (or per payout wallet)
  const hosts = new Map();
  for (const i of d.iocs) {
    if (i.cluster_id !== cluster.id || i.type.startsWith('evm-') || !i.contracts.some((c) => own.has(c))) continue;
    const payout = i.type.endsWith('-wallet');
    const id = `a:${payout ? i.value : i.type === 'ipv6' ? i.value : hostOf(i.value)}`;
    if (!hosts.has(id)) hosts.set(id, { id, payout, iocs: [] });
    hosts.get(id).iocs.push(i);
  }
  const ranked = [...hosts.values()].map((x) => ({ ...x, live: x.iocs.some((i) => i.current), last: Math.max(...x.iocs.map((i) => ts(i.last_seen) || 0)) }))
    .sort((a, b) => Number(b.payout) - Number(a.payout) || Number(b.live) - Number(a.live) || b.last - a.last);
  const showAll = open.has('a:more');
  const kept = showAll || ranked.length <= MAX_ROWS ? ranked : ranked.slice(0, MAX_ROWS - 1);
  const rest = ranked.slice(kept.length);
  const cardOf = new Map(); // contract address -> Map(card id -> still stored there)
  const attach = (id, list) => list.forEach((i) => i.contracts.forEach((c) => {
    if (!cardOf.has(c)) cardOf.set(c, new Map());
    cardOf.get(c).set(id, cardOf.get(c).get(id) || i.current);
  }));
  for (const x of kept) {
    const text = x.id.slice(2);
    const forms = uniq(x.iocs.map(iocName)).length;
    nodes.set(x.id, {
      id: x.id, col: 'address', kind: x.payout ? 'payout' : 'ioc', live: x.live,
      label: x.payout ? shortHex(sanitize(text), 8, 6) : clip(defang(text), 29),
      note: x.payout ? 'Gets mining money' : `${x.live ? 'Stored now' : 'Replaced'}${forms > 1 ? `, ${forms} forms` : ''}`,
      title: x.payout ? sanitize(text) : defang(text), href: `#/iocs?q=${enc(text)}`,
    });
    attach(x.id, x.iocs);
  }
  if (rest.length) {
    nodes.set('a:more', { id: 'a:more', col: 'address', kind: 'ioc', group: true, live: false, label: `${fmtNum(rest.length)} older addresses`, note: 'Show them', title: `${rest.length} older addresses` });
    attach('a:more', rest.flatMap((x) => x.iocs));
  }

  // contracts, folded when they share wallets and addresses
  const groups = new Map();
  for (const c of contracts) {
    const to = cardOf.get(c.address) || new Map();
    const sig = `${c.operator_wallets.slice().sort().join()}|${[...to.keys()].sort().join()}`;
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(c);
  }
  [...groups.values()].forEach((list) => {
    const gid = `g:${list[0].chain}:${list[0].address}`;
    const folded = list.length > 1 && !open.has(gid);
    for (const part of folded ? [list] : list.map((c) => [c])) {
      const c = part[0];
      const id = folded ? gid : `c:${c.chain}:${c.address}`;
      const live = part.some((x) => x.status === 'active' && x.evidence === 'decoded');
      const read = part.some((x) => cardOf.has(x.address));
      nodes.set(id, {
        id, col: 'contract', kind: 'contract', live, group: folded, from: gid,
        label: folded ? `${part.length} contracts` : shortHex(c.address),
        note: folded ? `${uniq(part.map((x) => chainLabel(x.chain))).join(', ')}${read ? '' : ', nothing read'}` : `${chainLabel(c.chain)}${read ? '' : ', nothing read'}`,
        title: folded ? `${part.length} contracts with the same connections` : `Contract ${c.address}`,
        href: folded ? null : `#/contracts/${enc(c.chain)}/${enc(c.address)}`,
      });
      for (const x of part) {
        x.operator_wallets.forEach((w) => link(`w:${w}`, id, live));
        for (const [a, now] of cardOf.get(x.address) || []) link(id, a, now);
      }
    }
  });

  // wallets, one card per address even when it is used on several chains
  const wanted = new Set([...cluster.wallets, ...contracts.flatMap((c) => c.operator_wallets)]);
  for (const a of wanted) {
    const found = d.wallets.filter((w) => w.address === a);
    if (found.some((w) => w.role === 'payout')) continue; // already an address card
    const w = found[0];
    const funder = !!w && w.role === 'funder';
    nodes.set(`w:${a}`, {
      id: `w:${a}`, col: funder ? 'funder' : 'wallet', kind: funder ? 'funder' : 'wallet', live: false,
      label: shortHex(a), note: w ? (found.length > 1 ? uniq(found.map((x) => chainLabel(x.chain))).join(', ') : ROLE_NAMES[w.role] || sanitize(w.role)) : 'Wallet',
      title: `Wallet ${a}`, href: w ? `#/wallets/${enc(w.chain)}/${enc(a)}` : null,
    });
    found.forEach((x) => x.funded_by.forEach((f) => link(`w:${f}`, `w:${a}`, false)));
  }
  return { nodes: [...nodes.values()], links: [...links.values()].filter((l) => l.a !== l.b && nodes.has(l.a) && nodes.has(l.b)) };
}

/** Columns left to right; each card settles near the average height of what it connects to. */
function layout(nodes, links, narrow) {
  const widths = narrow ? NARROW : WIDTH; const gap = narrow ? NARROW_LINK : LINK;
  const cols = ['funder', 'wallet', 'contract', 'address'].map((k) => [k, nodes.filter((n) => n.col === k)]).filter(([, l]) => l.length);
  const near = new Map(nodes.map((n) => [n.id, []]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  links.forEach((l) => { near.get(l.a).push(byId.get(l.b)); near.get(l.b).push(byId.get(l.a)); });
  const step = CARD + GAP;
  const rows = Math.max(...cols.map(([, l]) => l.length));
  const inner = rows * step - GAP;
  const place = (list) => { const start = narrow ? TOP : TOP + (inner - (list.length * step - GAP)) / 2; list.forEach((n, i) => { n.y = start + i * step; }); };
  let x = PAD;
  for (const [k, list] of cols) { list.forEach((n) => { n.x = x; n.w = widths[k]; }); x += widths[k] + gap; place(list); }
  for (let pass = 0; pass < 6; pass++) {
    for (const [, list] of pass % 2 ? cols : cols.slice().reverse()) {
      const want = new Map(list.map((n) => { const v = near.get(n.id); return [n, v.length ? v.reduce((t, m) => t + m.y, 0) / v.length : 1e6]; }));
      list.sort((a, b) => want.get(a) - want.get(b));
      place(list);
    }
  }
  return { cols, width: x - gap + PAD, height: TOP + inner + PAD };
}

const curve = (a, b) => {
  // Cards can be dragged past each other, so leave from whichever sides face.
  const right = b.x >= a.x + a.w / 2;
  const x1 = right ? a.x + a.w : a.x; const x2 = right ? b.x : b.x + b.w;
  const y1 = a.y + CARD / 2; const y2 = b.y + CARD / 2;
  const bend = Math.max(40, Math.abs(x2 - x1) * 0.5) * (right ? 1 : -1);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)}C${(x1 + bend).toFixed(1)} ${y1.toFixed(1)} ${(x2 - bend).toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
};

/** Everything on a path through `id`: what leads to it and what it leads to. */
function pathThrough(id, links) {
  const on = new Set([id]);
  const walk = (from, to) => {
    const queue = [id];
    while (queue.length) {
      const at = queue.pop();
      for (const l of links) if (l[from] === at && !on.has(l[to])) { on.add(l[to]); queue.push(l[to]); }
    }
  };
  walk('a', 'b');
  const forward = new Set(on);
  on.clear(); on.add(id);
  walk('b', 'a');
  return { on: new Set([...forward, ...on]), hit: (l) => (forward.has(l.a) && forward.has(l.b)) || (on.has(l.a) && on.has(l.b)) };
}

export function clusterGraph(d, cluster) {
  const fig = h('figure', { class: 'graph-fig' });
  const wrap = h('div', { class: 'graph-wrap' });
  const open = new Set();
  const narrow = window.matchMedia('(max-width: 700px)').matches;
  const reset = h('button', { class: 'btn', type: 'button', onclick: () => { open.clear(); draw(); } }, 'Reset');

  function draw(focusId) {
    const { nodes, links } = buildClusterGraph(d, cluster, open);
    if (!nodes.length) { wrap.replaceChildren(h('p', { class: 'empty' }, 'Nothing to draw yet.')); return; }
    const { cols, width, height } = layout(nodes, links, narrow);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const svg = s('svg', { class: narrow ? 'graph narrow' : 'graph', viewBox: `0 0 ${width} ${height}`, width, height, role: 'group', 'aria-label': `${nodes.length} cards and ${links.length} connections, from wallets to addresses. Tab moves between cards.` });
    for (const [k, list] of cols) svg.append(s('text', { class: 'col-title', x: list[0].x, y: 26 }, TITLES[k]));
    const gLinks = s('g', { 'aria-hidden': 'true' });
    const drawn = links.map((l) => {
      const el = s('path', { class: l.live ? 'link live' : 'link', d: curve(byId.get(l.a), byId.get(l.b)) });
      gLinks.append(el);
      return { l, el };
    });
    svg.append(gLinks);
    const cards = new Map();
    const light = (id) => {
      svg.classList.toggle('lit', !!id);
      const p = id ? pathThrough(id, links) : null;
      cards.forEach((g, k) => g.classList.toggle('on', !!p && p.on.has(k)));
      drawn.forEach(({ l, el }) => el.classList.toggle('on', !!p && p.hit(l)));
    };
    const move = (n, x, y) => {
      n.x = Math.min(width - n.w - 4, Math.max(4, x)); n.y = Math.min(height - CARD - 4, Math.max(4, y));
      cards.get(n.id).setAttribute('transform', `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
      drawn.forEach(({ l, el }) => { if (l.a === n.id || l.b === n.id) el.setAttribute('d', curve(byId.get(l.a), byId.get(l.b))); });
    };

    for (const n of nodes) {
      const act = () => {
        if (n.group) {
          open.add(n.id);
          draw(n.id);
        } else if (n.href) window.location.hash = n.href;
      };
      const g = s('g', {
        class: ['card', `k-${n.kind}`, n.group ? 'folded' : null], tabindex: '0', role: n.group ? 'button' : 'link',
        'aria-label': `${n.title}. ${n.note}${n.group ? '. Opens the group' : ''}`, transform: `translate(${n.x} ${n.y})`,
      },
      s('title', null, `${n.title}\n${n.note}`),
      n.group ? s('rect', { class: 'behind', x: 5, y: 5, width: n.w, height: CARD, rx: 10 }) : null,
      s('rect', { class: 'face', width: n.w, height: CARD, rx: 10 }),
      s('rect', { class: 'badge-bg', x: 9, y: 9, width: 30, height: 30, rx: 8 }),
      s('use', { class: 'icon', href: `#g-${n.kind}`, x: 15, y: 15, width: 18, height: 18 }),
      s('text', { class: n.group ? 'name words' : 'name', x: 49, y: 21 }, n.label),
      n.live ? s('circle', { class: 'dot', cx: 53, cy: 34, r: 4 }) : null,
      s('text', { class: 'note', x: n.live ? 62 : 49, y: 38 }, clip(n.note, Math.floor((n.w - 58) / 6.6))));

      // Drag to rearrange. A press that never moves is still a click.
      let drag = null; let dragged = false;
      g.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || ev.pointerType === 'touch') return; // touch scrolls the drawing
        drag = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, ox: n.x, oy: n.y, moved: false };
        g.setPointerCapture(ev.pointerId);
      });
      g.addEventListener('pointermove', (ev) => {
        if (!drag || ev.pointerId !== drag.id) return;
        const box = svg.getBoundingClientRect();
        const k = box.width ? width / box.width : 1;
        const dx = (ev.clientX - drag.sx) * k; const dy = (ev.clientY - drag.sy) * k;
        if (!drag.moved && Math.hypot(dx, dy) < 4) return;
        drag.moved = true;
        g.classList.add('dragging');
        move(n, drag.ox + dx, drag.oy + dy);
      });
      const end = (ev) => {
        if (!drag || ev.pointerId !== drag.id) return;
        dragged = drag.moved; drag = null;
        g.classList.remove('dragging');
      };
      g.addEventListener('pointerup', end);
      g.addEventListener('pointercancel', end);
      g.addEventListener('click', () => { if (dragged) { dragged = false; return; } act(); });
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); act(); return; }
        const step = ev.shiftKey ? 24 : 8;
        const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
        if (by) { ev.preventDefault(); move(n, n.x + by[0], n.y + by[1]); }
      });
      g.addEventListener('pointerenter', () => light(n.id));
      g.addEventListener('pointerleave', () => light(null));
      g.addEventListener('focus', () => light(n.id));
      g.addEventListener('blur', () => light(null));
      cards.set(n.id, g);
      svg.append(g);
    }
    wrap.replaceChildren(svg);
    if (focusId) {
      const first = nodes.find((n) => n.from === focusId) || nodes.find((n) => n.col === 'address');
      if (first) cards.get(first.id).focus({ preventScroll: true });
    }
  }
  draw();
  fig.append(wrap, h('figcaption', { class: 'graph-hint' },
    h('span', null, narrow ? 'Swipe sideways to see every column. Tap a card for its page, or a stacked card to open it. ' : 'Point at a card to follow its connections. Click a stacked card to open it, or drag cards to rearrange them. ', 'Dark lines lead to addresses that are stored now.'), reset));
  return fig;
}
