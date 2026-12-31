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

/** Spares cost money, so the Tough badge may go this far over a level's budget. */
export const toughLimit = (level) => (level.goals.cost ? level.goals.cost * 1.25 : Infinity);

/** Is this design tough? `weak` lists the devices that stop everything when they die. */
export function toughness(level, net, seen) {
  const weak = level.goals.chaos ? seen.weak : weakPoints(net, level.traffic, level.flags);
  const works = goalList(level, seen).every((g) => g[2] || g[3] === 'cost') && !net.nodes.some((n) => n.off);
  return { weak, earned: works && !weak.length && seen.last.cost <= toughLimit(level) };
}

/** What `theirs` has that `mine` does not, in words, plus the ids to point at. */
export function compare(mine, theirs) {
  const name = (t) => { const n = DEVICES[t].name; return /^(CDN|LLM)/.test(n) ? n : n.toLowerCase(); };
  const of = (net, t) => net.nodes.filter((n) => n.type === t), units = (list) => list.reduce((sum, n) => sum + (n.cfg.copies ?? 1), 0);
  const lines = [], ids = [];
  for (const t of new Set([...theirs.nodes, ...mine.nodes].map((n) => n.type))) {
    if (t === 'client') continue;
    const a = of(mine, t), b = of(theirs, t), was = units(a), now = units(b);
    if (now > was) { lines.push(was ? `${now} × ${name(t)} instead of ${was}` : `${now > 1 ? `${now} × ` : 'A '}${name(t)}${now > 1 ? '' : ', which you did not have'}`); ids.push(...(b.length > 1 ? b.slice(Math.min(a.length, b.length - 1)) : b).map((n) => n.id)); }
    else if (now < was) lines.push(now ? `${now} × ${name(t)} instead of ${was}` : `No ${name(t)}`);
    else for (const c of DEVICES[t].config ?? []) {
      if (c.count) continue;
      const set = (list) => list.map((n) => c.options[n.cfg[c.id]]).sort().join(' and ');
      if (set(a) !== set(b)) { lines.push(`${DEVICES[t].name}: ${c.name.toLowerCase()} ${set(b)} instead of ${set(a)}`); ids.push(...b.map((n) => n.id)); }
    }
  }
  return { lines, ids };
}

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
