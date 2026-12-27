import { h, downloadBlob } from '../dom.js';
import { sanitize, timeEl, fmtNum, iocDisplay, ts, str } from '../fmt.js';
import { sortableTable } from '../table.js';
import {
  pageHead, choice, selectFilter, chainFilter, searchField, count, clusterPill, operatorName, contractCell, dualUsePill, reviewPill, newPill, currentState, iocCopy, copyButton,
} from '../ui.js';
import { syncQuery } from './contracts.js';
import { needsReview } from '../data.js';

// CSV cell: quote, and neutralise spreadsheet formula injection (values are attacker-controlled).
function csvCell(v) {
  let t = str(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return `"${t.replace(/"/g, '""')}"`;
}

const TYPE_NAMES = {
  domain: 'Domain', url: 'Web address', ipv4: 'IP address', ipv6: 'IPv6 address', 'evm-contract': 'Contract', 'evm-wallet': 'Wallet',
  'xmr-wallet': 'Monero wallet', 'btc-wallet': 'Bitcoin wallet', hash: 'File hash', sha256: 'File hash',
};
const typeName = (t) => (Object.hasOwn(TYPE_NAMES, t) ? TYPE_NAMES[t] : sanitize(t));
const isAccount = (i) => i.type.startsWith('evm-');
const VIEWS = {
  '': (i) => !isAccount(i) && !needsReview(i),
  review: needsReview,
  accounts: isAccount,
  all: () => true,
};

const EXPORTS = [
  ['./feeds/txt/domains.txt', 'Domains', 'Text blocklist, one per line'],
  ['./feeds/txt/ipv4.txt', 'IP addresses', 'Text blocklist, one per line'],
  ['./feeds/txt/urls.txt', 'Web addresses', 'Text blocklist, one per line'],
  ['./feeds/csv/iocs.csv', 'Everything', 'CSV, with past addresses too'],
  ['./feeds/api/v1/iocs/current.json', 'Stored now', 'JSON, for scripts and apps'],
  ['./feeds/stix/deaddrop-hunter.bundle.json', 'Everything', 'STIX 2.1, for OpenCTI and others'],
];

/** The public files behind this page: anyone can fetch them, from any tool or website. */
function publicExport(d) {
  if (d.sample) return null;
  const url = new URL('./feeds/txt/domains.txt', window.location.href.split('#')[0]).href;
  const curl = `curl -s '${url.replace(/'/g, '%27')}'`;
  return h('section', { class: 'side export', 'aria-labelledby': 'export-title' },
    h('h2', { id: 'export-title' }, 'Fetch the IOCs for your own tools'),
    h('p', null, 'These files are public. No account or key is needed, and they are updated with the site, about once an hour. The blocklists leave out shared and harmless addresses.'),
    h('ul', { class: 'exports' }, EXPORTS.map(([href, name, what]) => h('li', null, h('a', { href, download: '' }, name), h('span', null, what)))),
    h('div', { class: 'fetch' }, h('code', { class: 'mono' }, curl), copyButton(curl, 'the command', 'Copy command')),
    h('p', null, h('a', { href: '#/feeds' }, 'See every format, including MISP and Atom')));
}

export function renderIocs(ctx) {
  const { d, query, inChain } = ctx;
  const rows = d.iocs.filter(inChain);
  const st = {
    q: query.get('q') || '', type: query.get('type') || '', cluster: query.get('cluster') || '', current: query.get('current') || '', show: query.get('show') || '',
  };
  if (!st.show && (st.q || (st.type && !st.current))) st.show = 'all';
  const table = sortableTable({
    caption: 'IOCs',
    sort: { key: 'last', dir: 'desc' },
    columns: [
      { key: 'value', label: 'IOC', sort: (i) => i.value, cls: 'wrap', render: (i) => h('span', { class: 'states' }, h('span', { class: 'mono' }, iocDisplay(i)), newPill(i.new, i.discovered_at), dualUsePill(i.dual_use), reviewPill(i), iocCopy(i)) },
      { key: 'type', label: 'Type', sort: (i) => typeName(i.type), render: (i) => typeName(i.type) },
      { key: 'current', label: 'State', sort: (i) => (i.current ? 0 : 1), render: (i) => currentState(i.current) },
      { key: 'cluster', label: 'Operator', cls: 'wrap-mid', sort: (i) => operatorName(d, i.cluster_id), render: (i) => clusterPill(d, i.cluster_id) },
      { key: 'contracts', label: 'Found in', sort: (i) => i.contracts.length, render: (i) => (i.contracts.length
        ? h('span', { class: 'states' }, contractCell(i.chain, i.contracts[0]), i.contracts.length > 1 ? h('a', { href: `#/contracts?q=${encodeURIComponent(i.value)}&show=all` }, `and ${i.contracts.length - 1} more`) : null) : '') },
      { key: 'last', label: 'Last seen', sort: (i) => ts(i.last_seen) || 0, render: (i) => timeEl(i.last_seen, false) },
    ],
  });

  const status = h('p', { role: 'status', class: 'sub' });
  const apply = () => {
    const q = st.q.trim().toLowerCase();
    const out = rows.filter((i) => (Object.hasOwn(VIEWS, st.show) ? VIEWS[st.show] : VIEWS[''])(i) && (!st.type || i.type === st.type)
      && (!st.cluster || i.cluster_id === st.cluster) && (!st.current || i.current)
      && (!q || [i.value, iocDisplay(i), i.family, i.cluster_id || '', operatorName(d, i.cluster_id), ...i.contracts].some((x) => x.toLowerCase().includes(q))));
    table.update(out);
    status.textContent = `Showing ${fmtNum(out.length)} of ${count(rows.length, 'IOC')}.`;
    save.disabled = out.length === 0;
    syncQuery('#/iocs', st);
  };
  const exportCsv = () => {
    const head = ['type', 'value_defanged', 'value_raw', 'port', 'current', 'family', 'cluster_id', 'chain', 'contracts', 'times_seen', 'confidence', 'first_seen', 'last_seen'];
    const lines = [head.join(',')].concat(table.matchingRows().map((i) => [i.type, iocDisplay(i), i.value, i.port ?? '', i.current, i.family, i.cluster_id || '', i.chain, i.contracts.join(' '), i.times_seen, i.confidence ?? '', i.first_seen, i.last_seen].map(csvCell).join(',')));
    downloadBlob(`deaddrop-iocs-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8', `${lines.join('\r\n')}\r\n`);
  };
  const save = h('button', { type: 'button', class: 'btn btn-solid', onclick: exportCsv }, 'Save this list as CSV');
  const cur = h('input', { type: 'checkbox', checked: !!st.current });
  cur.addEventListener('change', () => { st.current = cur.checked ? '1' : ''; apply(); });
  const types = [...new Set(rows.map((i) => i.type))].sort().map((t) => [t, typeName(t)]);
  const operators = [...new Set(rows.map((i) => i.cluster_id).filter(Boolean))].map((id) => [id, operatorName(d, id)]).sort((a, b) => a[1].localeCompare(b[1]));
  apply();

  return h('div', { class: 'page' },
    pageHead({
      title: 'IOCs',
      sub: 'Indicators of compromise: the addresses and accounts found in the contracts. They are shown in a safe form with [.]. “Copy live” gives the real address for a blocklist, so handle it with care.',
      actions: [save, d.sample ? null : h('button', { type: 'button', class: 'btn', onclick: () => { const t = document.getElementById('export-title'); t.tabIndex = -1; t.focus(); t.scrollIntoView(); } }, 'Fetch from your tools')],
    }),
    choice('Which IOCs', [['', 'Internet addresses'], ['accounts', 'Contracts and wallets'], ['review', 'Needs review'], ['all', 'All']], st.show, (v) => { st.show = v; apply(); }),
    h('div', { class: 'filters' },
      searchField('Search', 'Domain, IP, contract', st.q, (v) => { st.q = v; apply(); }),
      selectFilter('Type', [['', 'All types'], ...types], st.type, (v) => { st.type = v; apply(); }),
      selectFilter('Operator', [['', 'All operators'], ...operators], st.cluster, (v) => { st.cluster = v; apply(); }),
      chainFilter(ctx),
      h('label', { class: 'check' }, cur, 'Only those stored now')),
    status, table.el, publicExport(d));
}
