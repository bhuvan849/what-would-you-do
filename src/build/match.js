// The rules of playing together. Pure functions: no network, no screen, no clock.
//
// Building together: players send patches (what changed), never whole boards,
// so two people editing at once do not wipe out each other's work.
//
// Battles: both build the same level, then each picks two attacks on the
// other's finished system. The same simulator decides what survives.

import { DEVICES } from './devices.js';
import { settle } from './network.js';
import { examine, goalList } from './goals.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const cable = ([a, b]) => [a, b].sort().join('|');

/** What changed between two boards, or null if nothing did. */
export function diff(before, after) {
  const old = new Map(before.nodes.map((n) => [n.id, n])), now = new Map(after.nodes.map((n) => [n.id, n]));
  const put = after.nodes.filter((n) => !same(n, old.get(n.id))), drop = before.nodes.filter((n) => !now.has(n.id)).map((n) => n.id);
  const had = new Set(before.wires.map(cable)), has = new Set(after.wires.map(cable));
  const join = after.wires.filter((w) => !had.has(cable(w))), cut = before.wires.filter((w) => !has.has(cable(w)) && now.has(w[0]) && now.has(w[1]));
  return put.length || drop.length || join.length || cut.length ? structuredClone({ put, drop, join, cut }) : null;
}

/** Apply a patch to a board. Applying it twice gives the same result. */
export function merge(net, { put = [], drop = [], join = [], cut = [] }) {
  const gone = new Set(drop), cuts = new Set(cut.map(cable)), nodes = new Map(net.nodes.filter((n) => !gone.has(n.id)).map((n) => [n.id, n]));
  for (const n of put) nodes.set(n.id, structuredClone(n));
  const wires = new Map(net.wires.map((w) => [cable(w), w]));
  for (const w of join) wires.set(cable(w), w);
  return { nodes: [...nodes.values()], wires: [...wires.values()].filter((w) => !cuts.has(cable(w)) && nodes.has(w[0]) && nodes.has(w[1])) };
}

/** One line about a patch, for the other players. */
export function describe(patch, before) {
  const name = (type) => DEVICES[type]?.name.toLowerCase() ?? 'device', known = new Map(before.nodes.map((n) => [n.id, n]));
  const added = patch.put.filter((n) => !known.has(n.id)), moved = patch.put.filter((n) => known.has(n.id));
  if (added.length > 2 || patch.drop.length > 2) return 'replaced the design';
  if (added.length) return `added ${/^[aeiou]/.test(name(added[0].type)) ? 'an' : 'a'} ${name(added[0].type)}`;
  if (patch.drop.length) return `removed the ${name(known.get(patch.drop[0])?.type)}`;
  if (patch.join.length) return 'connected two devices';
  if (patch.cut.length) return 'removed a cable';
  if (moved.length === 1 && !same(moved[0].cfg, known.get(moved[0].id).cfg)) return `changed the ${name(moved[0].type)}`;
  if (moved.length === 1 && moved[0].off !== known.get(moved[0].id).off) return `switched ${moved[0].off ? 'off' : 'on'} the ${name(moved[0].type)}`;
  return null; // moving things around is not worth a message
}

// ---------- Battles ----------
export const ATTACKS = {
  surge: { name: 'Traffic surge', line: 'Half as many people again show up.' },
  bots: { name: 'Bot flood', line: '600 bots a second.' },
  outage: { name: 'Provider A outage', line: 'Its models stop answering.', ai: true },
  injection: { name: 'Prompt injection', line: 'Users trick the model.', ai: true },
  docs: { name: 'Documents change', line: 'Old knowledge becomes wrong.', ai: true },
};
export const PICKS = 2;
const smart = (level) => !!(level.traffic.ask || level.traffic.act);
/** Attack cards that can hurt on this level. Devices can also be hit directly. */
export const cardsFor = (level) => Object.keys(ATTACKS).filter((k) => (!ATTACKS[k].ai || smart(level)) && !level.flags?.[k]);
/** Managed devices run on many machines, so they cannot be knocked out. */
export const canHit = (n) => n && n.type !== 'client' && !DEVICES[n.type].managed;

/** Turn anything received from another player into a legal list of attacks. */
export function cleanAttacks(list, level, net) {
  const legal = (Array.isArray(list) ? list : []).filter((a) => (a?.kind === 'hit' ? canHit(net.nodes.find((n) => n.id === a.id)) : cardsFor(level).includes(a?.kind)));
  const seen = new Set();
  return legal.map((a) => (a.kind === 'hit' ? { kind: 'hit', id: a.id } : { kind: a.kind })).filter((a) => { const key = a.kind + (a.id ?? ''); return !seen.has(key) && seen.add(key); }).slice(0, PICKS);
}

