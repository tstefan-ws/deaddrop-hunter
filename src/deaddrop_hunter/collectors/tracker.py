"""Public tracker: contracts somebody else found, as new places to start from.

Our own hunts need a fingerprint, a wallet or a chain we read block by block. Teams that scan
websites meet contracts we cannot see that way. Once a day this reads their public list and

* **imports** contracts we do not have. What each one holds is read from the chain, by us. The
  tracker's own reading of it is not copied, so our evidence stays our own.
* **proves the deployer.** An address is ``keccak(rlp([wallet, nonce]))``, so an owner found in
  storage or code either created the contract or it did not. A proven deployer feeds the
  deployment search, which then lists everything else that wallet made.
* **re-reads** the imported contracts, because most of them live on chains no other hunt watches.

The list is somebody else's web content: addresses, chain ids, dates and names are checked against
a strict pattern, and nothing in it is ever visited.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
from collections.abc import Callable, Iterable, Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from ..bytecode import created_address, shape_of
from ..config import Chain, Hunt
from ..rpc import RpcError
from ..store import make_event
from . import HuntContext
from .block_watch import first_endpoint, probe_contract

log = logging.getLogger(__name__)

WORKERS = 6
MAX_BYTES = 8 * 1024 * 1024
MAX_ENTRIES = 1000                        # per chain: a broken or hostile list cannot flood the data
MAX_NONCES = 2000                         # a busier wallet may be a shared service: do not attribute to it
OWNER_SLOTS = 3
_ADDRESS = re.compile(r"0x[0-9a-f]{40}")
_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}")
_DATE = re.compile(r"20\d\d-[01]\d-[0-3]\d")
_PUSH20 = re.compile(r"73([0-9a-f]{40})")

Fetch = Callable[[str, int], bytes]


@dataclass(frozen=True)
class Entry:
    address: str
    name: str                             # what the tracker calls the kit; "" when unusable
    changed: str | None                   # day of the last change, as the tracker saw it


@dataclass
class Result:
    events: list[dict] = field(default_factory=list)
    imported: int = 0
    changed: int = 0
    attributed: int = 0
    errors: int = 0


def parse(body: bytes) -> dict[int, list[Entry]]:
    """Chain id -> entries. Rows that do not fit the pattern are left out."""
    rows = json.loads(body)["contracts"]
    if not isinstance(rows, list):
        raise ValueError("contracts is not a list")
    out: dict[int, dict[str, Entry]] = {}
    for r in rows:
        if not isinstance(r, dict):
            continue
        address, chain_id = str(r.get("address")).lower(), r.get("chainId")
        if not _ADDRESS.fullmatch(address) or not isinstance(chain_id, int):
            continue
        name, day = str(r.get("family") or ""), str(r.get("lastChanged") or "")
        out.setdefault(chain_id, {})[address] = Entry(
            address, name if _NAME.fullmatch(name) else "", f"{day}T00:00:00Z" if _DATE.fullmatch(day) else None)
    if not out:
        raise ValueError("no usable contracts in the list")
    return {k: list(v.values()) for k, v in out.items()}


class _Deployers:
    """Which wallet created a contract, by arithmetic rather than by trust."""

    def __init__(self, ctx: HuntContext, chain: Chain, known: Iterable[str]):
        self.rpc, self.known = ctx.rpc(chain), tuple(known)
        self._made: dict[str, frozenset[str]] = {}

    def _creations(self, wallet: str) -> frozenset[str]:
        if wallet not in self._made:
            made: frozenset[str] = frozenset()
            code = self.rpc.get_code(wallet) or "0x"
            if len(code) <= 2 or code.startswith("0xef0100"):      # a contract is a factory, not a person
                n = int(self.rpc.call("eth_getTransactionCount", [wallet, "latest"]), 16)
                if n <= MAX_NONCES:
                    made = frozenset(created_address(wallet, i) for i in range(n))
                else:
                    log.info("%s: %s sent %d transactions; not attributed", self.rpc.chain.key, wallet, n)
            self._made[wallet] = made
        return self._made[wallet]

    def _owners(self, address: str, code: str) -> list[str]:
        found = _PUSH20.findall(code.lower())
        for slot in range(OWNER_SLOTS):
            word = first_endpoint(self.rpc, lambda eps, s=slot: self.rpc.get_storage_at(address, s, endpoints=eps))
            word = (word or "0x")[2:].rjust(64, "0")
            # An owner sits in the low 20 bytes, or one byte up when it shares its slot with a flag.
            found += [w for w in (word[24:], word[22:62]) if word.startswith("0" * 22)]
        return [f"0x{w}" for w in dict.fromkeys(found) if not w.startswith("0" * 8) and len(set(w)) > 4]

    def of(self, address: str, code: str) -> str | None:
        for w in (*self.known, *self._owners(address, code)):
            if address in self._creations(w):
                return w
        return None


def _undated(chain: Chain, address: str, salt: str = "") -> str:
    return "probe:" + hashlib.sha256((chain.key + address + salt).encode()).hexdigest()[:16]


def _import(ctx: HuntContext, hunt: Hunt, chain: Chain, entry: Entry, now: str) -> tuple[dict | None, str]:
    code = ctx.rpc(chain).get_code(entry.address) or "0x"
    shape = shape_of(code)
    if not shape.is_contract or shape.token_like:
        return None, code
    ts = entry.changed or now
    ev = probe_contract(ctx, chain, entry.address, hunt_id=hunt.id, ts=ts) or make_event(
        chain=chain.key, block=0, timestamp=ts, tx_hash=_undated(chain, entry.address), contract=entry.address,
        sender=None, selector=None, hunt_id=hunt.id, old=None, new=None)
    ev["code_hash"] = shape.code_hash
    ev["read_at"] = now
    ev["reported_by"] = {"source": hunt.source or hunt.id, "url": hunt.reference or hunt.url, "name": entry.name}
    return ev, code


def _reread(ctx: HuntContext, hunt: Hunt, chain: Chain, row: Mapping, now: str) -> dict | None:
    """An event when the contract holds something else than what we have on file."""
    ev = probe_contract(ctx, chain, row["address"], hunt_id=hunt.id, now=now,
                        tx_hash=_undated(chain, row["address"], now))
    if ev is None or ev["new_raw"] == row.get("latest_value_raw"):
        return None
    ev["old_raw"], ev["old_decoded"] = row.get("latest_value_raw"), row.get("latest_value_decoded")
    ev["from"] = next(iter(row.get("operator_wallets") or []), None)
    ev["read_at"] = now
    return ev


def collect(ctx: HuntContext, hunt: Hunt, chain: Chain, entries: list[Entry], contracts: Iterable[Mapping],
            *, now: str) -> Result:
    """Import what is new on this chain and re-read what earlier runs imported."""
    known = ctx.known_contracts.get(chain.key, set())
    ignored = {a for c, a in ctx.config.ignore_contracts if c == chain.key}
    fresh = [e for e in entries if e.address not in known and e.address not in ignored]
    if len(fresh) > MAX_ENTRIES:
        log.warning("%s %s: %d new contracts; taking %d", chain.key, hunt.id, len(fresh), MAX_ENTRIES)
        fresh = fresh[:MAX_ENTRIES]
    mine = [c for c in contracts if c["chain"] == chain.key and c.get("reported_by")]
    res = Result()

    def guarded(fn, arg):
        try:
            return fn(arg)
        except (RpcError, TypeError, ValueError) as e:
            log.warning("%s %s: read failed: %s", chain.key, hunt.id, e)
            return e

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        got = list(pool.map(lambda e: guarded(lambda x: _import(ctx, hunt, chain, x, now), e), fresh))
        again = list(pool.map(lambda c: guarded(lambda x: _reread(ctx, hunt, chain, x, now), c), mine))
    deployers = _Deployers(ctx, chain, hunt.wallets)
    for item in got:
        if isinstance(item, Exception):
            res.errors += 1
            continue
        ev, code = item
        if ev is None:
            continue
        wallet = guarded(lambda e, code=code: deployers.of(e["contract"], code), ev)
        if isinstance(wallet, str):
            ev["from"] = wallet
            res.attributed += 1
        res.events.append(ev)
        res.imported += 1
    for item in again:
        if isinstance(item, Exception):
            res.errors += 1
        elif item is not None:
            res.events.append(item)
            res.changed += 1
    log.info("%s %s: %d imported (%d with a proven deployer), %d changed, %d errors",
             chain.key, hunt.id, res.imported, res.attributed, res.changed, res.errors)
    return res
