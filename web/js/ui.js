// Shared UI pieces.
import { h, copyText } from './dom.js';
import { explorerLink, shortHex, sanitize, chainLabel, isTxFor, isAddrFor, iocDisplay, iocRaw, fmtNum } from './fmt.js';
import { key, walletEvents, maxBlock, needsReview } from './data.js';
import { watchlist } from './store.js';
import { knownOperator } from './known.js';

const enc = encodeURIComponent;

export const contractHref = (chain, addr) => `#/contracts/${enc(chain)}/${enc(addr)}`;
export const walletHref = (chain, addr) => `#/wallets/${enc(chain)}/${enc(addr)}`;
export const clusterHref = (id) => `#/clusters/${enc(id)}`;
export const count = (n, one, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;
const faint = (text) => h('span', { class: 'faint' }, text);

// ---- page furniture ---------------------------------------------------------

/** Plain page heading for lists. */
export function pageHead({ title, sub, actions }) {
  return h('div', { class: 'page-head' },
    h('div', null, h('h1', { tabindex: '-1' }, title), sub ? h('p', { class: 'sub' }, sub) : null),
    actions ? h('div', { class: 'btn-row' }, actions) : null);
}

/** Blue heading for one thing: an address, a contract, a wallet or an operator. */
export function hero({ back, lead, title, about, facts, actions, aside, long }) {
  return h('section', { class: 'hero' },
    h('div', { class: 'hero-text' },
      back ? h('a', { class: 'back', href: back[1] }, back[0]) : null,
      lead ? h('p', { class: 'lead' }, lead) : null,
      h('h1', { tabindex: '-1', class: long ? 'long' : null }, title),
      about ? h('p', { class: 'about' }, about) : null,
      facts ? kv(facts) : null,
      actions ? h('div', { class: 'btn-row' }, actions) : null),
    aside || null);
}

export function section(title, children, action) {
  return h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, title), action || null), children);
}

/** Main column with a tinted details column beside it. */
export function split(main, aside) {
  return h('div', { class: 'split' }, h('div', { class: 'stack' }, main), h('aside', { class: 'side' }, aside));
}

export function kv(pairs) {
  const dl = h('dl', { class: 'kv' });
  for (const [k, v] of pairs) {
    if (v === undefined || v === null || v === '') continue;
    dl.append(h('div', null, h('dt', null, k), h('dd', null, v)));
  }
  return dl;
}

/** Links between two views of the same thing. */
export function tabs(label, items) {
  return h('nav', { class: 'tabs', 'aria-label': label },
    items.map(([text, href, on]) => h('a', { href, 'aria-current': on ? 'page' : null }, text)));
}

/** A row of buttons where one is chosen. onPick gets the value; the caller filters. */
export function choice(label, options, current, onPick) {
  const buttons = options.map(([value, text]) => h('button', {
    type: 'button', 'aria-pressed': value === current ? 'true' : 'false',
    onclick: (ev) => {
      buttons.forEach((b) => b.setAttribute('aria-pressed', b === ev.currentTarget ? 'true' : 'false'));
      onPick(value);
    },
  }, text));
  return h('div', { class: 'choice', role: 'group', 'aria-label': label }, buttons);
}

export function selectFilter(label, values, current, onPick) {
  const sel = h('select', { value: current }, values.map(([v, text]) => h('option', { value: v }, text)));
  sel.addEventListener('change', () => onPick(sel.value));
  return h('label', { class: 'field' }, label, sel);
}

/** The chain filter is one setting shared by every list page. */
export function chainFilter(ctx) {
  const el = selectFilter('Chain', [['', 'All chains'], ...ctx.d.chains.map((c) => [c, chainLabel(c)])], ctx.chain, ctx.setChain);
  el.querySelector('select').id = 'chain-filter';
  return el;
}

export function searchField(label, placeholder, value, onType) {
  const input = h('input', { type: 'search', placeholder, value, autocomplete: 'off', spellcheck: 'false' });
  input.addEventListener('input', () => onType(input.value));
  return h('label', { class: 'field grow' }, label, input);
}

// ---- states -------------------------------------------------------------------

export function statusPill(status) {
  return status === 'active'
    ? h('span', { class: 'state live', title: 'Changed in the last 30 days' }, 'Live')
    : h('span', { class: 'state', title: 'No change for 30 days or more' }, 'Quiet');
}

/** Not confirmed: a watched wallet touched it and nothing was read, or it only holds a sentence naming a website. */
export function evidencePill(evidence, value = null) {
  if (evidence !== 'candidate') return null;
  if (value) return h('span', { class: 'tag', title: 'What we read from this contract looks harmless: a sentence that names a website, or a test address. A person should check it.' }, 'Needs review');
  return h('span', { class: 'tag', title: 'A known operator created or called this contract, but we have not read an address from it. A person still needs to check it.' }, 'Not confirmed');
}

/** New to our data (see meta.new_window_hours), which is not the same as newly created. */
export function newPill(isNew, discoveredAt) {
  if (!isNew) return null;
  return h('span', { class: 'tag tag-new', title: discoveredAt ? `Added to our data ${sanitize(discoveredAt)}` : null }, 'New');
}

/** Real indicator, shared with legitimate users (public mining pools and the like). */
export function dualUsePill(on) {
  if (!on) return null;
  return h('span', { class: 'tag', title: 'A public service that legitimate users need too. We leave it out of the blocklists.' }, 'Shared service');
}

