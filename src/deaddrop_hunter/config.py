"""Load ``config/hunts.toml`` into dataclasses."""

from __future__ import annotations

import logging
import os
import tomllib
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from .keccak import selector as _selector
from .keccak import topic0 as _topic0

log = logging.getLogger(__name__)

NONEVM_TYPES = frozenset({"tron", "solana", "aptos"})
ENV_RPC_PREFIX = "DDH_RPC_"


@dataclass(frozen=True)
class RpcEndpoint:
    url: str
    max_log_span: int = 0


@dataclass(frozen=True)
class Chain:
    key: str
    chain_id: int = 0
    block_time_s: float = 2.0
    explorer: str = ""
    rpcs: tuple[RpcEndpoint, ...] = ()
    indexed_provider: str | None = None  # "etherscan_v2" | "dune" | "none" | None
    dune_chain: str | None = None
    type: str = "evm"  # "evm" | "tron" | "solana" | "aptos"
    api: str | None = None
    raw: Mapping = field(default_factory=dict, compare=False, hash=False)

    @property
    def is_evm(self) -> bool:
        return self.type == "evm"

    @property
    def sweep_rpcs(self) -> tuple[RpcEndpoint, ...]:
        return tuple(r for r in self.rpcs if r.max_log_span > 0)


@dataclass(frozen=True)
class Hunt:
    id: str
    kind: str  # event | selector | block | deploy | tracker
    chains: tuple[str, ...]
    signature: str | None = None
    topic0: str | None = None
    selector: str | None = None
    abi: tuple[str, ...] = ("string",)
    reference: str | None = None
    note: str | None = None
    # Block hunts read every block in the range, so a run is capped to this many blocks
    # and catches up over successive runs rather than claiming blocks it never read.
    max_blocks: int = 0
    # Deploy hunts: how far back to look in a busy wallet, and address checks per run and chain.
    max_nonces: int = 0
    max_lookups: int = 0
    # Tracker hunts: whose list it is, where to read it, how often, and wallets worth trying as deployers.
    source: str | None = None
    url: str | None = None
    every_hours: int = 24
    wallets: tuple[str, ...] = ()


@dataclass(frozen=True)
class WatchWallet:
    chain: str
    address: str
    label: str = ""


@dataclass
class Config:
    default_lookback_days: int = 90
    data_dir: str = "data"
    # A contract, indicator or cluster first seen inside this window is flagged "new", so a
    # reader can tell what appeared since yesterday from what has been on file for months.
    new_window_hours: int = 24
    # How often a scan is expected to run. Nothing enforces it: it is what the dashboard
    # compares the last run against to say whether scanning is live, late or stopped.
    scan_interval_minutes: int = 60
    # Flag indicators that are on public lists of known-harmless hosts (downloads the lists).
    known_lists: bool = False
    chains: dict[str, Chain] = field(default_factory=dict)
    hunts: list[Hunt] = field(default_factory=list)
    watch_wallets: list[WatchWallet] = field(default_factory=list)
    # (chain, address) pairs that are never dead drops: shared public contracts a watched
    # operator happens to call (e.g. MetaMask's DelegationManager). Recording them as
    # candidate contracts links unrelated operators into one cluster.
    ignore_contracts: frozenset[tuple[str, str]] = frozenset()

    def watched(self) -> dict[tuple[str, str], WatchWallet]:
        return {(w.chain, w.address): w for w in self.watch_wallets}


def _lower_hex(v: str | None) -> str | None:
    return v.lower() if isinstance(v, str) else v


def norm_address(a: str) -> str:
    """EVM-style 0x hex addresses are lower-cased; chain-native base58 etc. are kept as-is."""
    return a.lower() if a[:2].lower() == "0x" else a


