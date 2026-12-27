// Overview: the state of everything we track on one page. Each number leads to the list behind it.
import { h, s } from '../dom.js';
import { fmtDate, fmtNum, iocName, chainLabel, timeEl, ts } from '../fmt.js';
import { writtenAddresses, needsReview, key } from '../data.js';
import { periodChart, barList } from '../charts.js';
import { LEVELS, severityOf, severityTag, levelRank } from '../severity.js';
import { pageHead, choice, chainFilter, clusterPill, contractLink, count, dataAge } from '../ui.js';

const DAY = 86400000;
const PERIODS = [['7', '7 days'], ['30', '30 days'], ['90', '90 days']];
const TYPES = [['domain', 'Domains'], ['url', 'Web addresses'], ['ipv4', 'IP addresses'], ['ipv6', 'IPv6 addresses'], ['xmr-wallet', 'Monero wallets'], ['btc-wallet', 'Bitcoin wallets']];
let period = '30'; // kept while the page is open, so coming back shows the same view

const panel = (title, children, opts = {}) => h('section', { class: ['panel', opts.cls] },
  h('div', { class: 'panel-head' }, h('h2', null, title), opts.link ? h('a', { href: opts.link[1] }, opts.link[0]) : null), children);

function stat(label, value, note, href) {
  return h('li', null, h('a', { href }, h('span', { class: 'stat-label' }, label), h('strong', null, fmtNum(value)), h('span', { class: 'stat-note' }, note)));
}

