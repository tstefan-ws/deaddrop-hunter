"""Public lists of known-harmless infrastructure, used to flag indicators for review.

A match never removes anything: it names the list in ``review_lists`` and keeps the value out of
the text blocklists. Only the lists are downloaded. Extracted values are compared locally and
never sent, resolved or visited.

Sources, both without a key:

- MISP warninglists (CC0 1.0, updated about weekly): one JSON file per list, whose ``type`` says
  how to compare (``string`` exact, ``hostname`` host and its subdomains, ``cidr`` networks).
- Tranco (updated daily): a zipped CSV of ``rank,domain``.
"""

from __future__ import annotations

import io
import ipaddress
import json
import logging
import os
import re
import time
import urllib.request
import zipfile
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

from . import USER_AGENT
from .classify import url_host

log = logging.getLogger(__name__)

TRANCO_URL = "https://tranco-list.eu/top-1m.csv.zip"
MISP_URL = "https://raw.githubusercontent.com/MISP/misp-warninglists/main/lists/{}/list.json"

# The tail of the million is noisy and cheap to get into, so only the top is trusted this far.
TRANCO_TOP = 100_000
TRANCO = "tranco-top-100k"

# Cloud and datacenter ranges are left out on purpose: operators rent servers there. So are the
# public-dns lists: tens of thousands of single addresses that once answered a DNS query.
MISP_LISTS = (
    "apple-domains", "automated-malware-analysis", "bank-website", "captive-portals", "cloudflare",
    "common-ioc-false-positive", "crl-hostname", "fastly", "google", "microsoft", "microsoft-office365",
    "microsoft-win11-connection-endpoints", "public-ipfs-gateways",
    "security-provider-blogpost", "telegram-ips", "url-shortener", "whats-my-ip", "wikimedia",
)
# Not matched against: these say where anyone can get a subdomain. The parents are popular, the
# subdomains are whoever registered them. Public suffixes, dynamic DNS, abused hosting services.
SHARED_LISTS = ("second-level-tlds", "dynamic-dns", "lots-project")
SHARED_HOSTING = frozenset({
    "trycloudflare.com", "workers.dev", "pages.dev", "github.io", "web.app", "vercel.app", "netlify.app",
    "ngrok.io", "ngrok-free.app", "ngrok-free.dev", "loca.lt", "serveo.net", "lhr.life",
})

MAX_AGE = 24 * 3600                       # seconds before a cached list is fetched again
MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024     # per file; the Tranco zip is about 10 MB
MAX_CACHED_BYTES = 4 * 1024 * 1024        # per list, after trimming
TIMEOUT = 15.0                            # one network wait
DEADLINE = 60.0                           # one whole download

_HOST = re.compile(r"[a-z0-9_-]+(?:\.[a-z0-9_-]+)+")

Fetch = Callable[[str, int], bytes]


