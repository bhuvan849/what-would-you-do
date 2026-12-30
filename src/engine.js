// The simulation. Pure functions: no DOM, no randomness, no clock.
// A week is 168 hourly ticks. A small `memory` object carries what one hour
// leaves behind for the next: queue backlog, cache warmth and last hour's load.

import { DB, PARTS, SERVER, SHARDS, effortBetween, limits, weeklyCost } from './parts.js';

export const RULES = {
  hitRate: [0.5, 0.75, 0.92],     // by cache lifetime
  staleness: [0, 0.15, 1],        // trust cost by cache lifetime
  cacheCapacity: [0, 1500, 8000], // hits a second
  cdnHit: 0.95,
  botsBlocked: [0, 0.85, 0.98],
  usersBlocked: [0, 0, 0.03],
  writeUnits: 3,
  badDeploy: [0.9, 0.3, 0.045],   // share of requests a bad release breaks
  scaleLimit: 2.5,                // autoscaling ceiling, times your own count
  aiWeight: 8,                    // one open AI chat holds as much server as 8 requests
};
const AI = {
  quality: [0.62, 0.76, 0.86], price: [1, 2.5, 8], latency: [500, 900, 2000],
  contextQuality: [0, 0.1, 0.05], contextTokens: [8, 2, 1], contextLatency: [1200, 200, 0],
  actionSkill: [0.15, 0.95, 1], agentTokens: [1, 2, 5], agentLatency: [1, 1.5, 3],
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const served = (capacity, load) => (load <= 0 ? 1 : clamp(capacity / load, 0, 1));
const ratio = (load, capacity) => (capacity > 0 ? load / capacity : load > 0 ? 9.99 : 0);
/** The queueing curve: twice the base time at 50% busy, ten times at 90%. */
const wait = (ms, util) => ms / (1 - Math.min(util, 0.95));

export const freshMemory = () => ({ backlog: 0, warm: 1, appLoad: 0 });

/** One hour. Returns what happened, plus the memory for the next hour. */
export function tick(world, infra, load, faults = {}, memory = freshMemory()) {
  // Edge. The CDN answers static files, the limiter drops bots.
  const human = 1 - RULES.usersBlocked[infra.limiter];
  const bots = load.bot * (1 - RULES.botsBlocked[infra.limiter]);
  const cdnHit = infra.cdn ? RULES.cdnHit : 0;
  const origin = load.static * human * (1 - cdnHit);
  const reads = load.read * human;
  const writes = load.write * human;
  const chats = load.ai * human;
  const appLoad = origin + reads + writes + bots + chats * RULES.aiWeight;

  // App servers. Autoscaling sizes this hour from LAST hour's load.
  let fleet = infra.servers;
  if (infra.autoscale) {
    const wanted = Math.ceil(memory.appLoad / (SERVER.capacity * 0.65));
    fleet = clamp(wanted, infra.servers, Math.floor(infra.servers * RULES.scaleLimit));
  }
  const inUse = infra.lb ? fleet : 1;
  let alive = inUse;
  if (faults.zone) alive = infra.zones ? Math.ceil(inUse / 2) : 0;
  if (faults.server) alive = Math.max(0, alive - 1);
  // Without health checks, the share of traffic sent to dead servers is lost.
  const reach = alive === 0 ? 0 : infra.lb === 2 ? 1 : alive / inUse;
  const stuck = faults.partner && !infra.breaker ? 0.25 : 1; // threads waiting on a partner
  const appCapacity = alive * SERVER.capacity * stuck;
  const release = faults.deploy ? 1 - RULES.badDeploy[infra.deploy] : 1;
  const appOk = reach * served(appCapacity, appLoad * reach) * release;

  // Cache. A lone node dies with its fault and then warms up slowly.
  const cacheDown = infra.cache === 1 && (faults.cache || (faults.zone && !infra.zones));
  const warm = cacheDown ? 0 : memory.warm;
  const asked = (reads + bots) * appOk;
  const hit = infra.cache && !cacheDown
    ? Math.min(RULES.hitRate[infra.ttl] * warm, ratio(RULES.cacheCapacity[infra.cache], asked)) : 0;
  const misses = asked * (1 - hit);

  // Database. Writes need a primary, reads can use any node.
  const shards = SHARDS[infra.shards];
  const node = DB.capacity[infra.db] * shards;
  const zoneDown = faults.zone && !infra.zones;
  let replicas = infra.replicas;
  let primary = node * (infra.sync ? 0.85 : 1);
  let dataLoss = false;
  if (faults.db) {
    if (replicas > 0) { replicas -= 1; dataLoss = !infra.sync; }
    else primary *= (shards - 1) / shards; // only the dead shard is lost
  }
  if (zoneDown) { primary = 0; replicas = 0; }

  const newWork = (writes + chats) * appOk * RULES.writeUnits;
  let writeOk, done, backlog = 0;
  if (infra.queue) {
    const total = newWork + memory.backlog;
    done = Math.min(total, primary * 0.9);
    const limit = node * 2;
    backlog = Math.min(total - done, limit);
    writeOk = newWork ? clamp(1 - (total - done - backlog) / newWork, 0, 1) : 1;
  } else {
    done = Math.min(newWork, primary);
    writeOk = served(primary, newWork);
  }
  const readCapacity = Math.max(0, primary - done) + replicas * node;
  const dbReadOk = served(readCapacity, misses);

  // What users got.
  const staticOk = human * (cdnHit + (1 - cdnHit) * appOk);
  const readOk = human * appOk * (hit + (1 - hit) * dbReadOk);
  let writesOk = human * appOk * writeOk;
  if (faults.partner) writesOk *= infra.breaker ? 0.75 : 0.15;

  const appUtil = ratio(appLoad * reach, appCapacity);
  const work = infra.queue ? done : newWork; // a queue only passes on what fits
  const dbUtil = Math.max(ratio(work, primary), ratio(work + misses, primary + replicas * node));
  let latency = 60 + (infra.cdn ? 0 : 60 * world.mix.static) + wait(35, appUtil)
    + wait(20, dbUtil) * (1 - hit * 0.8) + (infra.sync ? 30 : 0);

  // AI answers: quality, tokens and the provider.
  let quality = 1, aiCost = 0, chatOk = 1;
  if (world.ai) {
    const base = AI.quality[infra.model] + AI.contextQuality[infra.context]
      - (faults.docs && infra.context === 2 ? 0.35 : 0) - (infra.semcache ? 0.03 : 0);
    const actions = faults.actions ? 0.6 : 0.3; // share of chats that need something done
    quality = base * (1 - actions) + base * actions * AI.actionSkill[infra.agent];
    if (faults.injection && !infra.guard) quality *= 0.6;
    let up = 1;
    if (faults.provider) { up = infra.fallback ? 1 : 0; quality -= 0.05; }
    chatOk = human * appOk * writeOk * up;
    const calls = chats * appOk * up * (infra.semcache ? 0.7 : 1);
    const loops = faults.loops && infra.agent === 2 ? 4 : 1;
    aiCost = calls * 3600 * world.tokenPrice * AI.price[infra.model]
      * AI.contextTokens[infra.context] * AI.agentTokens[infra.agent] * loops * (faults.longChats ? 2 : 1);
    latency += (AI.latency[infra.model] + AI.contextLatency[infra.context]) * AI.agentLatency[infra.agent] * (infra.semcache ? 0.75 : 1)
      + (infra.guard ? 120 : 0);
  }

  const kinds = { static: staticOk, read: readOk, write: writesOk, ai: chatOk };
  const real = load.static + load.read + load.write + load.ai;
  const ok = real ? Object.keys(kinds).reduce((sum, k) => sum + load[k] * kinds[k], 0) / real : 1;
  const bandwidth = (load.static * human * (infra.cdn ? cdnHit / 3 + (1 - cdnHit) : 1)) * 3600 * world.egress;
  const extraServers = Math.max(0, fleet - infra.servers) * (SERVER.cost / 168) * 1.4;

  return {
    ok, ...{ staticOk, readOk, writeOk: writesOk, chatOk, quality }, latency, appUtil, dbUtil, hit,
    fleet, alive, appLoad, dataLoss, backlog, backlogFull: node ? backlog / (node * 2) : 0,
    cacheUtil: infra.cache ? ratio(asked * hit, RULES.cacheCapacity[infra.cache]) : 0,
    metered: aiCost + bandwidth + extraServers, load, faults,
    memory: { backlog, warm: cacheDown ? 0 : warm + (1 - warm) * 0.35, appLoad },
  };
}

/** Requests a second for a number of users, at `level` of the daily peak. */
export function trafficFor(world, users, level = 1, m = {}) {
  const rps = users * world.rpsPerUser * level * (m.all ?? 1);
  const kind = (k) => rps * (world.mix[k] ?? 0) * (m[k] ?? 1);
  return { static: kind('static'), read: kind('read'), write: kind('write'), ai: kind('ai'), bot: users * world.rpsPerUser * (m.bot ?? 0) };
}

/** Everything the events do in one hour, merged. Monitoring halves incidents. */
export function conditionsAt(event, hour, monitoring) {
  const m = { all: 1, static: 1, read: 1, write: 1, ai: 1, bot: 0 };
  const faults = {};
  for (const w of event.windows) {
    const isFault = w.fault && !w.fixed;
    const length = isFault && monitoring ? Math.max(1, Math.ceil(w.hours / 2)) : w.hours;
    if (hour < w.from || hour >= w.from + length) continue;
    if (w.fault) faults[w.fault] = true;
    for (const k of ['all', 'static', 'read', 'write', 'ai']) m[k] *= w[k] ?? 1;
    m.bot += w.bot ?? 0;
  }
  return { m, faults };
}

/** Slow products lose customers: none below the target, half at four times it. */
const patience = (latency, target) => 1 - 0.5 * clamp((latency - target) / (target * 3), 0, 1);

/** One turn. Never edits its inputs. Set `detail` to false to skip the hourly log. */
export function simulateWeek(world, state, infra, event, detail = true) {
  const hours = [];
  const shapeTotal = world.shape.reduce((a, b) => a + b, 0);
  let memory = { ...freshMemory(), warm: state.infra.cache ? 1 : 0.2 };
  let { trust } = state;
  let revenue = 0, lost = 0, metered = 0, okSum = 0, demandSum = 0, worst = null, stale = 0, dropped = 0;

  for (let hour = 0; hour < 168; hour++) {
    const level = world.shape[hour % 24];
    const { m, faults } = conditionsAt(event, hour, infra.monitoring);
    const r = tick(world, infra, trafficFor(world, state.users, level, m), faults, memory);
    memory = r.memory;

    const share = level / shapeTotal;
    const demand = state.users * world.revenuePerUserDay * state.income * share * m.all * (m[world.paidBy] ?? 1);
    const kept = clamp(world.earn(r) * patience(r.latency, world.latencyTarget), 0, 1);
    revenue += demand * kept;
    lost += demand * (1 - kept);
    metered += r.metered;

    // Trust. Failures hurt in proportion to how many people were around.
    const crowd = share * 24 * Math.min(2, m.all);
    let change = r.ok > 0.99 && r.latency < world.latencyTarget * 1.5 ? 0.035 : 0;
    change -= state.blame * world.blame * crowd * (1 - r.ok) * 2.2;
    change -= state.blame * crowd * Math.max(0, r.latency / world.latencyTarget - 1.5) * 0.05;
    if (infra.cache) { const s = RULES.staleness[infra.ttl] * world.staleCost * 0.02; change -= s; stale += s; }
    if (r.dataLoss && !dropped) { dropped = world.dataLossCost * state.blame; change -= dropped; }
    if (world.ai) change += (r.quality - 0.7) * 0.12 * crowd * (r.quality < 0.7 ? state.blame : 1);
    trust = clamp(trust + change, 0, 100);

    okSum += r.ok * level * m.all; demandSum += level * m.all;
    if (!worst || r.ok < worst.ok - 1e-9) worst = { ...r, hour };
    if (detail) hours.push({ ...r, hour, trust, revenue: demand * kept });
  }

  const running = weeklyCost(infra) + world.fixedCost;
  const profit = revenue - running - metered;
  const growth = clamp(state.growth * ((trust - 40) / 30), -0.35, state.growth * 1.25);
  const cash = state.cash + profit;
  const status = cash < 0 ? 'bankrupt' : trust <= 5 ? 'abandoned' : 'playing';
  return {
    next: { ...state, infra: { ...infra }, cash, trust, users: Math.round(state.users * (1 + growth)), week: state.week + 1, status },
    report: { hours, worst, revenue, lost, running, metered, profit, growth, stale, dropped, trustChange: trust - state.trust, ok: okSum / demandSum },
  };
}

/** What a result is worth: profit now, plus what trust earns later. */
const value = (state, { next, report }) =>
  report.profit + report.trustChange * state.users * 0.3 - (next.status === 'playing' ? 0 : 1e9);

/** Every setup one decision away from `infra` that the team has time to build. */
function neighbours(world, state, infra) {
  const list = [];
  for (const part of PARTS) {
    if (!world.parts.includes(part.id)) continue;
    const [min, max] = limits(part);
    for (let n = min; n <= max; n++) {
      const step = n - infra[part.id];
      if (!step || ((part.id === 'servers' || part.id === 'replicas') && Math.abs(step) > 2)) continue;
      const changed = { ...infra, [part.id]: n };
      // More servers are useless without a balancer, so try the pair together.
      if (part.id === 'servers' && step > 0 && !infra.lb) changed.lb = 1;
      if (part.id === 'zones' && n) changed.lb = 2;
      const options = [changed];
      // Sync replication only means something with a replica, so try that pair too.
      if (part.id === 'replicas' && step > 0 && !infra.sync && world.parts.includes('sync')) options.push({ ...changed, sync: 1 });
      for (const option of options) {
        if (effortBetween(state.infra, option) <= state.effort) list.push({ part, from: infra[part.id], to: n, infra: option });
      }
    }
  }
  return list;
}

/** Replay the week with every one-decision change and return the best, or null. */
export function bestAlternative(world, state, infra, event) {
  const mine = simulateWeek(world, state, infra, event, false);
  const base = value(state, mine);
  let best = null;
  for (const option of neighbours(world, state, infra)) {
    const result = simulateWeek(world, state, option.infra, event, false);
    const gain = value(state, result) - base;
    if (gain > Math.max(2500, state.users * 0.08) && (!best || gain > best.gain)) {
      best = { ...option, gain, profit: result.report.profit - mine.report.profit, trust: result.report.trustChange - mine.report.trustChange };
    }
  }
  return best;
}

/** A greedy player that can see the week coming. Used for scoring and tests. */
export function autopilot(world, state, event) {
  let infra = state.infra;
  for (let i = 0; i < 16; i++) {
    const best = bestAlternative(world, state, infra, event);
    if (!best) break;
    infra = best.infra;
  }
  return infra;
}
