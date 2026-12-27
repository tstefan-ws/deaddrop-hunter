// Sortable table (real header buttons, aria-sort). On phones each row becomes a small block,
// so the ARIA roles are written out: changing `display` would otherwise drop the table semantics.
import { h } from './dom.js';
import { fmtNum } from './fmt.js';

const PAGE = 100;

/**
 * @param {{columns: Array<{key:string,label:string,sort?:Function,render:Function,num?:boolean,cls?:string}>,
 *          sort?: {key:string, dir:'asc'|'desc'}, empty?: string, caption: string}} opts
 */
export function sortableTable(opts) {
  const state = { key: opts.sort ? opts.sort.key : null, dir: opts.sort ? opts.sort.dir : 'asc', rows: [], sorted: [], shown: PAGE };
  const tbody = h('tbody', { role: 'rowgroup' });
  const ths = new Map();
  const headRow = h('tr', { role: 'row' });
  for (const col of opts.columns) {
    const th = h('th', { scope: 'col', role: 'columnheader', class: [col.num ? 'num' : null, col.sort ? null : 'no-sort'] });
    if (col.sort) {
      th.append(h('button', { type: 'button', class: 'sort', onclick: () => setSort(col.key) },
        col.label, h('span', { class: 'arrow', 'aria-hidden': 'true' })));
    } else th.append(col.label);
    ths.set(col.key, th);
    headRow.append(th);
  }
  const table = h('table', { role: 'table' }, h('caption', { class: 'visually-hidden' }, opts.caption),
    h('thead', { role: 'rowgroup' }, headRow), tbody);
  const more = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => {
    const from = state.shown;
    state.shown += PAGE;
    paint();
    const next = tbody.children[from] && tbody.children[from].querySelector('a, button');
    if (next) next.focus({ preventScroll: true });
  } });
  const el = h('div', { class: 'table-block' }, h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': opts.caption }, table), more);

  function setSort(k) {
    if (state.key === k) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else { state.key = k; state.dir = opts.columns.find((c) => c.key === k).num ? 'desc' : 'asc'; }
    render();
  }

  const isEmpty = (v) => v === null || v === undefined || v === '';
  function cmp(a, b) {
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b), 'en', { numeric: true });
  }

  function render() {
    for (const [k, th] of ths) {
      if (k === state.key) th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    }
    const col = opts.columns.find((c) => c.key === state.key);
    state.sorted = state.rows.slice();
    if (col && col.sort) {
      const sign = state.dir === 'asc' ? 1 : -1;
      state.sorted = state.sorted.map((r) => [col.sort(r), r])
        .sort(([x], [y]) => (isEmpty(x) || isEmpty(y) ? Number(isEmpty(x)) - Number(isEmpty(y)) : sign * cmp(x, y)))
        .map((x) => x[1]);
    }
    paint();
  }

  function paint() {
    const frag = document.createDocumentFragment();
    if (!state.sorted.length) {
      frag.append(h('tr', { role: 'row' }, h('td', { role: 'cell', colspan: String(opts.columns.length), class: 'empty' }, opts.empty || 'Nothing matches. Clear a filter to see more.')));
    }
    for (const r of state.sorted.slice(0, state.shown)) {
      const tr = h('tr', { role: 'row' });
      for (const c of opts.columns) tr.append(h('td', { role: 'cell', dataset: { label: c.label }, class: [c.num ? 'num' : null, c.cls] }, c.render(r)));
      frag.append(tr);
    }
    tbody.replaceChildren(frag);
    const left = state.sorted.length - state.shown;
    more.hidden = left <= 0;
    more.textContent = `Show ${fmtNum(Math.min(PAGE, left))} more of ${fmtNum(left)}`;
  }

  return {
    el,
    update(rows) { state.rows = rows; state.shown = PAGE; render(); },
    /** Every row that passes the filters, in the current order, including those not drawn yet. */
    matchingRows() { return state.sorted; },
  };
}