/** Probably picked up by mistake: named in a sentence, or on a public list of harmless sites. A person should look first. */
export function reviewPill(i) {
  if (!needsReview(i)) return null;
  const why = i.mention_only ? 'This website is only named in an ordinary sentence.' : `This is on a public list of well-known harmless sites (${i.review_lists.map(sanitize).join(', ')}).`;
  return h('span', { class: 'tag', title: `${why} It is probably here by mistake, so check it before you block it. We leave it out of the blocklists.` }, 'Needs review');
}

export function currentState(on) {
  return on ? h('span', { class: 'state live', title: 'The contract still holds this address' }, 'Stored now') : h('span', { class: 'state' }, 'Replaced');
}

export const ROLE_NAMES = { operator: 'Changes contracts', deployer: 'Creates contracts', funder: 'Sends funds', payout: 'Gets mining money' };
export const roleName = (role) => ROLE_NAMES[role] || sanitize(role);

// ---- names and links -------------------------------------------------------------

/** Public name when a report supports one, otherwise the wallet itself. */
export function operatorName(d, id) {
  const known = knownOperator(id);
  if (known) return known.name;
  const c = d.clusterById.get(id);
  const wallet = c && c.wallets[0];
  return wallet ? `Unnamed operator ${shortHex(sanitize(wallet))}` : sanitize((c && c.name) || id || 'Unknown');
}

export function clusterPill(d, id) {
  if (!id) return faint('Unknown');
  return h('a', { href: clusterHref(id) }, operatorName(d, id));
}

export function contractLink(chain, addr, full = false) {
  return h('a', { class: 'mono', href: contractHref(chain, addr), title: sanitize(addr) }, full ? sanitize(addr) : shortHex(sanitize(addr)));
}

/** Contract with its chain underneath, for table cells. */
export function contractCell(chain, addr) {
  return h('span', { class: 'two' }, contractLink(chain, addr), h('span', { class: 'faint' }, chainLabel(chain)));
}

export function walletLink(d, chain, addr, full = false) {
  const text = full ? sanitize(addr) : shortHex(sanitize(addr));
  if (!d.walletByKey.has(key(chain, addr)) && !isAddrFor(chain, addr)) return h('span', { class: 'mono' }, text);
  return h('a', { class: 'mono', href: walletHref(chain, addr), title: sanitize(addr) }, text);
}

export function txLink(chain, hash, label) {
  const short = shortHex(sanitize(hash), 10, 6);
  if (!isTxFor(chain, hash)) return h('span', { class: 'mono' }, hash ? short : '—');
  return explorerLink(chain, 'tx', hash, label || short) || h('span', { class: 'mono' }, short);
}

// ---- actions -----------------------------------------------------------------------

export function copyButton(text, what, label = 'Copy', cls = 'btn') {
  return h('button', { type: 'button', class: cls, 'aria-label': label === 'Copy' ? `Copy ${what}` : null, onclick: () => copyText(text, what) }, label);
}

/** Copy pair for an indicator: safe form first, the live value clearly named. */
export function iocCopy(i) {
  return h('span', { class: 'btn-row tight' },
    copyButton(iocDisplay(i), 'the safe form', 'Copy', 'btn btn-quiet'),
    h('button', { type: 'button', class: 'btn btn-quiet', title: 'Copies the real, clickable address for a blocklist', onclick: () => copyText(iocRaw(i), 'the live address') }, 'Copy live'));
}

function seenBlockFor(d, kind, chain, address) {
  if (kind === 'contract') return maxBlock(d.eventsByContract.get(key(chain, address)) || []);
  const w = d.walletByKey.get(key(chain, address));
  return w ? maxBlock(walletEvents(d, w)) : 0;
}

export function watchButton(d, kind, chain, address, { cls = 'btn', short = false, onChange } = {}) {
  const btn = h('button', { type: 'button', class: cls });
  const sync = () => {
    const on = watchlist.has(kind, chain, address);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.textContent = short ? (on ? 'Watching' : 'Watch') : `${on ? 'Watching' : 'Watch'} this ${kind}`;
    if (short) btn.setAttribute('aria-label', `${on ? 'Watching' : 'Watch'} ${kind} ${address}`);
  };
  btn.addEventListener('click', () => {
    watchlist.toggle(kind, chain, address, seenBlockFor(d, kind, chain, address));
    sync();
    if (onChange) onChange();
  });
  sync();
  return btn;
}

export function notFound(what, detail) {
  return h('div', { class: 'page' },
    pageHead({ title: `${what} not found`, sub: detail ? `${sanitize(detail)} is not in our data.` : null }),
    h('p', null, h('a', { href: '#/' }, 'Go to the latest changes')));
}

// ---- freshness ------------------------------------------------------------------------

const HOUR = 3600000;

/** The site is published about once an hour. Three missed hours is late, a day means something broke. */
export function dataAge(meta, nowMs = Date.now()) {
  const newest = Math.max(...[meta.generated_at, ...meta.cursors.map((c) => c.updated_at)].map((x) => Date.parse(x)).filter(Number.isFinite), 0);
  if (!newest) return null;
  const age = nowMs - newest;
  return { at: new Date(newest).toISOString(), age, state: age > 24 * HOUR ? 'stopped' : age > 3 * HOUR ? 'late' : 'fresh' };
}
