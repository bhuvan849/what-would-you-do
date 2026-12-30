import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tick, simulateWeek, bestAlternative, conditionsAt, freshMemory } from '../src/engine.js';
import { effortBetween, setup, weeklyCost } from '../src/parts.js';
import { LEVELS, STARTS, WEEKS, WORLDS, buildEvents, newGame, rivalRun, worldOf } from '../src/game.js';
import { CHAPTERS, COACH, practiceEvents, practiceState, tryLesson } from '../src/tutorial.js';

const food = worldOf('food'), payments = worldOf('payments'), support = worldOf('support');
const load = (l) => ({ static: 0, read: 0, write: 0, ai: 0, bot: 0, ...l });
const run = (infra, l, faults, memory, world = food) => tick(world, setup(infra), load(l), faults, memory);
const eventOf = (world, id) => { const e = world.events.find((x) => x.id === id); return { ...e, windows: e.windows(0.5) }; };

test('extra servers are idle without a load balancer', () => {
  assert.equal(run({ servers: 4 }, { static: 800 }).ok, 0.5);
  assert.equal(run({ servers: 4, lb: 1 }, { static: 800 }).ok, 1);
});

test('round robin keeps sending traffic to a dead server, health checks do not', () => {
  assert.equal(run({ servers: 4, lb: 1 }, { static: 100 }, { server: true }).ok, 0.75);
  assert.equal(run({ servers: 4, lb: 2 }, { static: 100 }, { server: true }).ok, 1);
});

test('autoscaling reacts one hour late', () => {
  const spike = { static: 1600 }, infra = { servers: 2, lb: 2, autoscale: 1 };
  const first = run(infra, spike);
  const second = run(infra, spike, {}, first.memory);
  assert.equal(first.ok, 0.5);
  assert.equal(second.ok, 1);
  assert.equal(second.fleet, 5); // capped at 2.5 times
});

test('a restarted cache warms up over several hours', () => {
  const infra = { servers: 2, lb: 2, cache: 1 };
  let r = run(infra, { read: 100 }, { cache: true });
  assert.equal(r.hit, 0);
  const hits = [];
  for (let i = 0; i < 8; i++) { r = run(infra, { read: 100 }, {}, r.memory); hits.push(r.hit); }
  assert.ok(hits[0] < hits[2] && hits[2] < hits[7] && hits[7] > 0.7);
  assert.ok(run({ ...infra, cache: 2 }, { read: 100 }, { cache: true }).hit > 0.7);
});

test('replicas serve reads but not writes', () => {
  assert.equal(run({ servers: 2, lb: 2 }, { read: 600 }).readOk, 0.5);
  assert.equal(run({ servers: 2, lb: 2, replicas: 1 }, { read: 600 }).readOk, 1);
  assert.equal(run({ servers: 2, lb: 2, replicas: 3 }, { write: 200 }).writeOk, 0.5);
});

test('a queue absorbs a burst, then drains, but fills up under sustained load', () => {
  const infra = { servers: 2, lb: 2, queue: 1 };
  const burst = run(infra, { write: 200 });
  assert.equal(burst.writeOk, 1);
  assert.ok(burst.backlog > 0);
  let r = run(infra, { write: 10 }, {}, burst.memory);
  for (let i = 0; i < 3; i++) r = run(infra, { write: 10 }, {}, r.memory);
  assert.equal(r.backlog, 0);
  for (let i = 0; i < 6; i++) r = run(infra, { write: 200 }, {}, r.memory);
  assert.ok(r.writeOk < 0.6);
});

test('failover: a replica takes over, and only sync replication loses nothing', () => {
  const l = { read: 50, write: 20 };
  assert.equal(run({}, l, { db: true }).writeOk, 0);
  assert.deepEqual([run({ replicas: 1 }, l, { db: true })].map((r) => [r.writeOk, r.dataLoss])[0], [1, true]);
  assert.equal(run({ replicas: 1, sync: 1 }, l, { db: true }).dataLoss, false);
});

test('with four shards, a dead primary only takes out a quarter of capacity', () => {
  assert.equal(run({ shards: 2 }, { write: 20 }, { db: true }).writeOk, 1);
  assert.equal(run({ shards: 2, servers: 4, lb: 2 }, { write: 400 }, { db: true }).writeOk, 0.75);
});

test('a circuit breaker protects pages that do not need the partner', () => {
  const l = { static: 300, write: 20 };
  assert.ok(run({}, l, { partner: true }).staticOk < 0.4);
  assert.equal(run({ breaker: 1 }, l, { partner: true }).staticOk, 1);
});

test('a canary limits a bad release', () => {
  assert.ok(run({}, { static: 100 }, { deploy: true }).ok < 0.2);
  assert.ok(run({ deploy: 2 }, { static: 100 }, { deploy: true }).ok > 0.95);
});

test('monitoring halves incidents, but not a partner outage', () => {
  const event = { windows: [{ from: 0, hours: 8, fault: 'db' }, { from: 0, hours: 8, fault: 'partner', fixed: true }] };
  assert.deepEqual(conditionsAt(event, 5, 0).faults, { db: true, partner: true });
  assert.deepEqual(conditionsAt(event, 5, 1).faults, { partner: true });
});

