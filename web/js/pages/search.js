import { h } from '../dom.js';
import { sanitize, chainLabel, iocDisplay, timeEl, shortHex, fmtNum } from '../fmt.js';
import { pageHead, section, count, contractLink, walletLink, clusterPill, statusPill, currentState, operatorName, roleName } from '../ui.js';
import { diffValues, diffSummary } from '../diff.js';

const LIMIT = 50;

export function renderSearch(ctx) {
  const { d } = ctx;
  const q = (ctx.query.get('q') || '').trim();
  const input = document.getElementById('search-input');
  if (input && input.value !== q) input.value = q;
  const lq = q.toLowerCase();
  if (!lq) return h('div', { class: 'page' }, pageHead({ title: 'Search', sub: 'Type a domain, contract, wallet, transaction or operator name in the search box.' }));
  // People paste indicators in the safe form; match them against the live value too.
  const plain = lq.replace(/\[\.\]/g, '.').replace(/\[:\]/g, ':').replace(/^hxxp/, 'http');
  const has = (...xs) => xs.some((x) => { if (typeof x !== 'string') return false; const t = x.toLowerCase(); return t.includes(lq) || t.includes(plain); });

  const operators = d.clusters.filter((c) => has(c.id, c.name, operatorName(d, c.id), c.family));
  const iocs = d.iocs.filter((i) => !i.type.startsWith('evm-') && has(i.value, iocDisplay(i)));
  const contracts = d.contracts.filter((c) => has(c.address, c.family, c.cluster_id, c.latest_value_decoded, ...c.operator_wallets, ...c.tags));
  const wallets = d.wallets.filter((w) => has(w.address, w.label, w.cluster_id));
  const events = d.events.filter((e) => has(e.tx_hash, e.from, e.new_decoded));
  const total = operators.length + iocs.length + contracts.length + wallets.length + events.length;

  const block = (title, items, render) => (items.length ? section(`${title} (${fmtNum(items.length)})`, [
    h('ul', { class: 'items wide' }, items.slice(0, LIMIT).map((x) => h('li', null, render(x)))),
    items.length > LIMIT ? h('p', { class: 'sub' }, `Showing the first ${LIMIT}. Type more to narrow the search.`) : null]) : null);

  return h('div', { class: 'page' },
    pageHead({ title: `Results for “${sanitize(q)}”`, sub: total ? `${count(total, 'match', 'matches')}.` : 'Nothing matches. Try part of a domain, or a full wallet or contract.' }),
    block('Operators', operators, (c) => clusterPill(d, c.id)),
    block('Addresses', iocs, (i) => [h('a', { class: 'mono', href: `#/iocs?q=${encodeURIComponent(i.value)}` }, iocDisplay(i)), h('span', { class: 'states' }, currentState(i.current), clusterPill(d, i.cluster_id))]),
    block('Contracts', contracts, (c) => [contractLink(c.chain, c.address, true), h('span', { class: 'states' }, statusPill(c.status), chainLabel(c.chain))]),
    block('Wallets', wallets, (w) => [walletLink(d, w.chain, w.address, true), h('span', null, `${roleName(w.role)} on ${chainLabel(w.chain)}`)]),
    block('Changes', events, (e) => [
      diffSummary(diffValues(e.old_decoded, e.new_decoded)),
      h('span', { class: 'states' }, timeEl(e.timestamp), h('a', { class: 'mono', href: `#/contracts/${encodeURIComponent(e.chain)}/${encodeURIComponent(e.contract)}?tx=${encodeURIComponent(e.tx_hash)}` }, shortHex(sanitize(e.tx_hash), 10, 6)))]));
}