def parse_env_rpcs(value: str) -> list[RpcEndpoint]:
    """Parse ``url|max_log_span[,url|max_log_span...]`` (``|N`` optional, default 0)."""
    out: list[RpcEndpoint] = []
    for part in value.split(","):
        part = part.strip()
        if not part:
            continue
        url, _, span = part.rpartition("|") if "|" in part else (part, "", "0")
        try:
            n = int(span or 0)
        except ValueError:
            log.warning("ignoring bad max_log_span %r in RPC override", span)
            n = 0
        out.append(RpcEndpoint(url=url.strip(), max_log_span=n))
    return out


def parse_config(raw: dict, env: Mapping[str, str] | None = None) -> Config:
    env = os.environ if env is None else env
    settings = raw.get("settings", {})
    chains: dict[str, Chain] = {}
    for key, c in raw.get("chains", {}).items():
        rpcs: list[RpcEndpoint] = []
        override = env.get(ENV_RPC_PREFIX + key.upper(), "")
        if override:
            rpcs.extend(parse_env_rpcs(override))
        for r in c.get("rpcs", []):
            if isinstance(r, str):
                rpcs.append(RpcEndpoint(url=r))
            else:
                rpcs.append(RpcEndpoint(url=r["url"], max_log_span=int(r.get("max_log_span", 0))))
        chains[key] = Chain(
            key=key,
            chain_id=int(c.get("chain_id", 0)),
            block_time_s=float(c.get("block_time_s", 2.0)),
            explorer=c.get("explorer", ""),
            rpcs=tuple(rpcs),
            indexed_provider=c.get("indexed_provider"),
            dune_chain=c.get("dune_chain"),
            type=c.get("type", "evm"),
            api=c.get("api"),
            raw=dict(c),
        )
    hunts: list[Hunt] = []
    for h in raw.get("hunts", []):
        kind = h.get("kind", "event")
        sig = h.get("signature")
        t0 = _lower_hex(h.get("topic0"))
        sel = _lower_hex(h.get("selector"))
        if kind == "tracker" and not str(h.get("url") or "").startswith("https://"):
            raise ValueError(f"hunt {h.get('id')}: tracker hunt needs an https url")
        if kind == "event" and not t0:
            if not sig:
                raise ValueError(f"hunt {h.get('id')}: event hunt needs topic0 or signature")
            t0 = _topic0(sig)
        if kind == "selector" and not sel:
            if not sig:
                raise ValueError(f"hunt {h.get('id')}: selector hunt needs selector or signature")
            sel = _selector(sig)
        hunts.append(Hunt(
            id=h["id"],
            kind=kind,
            chains=tuple(h.get("chains", [])),
            signature=sig,
            topic0=t0,
            selector=sel,
            abi=tuple(h.get("abi", ["string"])),
            reference=h.get("reference"),
            note=h.get("note"),
            max_blocks=int(h.get("max_blocks", 0)),
            max_nonces=int(h.get("max_nonces", 0)),
            max_lookups=int(h.get("max_lookups", 0)),
            source=h.get("source"),
            url=h.get("url"),
            every_hours=int(h.get("every_hours", 24)),
            wallets=tuple(norm_address(w) for w in h.get("wallets", [])),
        ))
    wallets = [
        WatchWallet(chain=w["chain"], address=norm_address(w["address"]), label=w.get("label", ""))
        for w in raw.get("watch_wallets", [])
    ]
    ignored = frozenset(
        (i["chain"], norm_address(i["address"])) for i in raw.get("ignore_contracts", [])
    )
    return Config(
        default_lookback_days=int(settings.get("default_lookback_days", 90)),
        data_dir=settings.get("data_dir", "data"),
        new_window_hours=int(settings.get("new_window_hours", 24)),
        scan_interval_minutes=int(settings.get("scan_interval_minutes", 60)),
        known_lists=bool(settings.get("known_lists", False)),
        chains=chains,
        hunts=hunts,
        watch_wallets=wallets,
        ignore_contracts=ignored,
    )


def load_config(path: str | Path, env: Mapping[str, str] | None = None) -> Config:
    with open(path, "rb") as fh:
        return parse_config(tomllib.load(fh), env)
