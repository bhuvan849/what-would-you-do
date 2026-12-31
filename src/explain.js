// Shows one tutorial from concepts.js on top of whatever the player is doing.

import { createBoard } from './build/board.js';
import { rupees, share, time } from './build/goals.js';
import { arrange, LEVELS } from './build/levels.js';
import { freshState, settle, step, trace } from './build/network.js';
import { CONCEPTS, conceptOf } from './concepts.js';

const KEY = 'wwyd-ideas', box = document.querySelector('#idea'), $ = (q) => box.querySelector(q);
let read = {}, board, timer, open = null, go = {};
try { read = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* nothing saved */ }
export const isRead = (id) => !!read[id];
export const readCount = () => CONCEPTS.filter((c) => read[c.id]).length;
export const iconOf = (c) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${c.icon}"/></svg>`;
export const toneOf = (c) => `g-${c.type ? c.group.toLowerCase() : 'edge'}`;

/** The numbers worth comparing for a demo, as [name, value, raw]. */
export function measure(demo, net) {
  const { last, worst } = settle(net, demo.traffic, demo.flags, demo.minutes, demo.wave), t = demo.traffic, rows = [];
  const plain = Object.keys(t).some((k) => !['ask', 'act', 'bot'].includes(k));
  rows.push(['ok', 'Requests served', share(worst.ok), worst.ok]);
  if (t.live) rows.push(['live', 'Delay of live updates', last.kinds.live.ok ? time(last.kinds.live.ms) : 'None arrive', last.kinds.live.ms]);
  else if (plain && !t.ask && !t.act) rows.push(['ms', 'Response time', worst.ok < 0.02 ? 'No answer' : time(last.ms), last.ms]);
  if (t.ask || t.act) rows.push(['quality', t.act && !t.ask ? 'Tasks completed' : 'Questions answered well', share(last.quality ?? 0), last.quality ?? 0]);
  rows.push(['cost', 'Cost a week', rupees(last.cost), last.cost]);
  return rows;
}

/** Options in a fixed but mixed order, so the right one is not always first. */
const mixed = (c) => { const [, ...rest] = c.ask, list = [[rest[0], true], [rest[1], false], [rest[2], false]], k = [...c.id].reduce((n, x) => n + x.charCodeAt(0), 0) % 3; return [...list.slice(k), ...list.slice(0, k)]; };

/**
 * Open a tutorial. `actions.level(id)` and `actions.lesson(id)` add buttons to go
 * and practise. `actions.list` limits "Next" to a few ideas, for one level.
 * `actions.closed` runs when it goes away.
 */
export function explain(id, actions = go) {
  const c = conceptOf(id);
  if (!c) return;
  go = actions; open = c;
  clearTimeout(timer);
  board?.stop(); board = null;
  const order = go.list ?? CONCEPTS.map((x) => x.id), next = conceptOf(order[order.indexOf(id) + 1]), d = c.demo;
  const list = (title, items) => `<div><h3>${title}</h3><ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul></div>`;
  const level = go.level && LEVELS.find((l) => l.id === c.level);
  box.innerHTML = `<div class="top"><div class="title ${toneOf(c)}">${iconOf(c)}<h2 id="ideaname">${c.name}</h2></div><button class="text" data-idea="close">Close</button></div>
    <p class="first">${c.line}</p><p class="soft">${c.like}</p>
    ${d ? `<div class="demo"><div class="seg" role="radiogroup" aria-label="Compare" style="--n:2;--i:0"><button role="radio" data-side="0">${d.a ?? 'Without it'}</button><button role="radio" data-side="1">${d.b ?? 'With it'}</button></div>
      <div class="demoboard"><canvas aria-hidden="true"></canvas></div>${d.note ? `<p class="soft">${d.note}</p>` : ''}<dl class="versus"></dl></div>` : ''}
    <h3>How it works</h3><ol>${c.how.map((x) => `<li>${x}</li>`).join('')}</ol>
    <div class="pair">${list('Use it for', c.use)}${list('Not for', c.skip)}</div>
    <h3>In the real world</h3><p>${c.real}</p>
    <div class="quiz"><h3>Quick check</h3><p>${c.ask[0]}</p><div class="choices">${mixed(c).map(([text, right]) => `<button data-answer="${right ? 1 : 0}">${text}</button>`).join('')}</div><p class="why" role="status"></p></div>
    <div class="actions">${next ? `<button class="main" data-idea="next" data-id="${next.id}">Next: ${next.name}</button>` : '<button class="main" data-idea="close">Done</button>'}${level ? `<button class="link" data-idea="level">Use it in "${level.name}"</button>` : ''}${go.lesson && c.lesson ? '<button class="link" data-idea="lesson">Try the lesson</button>' : ''}</div>`;
  if (!box.open) box.showModal();
  box.scrollTop = 0;
  if (d) {
    const canvas = $('canvas');
    board = createBoard(canvas, {});
    board.freeze(true); board.inset(0, 8);
    const numbers = [measure(d, d.before), measure(d, d.after)];
    $('.versus').innerHTML = numbers[0].map(([key, name, a], i) => `<dt>${name}</dt><dd>${a}</dd><dd class="${key === d.wins ? 'win' : ''}">${numbers[1][i][2]}</dd>`).join('');
    side(0);
  }
}

