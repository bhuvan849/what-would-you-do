import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, make } from '../src/build/levels.js';
import { ATTACKS, canHit, cardsFor, challengeHash, cleanAttacks, cleanCode, cleanName, computerBoard, describe, diff, merge, newCode, readHash, scoreBoard, survive, verdict, worstAttacks } from '../src/build/match.js';

const sorted = (net) => ({ nodes: [...net.nodes].sort((a, b) => (a.id < b.id ? -1 : 1)), wires: net.wires.map((w) => [...w].sort().join('|')).sort() });
const level = (id) => LEVELS.find((l) => l.id === id);

test('a patch turns one board into another, and is safe to apply twice', () => {
  for (const l of LEVELS) {
    const patch = diff(l.start, l.solution);
    const once = merge(l.start, patch);
    assert.deepEqual(sorted(once), sorted(l.solution));
    assert.deepEqual(sorted(merge(once, patch)), sorted(l.solution));
    assert.equal(diff(l.solution, structuredClone(l.solution)), null);
  }
});

test('two people editing at once both keep their work, in either order', () => {
  const base = make('client app db', 'client-app app-db');
  const asha = merge(base, { put: [make('cache', '').nodes[0]], join: [['app', 'cache']] });
  const ravi = structuredClone(base);
  ravi.nodes.find((n) => n.id === 'app').cfg.copies = 3;
  const a = diff(base, asha), b = diff(base, ravi), one = merge(merge(base, a), b), two = merge(merge(base, b), a);
  assert.deepEqual(sorted(one), sorted(two));
  assert.ok(one.nodes.some((n) => n.id === 'cache') && one.nodes.find((n) => n.id === 'app').cfg.copies === 3);
});

test('a cable to a device that somebody else removed disappears', () => {
  const base = make('client app db', 'client-app app-db');
  const net = merge(merge(base, { drop: ['db'] }), { join: [['app', 'db']] });
  assert.deepEqual(net.wires, [['client', 'app']]);
});

test('patches are described in words', () => {
  const base = make('client app db', 'client-app app-db');
  assert.equal(describe(diff(base, merge(base, { put: [make('app9', '').nodes[0]] })), base), 'added an app server');
  assert.equal(describe(diff(base, merge(base, { drop: ['db'] })), base), 'removed the database');
  const moved = structuredClone(base); moved.nodes[1].x += 60;
  assert.equal(describe(diff(base, moved), base), null);
});

test('attacks from another player are checked', () => {
  const l = level('sale'), net = l.solution;
  assert.deepEqual(cleanAttacks([{ kind: 'hit', id: 'client' }, { kind: 'hit', id: 'lb' }, { kind: 'injection' }, { kind: 'x' }, null, { kind: 'surge' }, { kind: 'surge' }, { kind: 'hit', id: 'db', extra: 1 }, { kind: 'bots' }], l, net), [{ kind: 'surge' }, { kind: 'hit', id: 'db' }]);
  assert.deepEqual(cleanAttacks('nonsense', l, net), []);
  assert.ok(!cardsFor(l).includes('outage') && cardsFor(level('rag')).includes('outage') && !cardsFor(level('outage')).includes('outage'));
});

test('every solution beats an empty start, and scores stay between 0 and 100', () => {
  for (const l of LEVELS) {
    const good = scoreBoard(l, l.solution, []), bad = scoreBoard(l, l.start, []), hurt = scoreBoard(l, l.solution, worstAttacks(l, l.solution));
    assert.ok(good.score >= 98, `${l.id} ${good.score}`);
    assert.equal(bad.score, 0);
    assert.ok(hurt.score <= good.score);
    for (const s of [good, bad, hurt]) assert.ok(s.score >= 0 && s.score <= 100);
  }
});

test('building for failure pays off in a battle', () => {
  const l = level('chat'), weak = structuredClone(l.solution), hit = [{ kind: 'hit', id: 'app' }];
  weak.nodes.find((n) => n.id === 'app').cfg.copies = 1;
  assert.ok(survive(l, l.solution, hit) > 0.85);
  assert.ok(survive(l, weak, hit) < 0.4); // only files from the CDN survive
});

test('the computer picks legal attacks that hurt, and is weaker on easy', () => {
  for (const id of ['sale', 'rag', 'track', 'agent']) {
    const l = level(id), attacks = worstAttacks(l, l.solution);
    assert.deepEqual(cleanAttacks(attacks, l, l.solution), attacks);
    for (const card of cardsFor(l)) assert.ok(survive(l, l.solution, attacks) <= survive(l, l.solution, [{ kind: card }]) + 1e-9);
    assert.ok(scoreBoard(l, computerBoard(l, false), []).score < scoreBoard(l, computerBoard(l, true), []).score, id);
  }
  assert.ok(ATTACKS.surge && !canHit({ type: 'client' }) && !canHit(undefined));
});

test('codes, names and links survive bad input', () => {
  for (let i = 0; i < 200; i++) { const c = newCode(); assert.equal(cleanCode(` ${c.toLowerCase().slice(0, 3)}-${c.slice(3)} `), c); }
  assert.equal(cleanCode('AB'), null); assert.equal(cleanCode('ABCD0'), null);
  assert.equal(cleanName('<img src=x>  Asha'), 'img srcx  Asha'); assert.equal(cleanName('आशा').length > 0, true);
  const hash = challengeHash('sale', 63012.4, 7, 'Asha K');
  assert.equal(hash, '#vs-sale-63012-7-AshaK');
  assert.deepEqual(readHash(hash, LEVELS).challenge, { id: 'sale', cost: 63012, devices: 7, name: 'AshaK' });
  for (const bad of ['#vs-nope-1-1-A', '#vs-sale-1-1-<b>', '#join-AB', '', '#rows', '#vs-__proto__-1-1-a']) assert.equal(readHash(bad, LEVELS), null);
});

test('ties go to whoever finished first', () => {
  assert.deepEqual([verdict(80, 70, 9, 1), verdict(70, 70, 5, 9), verdict(70, 70, 9, 5), verdict(70, 70, 5, 5), verdict(1, 2, 0, 0)], ['win', 'win', 'lose', 'draw', 'lose']);
});
