// Latest: what operators wrote into their contracts this week, with the evidence for one address on top.
import { h, copyText } from '../dom.js';
import { fmtDate, fmtNum, iocName, chainLabel, timeEl, ts } from '../fmt.js';
import { writtenAddresses } from '../data.js';
import { activityChart, weeklyBins } from '../charts.js';
import { knownOperator, FEATURED } from '../known.js';
import { hero, section, choice, searchField, count, contractLink, walletLink, watchButton, clusterHref, operatorName } from '../ui.js';

const DAY = 86400000;
const WEEKS = 12;

function trendCaption(bins, endIso) {
  if (bins.length < 2) return null;
  const [before, last] = bins.slice(-2).map((b) => b.count);
  const running = ts(endIso) < bins[bins.length - 1].start + 7 * DAY;
  const move = last > before ? `up from ${before}` : last < before ? `down from ${before}` : 'the same as';
  return `Contract changes recorded per week. ${running ? 'This week has' : 'The latest week has'} ${last}${running ? ' so far' : ''}, ${move} the week before.`;
}

function detail(d, row, isNewest, chart) {
  const { event: e, ioc, contract: c } = row;
  const shown = iocName(ioc);
  const known = knownOperator(c.cluster_id);
  const siblings = d.contracts.filter((x) => x.cluster_id === c.cluster_id && x.evidence === 'decoded').length;
  const who = known ? [h('a', { href: clusterHref(c.cluster_id) }, known.name), '. ', known.about, ' ']
    : 'We found no public report that names this operator. ';
  const copy = h('button', { type: 'button', class: 'btn btn-solid', onclick: () => copyText(shown, 'the address') }, 'Copy address');
  return hero({
    lead: `${isNewest ? 'Newest address, written' : 'Written'} ${fmtDate(e.timestamp)} UTC on ${chainLabel(e.chain)}`,
    title: shown, long: shown.length > 24,
    about: [who, siblings > 1 ? `The same operator controls ${count(siblings, 'confirmed contract')} in our data.` : 'This is the operator’s only confirmed contract in our data.'],
    facts: [
      ['Contract', contractLink(e.chain, e.contract, true)],
      ['Wallet', e.from ? walletLink(d, e.chain, e.from, true) : 'Unknown'],
    ],
    actions: [copy, e.from && d.walletByKey.has(`${e.chain}:${e.from}`)
      ? watchButton(d, 'wallet', e.chain, e.from, { cls: 'btn btn-line' })
      : watchButton(d, 'contract', e.chain, e.contract, { cls: 'btn btn-line' })],
    aside: chart,
  });
}

function changesTable(d, rows, title, onSelect) {
  const st = { q: '', chain: '' };
  const chains = [...new Set(rows.map((r) => r.event.chain))];
  const status = h('p', { role: 'status', class: 'sub' });
  const body = h('tbody');
  const none = h('p', { class: 'empty', hidden: true }, 'Nothing here matches. Clear the search or choose All chains.');
  const wrap = h('div', { class: 'table-wrap' }, h('table', { class: 'latest' },
    h('caption', { class: 'visually-hidden' }, title),
    h('thead', null, h('tr', null, ['When (UTC)', 'New address', 'Known as', 'Wallet', 'Chain'].map((t) => h('th', { scope: 'col' }, t)))), body));
  const buttons = new Map();

  const trs = rows.map((r, i) => {
    const { event: e, ioc, contract: c } = r;
    const btn = h('button', { type: 'button', class: 'pick mono', 'aria-pressed': i === 0 ? 'true' : 'false', onclick: () => {
      buttons.forEach((b, k) => b.setAttribute('aria-pressed', k === r ? 'true' : 'false'));
      onSelect(r, i === 0);
    } }, iocName(ioc));
    buttons.set(r, btn);
    const known = knownOperator(c.cluster_id);
    const text = [ioc.value, iocName(ioc), known ? known.name : '', e.from || '', e.contract].join(' ').toLowerCase();
    return { r, text, tr: h('tr', null,
      h('td', null, timeEl(e.timestamp)),
      h('th', { scope: 'row' }, btn),
      h('td', null, known ? h('a', { href: clusterHref(c.cluster_id) }, known.name) : h('span', { class: 'faint' }, 'No public match')),
      h('td', { class: 'nowrap' }, e.from ? walletLink(d, e.chain, e.from) : ''),
      h('td', { class: 'nowrap' }, chainLabel(e.chain))) };
  });
  body.append(...trs.map((x) => x.tr));

  const apply = () => {
    const q = st.q.trim().toLowerCase();
    let shown = 0;
    for (const { r, text, tr } of trs) {
      tr.hidden = !((!st.chain || r.event.chain === st.chain) && (!q || text.includes(q)));
      if (!tr.hidden) shown += 1;
    }
    none.hidden = shown > 0;
    wrap.hidden = shown === 0;
    status.textContent = `${shown === rows.length ? `Showing all ${count(shown, 'address', 'addresses')}.` : `Showing ${shown} of ${count(rows.length, 'address', 'addresses')}.`} Choose one to see its evidence above.`;
  };
  apply();
  return section(title, [
    h('div', { class: 'filters' },
      searchField('Search', 'Domain, wallet or kit', '', (v) => { st.q = v; apply(); }),
      chains.length > 1 ? choice('Chain', [['', 'All chains'], ...chains.map((c) => [c, chainLabel(c)])], '', (v) => { st.chain = v; apply(); }) : null),
    status, wrap, none]);
}

