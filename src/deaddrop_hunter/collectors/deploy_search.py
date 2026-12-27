"""Deployment search: what else has a confirmed operator put on-chain, on any chain?

A contract's address is ``keccak(rlp([deployer, nonce]))``, so a wallet's transaction count is
enough to name every contract it could have created. No explorer, no API key: ask for the
count, compute the addresses, and see which ones hold code. The same wallet address works on
every EVM chain, so an operator found on Polygon is looked up on the others too.

Seeds are confirmed operators only, and everything found belongs to the *same* wallet, so the
search never spreads to strangers. Known misses: contracts made through a factory (their
deployer is the factory) and wallets busier than ``max_nonces``, whose older history is
reported as skipped.
"""

from __future__ import annotations

import hashlib
import logging
import re
from collections.abc import Iterable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from ..bytecode import Shape, created_address, probe_selectors, shape_of
from ..classify import UNKNOWN, classify, extract_iocs, is_dual_use, looks_like_command, looks_like_script
from ..config import Chain, Config, Hunt
from ..decoders import decode_value, is_printable
from ..rpc import RpcError
from ..store import iso, make_event
from . import HuntContext
from .block_watch import NETWORK_IOCS, _code_text, _read_value, _worth_keeping, read_storage_text

log = logging.getLogger(__name__)

WORKERS = 6                  # same politeness as block-watch on free public endpoints
MAX_NONCES = 500
MAX_LOOKUPS = 1500
_OPAQUE = re.compile(r"[A-Za-z0-9+/=_:.-]{40,}")
_TOKEN = re.compile(r"\S{12,}")            # enough from a template already known to hold payloads
_EVM = re.compile(r"0x[0-9a-f]{40}")


@dataclass
class Result:
    events: list[dict] = field(default_factory=list)
    wallets: dict[str, int] = field(default_factory=dict)   # wallet -> next nonce to check
    skipped: dict[str, int] = field(default_factory=dict)   # wallet -> old nonces never checked
    pending: int = 0                                        # nonces left for the next run
    errors: int = 0


def seed_wallets(contracts: Iterable[Mapping], config: Config) -> list[str]:
    """Wallets behind a decoded, classified value, plus the EVM wallets we watch by hand.

    An operator whose only indicators are shared services (an image CDN, an IPFS gateway) is
    not confirmed by them, and expanding it would pull a legitimate project into the data.
    A public tracker's report is a confirmation too: its contracts carry a wallet only when that
    wallet provably deployed them.
    """
    out: set[str] = set()
    for c in contracts:
        if c.get("reported_by"):
            out.update(w for w in c.get("operator_wallets") or [] if _EVM.fullmatch(w))
            continue
        family = c.get("family") or UNKNOWN.family
        if c.get("evidence") != "decoded" or family == UNKNOWN.family:
            continue
        if not family.startswith("xmrig") and not any(
                i.type in NETWORK_IOCS and not is_dual_use(i.type, i.value)
                for i in extract_iocs(c.get("latest_value_decoded"))):
            continue
        out.update(w for w in c.get("operator_wallets") or [] if _EVM.fullmatch(w))
    for w in config.watch_wallets:
        chain = config.chains.get(w.chain)
        if chain is not None and chain.is_evm:
            out.add(w.address)
    return sorted(out)


def _is_payload(value: bytes, shape: Shape) -> bool:
    """Whether text held by a confirmed operator's contract is worth recording: an indicator,
    a config, a script, a command or an opaque blob, but not a label such as "test"."""
    if _worth_keeping(value, shape):
        return True
    text, _ = decode_value(value)
    if not text or not is_printable(text):
        return True
    return (classify(text) is not UNKNOWN or looks_like_script(text) or looks_like_command(text)
            or bool(_OPAQUE.fullmatch(text.strip())))


