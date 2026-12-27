// Entry point: theme, data load, hash router, global search and chain filter.
import { h, mount } from './dom.js';
import { loadData } from './data.js';
import { prefs, watchlist, onWatchChange } from './store.js';
import { fmtDate, relTime, RE_CHAIN, sanitize, normId } from './fmt.js';
import { renderOverview } from './pages/overview.js';
import { renderLatest } from './pages/latest.js';
import { renderContracts, renderContract } from './pages/contracts.js';
import { renderWallets, renderWallet } from './pages/wallets.js';
import { renderIocs } from './pages/iocs.js';
import { renderClusters, renderCluster } from './pages/clusters.js';
import { renderWatchlist, newSince } from './pages/watchlist.js';
import { renderFeeds } from './pages/feeds.js';
import { renderSearch } from './pages/search.js';
import { renderStatus } from './pages/status.js';
import { notFound, dataAge } from './ui.js';

const root = document.documentElement;
const main = document.getElementById('main');
let data = null;

// ---- theme ----------------------------------------------------------------
function effectiveTheme() {
  if (root.dataset.theme === 'light' || root.dataset.theme === 'dark') return root.dataset.theme;
  return 'light'; // the design is light first; dark is the reader's choice
}
function applyTheme(t) {
  if (t) root.dataset.theme = t; else delete root.dataset.theme;
  document.getElementById('theme-toggle').textContent = effectiveTheme() === 'dark' ? 'Use light colours' : 'Use dark colours';
}
applyTheme(prefs.theme);
document.getElementById('theme-toggle').addEventListener('click', () => {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  prefs.theme = next;
  applyTheme(next);
});

// ---- phone menu -------------------------------------------------------------
const menuToggle = document.getElementById('menu-toggle');
function setMenu(open) {
  menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  menuToggle.textContent = open ? 'Close' : 'Menu';
  document.getElementById('menu').classList.toggle('open', open);
}
menuToggle.addEventListener('click', () => setMenu(menuToggle.getAttribute('aria-expanded') !== 'true'));
document.getElementById('menu').addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') { setMenu(false); menuToggle.focus(); }
});

// ---- routing --------------------------------------------------------------
function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return ''; } });
  return { parts, query: new URLSearchParams(qs || '') };
}

const SEG_OK = /^[A-Za-z0-9_.:-]{1,128}$/;

function route(ctx) {
  const [section, a, b] = ctx.parts;
  if (ctx.parts.some((p) => !SEG_OK.test(p))) return ['overview', notFound('Page', ctx.parts.join('/'))];
  switch (section || '') {
    case '': return ['overview', renderOverview(ctx)];
    case 'latest': return ['latest', renderLatest(ctx)];
    case 'contracts':
      if (a && b) return ['contracts', RE_CHAIN.test(a) ? renderContract(ctx, a, normId(b)) : notFound('Contract', b)];
      return ['contracts', renderContracts(ctx)];
    case 'wallets':
      if (a && b) return ['clusters', RE_CHAIN.test(a) ? renderWallet(ctx, a, normId(b)) : notFound('Wallet', b)];
      return ['clusters', renderWallets(ctx)];
    case 'iocs': return ['iocs', renderIocs(ctx)];
    case 'clusters':
      if (a) return ['clusters', renderCluster(ctx, a)];
      return ['clusters', renderClusters(ctx)];
    case 'watchlist': return ['watchlist', renderWatchlist(ctx)];
    case 'feeds': return ['feeds', renderFeeds(ctx)];
    case 'status': return ['', renderStatus(ctx)];
    case 'search': return ['', renderSearch(ctx)];
    default: return ['', notFound('Page', ctx.parts.join('/'))];
  }
}