function featured(d) {
  const items = FEATURED.filter((id) => d.clusterById.has(id)).map((id) => {
    const own = d.contracts.filter((c) => c.cluster_id === id && c.evidence === 'decoded');
    const changes = own.reduce((n, c) => n + c.update_count, 0);
    const chains = [...new Set(own.map((c) => chainLabel(c.chain)))].join(' and ');
    return h('li', null, h('a', { href: clusterHref(id) }, operatorName(d, id)),
      h('span', null, `${count(own.length, 'confirmed contract')} on ${chains}, changed ${count(changes, 'time')}. ${knownOperator(id).about}`));
  });
  if (!items.length) return null;
  return section('Operators to know', h('ul', { class: 'known' }, items), h('a', { href: '#/clusters' }, 'See every operator'));
}

export function useTheData(d) {
  return h('section', { class: 'side' },
    h('h2', null, 'Use the data'),
    h('p', null, 'Free to use, no account needed. Shared services such as public mining pools are left out of the blocklist.'),
    d.sample ? h('p', null, 'Downloads appear on the published site.') : [
      h('a', { class: 'btn btn-solid', href: './feeds/txt/domains.txt', download: '' }, 'Download the domain blocklist'),
      h('p', null, 'Also as ', h('a', { href: '#/feeds' }, 'IP list, CSV, STIX, MISP and JSON'), '.')]);
}

export function renderOverview(ctx) {
  const { d } = ctx;
  const end = d.meta.generated_at;
  const recent = d.events.filter((e) => ts(e.timestamp) > ts(end) - 7 * DAY);
  let rows = writtenAddresses(d, recent);
  let title = 'What operators changed this week';
  if (!rows.length) {
    rows = writtenAddresses(d, d.events).slice(0, 10);
    title = 'The latest changes we have';
  }
  const chart = activityChart(d.events, { endIso: end, weeks: WEEKS, title: 'Contract changes', caption: trendCaption(weeklyBins(d.events, end, WEEKS), end) });

  const page = h('div');
  let top = rows.length ? detail(d, rows[0], true, chart)
    : hero({ title: 'Malware addresses hidden in public blockchains', about: 'No addresses have been recorded yet.', aside: chart });
  const live = h('p', { role: 'status', class: 'visually-hidden' });
  const select = (r, newest) => {
    const next = detail(d, r, newest, chart);
    top.replaceWith(next);
    top = next;
    live.textContent = `Showing the evidence for ${iocName(r.ioc)}`;
    if (top.getBoundingClientRect().bottom < 200) top.scrollIntoView();
  };

  const confirmed = d.contracts.filter((c) => c.evidence === 'decoded');
  const active = confirmed.filter((c) => c.status === 'active').length;
  const unchecked = d.contracts.length - confirmed.length;

  page.append(top, live, h('div', { class: 'page' },
    rows.length ? changesTable(d, rows, title, select) : '',
    h('p', { class: 'statement' },
      h('a', { class: 'live', href: '#/contracts?status=active' }, `${count(active, 'confirmed dead drop is', 'confirmed dead drops are')} live.`),
      ` Another ${fmtNum(confirmed.length - active)} have been quiet for 30 days or more`,
      unchecked ? [', and ', h('a', { href: '#/contracts?show=possible' }, `${fmtNum(unchecked)} possible ones`), ' still need a person to check them.'] : '.'),
    h('div', { class: 'split' }, h('div', { class: 'stack' }, featured(d)), useTheData(d))));
  return page;
}