def download(url: str, limit: int) -> bytes:
    """GET ``url``, giving up past ``limit`` bytes or ``DEADLINE`` seconds."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    stop = time.monotonic() + DEADLINE
    out = bytearray()
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:  # noqa: S310 - fixed list hosts only
        while chunk := resp.read(64 * 1024):
            out += chunk
            if len(out) > limit:
                raise ValueError(f"larger than {limit} bytes")
            if time.monotonic() > stop:
                raise TimeoutError(f"not finished after {DEADLINE:.0f} s")
    return bytes(out)


def _parse_tranco(body: bytes) -> dict:
    entries = []
    with zipfile.ZipFile(io.BytesIO(body)) as z, z.open(z.namelist()[0]) as fh:
        # Reads only the lines it keeps, so a hostile archive cannot unpack to something huge.
        while len(entries) < TRANCO_TOP and (line := fh.readline(512)):
            entries.append(line.decode("ascii").strip().split(",", 1)[1].lower())
    return {"type": "hostname", "entries": entries}


def _parse_misp(body: bytes) -> dict:
    doc = json.loads(body)
    kind = doc.get("type", "string")
    # "substring" would match inside unrelated names, so those entries are compared as hosts.
    kind = "hostname" if kind == "substring" else kind
    if kind not in ("string", "hostname", "cidr"):
        raise ValueError(f"unsupported list type {kind!r}")
    return {"type": kind, "entries": [str(x).strip().lower().lstrip(".") for x in doc["list"]]}


def _parents(host: str) -> list[str]:
    labels = host.split(".")
    return [".".join(labels[n:]) for n in range(1, len(labels) - 1)]


def _host_of(ioc_type: str, value: str) -> str:
    if ioc_type != "url":
        return value.lower().rstrip(".")
    # Values are written by attackers. Cut where a browser would, so "evil.ru#@popular.com" is evil.ru.
    return url_host(re.split(r"[/?#\\]", value.split("://", 1)[-1], maxsplit=1)[0])


def _has_page(url: str) -> bool:
    """Whether a URL points at something below the front page of its host."""
    rest = re.split(r"[/?#\\]", url.split("://", 1)[-1], maxsplit=1)
    return len(rest) == 2 and bool(rest[1].strip("/?#\\"))


@dataclass
class KnownLists:
    exact: dict[str, frozenset[str]] = field(default_factory=dict)     # label -> hosts
    suffix: dict[str, frozenset[str]] = field(default_factory=dict)    # label -> hosts, with subdomains
    nets: dict[str, frozenset] = field(default_factory=dict)           # label -> networks
    shared: frozenset[str] = SHARED_HOSTING
    # Lists that could be neither downloaded nor read from the cache.
    missing: frozenset[str] = frozenset()

    @property
    def parents_ok(self) -> bool:
        """Without every shared-hosting list we cannot tell a CDN host from a rented subdomain."""
        return not any(f"misp/{n}" in self.missing for n in SHARED_LISTS)

    def match(self, ioc_type: str, value: str) -> list[str]:
        """Labels of the lists that hold this indicator, sorted."""
        if ioc_type not in ("domain", "url", "ipv4", "ipv6"):
            return []
        host = _host_of(ioc_type, value)
        try:
            ip = ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            around = {ipaddress.ip_network((ip, n), strict=False) for n in range(ip.max_prefixlen + 1)}
            return sorted(label for label, nets in self.nets.items() if not around.isdisjoint(nets))
        if not _HOST.fullmatch(host):
            return []
        if ioc_type == "url" and _has_page(value) and not self.shared.isdisjoint({host, *_parents(host)}):
            return []       # one page on a site where anyone can post: the site's fame says nothing about it
        names = {host}
        if self.parents_ok:
            for parent in _parents(host):
                if parent in self.shared:
                    break
                names.add(parent)
        return sorted([label for label, hosts in self.exact.items() if host in hosts]
                      + [label for label, hosts in self.suffix.items() if not names.isdisjoint(hosts)])

    def review(self, ioc_type: str, value: str, before: list[str]) -> list[str]:
        """``match``, keeping an earlier flag when the list behind it could not be checked."""
        unsure = self.missing if self.parents_ok else self.missing | self.suffix.keys()
        return sorted({*self.match(ioc_type, value), *(x for x in before if x in unsure)})


def _networks(entries: list[str]) -> frozenset:
    out = set()
    for e in entries:
        try:
            out.add(ipaddress.ip_network(e, strict=False))
        except ValueError:
            continue
    return frozenset(out)


def _read_cache(path: Path) -> dict | None:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        float(doc["fetched_at"])
        return doc if doc["type"] and doc["entries"] else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _get(label: str, cache_dir: Path, fetch: Fetch, now: float, offline: bool) -> dict | None:
    """One list from the cache or the network; None when neither works."""
    path = cache_dir / f"{label.replace('/', '-')}.json"
    cached = _read_cache(path)
    if offline or (cached and 0 <= now - cached["fetched_at"] < MAX_AGE):
        return cached
    try:
        if label == TRANCO:
            doc = _parse_tranco(fetch(TRANCO_URL, MAX_DOWNLOAD_BYTES))
        else:
            doc = _parse_misp(fetch(MISP_URL.format(label.removeprefix("misp/")), MAX_DOWNLOAD_BYTES))
        if not doc["entries"]:
            raise ValueError("empty list")
        text = json.dumps({"fetched_at": now, **doc})
        if len(text) > MAX_CACHED_BYTES:
            raise ValueError(f"larger than {MAX_CACHED_BYTES} bytes")
    except Exception as e:  # noqa: BLE001 - a list must never stop the hunt, whatever it sends
        log.warning("%s: download failed (%s); %s", label, e, "using the old copy" if cached else "not checked")
        return cached
    try:
        cache_dir.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, path)
    except OSError as e:
        log.warning("%s: cannot cache (%s)", label, e)
    return doc


def load(cache_dir: Path, fetch: Fetch | None = None, now: float | None = None,
         offline: bool = False) -> KnownLists:
    """Every list, from ``cache_dir`` when fresh. Never raises for a list that cannot be had."""
    fetch = fetch or download
    now = time.time() if now is None else now
    labels = [TRANCO, *(f"misp/{n}" for n in (*MISP_LISTS, *SHARED_LISTS))]
    with ThreadPoolExecutor(max_workers=8) as pool:
        docs = dict(zip(labels, pool.map(lambda x: _get(x, cache_dir, fetch, now, offline), labels), strict=True))
    out = KnownLists(missing=frozenset(label for label, doc in docs.items() if doc is None))
    shared = set(SHARED_HOSTING)
    for label, doc in docs.items():
        if doc is None:
            continue
        if label.removeprefix("misp/") in SHARED_LISTS:
            shared.update(doc["entries"])
        elif doc["type"] == "cidr":
            out.nets[label] = _networks(doc["entries"])
        else:
            target = out.suffix if doc["type"] == "hostname" else out.exact
            target[label] = frozenset(doc["entries"])
    out.shared = frozenset(shared)
    return out
