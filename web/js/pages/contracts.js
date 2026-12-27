import { h, extLink } from '../dom.js';
import { sanitize, defang, timeEl, fmtDate, chainLabel, explorerLink, fmtNum, iocName, ts, blockWord, isAddrFor, RE_CHAIN } from '../fmt.js';
import { key, maxBlock, addressOf } from '../data.js';
import { sortableTable } from '../table.js';
import { activityChart } from '../charts.js';
import { diffValues, diffBlock, diffSummary, pretty } from '../diff.js';
import { watchlist } from '../store.js';
import { knownOperator } from '../known.js';
import {
  pageHead, hero, section, split, kv, choice, selectFilter, chainFilter, searchField, count, statusPill, evidencePill, reviewPill, newPill,
  dualUsePill, currentState, clusterPill, operatorName, contractLink, contractCell, walletLink, txLink, watchButton, copyButton, iocCopy, notFound,
} from '../ui.js';

/** Keep list filters in the URL without triggering a re-render. */
export function syncQuery(base, params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v === true ? '1' : v);
  const qs = q.toString();
  try { history.replaceState(null, '', `${base}${qs ? `?${qs}` : ''}`); } catch { /* ignore */ }
}

/** The address a contract holds now, or null. */
function storedAddress(d, c) {
  return addressOf(d, { contract: c.address, new_decoded: c.latest_value_decoded });
}

const clip = (t, n = 60) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

function storesCell(d, c) {
  const ioc = c.evidence === 'candidate' ? null : storedAddress(d, c); // a sentence is shown as it was written
  if (ioc) return h('span', { class: 'mono' }, clip(iocName(ioc)));
  if (c.evidence === 'candidate' && !c.latest_value_decoded) return h('span', { class: 'faint' }, 'Nothing read yet');
  return h('span', { class: 'mono' }, clip(defang(c.latest_value_decoded || '')) || h('span', { class: 'faint' }, 'Empty'));
}

/** One set of contract columns for every page that lists them. */
export function contractTable(d, caption, { operator = true, watch = true } = {}) {
  return sortableTable({
    caption,
    sort: { key: 'last', dir: 'desc' },
    columns: [
      { key: 'stores', label: 'Stores now', cls: 'wrap', sort: (c) => { const i = storedAddress(d, c); return i ? i.value : ''; }, render: (c) => storesCell(d, c) },
      { key: 'addr', label: 'Contract', sort: (c) => c.address, render: (c) => contractCell(c.chain, c.address) },
      { key: 'status', label: 'State', sort: (c) => c.status, render: (c) => h('span', { class: 'states' }, statusPill(c.status), newPill(c.new, c.discovered_at), evidencePill(c.evidence, c.latest_value_decoded)) },
      operator ? { key: 'op', label: 'Operator', cls: 'wrap-mid', sort: (c) => operatorName(d, c.cluster_id), render: (c) => clusterPill(d, c.cluster_id) } : null,
      { key: 'updates', label: 'Changes', num: true, sort: (c) => c.update_count, render: (c) => fmtNum(c.update_count) },
      { key: 'last', label: 'Last change', sort: (c) => ts(c.last_seen) || 0, render: (c) => timeEl(c.last_seen, false) },
      watch ? { key: 'watch', label: '', render: (c) => watchButton(d, 'contract', c.chain, c.address, { cls: 'btn btn-quiet', short: true }) } : null,
    ].filter(Boolean),
  });
}

const SHOW = { possible: 'candidate', confirmed: 'decoded' };

