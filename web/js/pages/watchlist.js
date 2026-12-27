import { h } from '../dom.js';
import { timeEl, chainLabel, sanitize } from '../fmt.js';
import { key, walletEvents, maxBlock } from '../data.js';
import { watchlist } from '../store.js';
import { diffValues, diffSummary } from '../diff.js';
import { pageHead, count, statusPill, clusterPill, contractLink, walletLink, watchButton, roleName } from '../ui.js';

function itemEvents(d, it) {
  if (it.kind === 'contract') return d.eventsByContract.get(key(it.chain, it.address)) || [];
  const w = d.walletByKey.get(key(it.chain, it.address));
  return w ? walletEvents(d, w) : [];
}

/** Events newer than the block stored when the item was last viewed. */
export function newSince(d, it) {
  return itemEvents(d, it).filter((e) => e.block > (it.seenBlock || 0));
}

export function renderWatchlist(ctx) {
  const { d } = ctx;
  const items = watchlist.all();
  const head = pageHead({
    title: 'Watchlist',
    sub: 'Contracts and wallets you follow. The list is stored only in this browser.',
    actions: items.length ? h('button', {
      type: 'button', class: 'btn',
      onclick: () => { items.forEach((it) => watchlist.markSeen(it.kind, it.chain, it.address, maxBlock(itemEvents(d, it)))); ctx.rerender(); },
    }, 'Mark all as seen') : null,
  });
  if (!items.length) {
    return h('div', { class: 'page' }, head, h('p', { class: 'statement' },
      'You are not watching anything yet. Open a ', h('a', { href: '#/contracts' }, 'contract'), ' or a ', h('a', { href: '#/wallets' }, 'wallet'),
      ' and choose Watch. This page then shows what changed since your last visit.'));
  }
  const list = items.map((it) => [it, newSince(d, it)]).sort((a, b) => b[1].length - a[1].length).map(([it, fresh]) => {
    const evs = itemEvents(d, it);
    const c = it.kind === 'contract' ? d.contractByKey.get(key(it.chain, it.address)) : null;
    const w = it.kind === 'wallet' ? d.walletByKey.get(key(it.chain, it.address)) : null;
    return h('li', null,
      h('div', { class: 'watch-main' },
        h('h2', null, it.kind === 'contract' ? contractLink(it.chain, it.address, true) : walletLink(d, it.chain, it.address, true)),
        c || w ? h('p', { class: 'meta' },
          h('span', null, `${it.kind === 'contract' ? 'Contract' : 'Wallet'} on ${chainLabel(it.chain)}`),
          c ? statusPill(c.status) : h('span', null, roleName(w.role)),
          clusterPill(d, (c || w).cluster_id),
          evs[0] ? h('span', null, 'Last change ', timeEl(evs[0].timestamp)) : null)
          : h('p', { class: 'empty' }, `${sanitize(it.address)} is no longer in our data.`),
        fresh.length ? h('ul', { class: 'fresh' }, fresh.slice(0, 3).map((e) => h('li', null, timeEl(e.timestamp), diffSummary(diffValues(e.old_decoded, e.new_decoded), 2)))) : null),
      h('div', { class: 'btn-row' },
        fresh.length ? h('span', { class: 'tag tag-new' }, count(fresh.length, 'new change')) : h('span', { class: 'faint' }, 'Nothing new'),
        watchButton(d, it.kind, it.chain, it.address, { onChange: ctx.rerender, short: true })));
  });
  return h('div', { class: 'page' }, head, h('ul', { class: 'watch' }, list));
}