/** Run one half of the demo, live. */
function side(which) {
  const d = open.demo, net = structuredClone(which ? d.after : d.before), mine = open;
  clearTimeout(timer);
  board.clear(); board.show(net); board.start();
  arrange(net, board.size()); board.fit(true);
  const had = new Set(d.before.nodes.map((n) => n.id));
  board.point(which ? net.nodes.filter((n) => !had.has(n.id)).map((n) => n.id) : []);
  $('.seg').style.setProperty('--i', which);
  box.querySelectorAll('[data-side]').forEach((b, i) => b.setAttribute('aria-checked', i === which));
  box.querySelectorAll('.versus dd').forEach((x, i) => x.classList.toggle('on', i % 2 === which));
  let state = freshState(), minute = 0;
  const pulse = () => {
    if (!box.open || open !== mine || !board) return;
    const m = d.wave?.(minute % 24) ?? {}, now = Object.fromEntries(Object.entries(d.traffic).map(([k, v]) => [k, v * (m[k] ?? 1)]));
    minute += 1;
    const r = step(net, now, state, d.flags);
    state = r.state;
    board.update(r, []);
    const kinds = Object.keys(now);
    for (let i = 0; i < 5; i++) {
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      board.send(trace(net, kind, state, d.flags).events, kind === 'ask' || kind === 'act', kind === 'bot');
    }
    timer = setTimeout(pulse, 620);
  };
  pulse();
}

function markRead() {
  if (read[open.id]) return;
  read[open.id] = true;
  try { localStorage.setItem(KEY, JSON.stringify(read)); } catch { /* private mode */ }
}
box.addEventListener('click', ({ target }) => {
  if (target === box) return box.close();
  const b = target.closest('button');
  if (!b) return;
  if (b.dataset.side) side(Number(b.dataset.side));
  if (b.dataset.answer) {
    const right = b.dataset.answer === '1';
    b.classList.add(right ? 'right' : 'wrong');
    if (!right) { b.disabled = true; $('.why').textContent = 'Not quite. Try another one.'; return; }
    box.querySelectorAll('[data-answer]').forEach((x) => { x.disabled = true; });
    $('.why').textContent = open.ask[4];
    markRead();
  }
  const what = b.dataset.idea;
  if (what === 'next') { markRead(); explain(b.dataset.id); }
  if (what === 'close') { if (b.classList.contains('main')) markRead(); box.close(); }
  if (what === 'level') { const id = open.level, f = go.level; markRead(); box.close(); f(id); }
  if (what === 'lesson') { const id = open.lesson, f = go.lesson; markRead(); box.close(); f(id); }
});
box.addEventListener('close', () => { clearTimeout(timer); board?.stop(); board = null; go.closed?.(); });
