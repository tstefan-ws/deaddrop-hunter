// Scan status: what we read from each chain, and when.
import { h } from '../dom.js';
import { timeEl, fmtNum, chainLabel, sanitize, blockWord, relTime, ts } from '../fmt.js';
import { sortableTable } from '../table.js';
import { pageHead, dataAge } from '../ui.js';

export function renderStatus(ctx) {
  const { d } = ctx;
  const age = dataAge(d.meta);
  const table = sortableTable({
    caption: 'Scans',
    sort: { key: 'at', dir: 'desc' },
    columns: [
      { key: 'chain', label: 'Chain', sort: (c) => chainLabel(c.chain), render: (c) => chainLabel(c.chain) },
      { key: 'hunt', label: 'Scan', sort: (c) => c.hunt_id, render: (c) => h('span', { class: 'mono' }, sanitize(c.hunt_id)) },
      { key: 'at', label: 'Last run (UTC)', sort: (c) => ts(c.updated_at) || 0, render: (c) => [timeEl(c.updated_at), ' ', h('span', { class: 'faint' }, relTime(c.updated_at))] },
      { key: 'range', label: 'Last read', sort: (c) => c.to_block, render: (c) => (c.to_block === null ? 'Account history' : `${blockWord(c.chain)} ${fmtNum(c.to_block)}`) },
      { key: 'behind', label: 'Blocks behind', num: true, sort: (c) => (c.head_block !== null && c.to_block !== null ? Math.max(0, c.head_block - c.to_block) : null), render: (c) => (c.head_block !== null && c.to_block !== null ? fmtNum(Math.max(0, c.head_block - c.to_block)) : 'Not recorded') },
    ],
    empty: 'No scans recorded.',
  });
  table.update(d.meta.cursors);
  const text = !age ? 'We can’t tell when the data was last updated.'
    : age.state === 'fresh' ? `The data is up to date. It was last updated ${relTime(age.at)}.`
    : `The data was last updated ${relTime(age.at)}, which is later than normal. ${age.state === 'stopped' ? 'The scanner has probably stopped.' : 'The next update may be delayed.'}`;
  return h('div', { class: 'page' },
    pageHead({ title: 'Scan status', sub: 'New data is published about once an hour. A quiet week here can mean operators were quiet, or that a scan is behind.' }),
    h('p', { class: age && age.state === 'fresh' ? 'statement' : 'warning' }, text),
    table.el);
}