let lastPath = null;
function render() {
  if (!data) return;
  const { parts, query } = parseHash();
  const chain = data.chains.includes(prefs.chain) ? prefs.chain : '';
  const ctx = {
    d: data, parts, query, chain,
    inChain: (x) => !chain || x.chain === chain || (x.chain === 'monero' && x.cluster_id && data.contracts.some((c) => c.cluster_id === x.cluster_id && c.chain === chain)),
    rerender: render,
    // A list page is redrawn for the new chain; keep the keyboard where it was.
    setChain(value) { prefs.chain = value; render(); const el = document.getElementById('chain-filter'); if (el) el.focus(); },
  };
  let navKey; let page;
  try {
    [navKey, page] = route(ctx);
  } catch (err) {
    navKey = '';
    page = h('div', { class: 'page' }, h('h1', { tabindex: '-1' }, 'This page could not be shown'), h('p', null, 'Reload the page. If it happens again, report it with the text below.'), h('pre', null, sanitize(String(err && err.stack ? err.stack : err))));
  }
  mount(main, page);
  document.querySelectorAll('.nav a[data-route]').forEach((a) => {
    if (a.dataset.route === navKey) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const h1 = main.querySelector('h1');
  document.title = h1 ? `${h1.textContent}, Deaddrop hunter` : 'Deaddrop hunter';
  const path = parts.join('/');
  if (path !== lastPath) {
    if (!query.get('tx')) window.scrollTo(0, 0);
    if (lastPath !== null && h1) h1.focus({ preventScroll: true });
    lastPath = path;
    setMenu(false);
  }
  if (parts[0] !== 'search') document.getElementById('search-input').value = '';
  updateBadge();
}

function updateBadge() {
  const badge = document.getElementById('watch-badge');
  if (!badge || !data) return;
  let n = 0;
  for (const it of watchlist.all()) n += newSince(data, it).length;
  badge.hidden = n === 0;
  badge.textContent = String(n);
  badge.setAttribute('aria-label', `${n} new changes`);
}

// ---- global search ----------------------------------------------------------
document.getElementById('search-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const input = document.getElementById('search-input');
  const q = input.value.trim();
  if (!q || !data) return;
  setMenu(false);
  const id = normId(q);
  const enc = encodeURIComponent;
  // Exact identifier match on any chain (EVM hex is case-insensitive, base58 is not).
  const c = data.contracts.find((x) => x.address === id);
  if (c) { window.location.hash = `#/contracts/${enc(c.chain)}/${enc(id)}`; return; }
  const w = data.wallets.find((x) => x.address === id);
  if (w) { window.location.hash = `#/wallets/${enc(w.chain)}/${enc(id)}`; return; }
  const e = data.eventByTx.get(id);
  if (e) { window.location.hash = `#/contracts/${enc(e.chain)}/${enc(e.contract)}?tx=${enc(id)}`; return; }
  window.location.hash = `#/search?q=${enc(q)}`;
});

document.addEventListener('keydown', (ev) => {
  if (ev.key !== '/' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const el = document.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
  ev.preventDefault();
  if (window.matchMedia('(max-width: 860px)').matches) setMenu(true);
  document.getElementById('search-input').focus();
});

// ---- boot -------------------------------------------------------------------
function setupChrome(d) {
  const banner = document.getElementById('banner');
  if (d.sample) {
    banner.replaceChildren(h('strong', null, 'Sample data.'), ' The real data was not found, so these are made-up examples.');
    banner.hidden = false;
  } else if (d.warnings.length) {
    banner.replaceChildren(h('strong', null, 'Some data is missing.'), ` Reload to try again. ${sanitize(d.warnings.join('; '))}`);
    banner.hidden = false;
  }
  const age = dataAge(d.meta);
  const chip = document.getElementById('data-chip');
  if (age && !d.sample) {
    chip.textContent = age.state === 'fresh' ? `Updated ${relTime(age.at)}` : `No new data for ${relTime(age.at).replace(' ago', '')}`;
    chip.classList.toggle('late', age.state !== 'fresh');
    chip.hidden = false;
  }
  document.getElementById('footer-meta').textContent = `Data published ${fmtDate(d.meta.generated_at)} UTC. Version ${sanitize(d.meta.tool_version || 'unknown')}, data format ${d.meta.schema_version ?? 'unknown'}.`;
}

async function boot() {
  try {
    data = await loadData();
  } catch (err) {
    mount(main, h('div', { class: 'page' },
      h('h1', null, 'The data could not be loaded'),
      h('p', null, 'Check your connection and reload. If you opened index.html from disk, serve the folder instead, for example with python -m http.server.'),
      h('pre', null, sanitize(String(err && err.message ? err.message : err)))));
    return;
  }
  setupChrome(data);
  onWatchChange(updateBadge);
  window.addEventListener('hashchange', render);
  render();
}

boot();

