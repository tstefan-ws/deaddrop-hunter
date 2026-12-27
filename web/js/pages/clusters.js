// Operators: contracts and wallets grouped by the wallet that controls them.
import { h, extLink } from '../dom.js';
import { sanitize, timeEl, fmtDate, fmtSpan, chainLabel, fmtNum, iocName, ts } from '../fmt.js';
import { addressRuns, key } from '../data.js';
import { sortableTable } from '../table.js';
import { activityChart, spanBar } from '../charts.js';
import { clusterGraph } from '../graph.js';
import { knownOperator } from '../known.js';
import { LEVELS, severityOf, severityTag, levelRank } from '../severity.js';
import {
  pageHead, hero, section, split, kv, choice, selectFilter, chainFilter, searchField, count, newPill, clusterPill, operatorName,
  contractLink, walletLink, watchButton, roleName, notFound,
} from '../ui.js';
import { contractTable, iocItems, syncQuery, timeline } from './contracts.js';
import { operatorTabs } from './wallets.js';

function summarise(d, cl) {
  const contracts = d.contracts.filter((c) => c.cluster_id === cl.id);
  const confirmed = contracts.filter((c) => c.evidence === 'decoded');
  return {
    cl, name: operatorName(d, cl.id), known: knownOperator(cl.id), contracts, confirmed,
    severity: severityOf(contracts, d.meta.generated_at),
    changes: contracts.reduce((n, c) => n + c.update_count, 0),
    live: confirmed.some((c) => c.status === 'active'),
  };
}

export function renderClusters(ctx) {
  const { d, query } = ctx;
  const rows = d.clusters.filter((c) => !ctx.chain || c.chains.includes(ctx.chain)).map((c) => summarise(d, c));
  const st = { q: query.get('q') || '', show: query.get('show') || '', severity: levelRank(query.get('severity')) >= 0 ? query.get('severity') : '' };
  const table = sortableTable({
    caption: 'Operators',
    sort: { key: 'last', dir: 'desc' },
    columns: [
      { key: 'name', label: 'Operator', cls: 'wrap', sort: (r) => r.name, render: (r) => h('span', { class: 'states' }, clusterPill(d, r.cl.id), newPill(r.cl.new, r.cl.discovered_at)) },
      { key: 'severity', label: 'Severity', sort: (r) => levelRank(r.severity), render: (r) => severityTag(r.severity) },
      { key: 'confirmed', label: 'Confirmed', num: true, sort: (r) => r.confirmed.length, render: (r) => fmtNum(r.confirmed.length) },
      { key: 'possible', label: 'Not confirmed', num: true, sort: (r) => r.contracts.length - r.confirmed.length, render: (r) => fmtNum(r.contracts.length - r.confirmed.length) },
      { key: 'changes', label: 'Changes', num: true, sort: (r) => r.changes, render: (r) => fmtNum(r.changes) },
      { key: 'chain', label: 'Chains', cls: 'wrap-mid', sort: (r) => r.cl.chains.map(chainLabel).join(', '), render: (r) => r.cl.chains.map(chainLabel).join(', ') },
      { key: 'last', label: 'Last change', sort: (r) => ts(r.cl.last_seen) || 0, render: (r) => timeEl(r.cl.last_seen, false) },
    ],
  });
  const status = h('p', { role: 'status', class: 'sub' });
  // Operators without a confirmed contract are all "Info", so that level needs the full list.
  const show = st.show || (st.severity === 'info' ? 'all' : 'confirmed');
  st.show = show;
  const apply = () => {
    const q = st.q.trim().toLowerCase();
    const out = rows.filter((r) => (st.show === 'all' || (st.show === 'named' ? r.known : r.confirmed.length))
      && (!st.severity || r.severity === st.severity)
      && (!q || [r.name, r.cl.id, r.cl.name, r.cl.family, ...r.cl.wallets, ...r.cl.contracts].some((x) => x.toLowerCase().includes(q))));
    table.update(out);
    status.textContent = `Showing ${fmtNum(out.length)} of ${count(rows.length, 'operator')}.`;
    syncQuery('#/clusters', { q: st.q, severity: st.severity, show: st.show === 'confirmed' ? '' : st.show });
  };
  apply();
  return h('div', { class: 'page' },
    pageHead({ title: 'Operators', sub: 'We group contracts by the wallet that controls them. A name appears only when a public report supports it, or when we gave a nickname and say so.' }),
    operatorTabs('clusters'),
    choice('Which operators', [['confirmed', 'With confirmed contracts'], ['named', 'With a name'], ['all', 'All']], show, (v) => { st.show = v; apply(); }),
    h('div', { class: 'filters' }, searchField('Search', 'Name, wallet, contract', st.q, (v) => { st.q = v; apply(); }),
      selectFilter('Severity', [['', 'All levels'], ...LEVELS.map((l) => [l.id, l.name])], st.severity, (v) => { st.severity = v; apply(); }), chainFilter(ctx)),
    status, table.el);
}

