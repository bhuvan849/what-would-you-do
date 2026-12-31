import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, arrange, make } from '../src/build/levels.js';
import { examine, goalList } from '../src/build/goals.js';
import { applyStep, diagnose, nextStep } from '../src/build/hints.js';

const solved = (l, net) => goalList(l, examine(l, net)).every((g) => g[2]);

for (const l of LEVELS) test(`hints for "${l.name}" lead from the start to a solved level`, () => {
  let net = structuredClone(l.start), steps = 0;
  while (!solved(l, net)) {
    const help = diagnose(l, net, examine(l, net)), step = nextStep(l, net, help);
    assert.ok(help && help.look.length > 20 && help.think.length > 20, `no diagnosis after ${steps}`);
    assert.ok(help.focus === null || net.nodes.some((n) => n.id === help.focus));
    assert.ok(step && step.text.endsWith('.'), `no step after ${steps}`);
    for (const text of [help.look, help.think, step.text]) assert.ok(!/undefined|NaN|null|\ba (an|app|agent|own|LLM|embedding)\b/.test(text), text);
    for (const a of step.patch.put ?? []) if (!net.nodes.some((n) => n.id === a.id)) assert.ok(net.nodes.every((b) => Math.abs(a.x - b.x) > 62 || Math.abs(a.y - b.y) > 78), 'placed on top of another device');
    net = applyStep(net, step);
    assert.ok((steps += 1) < 90, 'too many steps');
  }
  assert.equal(diagnose(l, net, examine(l, net)), null);
});

test('hints read the board: the overloaded device is named and pointed at', () => {
  const first = (id) => { const x = LEVELS.find((y) => y.id === id); return nextStep(x, x.start, diagnose(x, x.start, examine(x, x.start))).text; };
  assert.match(first('sale'), /CDN/); assert.match(first('viral'), /7 copies of the app server/); assert.match(first('gpt'), /model gateway/); assert.match(first('track'), /live gateway/);
  const l = LEVELS.find((x) => x.id === 'sale'), help = diagnose(l, l.start, examine(l, l.start));
  assert.equal(help.focus, 'app');
  assert.match(help.look, /app server is at \d+%/);
  assert.match(help.think, /files/);
});

test('a chain with room to spare is a straight, evenly spaced line', () => {
  const net = arrange(make('client lb app db', 'client-lb lb-app app-db'), { width: 1100, height: 560 });
  assert.deepEqual(net.nodes.map((n) => n.y), [0, 0, 0, 0]);
  const gaps = net.nodes.slice(1).map((n, i) => n.x - net.nodes[i].x);
  assert.equal(new Set(gaps).size, 1);
});

test('no two devices overlap in any tidy layout, on a phone or a desktop', () => {
  for (const l of LEVELS) for (const size of [{ width: 390, height: 330 }, { width: 1130, height: 560 }]) {
    const { nodes } = arrange(structuredClone(l.solution), size);
    nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) > 62 || Math.abs(a.y - b.y) > 78, `${l.id}: ${a.id} and ${b.id}`)));
  }
});