/** The share of value a system still delivers while under attack, from 0 to 1. */
export function survive(level, net, attacks) {
  const hurt = structuredClone(net), flags = { ...level.flags }, traffic = { ...level.traffic };
  for (const { kind, id } of attacks) {
    const n = kind === 'hit' && hurt.nodes.find((x) => x.id === id);
    if (n) { if ((n.cfg.copies ?? 1) > 1) n.cfg.copies -= 1; else n.off = true; }
    if (kind === 'surge') for (const k in traffic) traffic[k] *= 1.5;
    if (kind === 'bots') traffic.bot = (traffic.bot ?? 0) + 600;
    if (ATTACKS[kind]?.ai) flags[kind] = true;
  }
  const r = settle(hurt, traffic, flags, 14).last;
  // The product and its AI count equally, so losing one does not lose everything.
  const plain = Object.keys(traffic).filter((k) => !['ask', 'act', 'bot'].includes(k) && traffic[k] > 0), total = plain.reduce((t, k) => t + traffic[k], 0);
  // Live messages that arrive late count as half.
  const late = (k) => (k === 'live' && level.goals.live && r.kinds.live.ms > level.goals.live ? 0.5 : 1);
  const pages = plain.reduce((t, k) => t + traffic[k] * r.kinds[k].ok * late(k), 0) / total;
  return level.goals.quality ? (pages + Math.min(1, (r.quality ?? 0) / level.goals.quality)) / 2 : pages;
}

/** Score out of 100: 50 for the goals, 20 for cost, 30 for what survives. */
export function scoreBoard(level, net, attacks) {
  const bare = (x) => JSON.stringify([x.nodes.map((n) => [n.id, n.off, n.cfg]).sort(), x.wires.map(cable).sort()]);
  const untouched = bare(net) === bare(level.start);
  const seen = examine(level, net), goals = goalList(level, seen), works = !untouched && seen.worst.ok >= 0.9;
  // Being cheap only counts if the system works, and handing in the board you were given scores nothing.
  const met = untouched ? 0 : goals.filter((g) => g[2] && (works || g[3] !== 'cost')).length;
  const par = settle(level.solution, level.traffic, level.flags, level.minutes, level.wave).last.cost, cost = seen.last.cost;
  const alive = survive(level, net, attacks);
  const points = {
    goals: Math.round((met / goals.length) * 50),
    cost: works ? Math.round(20 * Math.min(1, par / Math.max(cost, 1))) : 0,
    // An empty board has nothing to survive.
    alive: works ? Math.round(30 * alive) : 0,
  };
  return { met, total: goals.length, price: cost, alive, points, score: points.goals + points.cost + points.alive };
}

/** The two attacks that hurt most. This is how the computer plays. */
export function worstAttacks(level, net) {
  const options = [...cardsFor(level).map((kind) => ({ kind })), ...net.nodes.filter(canHit).map((n) => ({ kind: 'hit', id: n.id }))];
  const chosen = [];
  for (let i = 0; i < PICKS && options.length; i++) {
    let best = 0, low = Infinity;
    options.forEach((o, k) => { const left = survive(level, net, [...chosen, o]); if (left < low - 1e-9) { low = left; best = k; } });
    chosen.push(...options.splice(best, 1));
  }
  return chosen;
}

/** The computer's board: our solution, or on easy one with something missing or too small. */
export function computerBoard(level, hard) {
  const net = structuredClone(level.solution);
  if (hard) return net;
  let best = net, top = -1;
  for (const n of [...net.nodes].reverse()) {
    if (n.type === 'client') continue;
    const weaker = [merge(net, { drop: [n.id] })];
    for (const key of ['copies', 'size']) if (n.cfg[key] > (key === 'copies' ? 1 : 0)) weaker.push(merge(net, { put: [{ ...n, cfg: { ...n.cfg, [key]: n.cfg[key] - 1 } }] }));
    for (const less of weaker) {
      const { met, total, score } = scoreBoard(level, less, []);
      if (met < total && score > top) { top = score; best = less; }
    }
  }
  return best;
}

export const verdict = (mine, theirs, myTime, theirTime) => (mine !== theirs ? (mine > theirs ? 'win' : 'lose') : myTime === theirTime ? 'draw' : myTime < theirTime ? 'win' : 'lose');

// ---------- Links ----------
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
export const newCode = (random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) => Array.from({ length: 5 }, () => LETTERS[Math.floor(random() * LETTERS.length)]).join('');
export const cleanCode = (text) => { const c = String(text).toUpperCase().replace(/[^A-Z0-9]/g, ''); return c.length === 5 && [...c].every((x) => LETTERS.includes(x)) ? c : null; };
export const cleanName = (text) => String(text ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 16);

/** A challenge fits in a link, so it needs no connection: #vs-sale-63000-7-Asha */
export const challengeHash = (id, cost, devices, name) => `#vs-${id}-${Math.round(cost)}-${devices}-${cleanName(name).replace(/[^A-Za-z0-9]/g, '') || 'Friend'}`;
export function readHash(hash, levels) {
  const join = /^#join-(\w{5})$/.exec(hash), vs = /^#vs-([a-z]+)-(\d{1,8})-(\d{1,2})-([A-Za-z0-9]{1,16})$/.exec(hash);
  if (join && cleanCode(join[1])) return { join: cleanCode(join[1]) };
  if (vs && levels.some((l) => l.id === vs[1])) return { challenge: { id: vs[1], cost: Number(vs[2]), devices: Number(vs[3]), name: vs[4] } };
  return null;
}