/** How long each address stayed in the operator's busiest contract. */
function lifetimes(d, contracts) {
  const RECENT = 8;
  const busiest = contracts.map((c) => [c, addressRuns(d, d.eventsByContract.get(key(c.chain, c.address)) || [])]).sort((a, b) => b[1].length - a[1].length)[0];
  if (!busiest || busiest[1].length < 3) return null;
  const [contract, runs] = busiest;
  const shown = runs.slice(0, RECENT);
  const max = Math.max(...shown.map((r) => r.ms || 0));
  const ended = shown.filter((r) => r.ms !== null);
  const shortest = ended.length ? Math.min(...ended.map((r) => r.ms)) : null;
  return section('How long each address lasted', [
    h('p', { class: 'sub' }, `The last ${shown.length} addresses in contract `, contractLink(contract.chain, contract.address), '. Times are UTC.',
      shortest !== null && shortest < 3 * 3600000 ? ` One was replaced after only ${fmtSpan(shortest)}.` : ''),
    h('ol', { class: 'runs' }, shown.map((r) => h('li', null,
      timeEl(r.from),
      h('span', { class: 'mono' }, iocName(r.ioc)),
      r.ms === null ? h('strong', null, 'Still stored') : h('span', { class: 'run' }, spanBar(r.ms, max), fmtSpan(r.ms)))))]);
}

export function renderCluster(ctx, id) {
  const { d } = ctx;
  const cl = d.clusterById.get(id);
  if (!cl) return notFound('Operator', id);
  const { known, name, contracts, confirmed, changes, severity } = summarise(d, cl);
  const wallets = d.wallets.filter((w) => w.cluster_id === id);
  const events = d.events.filter((e) => { const c = d.contractByKey.get(key(e.chain, e.contract)); return c && c.cluster_id === id; });
  const iocs = d.iocs.filter((i) => i.cluster_id === id && !i.type.startsWith('evm-'));
  const table = contractTable(d, 'Contracts of this operator', { operator: false });
  table.update(contracts);
  const unchecked = contracts.length - confirmed.length;
  const live = confirmed.filter((c) => c.status === 'active').length;
  const main = wallets.find((w) => w.role === 'operator') || wallets[0];
  const runs = lifetimes(d, confirmed);

  return h('div', null,
    hero({
      back: ['All operators', '#/clusters'],
      title: name, long: name.length > 24,
      about: known ? known.about : 'We found no public report that names this operator. We group these contracts because the same wallet controls them.',
      actions: main ? [watchButton(d, 'wallet', main.chain, main.address, { cls: 'btn btn-solid' })] : null,
      aside: activityChart(events, { endIso: d.meta.generated_at, title: 'Changes by this operator', caption: 'Changes by this operator over time.' }),
    }),
    h('div', { class: 'page' }, split([
      h('p', { class: 'statement' }, h('strong', null, `${count(changes, 'change')} since ${fmtDate(cl.first_seen, false)}.`),
        ` The last one was on ${fmtDate(cl.last_seen, false)}. ${live ? `${count(live, 'confirmed contract is', 'confirmed contracts are')} live now.` : 'No confirmed contract is live now.'}`,
        unchecked ? ` ${count(unchecked, 'linked contract is', 'linked contracts are')} not confirmed yet.` : ''),
      runs || section('Latest changes', timeline(d, events.slice(0, 5), { showContract: true, compact: true })),
      known && known.advice ? h('p', { class: 'warning' }, h('strong', null, known.advice[0]), ` ${known.advice[1]}`) : null,
    ], [
      known && known.sources.length ? [h('h2', null, 'Who reports this'),
        h('ul', { class: 'items' }, known.sources.map(([who, url, what]) => h('li', null, extLink(url, who), h('span', null, what))))] : null,
      known && known.nickname ? [h('h2', null, 'About the name'), h('p', null, 'This is our own nickname, not a published name.')] : null,
      h('h2', null, wallets.length === 1 ? 'Wallet' : 'Wallets'),
      wallets.length ? h('ul', { class: 'items' }, wallets.map((w) => h('li', null, walletLink(d, w.chain, w.address, true), h('span', null, `${roleName(w.role)} on ${chainLabel(w.chain)}`)))) : h('p', { class: 'empty' }, 'No wallet known.'),
      h('h2', null, 'Addresses'), iocItems(iocs.slice().sort((a, b) => Number(b.current) - Number(a.current)).slice(0, 3)),
      iocs.length ? h('p', null, h('a', { href: `#/iocs?cluster=${encodeURIComponent(id)}` }, `See all ${fmtNum(iocs.length)} in IOCs`)) : null,
      kv([['Severity', [severityTag(severity), ` ${LEVELS[levelRank(severity)].rule}`]], ['Type', sanitize(cl.family)], ['Group id', h('span', { class: 'mono' }, sanitize(id))]]),
    ]),
    section('How it connects', clusterGraph(d, cl)),
    section('Its contracts', table.el)));
}