class _Locator:
    """Finds the transaction that used a nonce, on endpoints that serve historical state."""

    def __init__(self, ctx: HuntContext, chain: Chain, head: int):
        self.rpc, self.chain, self.head = ctx.rpc(chain), chain, head
        self.available = True

    def _count(self, wallet: str, block: int) -> int:
        return int(self.rpc.call("eth_getTransactionCount", [wallet, hex(block)]), 16)

    def find(self, wallet: str, nonce: int) -> tuple[int, str | None, str] | None:
        """(block, timestamp, tx hash), or None when history is not available."""
        if not self.available:
            return None
        try:
            if self._count(wallet, self.head) <= nonce:
                return None                      # mined after the head we are working from
            lo, hi = 0, self.head
            while lo < hi:
                mid = (lo + hi) // 2
                if self._count(wallet, mid) > nonce:
                    hi = mid
                else:
                    lo = mid + 1
            blk = self.rpc.call("eth_getBlockByNumber", [hex(lo), True]) or {}
        except (RpcError, TypeError, ValueError) as e:
            # Usually "missing trie node": this chain's free endpoints keep no history, so do
            # not ask again this run. The contract is still reported, without a date.
            log.info("%s: no historical state (%s); deployments will be undated", self.chain.key, e)
            self.available = False
            return None
        for t in blk.get("transactions") or []:
            if (t.get("from") or "").lower() == wallet and int(t.get("nonce") or "0x0", 16) == nonce:
                return lo, iso(int(blk["timestamp"], 16)), t["hash"]
        return None


def _inspect(ctx: HuntContext, chain: Chain, wallet: str, nonce: int, address: str, code: str, *,
             hunt_id: str, templates: frozenset[str], locator: _Locator, now: str) -> dict | None:
    shape = shape_of(code)
    if shape.token_like and not shape.known_family:
        return None
    selector = value = None
    for sel in probe_selectors(shape):
        value = _read_value(ctx, chain, address, sel)
        if value is not None:
            selector = sel
            break
    if value is None:
        value = read_storage_text(ctx, chain, address) or _code_text(code)
    from_template = shape.code_hash in templates
    if value is not None and not _is_payload(value, shape) and not (
            from_template and _TOKEN.fullmatch(decode_value(value)[0] or "")):
        return None
    if value is None and not (shape.known_family or from_template):
        return None                              # silent, and built from nothing we recognise
    # Same id scheme as `probe`: without history there is no transaction to point at.
    undated = "probe:" + hashlib.sha256((chain.key + address).encode()).hexdigest()[:16]
    block, ts, tx = locator.find(wallet, nonce) or (0, None, undated)
    ev = make_event(chain=chain.key, block=block, timestamp=ts, tx_hash=tx, contract=address, sender=wallet,
                    selector=selector, hunt_id=hunt_id, old=None, new=value)
    ev["code_hash"] = shape.code_hash
    ev["read_at"] = now                          # the value is what it holds now, not at birth
    return ev


def collect(ctx: HuntContext, hunt: Hunt, chain: Chain, wallets: list[str], head: int,
            state: Mapping[str, int], *, templates: frozenset[str] = frozenset(), now: str) -> Result:
    rpc = ctx.rpc(chain)
    max_nonces = hunt.max_nonces or MAX_NONCES
    budget = hunt.max_lookups or MAX_LOOKUPS
    known = ctx.known_contracts.get(chain.key, set())
    ignored = {a for c, a in ctx.config.ignore_contracts if c == chain.key}
    res = Result(wallets=dict(state))

    def count(w: str) -> int | None:
        try:
            return int(rpc.call("eth_getTransactionCount", [w, "latest"]), 16)
        except (RpcError, TypeError, ValueError) as e:
            log.warning("%s: transaction count of %s failed: %s", chain.key, w, e)
            return None

    def code_at(address: str) -> str | None:
        try:
            return rpc.get_code(address) or "0x"
        except RpcError as e:
            log.warning("%s: eth_getCode %s failed: %s", chain.key, address, e)
            return None

    found: list[tuple[str, int, str, str]] = []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for w, total in zip(wallets, pool.map(count, wallets), strict=True):
            if total is None:
                res.errors += 1
                continue
            start = state.get(w)
            if start is None:
                start = max(0, total - max_nonces)
                if start:
                    res.skipped[w] = start
            nonces = range(start, total)
            todo = nonces[:budget]
            budget -= len(todo)
            done = start
            addresses = [created_address(w, n) for n in todo]
            for n, address, code in zip(todo, addresses, pool.map(code_at, addresses), strict=True):
                if code is None:                 # could not check: come back to this one
                    res.errors += 1
                    break
                done = n + 1
                if len(code) > 2 and address not in known and address not in ignored:
                    found.append((w, n, address, code))
            res.wallets[w] = done
            res.pending += max(0, total - done)
        locator = _Locator(ctx, chain, head)
        evs = pool.map(lambda f: _inspect(ctx, chain, *f, hunt_id=hunt.id, templates=templates,
                                          locator=locator, now=now), found)
        res.events = [e for e in evs if e is not None]
    log.info("%s %s: %d wallets, %d unknown deployments, %d reported, %d pending",
             chain.key, hunt.id, len(wallets), len(found), len(res.events), res.pending)
    return res
