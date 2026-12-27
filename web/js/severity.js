// How urgent an operator is, from one plain rule: how recently it changed a confirmed contract.
// The data has no measure of damage, so the pages always say what the level is based on.
import { h } from './dom.js';
import { ts } from './fmt.js';

const DAY = 86400000;

export const LEVELS = [
  { id: 'critical', name: 'Critical', rule: 'Changed in the last 7 days', days: 7 },
  { id: 'high', name: 'High', rule: 'Changed 7 to 30 days ago', days: 30 },
  { id: 'medium', name: 'Medium', rule: 'Changed 30 to 90 days ago', days: 90 },
  { id: 'low', name: 'Low', rule: 'No change for 90 days', days: Infinity },
  { id: 'info', name: 'Info', rule: 'No contract confirmed yet', days: null },
];
export const levelRank = (id) => LEVELS.findIndex((l) => l.id === id);

/** Level for a list of contracts. Only confirmed ones count; the most recent change decides. */
export function severityOf(contracts, nowIso) {
  const times = contracts.filter((c) => c.evidence === 'decoded').map((c) => ts(c.last_seen)).filter(Number.isFinite);
  if (!times.length) return 'info';
  const age = (ts(nowIso) - Math.max(...times)) / DAY;
  return LEVELS.find((l) => l.days !== null && age < l.days).id;
}

export function severityTag(id) {
  const l = LEVELS[levelRank(id)];
  return h('span', { class: `sev sev-${l.id}`, title: l.rule }, l.name);
}
