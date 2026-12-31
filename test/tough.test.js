import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from '../src/build/levels.js';
import { compare, examine, goalList, toughness } from '../src/build/goals.js';
import { DEVICES } from '../src/build/devices.js';

for (const l of LEVELS) test(`"${l.name}" starts unsolved, and its Tough tick can be earned`, () => {
  assert.ok(goalList(l, examine(l, l.start)).some((g) => !g[2]), 'already solved when it opens');
  const net = l.tough ?? l.solution, t = toughness(l, net, examine(l, net));
  assert.deepEqual(t.weak.map((n) => n.id), []);
  assert.ok(t.earned, `not earned at ${examine(l, net).last.cost}`);
  if (l.tough) assert.ok(!toughness(l, l.solution, examine(l, l.solution)).earned, 'the solution is already tough');
  for (const n of net.nodes) assert.ok(n.type === 'client' || l.devices.includes(n.type), `${n.type} is not offered`);
});

test('the comparison names what is new, and points at it', () => {
  const l = LEVELS.find((x) => x.id === 'search'), d = compare(l.solution, l.tough);
  assert.deepEqual([...d.lines].sort(), ['2 × search index instead of 1', 'A read replica, which you did not have']);
  assert.deepEqual(d.ids.sort(), ['replica', 'search']);
  assert.deepEqual(compare(l.tough, l.tough).lines, []);
});
