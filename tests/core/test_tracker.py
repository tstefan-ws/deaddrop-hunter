"""Public tracker: import, prove the deployer, re-read. Never trust the list itself."""

import json

import pytest

from deaddrop_hunter.bytecode import created_address, shape_of
from deaddrop_hunter.collectors import deploy_search, tracker
from deaddrop_hunter.collectors.block_watch import first_endpoint
from deaddrop_hunter.config import load_config, parse_config
from deaddrop_hunter.hunt import make_context, run_hunt
from deaddrop_hunter.providers import ProviderUnavailable
from deaddrop_hunter.rpc import RpcClient, RpcError
from deaddrop_hunter.store import load_data

from .test_block_watch import ADMIN, GET_URL, SET_URL, TRANSFER, _abi_string, _code

OWNER = "0x34c15320d6e8f59f1b66f6c191aaa7f87b894b66"
OTHER = "0x9a7bc3d1e5f60718293a4b5c6d7e8f9012345678"
DROP = _code(GET_URL, SET_URL, ADMIN)
C1, C2 = created_address(OWNER, 0), created_address(OWNER, 1)
URL = "https://tracker.invalid/stats.json"
DAY1, DAY2 = "2026-12-27T08:00:00Z", "2026-12-28T09:00:00Z"


class Sim:
    """Contracts by address -> (code, value, owner in slot 0)."""

    def __init__(self, contracts, nonces=None, refuse=()):
        self.contracts, self.nonces, self.refuse, self.calls = contracts, nonces or {OWNER: 2}, refuse, []

    def __call__(self, method, url, body, headers, timeout):
        req = json.loads(body)
        m, p = req["method"], req["params"]
        self.calls.append((m, p))
        res = err = None
        if url in self.refuse and m in ("eth_call", "eth_getStorageAt"):
            err = "forbidden: address is blocked"
        elif m == "eth_blockNumber":
            res = hex(1000)
        elif m == "eth_getTransactionCount":
            res = hex(self.nonces.get(p[0], 0))
        elif m == "eth_getCode":
            res = self.contracts.get(p[0], ("0x",))[0]
        elif m == "eth_call":
            value = self.contracts[p[0]["to"]][1]
            res, err = (_abi_string(value), None) if value else (None, "execution reverted")
        elif m == "eth_getStorageAt":
            owner = self.contracts[p[0]][2]
            res = "0x" + (owner[2:] if owner and p[1] == "0x0" else "").rjust(64, "0")
        else:
            err = "missing trie node"
        out = {"jsonrpc": "2.0", "id": req["id"]}
        out |= {"error": {"code": -32000, "message": err}} if err else {"result": res}
        return 200, json.dumps(out).encode()


def _row(address, **kw):
    return {"address": address, "chainId": 137, "family": "lenai", "lastChanged": "2026-12-20", **kw}


def _cfg(rpcs=("https://a.invalid",), deploy=False):
    hunts = [{"id": "t", "kind": "tracker", "chains": ["polygon"], "url": URL, "source": "Ohey",
              "reference": "https://tracker.invalid/page"}]
    if deploy:
        hunts.append({"id": "deployment-search", "kind": "deploy", "chains": ["polygon"]})
    chain = {"chain_id": 137, "rpcs": [{"url": u} for u in rpcs]}
    return parse_config({"chains": {"polygon": chain}, "hunts": hunts}, env={})


def _hunt(tmp_path, sim, rows, now=DAY1, cfg=None):
    def no_key(*_a):
        raise ProviderUnavailable("no key (test)")
    ctx = make_context(cfg or _cfg(), rpc_factory=lambda c: RpcClient(c, transport=sim, sleep=lambda s: None),
                       etherscan_factory=no_key, dune_factory=no_key)
    fetched = []

    def fetch(url, limit):
        fetched.append(url)
        if isinstance(rows, Exception):
            raise rows
        return rows if isinstance(rows, bytes) else json.dumps({"contracts": rows}).encode()
    ctx.fetch = fetch
    return run_hunt(cfg or _cfg(), tmp_path, ctx=ctx, now=now), load_data(tmp_path), fetched


def test_imports_with_our_own_reading_a_proven_deployer_and_credit(tmp_path):
    sim = Sim({C1: (DROP, "https://evil-one.xyz/a", OWNER)})
    rep, data, _ = _hunt(tmp_path, sim, [_row(C1.upper().replace("0X", "0x"), destinations=["lies[.]com"])])
    (c,) = data["contracts"]
    assert c["address"] == C1 and c["operator_wallets"] == [OWNER] and c["evidence"] == "decoded"
    assert c["latest_value_decoded"] == "https://evil-one.xyz/a"
    assert c["reported_by"] == {"source": "Ohey", "url": "https://tracker.invalid/page", "name": "lenai"}
    assert c["last_seen"] == "2026-12-20T00:00:00Z"            # when it changed, not when we imported it
    assert "lies" not in json.dumps(data) and not rep.failed


