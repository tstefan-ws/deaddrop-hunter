"""A website named in a sentence is not a dead drop. Anything a program could read still is."""

import json

import pytest

from deaddrop_hunter.build import build
from deaddrop_hunter.classify import is_mention
from deaddrop_hunter.exporters import run_exports
from deaddrop_hunter.store import write_data

from .test_build import CFG, NOW, W1, W2, A, B, _ev

GREETING = "gm onchain \u2014 ChainGreets.xyz"


@pytest.mark.parametrize("text", [
    GREETING,
    "daisha.ai \u2014 first on the wall. Agent Wall is live.",
    "This project is now part of Chisel-- FOSS cross-chain transaction signing. https://someone.github.io/chisel\n",
    "Built with love by example-studio.xyz",
])
def test_sentences_are_mentions(text):
    assert is_mention(text)


@pytest.mark.parametrize("text", [
    None, "", "Router 1", "hello big world",
    "evil-one.xyz", "https://evil-one.xyz/gate.php", "https://evil-one.xyz;https://evil-two.xyz",
    "evil-one.xyz|10b78d0f210c6911", "evil-one.xyz evil-two.xyz evil-three.xyz",
    "https://evil-one.xyz aHR0cHM6Ly9leGFtcGxlLm9yZw==",
    "connect now evil-one.xyz:8443", "please use 78.40.198.61", "host evil-one.xyz key abcdef",
    "backup server evil-one.xyz", "powershell -w hidden iwr evil-one.xyz",
    '{"note": "welcome to the pool", "url": "https://evil-one.xyz"}',
    "document.write(1); window.open('https://evil-one.xyz') and more words",
])
def test_payloads_are_not_mentions(text):
    assert not is_mention(text)


def _iocs(out):
    return {i["value"]: i for i in out["iocs"]}


def test_contract_with_only_a_sentence_is_not_confirmed():
    out = build([_ev(A, W1, 10, "2026-10-01T00:00:00Z", GREETING),
                 _ev(B, W2, 11, "2026-10-02T00:00:00Z", "https://evil-one.xyz")], CFG, now=NOW)
    assert {c["address"]: c["evidence"] for c in out["contracts"]} == {A: "candidate", B: "decoded"}
    iocs = _iocs(out)
    assert iocs["chaingreets.xyz"]["mention_only"] and not iocs["evil-one.xyz"]["mention_only"]
    assert iocs[A]["confidence"] == iocs[W1]["confidence"] == 55
    assert not iocs[A]["mention_only"]


def test_one_real_sighting_outweighs_any_number_of_mentions():
    for first, second in ((GREETING, "chaingreets.xyz"), ("chaingreets.xyz", GREETING)):
        out = build([_ev(A, W1, 10, "2026-10-01T00:00:00Z", first),
                     _ev(A, W1, 11, "2026-10-02T00:00:00Z", second, old=first)], CFG, now=NOW)
        assert not _iocs(out)["chaingreets.xyz"]["mention_only"]
        assert out["contracts"][0]["evidence"] == "decoded"


def test_mentions_stay_in_the_feeds_and_out_of_the_blocklists(tmp_path):
    out = build([_ev(A, W1, 10, "2026-10-19T00:00:00Z", GREETING),
                 _ev(B, W2, 11, "2026-10-19T01:00:00Z", "https://evil-one.xyz")], CFG, now=NOW)
    write_data(tmp_path / "data", out)
    run_exports(tmp_path / "data", tmp_path / "feeds", ["txt", "csv", "misp", "stix"])
    domains = (tmp_path / "feeds/txt/domains.txt").read_text(encoding="utf-8")
    assert "evil-one.xyz" in domains and "chaingreets" not in domains
    assert "chaingreets.xyz" in (tmp_path / "feeds/csv/iocs.csv").read_text(encoding="utf-8")
    attrs = [a for p in (tmp_path / "feeds/misp").glob("*.json")
             for a in json.loads(p.read_text(encoding="utf-8")).get("Event", {}).get("Attribute", [])]
    assert {a["to_ids"] for a in attrs if a["value"] == "chaingreets.xyz"} == {False}
