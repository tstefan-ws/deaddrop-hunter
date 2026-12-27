import { h } from '../dom.js';
import { sanitize, fmtBytes, fmtDate } from '../fmt.js';
import { loadFeeds, loadApiIndex } from '../data.js';
import { pageHead, section, split, kv, count, copyButton } from '../ui.js';

const NOTES = [
  ['Firewall (TXT)', 'One address per line. Works with Palo Alto External Dynamic Lists, FortiGate threat feeds, pfBlockerNG and OPNsense URL tables.'],
  ['SIEM (CSV)', 'Use as a Splunk lookup, an Elastic enrich policy or a Sentinel watchlist. Values are live addresses: import them, don’t click them.'],
  ['OpenCTI (STIX 2.1)', 'Go to Data, then Import, and upload the bundle. Or point the STIX file import at the web address.'],
  ['MISP', 'Go to Sync Actions, then Feeds, and add a feed of type “MISP Feed” with the address of the misp/ folder. For one event, import the MISP JSON.'],
];

// Files that cover a single operator or event. Useful, but not what most people come for.
const PER_ITEM = /^api\/|^(?:stix\/clusters|misp)\/[^/]*(?:c-|[0-9a-f]{8}-)[^/]*\.json$/;

function filesSection(feeds) {
  if (!feeds || !feeds.files.length) {
    return section('Downloads', h('p', { class: 'empty' }, 'No downloads are published here yet. They appear after the next export.'));
  }
  const each = feeds.files.filter((f) => PER_ITEM.test(f.path));
  return section('Downloads', [
    feeds.generated ? h('p', { class: 'sub' }, `Made ${fmtDate(feeds.generated)} UTC.`) : null,
    list(feeds.files.filter((f) => !PER_ITEM.test(f.path))),
    each.length ? perItem(each) : null,
  ]);
}

/** There can be a thousand of these, so the list is only built when someone opens it. */
function perItem(files) {
  const el = h('details', null, h('summary', null, `${count(files.length, 'smaller file')}, each for one operator, contract or event`));
  el.addEventListener('toggle', () => { if (el.open && el.children.length === 1) el.append(list(files)); });
  return el;
}

function list(files) {
  return h('ul', { class: 'files' }, files.map((f) => h('li', null,
      h('div', null,
        f.href ? h('a', { href: f.href, download: '' }, sanitize(f.path)) : h('span', { class: 'mono' }, sanitize(f.path)),
        f.description ? h('p', null, sanitize(f.description)) : null,
        f.sha256 ? h('details', null, h('summary', null, 'Check the file (SHA-256)'),
          h('p', { class: 'mono' }, f.sha256), copyButton(f.sha256, 'the SHA-256', 'Copy SHA-256')) : null),
      h('span', { class: 'faint' }, [sanitize(f.format), f.size !== null ? fmtBytes(f.size) : ''].filter(Boolean).join(', ')))));
}

function apiSection(api) {
  if (!api || !api.endpoints.length) return section('JSON API', h('p', { class: 'empty' }, 'The JSON API is not published here. It is part of the public site.'));
  return section('JSON API', [
    h('p', { class: 'sub' }, 'Plain files you can poll, with no key and no limit from us. Each one returns the records in “data”, with a count and the time it was made.'),
    h('ul', { class: 'files' }, api.endpoints.map((e) => {
      const curl = `curl -s '${e.url.replace(/'/g, '%27')}'`;
      return h('li', null,
        h('div', null,
          e.href ? h('a', { class: 'mono', href: e.href }, sanitize(e.path)) : h('span', { class: 'mono' }, sanitize(e.path)),
          e.description ? h('p', null, sanitize(e.description)) : null,
          e.template ? h('p', { class: 'faint' }, 'Replace the part in brackets.') : null),
        h('span', { class: 'states' }, e.count !== null ? h('span', { class: 'faint' }, count(e.count, 'record')) : null,
          copyButton(curl, `the curl command for ${e.path}`, 'Copy curl', 'btn btn-quiet')));
    })),
  ]);
}

export function renderFeeds() {
  const body = h('div', null, h('p', { class: 'loading' }, 'Looking for downloads…'));
  Promise.all([loadFeeds(), loadApiIndex()]).then(([feeds, api]) => {
    body.replaceChildren(split([filesSection(feeds), apiSection(api)], [
      h('h2', null, 'Get told about changes'),
      feeds || api ? h('p', null, h('a', { href: './feeds/atom.xml', type: 'application/atom+xml' }, 'Follow the Atom feed'), ' in any RSS reader.')
        : h('p', null, 'An Atom feed is published together with the downloads.'),
      h('h2', null, 'Where to put the files'), kv(NOTES),
    ]));
  });
  return h('div', { class: 'page' },
    pageHead({ title: 'Feeds', sub: 'All our data as files for your own tools. These files hold live addresses, so don’t open them in a program that turns text into links.' }),
    body);
}
