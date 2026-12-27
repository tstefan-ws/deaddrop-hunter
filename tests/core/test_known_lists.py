"""Known-harmless lists: matching, shared hosting, caching and failed downloads. No network."""

import io
import json
import zipfile

import pytest

from deaddrop_hunter import known_lists as kl
from deaddrop_hunter.build import build
from deaddrop_hunter.config import parse_config
from deaddrop_hunter.hunt import run_hunt, run_rebuild
from deaddrop_hunter.store import make_event

SHARED = ["trycloudflare.com", "workers.dev", "github.io", "co.uk"]
MISP = {
    "second-level-tlds": ("string", SHARED),
    "dynamic-dns": ("hostname", [".duckdns.org"]),
    "lots-project": ("hostname", ["pastebin.com"]),
    "google": ("hostname", ["google.com", "web.app"]),
    "crl-hostname": ("string", ["ocsp.example.net"]),
    "cloudflare": ("cidr", ["1.1.1.1", "9.9.9.0/24"]),
}
TRANCO = ["popular.com", "trycloudflare.com", "workers.dev", "github.io", "duckdns.org", "pastebin.com"]


def tranco_zip(domains=TRANCO) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("top-1m.csv", "".join(f"{n},{d}\r\n" for n, d in enumerate(domains, 1)))
    return buf.getvalue()


class Web:
    """Serves small versions of the real lists, and records what was asked for."""

    def __init__(self, broken=()):
        self.broken, self.urls = set(broken), []

    def __call__(self, url, limit):
        self.urls.append(url)
        name = kl.TRANCO if url == kl.TRANCO_URL else url.split("/")[-2]
        if "*" in self.broken or name in self.broken:
            raise OSError("down")
        if name == kl.TRANCO:
            return tranco_zip()
        kind, entries = MISP.get(name, ("string", ["unused.example"]))
        return json.dumps({"name": name, "type": kind, "list": entries}).encode()


def load(tmp_path, web=None, **kw):
    return kl.load(tmp_path / "lists", fetch=web or Web(), **kw)


def event(value: str, tx="0x" + "1" * 64) -> dict:
    return make_event(chain="polygon", block=1, timestamp="2026-12-01T00:00:00Z", tx_hash=tx,
                      contract="0x" + "a" * 40, sender="0x" + "b" * 40, selector=None, hunt_id="t",
                      old=None, new=value.encode())


def test_exact_match_names_the_list(tmp_path):
    lists = load(tmp_path)
    assert lists.match("domain", "popular.com") == [kl.TRANCO]
    assert lists.match("url", "https://user@Popular.com:8443/a?b") == [kl.TRANCO]
    assert lists.match("domain", "ocsp.example.net") == ["misp/crl-hostname"]
    assert lists.match("ipv4", "1.1.1.1") == ["misp/cloudflare"]
    assert lists.match("url", "http://9.9.9.9/x") == ["misp/cloudflare"]
    assert lists.match("domain", "xororand.ru") == []
    assert lists.match("evm-wallet", "popular.com") == []


def test_ordinary_subdomain_matches_its_parent(tmp_path):
    lists = load(tmp_path)
    assert lists.match("domain", "cdn.popular.com") == [kl.TRANCO]
    assert lists.match("domain", "a.ocsp.example.net") == []      # MISP type "string" is exact
    assert lists.match("domain", "notpopular.com") == []


@pytest.mark.parametrize("host", [
    "words-in-a-row.trycloudflare.com", "x.account.workers.dev", "someone.github.io", "bad.duckdns.org",
    "raw.pastebin.com", "evil.web.app", "tunnel.loca.lt",
])
def test_shared_hosting_subdomain_is_not_cleared_by_its_parent(tmp_path, host):
    web = Web()
    lists = load(tmp_path, web)
    assert lists.match("domain", host) == []
    assert lists.match("url", f"https://{host}/gate") == []


def test_shared_hosting_parent_itself_still_matches(tmp_path):
    assert load(tmp_path).match("domain", "github.io") == [kl.TRANCO]


def test_a_page_on_a_sharing_site_is_not_cleared_by_the_site(tmp_path):
    lists = load(tmp_path)
    assert lists.match("url", "https://pastebin.com/raw/Ab12Cd34") == []
    assert lists.match("url", "https://pastebin.com?x=Ab12") == []
    assert lists.match("url", "https://pastebin.com/") == [kl.TRANCO]
    assert lists.match("domain", "pastebin.com") == [kl.TRANCO]      # blocking the whole site would hurt
    assert lists.match("url", "https://popular.com/a") == [kl.TRANCO]


@pytest.mark.parametrize("url", [
    "http://evil.ru#@popular.com/", "http://evil.ru#.popular.com", "http://evil.ru\\@popular.com/",
    "http://evil.ru?.popular.com",
])
def test_crafted_url_cannot_borrow_a_known_host(tmp_path, url):
    assert load(tmp_path).match("url", url) == []


def test_without_the_shared_hosting_lists_only_exact_hosts_match(tmp_path):
    lists = load(tmp_path, Web(broken={"second-level-tlds"}))
    assert lists.match("domain", "cdn.popular.com") == []
    assert lists.match("domain", "popular.com") == [kl.TRANCO]


