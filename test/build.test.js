import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEVICES, canLink } from '../src/build/devices.js';
import { KINDS, lint, settle, step, trace, weakPoints } from '../src/build/network.js';
import { CHAPTERS, LEVELS, TEMPLATES, make } from '../src/build/levels.js';

const run = (net, traffic, flags) => settle(net, traffic, flags).last;
const passes = (l, net) => {
  const { last, worst } = settle(net, l.traffic, l.flags, l.minutes, l.wave), g = l.goals;
  return worst.ok >= g.ok && (last.quality ?? 0) >= (g.quality ?? 0) && (!g.aiMs || last.aiMs <= g.aiMs) && (!g.live || (last.kinds.live.ok && last.kinds.live.ms <= g.live)) && last.cost <= (g.cost ?? Infinity) && (!g.chaos || !weakPoints(net, l.traffic, l.flags).length);
};

for (const l of LEVELS) test(`build level "${l.name}": broken at first, and its solution works cleanly`, () => {
  assert.equal(passes(l, l.start), false);
  assert.equal(passes(l, l.solution), true);
  assert.deepEqual(lint(l.solution), []);
  for (const n of l.solution.nodes) assert.ok(n.type === 'client' || l.devices.includes(n.type), n.type);
  for (const [a, b] of l.solution.wires) for (const id of [a, b]) assert.ok(l.solution.nodes.some((n) => n.id === id), id);
});

test('the agent level cannot be solved with a multi-agent runtime', () => {
  const l = LEVELS.find((x) => x.id === 'agent'), net = structuredClone(l.solution);
  net.nodes.find((n) => n.type === 'agent').cfg.mode = 2;
  assert.equal(passes(l, net), false);
});

test('users can reach two servers without a balancer, but half fail when one dies', () => {
  const net = make('client app app2', 'client-app,app2');
  assert.equal(run(net, { static: 100 }).ok, 1);
  net.nodes[1].off = true;
  assert.equal(run(net, { static: 100 }).ok, 0.5);
  const safe = make('client lb app app2', 'client-lb lb-app,app2');
  safe.nodes[2].off = true;
  assert.equal(run(safe, { static: 100 }).ok, 1);
});

test('a replica takes over only if it is cabled to the database and the app', () => {
  const good = make('client app db replica', 'client-app app-db,replica db-replica'), bad = make('client app db replica', 'client-app app-db db-replica');
  for (const net of [good, bad]) net.nodes.find((n) => n.type === 'db').off = true;
  assert.equal(run(good, { read: 50, write: 5 }).ok, 1);
  assert.equal(run(bad, { read: 50, write: 5 }).ok, 0);
});

test('retrieval needs an embedding model', () => {
  const q = (d, w) => run(make(d, w), { ask: 5 }).quality;
  const none = q('client app llm', 'client-app app-llm');
  assert.equal(q('client app llm vector', 'client-app app-llm,vector'), none);
  assert.ok(q('client app llm vector embed', 'client-app app-llm,vector,embed') > none + 0.25);
});

test('changed documents break stale knowledge, and a pipeline keeps it fresh', () => {
  const base = ['client app llm vector embed', 'client-app app-llm,vector,embed'], fresh = [`${base[0]} docs`, `${base[1]} docs-embed,vector`];
  const q = ([d, w], flags) => run(make(d, w), { ask: 5 }, flags).quality;
  assert.ok(q(base, { docs: true }) < q(base) - 0.2);
  assert.equal(q(fresh, { docs: true }), q(fresh));
});

test('a gateway survives a provider outage only with a second provider', () => {
  const net = make('client app gateway llm llm2', 'client-app app-gateway gateway-llm,llm2');
  assert.equal(run(net, { ask: 5 }, { outage: true }).ok, 0);
  net.nodes.find((n) => n.id === 'llm2').cfg.provider = 1;
  assert.equal(run(net, { ask: 5 }, { outage: true }).ok, 1);
});