export function renderContracts(ctx) {
  const { d, query, inChain } = ctx;
  const rows = d.contracts.filter(inChain);
  const st = {
    q: query.get('q') || '', status: query.get('status') || '', cluster: query.get('cluster') || '', family: query.get('family') || '',
    code: query.get('code') || '', new: query.get('new') === '1', show: query.get('show') || '',
  };
  // A link that asks for something specific should not hide part of the answer.
  if (!st.show && (st.q || st.cluster || st.family || st.code || st.new)) st.show = 'all';
  const table = contractTable(d, 'Contracts');
  const status = h('p', { role: 'status', class: 'sub' });
  const searchable = (c) => [c.address, c.family, c.cluster_id || '', operatorName(d, c.cluster_id), c.decoder, c.code_hash, ...c.operator_wallets, ...c.tags, c.latest_value_decoded || '', defang(c.latest_value_decoded || '')].join(' ').toLowerCase();
  const text = new Map(rows.map((c) => [c, searchable(c)]));
  const apply = () => {
    const q = st.q.trim().toLowerCase();
    const want = SHOW[st.show || 'confirmed'];
    const out = rows.filter((c) => (!want || c.evidence === want) && (!st.status || c.status === st.status)
      && (!st.cluster || c.cluster_id === st.cluster) && (!st.family || c.family === st.family) && (!st.code || c.code_hash === st.code) && (!st.new || c.new) && (!q || text.get(c).includes(q)));
    table.update(out);
    status.textContent = `Showing ${fmtNum(out.length)} of ${count(rows.length, 'contract')}.`;
    syncQuery('#/contracts', { ...st, show: st.show === 'confirmed' ? '' : st.show });
  };
  const by = (e) => rows.filter((c) => c.evidence === e).length;
  const operators = [...new Set(rows.map((c) => c.cluster_id).filter(Boolean))].map((id) => [id, operatorName(d, id)]).sort((a, b) => a[1].localeCompare(b[1]));
  const families = [...new Set(rows.map((c) => c.family))].sort().map((f) => [f, sanitize(f)]);
  const newBox = h('input', { type: 'checkbox', checked: st.new });
  newBox.addEventListener('change', () => { st.new = newBox.checked; apply(); });
  apply();
  return h('div', { class: 'page' },
    pageHead({ title: 'Contracts', sub: 'Contracts and accounts that hold a hidden address or settings for malware. Confirmed means we have read the value ourselves.' }),
    choice('Which contracts', [['confirmed', `Confirmed ${fmtNum(by('decoded'))}`], ['possible', `Not confirmed ${fmtNum(by('candidate'))}`], ['all', 'All']], st.show || 'confirmed', (v) => { st.show = v; apply(); }),
    h('div', { class: 'filters' },
      searchField('Search', 'Address, wallet, stored value', st.q, (v) => { st.q = v; apply(); }),
      selectFilter('State', [['', 'Any state'], ['active', 'Live'], ['dormant', 'Quiet']], st.status, (v) => { st.status = v; apply(); }),
      selectFilter('Operator', [['', 'All operators'], ...operators], st.cluster, (v) => { st.cluster = v; apply(); }),
      selectFilter('Type', [['', 'All types'], ...families], st.family, (v) => { st.family = v; apply(); }),
      chainFilter(ctx),
      h('label', { class: 'check' }, newBox, `New in the last ${d.meta.new_window_hours} hours`)),
    status, table.el);
}

function valuePanel(c) {
  const val = c.latest_value_decoded;
  const raw = c.latest_value_raw ? h('details', null, h('summary', null, 'Bytes on the blockchain'), h('pre', null, sanitize(c.latest_value_raw))) : null;
  if (!val) return [h('p', { class: 'empty' }, 'We have not been able to read a value from this contract.'), raw];
  const safe = defang(pretty(val));
  return [
    h('pre', { tabindex: '0', 'aria-label': 'Stored value, safe form' }, safe),
    h('div', { class: 'btn-row' }, copyButton(safe, 'the safe form', 'Copy safe form'), copyButton(val, 'the live value', 'Copy live value')),
    raw];
}

export function timeline(d, events, opts = {}) {
  if (!events.length) return h('p', { class: 'empty' }, 'No changes recorded.');
  return h('ol', { class: 'timeline' }, events.map((e) => {
    const diff = diffValues(e.old_decoded, e.new_decoded);
    const fresh = opts.seenBlock !== undefined && e.block > opts.seenBlock;
    return h('li', { class: opts.target === e.tx_hash ? 'target' : null },
      h('div', { class: 'when' }, timeEl(e.timestamp), fresh ? h('span', { class: 'tag tag-new' }, 'New') : null),
      h('div', { class: 'what' },
        opts.compact ? diffSummary(diff) : diffBlock(diff),
        h('p', { class: 'meta' },
          opts.showContract ? h('span', null, 'Contract ', contractLink(e.chain, e.contract)) : null,
          h('span', null, 'By ', e.from ? walletLink(d, e.chain, e.from) : 'unknown wallet'),
          h('span', null, 'Transaction ', txLink(e.chain, e.tx_hash))),
        opts.compact ? null : h('details', null, h('summary', null, 'Technical details'),
          h('p', { class: 'meta' }, h('span', null, `${blockWord(e.chain)} ${fmtNum(e.block)}`), e.selector ? h('span', { class: 'mono' }, `selector ${sanitize(e.selector)}`) : null),
          e.old_raw ? h('pre', null, `old: ${sanitize(e.old_raw)}`) : null,
          h('pre', null, `new: ${sanitize(e.new_raw)}`))));
  }));
}

export function iocItems(iocs) {
  if (!iocs.length) return h('p', { class: 'empty' }, 'No addresses found.');
  // One host is often recorded both bare and as a web address; here it needs one line.
  const seen = new Set();
  const once = iocs.filter((i) => { const n = iocName(i); if (seen.has(n)) return false; seen.add(n); return true; });
  return h('ul', { class: 'items' }, once.sort((a, b) => Number(b.current) - Number(a.current) || (ts(b.last_seen) || 0) - (ts(a.last_seen) || 0)).map((i) => h('li', null,
    h('span', { class: 'mono' }, iocName(i)),
    h('span', { class: 'states' }, currentState(i.current), dualUsePill(i.dual_use), reviewPill(i), iocCopy(i)))));
}