def test_a_claimed_owner_that_did_not_deploy_it_is_not_blamed(tmp_path):
    sim = Sim({C1: (DROP, "https://evil-one.xyz/a", OTHER)}, nonces={OTHER: 5})
    assert _hunt(tmp_path, sim, [_row(C1)])[1]["contracts"][0]["operator_wallets"] == []


def test_a_busy_wallet_is_not_followed(tmp_path):
    sim = Sim({C1: (DROP, "https://evil-one.xyz/a", OWNER)}, nonces={OWNER: tracker.MAX_NONCES + 1})
    assert _hunt(tmp_path, sim, [_row(C1)])[1]["contracts"][0]["operator_wallets"] == []


def test_read_daily_and_a_changed_value_is_a_change(tmp_path):
    sim = Sim({C1: (DROP, "https://evil-one.xyz/a", OWNER)})
    _hunt(tmp_path, sim, [_row(C1)])
    sim.contracts[C1] = (DROP, "https://evil-two.xyz/b", OWNER)
    assert _hunt(tmp_path, sim, [_row(C1)], now="2026-12-27T20:00:00Z")[2] == []       # not due yet
    _, data, fetched = _hunt(tmp_path, sim, [_row(C2)], now=DAY2)
    assert fetched == [URL]
    (c,) = data["contracts"]
    assert c["latest_value_decoded"] == "https://evil-two.xyz/b" and c["update_count"] == 2 and c["last_seen"] == DAY2
    assert c["reported_by"]["source"] == "Ohey"
    assert _hunt(tmp_path, sim, [_row(C1)], now="2026-12-29T10:00:00Z")[0].added == 0  # same value: nothing new


def test_tokens_and_empty_addresses_are_left_out(tmp_path):
    sim = Sim({C1: (_code(TRANSFER, GET_URL), "https://evil-one.xyz", OWNER)})
    assert _hunt(tmp_path, sim, [_row(C1), _row(C2)])[1]["contracts"] == []


def test_a_silent_contract_stays_a_candidate(tmp_path):
    sim = Sim({C1: (_code(ADMIN), None, None)})
    (c,) = _hunt(tmp_path, sim, [_row(C1)])[1]["contracts"]
    assert c["evidence"] == "candidate" and c["reported_by"]["name"] == "lenai"


@pytest.mark.parametrize("rows", [
    TimeoutError("down"), b"<html>", b"[]", b"{}", b'{"contracts": 5}', b'{"contracts": []}'])
def test_a_broken_list_never_stops_the_hunt(tmp_path, rows):
    rep, data, _ = _hunt(tmp_path, Sim({}), rows)
    assert len(rep.failed) == 1 and data["meta"]["cursors"] == []      # so the next run tries again


def test_rows_are_checked_strictly():
    rows = [_row(C1, family="<img src=x>", lastChanged="soon"), _row("0x12"), _row(C2, chainId="137"), "x", None,
            _row(C2, chainId=1)]
    out = tracker.parse(json.dumps({"contracts": rows}).encode())
    assert out == {137: [tracker.Entry(C1, "", None)], 1: [tracker.Entry(C2, "lenai", "2026-12-20T00:00:00Z")]}


def test_a_proven_deployer_leads_to_the_rest_of_its_contracts(tmp_path):
    sealed = "TD1.EC7Xn__MYOHzfeak.qgaBYPX7MWMESUtFa1Un7Q.2k9pGyHDthPmks94ScRnbt3eh"
    code = _code("52bfe789", ADMIN)
    sim = Sim({C1: (code, sealed, OWNER), C2: (code, sealed + "x", OWNER)})
    cfg = _cfg(deploy=True)
    _hunt(tmp_path, sim, [_row(C1)], cfg=cfg)
    data = _hunt(tmp_path, sim, [_row(C1)], cfg=cfg, now="2026-12-27T09:00:00Z")[1]
    sibling = next(c for c in data["contracts"] if c["address"] == C2)
    assert sibling["operator_wallets"] == [OWNER] and sibling["reported_by"] is None   # ours, not theirs
    assert deploy_search.seed_wallets(data["contracts"], cfg) == [OWNER]


def test_a_provider_that_blocks_the_address_is_passed_over(tmp_path):
    sim = Sim({C1: (DROP, "https://evil-one.xyz/a", OWNER)}, refuse=("https://a.invalid",))
    cfg = _cfg(("https://a.invalid", "https://b.invalid"))
    assert _hunt(tmp_path, sim, [_row(C1)], cfg=cfg)[1]["contracts"][0]["evidence"] == "decoded"

    def reverts(_eps):
        asked.append(1)
        raise RpcError("execution reverted")
    asked = []
    with pytest.raises(RpcError):
        first_endpoint(RpcClient(cfg.chains["polygon"]), reverts)
    assert len(asked) == 1                                             # a revert is an answer: ask once


def test_config():
    (h,) = [h for h in load_config("config/hunts.toml", env={}).hunts if h.kind == "tracker"]
    assert h.source == "Ohey" and h.reference and h.every_hours >= 24 and h.wallets
    with pytest.raises(ValueError):
        parse_config({"hunts": [{"id": "x", "kind": "tracker", "url": "http://plain.example"}]}, env={})
    assert shape_of(DROP).known_family