def test_fresh_cache_is_not_downloaded_again(tmp_path):
    web = Web()
    load(tmp_path, web, now=1000.0)
    first = len(web.urls)
    load(tmp_path, web, now=1000.0 + kl.MAX_AGE - 1)
    assert len(web.urls) == first
    load(tmp_path, web, now=1000.0 + kl.MAX_AGE + 1)
    assert len(web.urls) == 2 * first


def test_failed_download_uses_the_old_copy(tmp_path):
    load(tmp_path, now=1000.0)
    lists = load(tmp_path, Web(broken="*"), now=1000.0 + 10 * kl.MAX_AGE)
    assert lists.match("domain", "popular.com") == [kl.TRANCO]
    assert not lists.missing


def test_failed_download_without_a_copy_reports_the_list_as_missing(tmp_path):
    lists = load(tmp_path, Web(broken={kl.TRANCO}))
    assert kl.TRANCO in lists.missing
    assert lists.match("domain", "popular.com") == []
    assert lists.match("domain", "www.google.com") == ["misp/google"]


@pytest.mark.parametrize("body", [b"not a zip", b"", tranco_zip([])])
def test_unusable_body_counts_as_a_failed_download(tmp_path, body):
    def fetch(url, limit):
        return body if url == kl.TRANCO_URL else Web()(url, limit)

    assert kl.TRANCO in load(tmp_path, fetch).missing


def test_offline_never_downloads(tmp_path):
    web = Web()
    assert kl.TRANCO in load(tmp_path, web, offline=True).missing
    assert web.urls == []


def test_oversized_list_is_refused(tmp_path, monkeypatch):
    monkeypatch.setattr(kl, "MAX_CACHED_BYTES", 40)
    lists = load(tmp_path)
    assert kl.TRANCO in lists.missing
    assert not list((tmp_path / "lists").glob("tranco*"))


def test_download_stops_at_the_limit(monkeypatch):
    class Resp(io.BytesIO):
        pass

    monkeypatch.setattr(kl.urllib.request, "urlopen", lambda *a, **k: Resp(b"x" * 101))
    with pytest.raises(ValueError):
        kl.download("https://lists.invalid/a", 100)


def test_only_the_top_of_tranco_is_kept(tmp_path, monkeypatch):
    monkeypatch.setattr(kl, "TRANCO_TOP", 1)
    lists = load(tmp_path)
    assert lists.match("domain", "popular.com") == [kl.TRANCO]
    assert lists.match("domain", "pastebin.com") == []


# --- in the data -----------------------------------------------------------------------------
def by_value(built):
    return {i["value"]: i for i in built["iocs"]}


def test_build_flags_without_dropping_anything(tmp_path):
    cfg = parse_config({}, env={})
    evs = [event("https://popular.com/a"), event("https://x.trycloudflare.com/a", "0x" + "2" * 64)]
    plain, flagged = build(evs, cfg), build(evs, cfg, known=load(tmp_path))
    assert flagged["events"] == plain["events"]
    assert by_value(flagged).keys() == by_value(plain).keys()
    assert by_value(flagged)["popular.com"]["review_lists"] == [kl.TRANCO]
    assert by_value(flagged)["https://popular.com/a"]["review_lists"] == [kl.TRANCO]
    assert by_value(flagged)["x.trycloudflare.com"]["review_lists"] == []


def test_flag_survives_a_run_without_that_list_and_clears_when_the_list_drops_it(tmp_path):
    cfg = parse_config({}, env={})
    evs = [event("https://popular.com/a")]
    before = build(evs, cfg, known=load(tmp_path / "a"))["iocs"]
    down = build(evs, cfg, existing_iocs=before, known=load(tmp_path / "b", Web(broken={kl.TRANCO})))
    assert by_value(down)["popular.com"]["review_lists"] == [kl.TRANCO]
    assert by_value(build(evs, cfg, existing_iocs=before))["popular.com"]["review_lists"] == [kl.TRANCO]
    off = build(evs, cfg, existing_iocs=before, known=kl.KnownLists())
    assert by_value(off)["popular.com"]["review_lists"] == []


def test_hunt_completes_when_every_download_fails(tmp_path, monkeypatch):
    data = tmp_path / "data"
    data.mkdir()
    (data / "events.json").write_text(json.dumps([event("https://popular.com/a")]), encoding="utf-8")
    web = Web(broken="*")
    monkeypatch.setattr(kl, "download", web)
    rep = run_hunt(parse_config({"settings": {"known_lists": True}}, env={}), data)
    assert web.urls and rep.counts["events"] == 1
    iocs = json.loads((data / "iocs.json").read_text(encoding="utf-8"))
    assert {i["value"] for i in iocs} >= {"popular.com", "https://popular.com/a"}


def test_hunt_downloads_and_rebuild_only_reads_the_cache(tmp_path, monkeypatch):
    data = tmp_path / "data"
    data.mkdir()
    (data / "events.json").write_text(json.dumps([event("https://popular.com/a")]), encoding="utf-8")
    cfg = parse_config({"settings": {"known_lists": True}}, env={})
    web = Web()
    monkeypatch.setattr(kl, "download", web)
    run_hunt(cfg, data)
    asked = len(web.urls)
    run_rebuild(cfg, data)
    assert asked and len(web.urls) == asked
    iocs = {i["value"]: i for i in json.loads((data / "iocs.json").read_text(encoding="utf-8"))}
    assert iocs["popular.com"]["review_lists"] == [kl.TRANCO]
    assert (tmp_path / ".cache" / "known-lists").is_dir()