export function renderContract(ctx, chain, address) {
  const { d, query } = ctx;
  const c = d.contractByKey.get(key(chain, address));
  if (!c) return notFound('Contract', address);
  const events = d.eventsByContract.get(key(chain, address)) || [];
  const item = watchlist.all().find((i) => i.kind === 'contract' && i.chain === chain && i.address === address);
  const seenBlock = item ? item.seenBlock || 0 : undefined;
  if (item) watchlist.markSeen('contract', chain, address, maxBlock(events));
  const target = query.get('tx') || '';
  const stored = c.evidence === 'candidate' ? null : storedAddress(d, c);
  const known = knownOperator(c.cluster_id);
  const iocs = (d.iocsByContract.get(address) || []).filter((i) => !i.type.startsWith('evm-'));
  const kin = c.code_hash ? d.contracts.filter((x) => x.code_hash === c.code_hash && x !== c) : [];
  const state = c.evidence === 'candidate' && c.latest_value_decoded
    ? 'Needs review: what we read here looks harmless, such as a sentence that names a website or a test address. '
    : c.evidence === 'candidate'
    ? (c.reported_by ? `Not confirmed: ${sanitize(c.reported_by.source)} reports this contract, but we could not read what it holds. ` : 'Not confirmed: a known operator created or called this contract, but we have not read an address from it. ')
    : c.status === 'active' ? 'This contract is live. ' : 'This contract has been quiet for 30 days or more. ';

  const page = h('div', null,
    hero({
      back: ['All contracts', '#/contracts'],
      lead: stored ? `Stored now in this ${chainLabel(chain)} contract` : `Contract on ${chainLabel(chain)}`,
      title: stored ? iocName(stored) : sanitize(address), long: !stored || iocName(stored).length > 24,
      about: [state, `It has changed ${count(c.update_count, 'time')} since ${fmtDate(c.first_seen, false)}. The operator is `, h('a', { href: `#/clusters/${encodeURIComponent(c.cluster_id || '')}` }, known ? known.name : operatorName(d, c.cluster_id)), '.'],
      facts: stored ? [['Contract', h('span', { class: 'mono' }, sanitize(address))]] : null,
      actions: [
        stored ? copyButton(iocName(stored), 'the address', 'Copy address', 'btn btn-solid') : copyButton(address, 'the contract', 'Copy contract', 'btn btn-solid'),
        watchButton(d, 'contract', chain, address, { cls: 'btn btn-line' }),
      ],
      aside: activityChart(events, { endIso: d.meta.generated_at, title: 'Changes to this contract', caption: 'Changes to this contract over time.' }),
    }),
    h('div', { class: 'page' }, split([
      section('Stored value', valuePanel(c)),
      section('Every change', timeline(d, events, { seenBlock, target })),
    ], [
      h('h2', null, 'Details'),
      kv([
        ['State', h('span', { class: 'states' }, statusPill(c.status), newPill(c.new, c.discovered_at), evidencePill(c.evidence, c.latest_value_decoded))],
        ['Wallets that change it', c.operator_wallets.length ? c.operator_wallets.map((w) => h('div', null, walletLink(d, chain, w, true))) : null],
        ['First seen', timeEl(c.first_seen)],
        ['Last change', timeEl(c.last_seen)],
        ['Type', sanitize(c.family)],
        // Contracts compiled from one source are byte-identical, so a shared code hash links
        // a redeploy to its family across wallets and chains.
        ['Same code', kin.length ? h('a', { href: `#/contracts?code=${encodeURIComponent(c.code_hash)}` }, count(kin.length, 'other contract')) : null],
        ['Code hash', c.code_hash ? h('span', { class: 'mono' }, sanitize(c.code_hash)) : null],
        ['Decoder', h('span', { class: 'mono' }, sanitize(c.decoder))],
        ['Selectors', c.selectors.length ? h('span', { class: 'mono' }, c.selectors.map(sanitize).join(', ')) : null],
        ['Reported by', c.reported_by ? h('span', null, extLink(c.reported_by.url, sanitize(c.reported_by.source)), c.reported_by.name ? `, as ${sanitize(c.reported_by.name)}` : '') : null],
        ['Found by', c.hunt_ids.length ? c.hunt_ids.map(sanitize).join(', ') : null],
        ['Tags', c.tags.length ? c.tags.map(sanitize).join(', ') : null],
        ['Elsewhere', h('span', { class: 'links' }, explorerLink(chain, 'address', address, `${chainLabel(chain)} explorer`),
          !d.sample && RE_CHAIN.test(chain) && isAddrFor(chain, address) ? h('a', { href: `./feeds/api/v1/contracts/${chain}/${address}.json` }, 'This contract as JSON') : null)],
      ]),
      h('h2', null, 'Addresses it has held'), iocItems(iocs),
    ])));

  if (target) requestAnimationFrame(() => { const el = page.querySelector('li.target'); if (el) el.scrollIntoView({ block: 'center' }); });
  return page;
}