test('own GPUs beat the token bill at high volume, not at low volume', () => {
  const cost = (type, ask, cfg = {}) => run(make(`client app ${type}`, `client-app app-${type}`, { app: { copies: 3 }, [type]: cfg }), { ask }).cost;
  assert.ok(cost('llm', 5) < cost('gpu', 5));
  assert.ok(cost('llm', 24, { size: 2 }) > cost('gpu', 24, { copies: 2 }));
});

test('traces follow real cables and agree with the simulation', () => {
  for (const { net, traffic } of [...TEMPLATES, ...['group', 'search', 'track', 'super'].map((id) => { const l = LEVELS.find((x) => x.id === id); return { net: l.solution, traffic: l.traffic }; })]) {
    const live = settle(net, traffic).last;
    for (const kind of Object.keys(KINDS).filter((k) => traffic[k])) {
      let good = 0;
      for (let i = 0; i < 300; i++) {
        const t = trace(net, kind, live.state, {});
        good += t.ok;
        for (const e of t.events) assert.ok(net.wires.some((w) => w.includes(e.from) && w.includes(e.to)), `${e.from} to ${e.to}`);
      }
      if (kind !== 'bot') assert.ok(Math.abs(good / 300 - live.kinds[kind].ok) < 0.09, `${kind}: ${good / 300} against ${live.kinds[kind].ok}`);
    }
  }
});

test('any random wiring runs without errors and stays in range', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647, types = Object.keys(DEVICES);
  for (let i = 0; i < 150; i++) {
    const nodes = ['client', ...Array.from({ length: 14 }, (_, k) => `${types[1 + Math.floor(random() * (types.length - 1))]}${k}`)], net = make(nodes.join(' '), '');
    for (const a of net.nodes) for (const b of net.nodes) if (a.id < b.id && canLink(a.type, b.type) && random() < 0.6) net.wires.push([a.id, b.id]);
    const r = step(net, { static: 500, read: 500, write: 80, ask: 40, act: 20, bot: 300 }, undefined, { injection: random() < 0.5, docs: random() < 0.5, outage: random() < 0.5 });
    for (const v of [r.ok, r.quality]) assert.ok(v >= 0 && v <= 1.000001, `${v}`);
    assert.ok(Number.isFinite(r.cost) && Number.isFinite(r.ms) && Number.isFinite(r.aiMs));
    for (const kind of Object.keys(KINDS)) trace(net, kind, r.state, {});
    lint(net);
  }
});

test('the level map lists every level once, in playing order', () => {
  assert.deepEqual(CHAPTERS.flatMap((c) => c.levels), LEVELS.map((l) => l.id));
});

test('live messages: polling is slow and heavy, gateways are fast, and several need pub/sub', () => {
  const poll = run(make('client app db', 'client-app app-db', { app: { copies: 2 } }), { live: 100 });
  assert.ok(poll.kinds.live.ms > 2000 && poll.util.app > 0.7);
  const push = run(make('client socket app', 'client-socket socket-app'), { live: 100 });
  assert.ok(push.kinds.live.ms < 100 && push.util.app < 0.05);
  const pair = { socket: { copies: 2 } };
  assert.equal(run(make('client socket app', 'client-socket socket-app', pair), { live: 100 }).ok, 0.5);
  assert.equal(run(make('client socket pubsub app', 'client-socket socket-pubsub pubsub-app', pair), { live: 100 }).ok, 1);
});

test('a search index needs a cable to the database, and takes the load off it', () => {
  const base = run(make('client app db', 'client-app app-db'), { search: 10 });
  const loose = run(make('client app db search', 'client-app app-db,search'), { search: 10 });
  const synced = run(make('client app db search', 'client-app app-db,search search-db'), { search: 10 });
  assert.equal(base.util.db, loose.util.db);
  assert.equal(synced.util.db, 0);
});