/** One bar split by level, with the same numbers in the list under it. */
function severityPanel(groups) {
  const total = groups.reduce((n, g) => n + g.n, 0);
  const bar = s('svg', { class: 'sev-bar', viewBox: '0 0 400 14', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  let x = 0;
  for (const g of groups) {
    if (!g.n) continue;
    const w = (g.n / total) * 400;
    bar.append(s('rect', { class: `fill-${g.id}`, x: x.toFixed(1), y: 0, width: Math.max(2, w - 2).toFixed(1), height: 14 }));
    x += w;
  }
  return panel('Operators by severity', [
    total ? bar : null,
    h('ul', { class: 'levels' }, groups.map((g) => h('li', null, h('a', { href: `#/clusters?severity=${g.id}` },
      severityTag(g.id), h('span', { class: 'rule' }, g.rule), h('strong', null, fmtNum(g.n)))))),
    h('p', { class: 'note' }, 'The level shows how recently an operator changed a confirmed contract. It does not measure damage.'),
  ]);
}

export function renderOverview(ctx) {
  const { d } = ctx;
  const now = ts(d.meta.generated_at);
  const contracts = d.contracts.filter(ctx.inChain);
  const events = d.events.filter(ctx.inChain);
  const iocs = d.iocs.filter((i) => ctx.inChain(i) && !i.type.startsWith('evm-') && !needsReview(i)); // the same set the IOCs page opens with
  const byOperator = new Map();
  for (const c of contracts) {
    if (!c.cluster_id) continue;
    if (!byOperator.has(c.cluster_id)) byOperator.set(c.cluster_id, []);
    byOperator.get(c.cluster_id).push(c);
  }
  const operators = [...byOperator].map(([id, list]) => ({ id, list, level: severityOf(list, d.meta.generated_at), last: Math.max(...list.map((c) => ts(c.last_seen) || 0)) }));
  const groups = LEVELS.map((l) => ({ ...l, n: operators.filter((o) => o.level === l.id).length }));
  const stored = iocs.filter((i) => i.current);
  const live = contracts.filter((c) => c.evidence === 'decoded' && c.status === 'active').length;
  const confirmed = contracts.filter((c) => c.evidence === 'decoded').length;

  const body = h('div', { class: 'board' });
  const draw = () => {
    const days = Number(period);
    const within = (e, from, to) => { const age = (now - ts(e.timestamp)) / DAY; return age >= from && age < to; };
    const current = events.filter((e) => within(e, 0, days));
    const before = events.filter((e) => within(e, days, days * 2)).length;
    const diff = current.length - before;
    const changesBy = new Map();
    for (const e of current) {
      const c = d.contractByKey.get(key(e.chain, e.contract));
      if (c && c.cluster_id) changesBy.set(c.cluster_id, (changesBy.get(c.cluster_id) || 0) + 1);
    }
    const chains = [...new Set(events.map((e) => e.chain))].map((c) => ({ label: chainLabel(c), n: current.filter((e) => e.chain === c).length }))
      .filter((r) => r.n).sort((a, b) => b.n - a.n);
    const urgent = operators.filter((o) => o.level === 'critical' || o.level === 'high')
      .sort((a, b) => levelRank(a.level) - levelRank(b.level) || (changesBy.get(b.id) || 0) - (changesBy.get(a.id) || 0) || b.last - a.last).slice(0, 8);
    const newest = writtenAddresses(d, events.slice(0, 400)).slice(0, 6);
    const written = new Map();
    for (const r of writtenAddresses(d, events)) if (!written.has(r.contract.cluster_id)) written.set(r.contract.cluster_id, r.ioc);

    body.replaceChildren(
      h('ul', { class: 'stats' },
        stat('Critical operators', groups[0].n, 'Changed in the last 7 days', '#/clusters?severity=critical'),
        stat('Addresses stored now', stored.length, `${fmtNum(iocs.length - stored.length)} more were replaced`, '#/iocs?current=1'),
        stat('Live contracts', live, `Of ${fmtNum(confirmed)} confirmed`, '#/contracts?status=active'),
        stat(`Changes in ${days} days`, current.length, diff === 0 ? `Same as the ${days} days before` : `${fmtNum(Math.abs(diff))} ${diff > 0 ? 'more' : 'fewer'} than the ${days} days before`, '#/latest')),
      h('div', { class: 'cols wide-right' },
        severityPanel(groups),
        panel('Contract changes', periodChart(current, d.meta.generated_at, days))),
      panel('Operators to look at first', urgent.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'urgent' },
        h('caption', { class: 'visually-hidden' }, 'Critical and high operators, most changes first'),
        h('thead', null, h('tr', null, ['Severity', 'Operator', 'Newest address', `Changes in ${days} days`, 'Last change'].map((t, i) => h('th', { scope: 'col', class: i === 3 ? 'num' : null }, t)))),
        h('tbody', null, urgent.map((o) => h('tr', null,
          h('td', null, severityTag(o.level)),
          h('th', { scope: 'row' }, clusterPill(d, o.id)),
          h('td', { class: 'mono addr' }, written.has(o.id) ? iocName(written.get(o.id)) : h('span', { class: 'faint' }, 'None found')),
          h('td', { class: 'num', 'data-label': `Changes in ${days} days` }, fmtNum(changesBy.get(o.id) || 0)),
          h('td', { 'data-label': 'Last change' }, timeEl(new Date(o.last).toISOString())))))))
        : h('p', { class: 'empty' }, 'No operator changed a confirmed contract in the last 30 days.'), { link: ['See all operators', '#/clusters'] }),
      h('div', { class: 'cols three' },
        panel('Newest addresses', newest.length ? h('ul', { class: 'newest' }, newest.map((r) => h('li', null,
          h('span', { class: 'mono' }, iocName(r.ioc)),
          h('span', { class: 'note' }, timeEl(r.event.timestamp), ' in ', contractLink(r.event.chain, r.event.contract))))) : h('p', { class: 'empty' }, 'No address read yet.'), { link: ['See the latest', '#/latest'] }),
        panel(`Changes by chain, ${days} days`, chains.length ? barList(chains) : h('p', { class: 'empty' }, 'No changes in this period.')),
        panel('Addresses stored now', barList(TYPES.map(([t, label]) => ({ label, n: stored.filter((i) => i.type === t).length, href: `#/iocs?type=${t}&current=1` })).filter((r) => r.n).sort((a, b) => b.n - a.n)), { link: ['See all IOCs', '#/iocs'] })));
  };
  draw();

  const age = dataAge(d.meta);
  return h('div', { class: 'page' },
    pageHead({
      title: 'Overview',
      sub: `Malware addresses hidden in public blockchains, and the operators who change them. Data from ${fmtDate(d.meta.generated_at)} UTC${age && age.state !== 'fresh' && !d.sample ? ', which is older than it should be' : ''}.`,
      actions: h('a', { class: 'btn btn-solid', href: '#/feeds' }, 'Get the data'),
    }),
    h('div', { class: 'filters' },
      h('div', { class: 'field period' }, h('span', null, 'Period'), choice('Period', PERIODS, period, (v) => { period = v; draw(); })),
      chainFilter(ctx), h('p', { class: 'sub filter-note' }, `${count(operators.length, 'operator')} and ${count(contracts.length, 'contract')} tracked`)),
    body);
}
