// Does a network meet a level's goals? Shared by the levels, battles and tests.

import { DEVICES } from './devices.js';
import { settle, weakPoints } from './network.js';

export const rupees = (n) => (Math.abs(n) >= 99950 ? `₹${(n / 1e5).toFixed(2)}L` : `₹${(Math.round(n / 100) * 100).toLocaleString('en-IN')}`);
export const time = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
export const share = (x) => `${Math.floor(x * 100 + 1e-6)}%`;

/** Run a level's own traffic through a network. */
export const examine = (level, net) => ({
  ...settle(net, level.traffic, level.flags, level.minutes, level.wave),
  weak: level.goals.chaos ? weakPoints(net, level.traffic, level.flags) : [],
});

/** The goals as [text, current value, met, key]. */
export function goalList(level, r) {
  const g = level.goals;
  return [
    g.ok && ['Serve every request', share(r.worst.ok), r.worst.ok >= g.ok],
    g.quality && [`Resolve ${share(g.quality)} of AI requests`, r.last.quality === null ? '0%' : share(r.last.quality), (r.last.quality ?? 0) >= g.quality],
    g.live && [`Live messages within ${g.live / 1000} seconds`, r.last.kinds.live?.ok ? time(r.last.kinds.live.ms) : 'None arrive', !!r.last.kinds.live?.ok && r.last.kinds.live.ms <= g.live],
    g.aiMs && [`AI replies under ${g.aiMs / 1000} seconds`, r.last.quality ? time(r.last.aiMs) : 'No replies', !!r.last.quality && r.last.aiMs <= g.aiMs],
    g.cost && [`Spend at most ${rupees(g.cost)} a week`, rupees(r.last.cost), r.last.cost <= g.cost, 'cost'],
    g.chaos && ['Survive losing any one device', r.weak.length ? `Depends on ${[...new Set(r.weak.map((n) => DEVICES[n.type].name.toLowerCase()))].slice(0, 2).join(', ')}` : r.worst.ok > 0.9 ? 'Yes' : 'Not yet', !r.weak.length && r.worst.ok > 0.9],
  ].filter(Boolean);
}
