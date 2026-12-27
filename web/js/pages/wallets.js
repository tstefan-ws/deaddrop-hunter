import { h } from '../dom.js';
import { sanitize, timeEl, chainLabel, explorerLink, fmtNum, ts } from '../fmt.js';
import { key, walletEvents, maxBlock } from '../data.js';
import { sortableTable } from '../table.js';
import { activityChart } from '../charts.js';
import { watchlist } from '../store.js';
import { knownOperator } from '../known.js';
import {
  pageHead, hero, section, split, kv, tabs, selectFilter, chainFilter, searchField, count, clusterPill, clusterHref, operatorName,
  walletLink, watchButton, copyButton, roleName, notFound,
} from '../ui.js';
import { syncQuery, timeline, contractTable } from './contracts.js';

export const operatorTabs = (on) => tabs('Operator views', [['Operators', '#/clusters', on === 'clusters'], ['Wallets', '#/wallets', on === 'wallets']]);
const trackedTag = () => h('span', { class: 'tag', title: 'We scan every transaction this wallet sends' }, 'Tracked');
const label = (w) => (/auto-detected/.test(w.label) ? '' : sanitize(w.label));

export function renderWallets(ctx) {
  const { d, query, inChain } = ctx;
  const rows = d.wallets.filter(inChain);
  const st = { q: query.get('q') || '', role: query.get('role') || '', watched: query.get('watched') || '' };
  const table = sortableTable({
    caption: 'Wallets',
    sort: { key: 'last', dir: 'desc' },
    columns: [
      { key: 'addr', label: 'Wallet', sort: (w) => w.address, render: (w) => h('span', { class: 'states' }, walletLink(d, w.chain, w.address), w.watched ? trackedTag() : null) },
      { key: 'op', label: 'Operator', cls: 'wrap-mid', sort: (w) => operatorName(d, w.cluster_id), render: (w) => clusterPill(d, w.cluster_id) },
      { key: 'role', label: 'What it does', sort: (w) => roleName(w.role), render: (w) => roleName(w.role) },
      { key: 'label', label: 'Our note', sort: label, cls: 'wrap', render: label },
      { key: 'chain', label: 'Chain', sort: (w) => chainLabel(w.chain), render: (w) => chainLabel(w.chain) },
      { key: 'contracts', label: 'Contracts', num: true, sort: (w) => w.contracts.length, render: (w) => fmtNum(w.contracts.length) },
      { key: 'tx', label: 'Changes sent', num: true, sort: (w) => w.tx_count, render: (w) => fmtNum(w.tx_count) },
      { key: 'last', label: 'Last seen', sort: (w) => ts(w.last_seen) || 0, render: (w) => timeEl(w.last_seen, false) },
      { key: 'watch', label: '', render: (w) => watchButton(d, 'wallet', w.chain, w.address, { cls: 'btn btn-quiet', short: true }) },
    ],
  });
  const status = h('p', { role: 'status', class: 'sub' });
  const apply = () => {
    const q = st.q.trim().toLowerCase();
    const out = rows.filter((w) => (!st.role || w.role === st.role) && (!st.watched || w.watched)
      && (!q || [w.address, w.label, w.cluster_id || '', operatorName(d, w.cluster_id), ...w.contracts].some((x) => x.toLowerCase().includes(q))));
    table.update(out);
    status.textContent = `Showing ${fmtNum(out.length)} of ${count(rows.length, 'wallet')}.`;
    syncQuery('#/wallets', st);
  };
  const box = h('input', { type: 'checkbox', checked: !!st.watched });
  box.addEventListener('change', () => { st.watched = box.checked ? '1' : ''; apply(); });
  const roles = [...new Set(rows.map((w) => w.role))].sort().map((r) => [r, roleName(r)]);
  apply();
  return h('div', { class: 'page' },
    pageHead({ title: 'Operators', sub: 'The wallets behind the contracts: some create them, some change them, and some collect the money.' }),
    operatorTabs('wallets'),
    h('div', { class: 'filters' },
      searchField('Search', 'Wallet, contract, note', st.q, (v) => { st.q = v; apply(); }),
      selectFilter('What it does', [['', 'Anything'], ...roles], st.role, (v) => { st.role = v; apply(); }),
      chainFilter(ctx),
      h('label', { class: 'check' }, box, 'Only wallets we track')),
    status, table.el);
}

export function renderWallet(ctx, chain, address) {
  const { d } = ctx;
  const w = d.walletByKey.get(key(chain, address));
  if (!w) return notFound('Wallet', address);
  const events = walletEvents(d, w);
  const item = watchlist.all().find((i) => i.kind === 'wallet' && i.chain === chain && i.address === address);
  const seenBlock = item ? item.seenBlock || 0 : undefined;
  if (item) watchlist.markSeen('wallet', chain, address, maxBlock(events));

  // contracts it controls (or, for payout wallets, whose settings name it)
  const payout = w.role === 'payout';
  const linked = d.contracts.filter((c) => (payout || c.chain === chain) && (w.contracts.includes(c.address) || c.operator_wallets.includes(w.address)));
  const table = contractTable(d, 'Contracts of this wallet', { operator: false, watch: false });
  table.update(linked);
  const funds = d.wallets.filter((x) => x.funded_by.includes(w.address));
  const wallets = (list) => list.map(([c, a]) => h('div', null, walletLink(d, c, a, true)));
  const known = knownOperator(w.cluster_id);
  const RECENT = 30;

  return h('div', null,
    hero({
      back: ['All wallets', '#/wallets'],
      lead: `Wallet on ${chainLabel(chain)}`,
      title: sanitize(address), long: true,
      about: [
        payout ? `Mining money goes to this wallet. ${count(linked.length, 'contract names', 'contracts name')} it. ` : `This wallet is linked to ${count(linked.length, 'contract')}. `,
        'It belongs to ', h('a', { href: clusterHref(w.cluster_id || '') }, known ? known.name : operatorName(d, w.cluster_id)), '.'],
      actions: [copyButton(address, 'the wallet', 'Copy wallet', 'btn btn-solid'), watchButton(d, 'wallet', chain, address, { cls: 'btn btn-line' })],
      aside: activityChart(events, { endIso: d.meta.generated_at, title: 'Changes by this wallet', caption: 'Changes linked to this wallet over time.' }),
    }),
    h('div', { class: 'page' }, split([
      section(payout ? 'Contracts that pay this wallet' : 'Its contracts', table.el),
      section(events.length > RECENT ? `Latest ${RECENT} of ${fmtNum(events.length)} changes` : 'Every change', timeline(d, events.slice(0, RECENT), { seenBlock, showContract: true, compact: true })),
    ], [
      h('h2', null, 'Details'),
      kv([
        ['What it does', roleName(w.role)],
        ['Our note', label(w)],
        ['Tracking', w.watched ? 'We scan every transaction it sends' : 'Found through its contracts'],
        ['Changes sent', fmtNum(w.tx_count)],
        ['First seen', timeEl(w.first_seen)],
        ['Last seen', timeEl(w.last_seen)],
        ['Gets funds from', w.funded_by.length ? wallets(w.funded_by.map((f) => [chain, f])) : null],
        ['Sends funds to', funds.length ? wallets(funds.map((x) => [x.chain, x.address])) : null],
        ['Elsewhere', explorerLink(chain, 'address', address, `${chainLabel(chain)} explorer`)],
      ]),
    ])));
}
