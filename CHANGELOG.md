# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- `ohey-tracker` hunt (`kind = "tracker"`): once a day, imports contracts from Ohey's public EtherHiding
  tracker (CC BY 4.0), proves who deployed them and reads them again. Proven deployers feed the
  deployment search. New `reported_by` field on contracts, shown on the contract page.
- `deployment-search` hunt (`kind = "deploy"`): lists everything a confirmed operator deployed on
  every configured EVM chain, using only free RPC calls.
- Ethereum Sepolia as a chain, used by the deployment search.
- IOCs page with links to the public export files and a command to fetch them.
- Overview page with key figures, operators by severity and changes over time.
- `mention_only` on every IOC: a website that is only named in an ordinary sentence. It is marked
  "Needs review", stays out of the TXT blocklists, and its contract no longer counts as confirmed.
  Adds a last column to `iocs.csv` and a `mention-only` label in STIX and MISP.
- `review_lists` on every IOC: names the public lists of known-harmless hosts (MISP warninglists, Tranco
  top 100,000) that hold it. Matches are marked "Needs review" on the IOCs page, stay in the feeds and
  stay out of the TXT blocklists. A popular parent such as `workers.dev` never clears its subdomains.
  Neither does a sharing site clear a page posted on it. Adds a last column to `iocs.csv` and a
  `review` label in STIX and MISP. Off with `settings.known_lists = false`.
- Scan status page, and names for operators that public reports have identified.

### Changed
- Redesigned dashboard: new layout, fonts and wording, light and dark colours, phone layout.
- The operator graph reads left to right, from wallets to contracts to addresses. Contracts with the
  same connections fold into one card, so large operators can be drawn too.
- Property accesses in JavaScript payloads are no longer read as domains.
- Telegram, Blockscout and DexScreener hosts are marked `dual_use`, so they stay out of blocklists.
- Telegram bot tokens found in contracts are masked before anything is stored or published.
- TXT blocklists leave out private, loopback and cloud-metadata addresses, malformed URLs, public RPC
  endpoints and other shared services, whatever the stored data says. The header line that counts
  them now reads "shared or harmless entries withheld".
- `.beer` domains are extracted as indicators; `test.com` and `.invalid` hosts are not.
- Arbitrum uses the official RPC first; the previous gateway now requires a key.

### Fixed
- Contracts that one RPC provider refuses to serve are read through the next one.
- MISP and OpenCTI no longer alert on shared services or on entries that need review.
- Percent codes are no longer read as part of a domain (`%20site.org` gave `20site.org`).
- A contract that only holds a test address such as `google.com` no longer counts as confirmed.
- The dashboard dropped the `evidence`, `new` and `dual_use` fields when loading, so unconfirmed,
  new and shared entries were never labelled.

## [0.1.0] - 2026-10-19

Initial public release.

### Added
- **Hunter** (`deaddrop-hunter hunt`): incremental sweeps with per-chain/per-hunt cursors in
  `data/meta.json`.
  - Event hunts: topic-only `eth_getLogs` sweeps (Tenderly gateways for Polygon, Ethereum,
    Arbitrum, Optimism, Base, Avalanche), Dune (`bnb.logs`) or a free-key RPC (`DDH_RPC_BSC`)
    for BSC.
  - Selector hunts (4-byte function selectors, via an indexed provider).
  - Operator wallet watches on EVM chains, and account watches on Tron, Solana (memo) and
    Aptos for transaction-data dead drops.
- **Decoders**: ABI strings, plain text, hex-UTF-8, single-byte XOR with key recovery from the
  expected leading character, base64.
- **Classification & IOC extraction**: IPv4/IPv6, domains, URLs, Monero/Bitcoin wallets, EVM
  addresses; family rules (`xmrig-stealth`, `xmrig`, `c2-url`); clustering by operator wallet.
- **Data model** in `data/*.json` (see `docs/data-schema.md`), committed by CI as an audit trail.
- **Exports** (`deaddrop-hunter export`): STIX 2.1 bundle, MISP feed, CSV, TXT, a static
  versioned public JSON API (`feeds/api/v1/...`) and an Atom feed.
- **Dashboard**: static site on GitHub Pages (`web/`), built by `scripts/build_site.py`.
- **Detection rules**: 7 Sigma rules (Windows/macOS), 7 YARA rules (loaders, DataUpdated
  topic, stealth XMRig configs incl. XOR 0x5a), 45 Suricata rules (DNS/TLS SNI to public RPCs,
  JSON-RPC `eth_call` in HTTP).
- **Automation**: `hunt.yml` (every 6 h, commit data, deploy Pages), `deploy-pages.yml`,
  `ci.yml` (ruff, pytest on 3.11-3.13, JS syntax, JSON, Sigma/YARA/Suricata validation,
  shellcheck), Dependabot.
- **Self-hosting**: `scripts/run_hunt.sh`, `scripts/bootstrap_wsl.sh`, `Makefile`, `Dockerfile`
  and `docker-compose.yml`; deployment guide in `docs/deploy.md`.

### First findings (Polygon, 2026-10-19)
- 6 contracts, 71 config updates, 3 operator wallets.
- Stealth XMRig cluster storing XOR(0x5a)-encoded miner configs.
- A contract rotating C2 URLs.

[Unreleased]: https://github.com/tstefan-ws/deaddrop-hunter/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/tstefan-ws/deaddrop-hunter/releases/tag/v0.1.0