test('RAG beats a long prompt on quality and cost, and survives a policy change', () => {
  const l = { ai: 5 }, base = { servers: 2, lb: 2 };
  const ask = (infra, faults) => run({ ...base, ...infra }, l, faults, freshMemory(), support);
  assert.ok(ask({ context: 1 }).quality > ask({}).quality);
  assert.ok(ask({ context: 1 }).metered < ask({}).metered / 3);
  assert.equal(ask({ context: 1 }, { docs: true }).quality, ask({ context: 1 }).quality);
  assert.ok(ask({ context: 2 }, { docs: true }).quality < ask({ context: 2 }).quality - 0.2);
});

test('stale data costs far more trust in payments than in food delivery', () => {
  const quiet = { windows: [] };
  const stale = (id) => {
    const s = newGame(id, 'lean', 'engineer', 1);
    return simulateWeek(worldOf(id), s, { ...s.infra, cache: 1, ttl: 2 }, quiet).report.stale;
  };
  assert.ok(stale('payments') > 5 * stale('food'));
});

test('only growth costs engineering days', () => {
  assert.equal(effortBetween(setup(), setup({ cache: 1, shards: 1 })), 6);
  assert.equal(effortBetween(setup({ cache: 2, zones: 1 }), setup()), 0);
  assert.equal(weeklyCost(setup()), 26000);
});

test('a week never changes the state it was given', () => {
  const state = newGame('food', 'lean', 'senior', 1), copy = structuredClone(state);
  simulateWeek(food, state, setup({ cache: 1 }), eventOf(food, 'rain'));
  assert.deepEqual(state, copy);
});

test('the "what if" replay finds sensible fixes', () => {
  const pick = (world, id, infra) => {
    const state = { ...newGame(world.id, 'lean', 'engineer', 1), infra: setup(infra) };
    return bestAlternative(world, state, state.infra, eventOf(world, id)).part.id;
  };
  assert.ok(['cache', 'replicas', 'db'].includes(pick(food, 'viral', { servers: 3, lb: 2 })));
});

test('a second model provider pays for itself in a provider outage', () => {
  const infra = setup({ servers: 2, lb: 2, context: 1, model: 1, agent: 1 });
  const state = { ...newGame('support', 'lean', 'engineer', 1), infra };
  const profit = (i) => simulateWeek(support, state, i, eventOf(support, 'provider')).report;
  assert.ok(profit({ ...infra, fallback: 1 }).profit > profit(infra).profit);
  assert.ok(profit({ ...infra, fallback: 1 }).trustChange > profit(infra).trustChange);
});

test('for a payments failover it suggests a replica together with sync replication', () => {
  const state = { ...newGame('payments', 'lean', 'engineer', 1), infra: setup({ servers: 2, lb: 2, db: 2 }) };
  const best = bestAlternative(payments, state, state.infra, eventOf(payments, 'press'));
  assert.equal(best.part.id, 'replicas');
  assert.equal(best.infra.sync, 1);
});

for (const lesson of CHAPTERS.flatMap((c) => c.lessons)) {
  test(`lesson "${lesson.title}": unsolved at first, solvable, and only with the controls given`, () => {
    const solved = (infra, slider) => tryLesson(lesson, infra, slider).goals.every((g) => g.met);
    assert.equal(solved(lesson.infra), false);
    assert.equal(solved(lesson.solution, lesson.solutionSlider), true);
    const start = setup(lesson.infra), end = setup(lesson.solution);
    for (const id in end) if (end[id] !== start[id]) assert.ok(lesson.parts.includes(id), id);
    for (const [when] of lesson.nudges ?? []) assert.ok(!when(end));
  });
}

test('the coach gives advice that works, within the engineering days', () => {
  const state = practiceState(), advised = { ...state.infra, servers: 2, lb: 2, cache: 1 };
  assert.equal(effortBetween(state.infra, advised), 4);
  assert.ok(simulateWeek(food, state, state.infra, practiceEvents()[0]).report.ok < 0.97);
  const { next, report } = simulateWeek(food, state, advised, practiceEvents()[0]);
  assert.ok(report.ok > 0.999 && next.cash > 0);
  for (const step of COACH.filter((s) => s.until)) assert.equal(step.until({ plan: state.infra, test: 1 }), false);
});

for (const world of WORLDS) {
  test(`${world.name}: events are repeatable, and playing blind loses to reading the news`, () => {
    let blind = 0, reader = 0;
    for (const { id } of STARTS) for (let seed = 1; seed <= 4; seed++) {
      for (const level of LEVELS) assert.equal(buildEvents(world, level.id, seed).length, WEEKS);
      assert.deepEqual(buildEvents(world, 'principal', seed), buildEvents(world, 'principal', seed));
      let s = newGame(world.id, id, 'senior', seed);
      for (const e of buildEvents(world, 'senior', seed)) if (s.status === 'playing') s = simulateWeek(world, s, s.infra, e, false).next;
      blind += s.status === 'playing';
      reader += rivalRun(world.id, id, 'senior', seed).status === 'playing';
    }
    assert.ok(blind <= 1, `doing nothing survived ${blind} of 12`);
    assert.ok(reader >= 7, `the autopilot survived ${reader} of 12`);
  });
}
