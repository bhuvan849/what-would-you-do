import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONCEPTS, conceptForPart, conceptOf, ideasFor } from '../src/concepts.js';
import { DEVICES } from '../src/build/devices.js';
import { LEVELS } from '../src/build/levels.js';
import { lint, settle } from '../src/build/network.js';
import { PARTS } from '../src/parts.js';
import { CHAPTERS } from '../src/tutorial.js';

test('every device, company part and level has its ideas explained', () => {
  for (const t of Object.keys(DEVICES)) if (t !== 'client') assert.ok(conceptOf(t), t);
  for (const p of PARTS) assert.ok(conceptForPart(p.id), p.id);
  for (const l of LEVELS) for (const n of l.solution.nodes) if (n.type !== 'client') {
    assert.ok(LEVELS.slice(0, LEVELS.indexOf(l) + 1).some((x) => ideasFor(x.id).includes(n.type)), `${l.id}: ${n.type}`);
  }
});
const lessons = CHAPTERS.flatMap((c) => c.lessons.map((l) => l.id));
for (const c of CONCEPTS) test(`"${c.name}" is complete${c.demo ? ', and its demo proves the point' : ''}`, () => {
  for (const key of ['line', 'like', 'real', 'icon']) assert.ok(c[key]?.length > 5, key);
  assert.equal(c.how.length, 3); assert.ok(c.use.length && c.skip.length); assert.equal(c.ask.length, 5);
  assert.equal(new Set(c.ask.slice(1, 4)).size, 3);
  if (c.level) assert.ok(LEVELS.some((l) => l.id === c.level)); if (c.lesson) assert.ok(lessons.includes(c.lesson));
  assert.ok(c.level || c.lesson, 'nowhere to practise');
  const d = c.demo;
  if (!d) return;
  const run = (net) => { const r = settle(net, d.traffic, d.flags, d.minutes, d.wave); return { ok: r.worst.ok, quality: r.last.quality ?? 0, live: r.last.kinds.live?.ms, ms: r.last.ms, cost: r.last.cost }; };
  const a = run(d.before), b = run(d.after), key = d.wins;
  if (process.env.SHOW) console.log(c.id, key, JSON.stringify(a), JSON.stringify(b));
  if (['cost', 'live', 'ms'].includes(key)) assert.ok(b[key] < a[key] * 0.9, 'no clear win'); else assert.ok(b[key] > a[key] + 0.035, 'no clear win');
  assert.ok(b.ok > 0.99, `the "with" side still fails: ${b.ok}`);
  if (key !== 'ok') assert.ok(a.ok > 0.99, `the "without" side fails for another reason: ${a.ok}`);
  assert.equal(lint(d.after).filter((i) => !d.after.nodes.find((n) => n.id === i.id)?.off).length, 0, JSON.stringify(lint(d.after)));
});
