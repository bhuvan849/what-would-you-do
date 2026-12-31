// The Build screen: board on one side, tabs on the other. Used by the levels
// and by the sandbox. Rules live in network.js, drawing in board.js.

import { DEVICES, GROUPS, canLink, capacityOf, costOf, newDevice } from './devices.js';
import { KINDS, freshState, lint, settle, step, trace, weakPoints } from './network.js';
import { compare, examine, goalList, rupees, share, time, toughLimit, toughness } from './goals.js';
import { diff, merge } from './match.js';
import { applyStep, diagnose, nextStep } from './hints.js';
import { CHAPTERS, LEVELS, TEMPLATES, arrange } from './levels.js';
import { createBoard } from './board.js';
import { conceptOf, ideasFor } from '../concepts.js';
import { explain, isRead } from '../explain.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const escape = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (type) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${DEVICES[type].icon}"/></svg>`;
const KEY = 'uptime-street-build';
const FLAGS = {
  injection: ['Prompt injection', 'Users try to trick the model.'], docs: ['Documents changed', 'Old knowledge becomes wrong.'], outage: ['Provider A outage', 'Its models stop answering.'],
};
const LIMITS = { static: 5000, read: 3000, write: 400, search: 400, live: 8000, ask: 150, act: 60, bot: 3000 };

// `boards` is work in progress. `solved` is the player's last working design for each level.
let store = { done: {}, badges: {}, boards: {}, solved: {} };
try { store = { ...store, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* nothing saved */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* private mode */ } };
export const buildProgress = () => LEVELS.filter((l) => store.done[l.id]).length;
/** What the player has earned on a level, for the map. */
export const levelState = (id) => ({ done: !!store.done[id], lean: !!store.badges[id]?.lean, tough: !!store.badges[id]?.tough });
/** The player's own board for a level, if they started one. */
export const boardOf = (id) => store.solved[id]?.net ?? (store.boards[id]?.shown ? undefined : store.boards[id]?.net);
export const nextLevel = () => LEVELS.find((l) => !store.done[l.id]) ?? LEVELS[0];

const root = $('#build');
let board, s = null, timer, checker, toastTimer; // s = everything about the open board

const line = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const UI = {
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6', redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6', tidy: 'M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v5H4zM14 15h6v5h-6z', fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  hint: 'M9 18h6M10 21h4M8.500 15c-2-1.300-3-3.300-3-5.500a6.500 6.500 0 0 1 13 0c0 2.200-1 4.200-3 5.500zM12 15v-4',
  pause: 'M8 5v14M16 5v14', play: 'M7 4l13 8-13 8z', cable: 'M7 7a3 3 0 1 0 .010 0M17 23a3 3 0 1 0 0-6 3 3 0 0 0 0 6M7 13v2a5 5 0 0 0 5 5h2', copy: 'M8 8h12v12H8zM16 8V4H4v12h4', power: 'M12 3v9M6.500 7a8 8 0 1 0 11 0', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  level: 'M5 21V4M5 5h13l-3 4 3 4H5', devices: 'M4 4h7v7H4zM17.500 4v7M14 7.500h7M4 14h7v7H4zM14 14h7v7h-7z', inspect: 'M4 7h9M17 7h3M15 4.500v5M4 17h3M11 17h9M9 14.500v5', traffic: 'M3 12h4l3-8 4 16 3-8h4', trace: 'M3 6h18v12H3zM3 7l9 7 9-7',
};
root.innerHTML = `<div class="strip"><div id="vs" hidden></div><div class="meters" id="meters"></div></div>
  <div class="boardwrap"><canvas id="board" aria-label="Network board. Use the Devices tab to add and select devices without a pointer."></canvas>
    <div class="tools">${[['undo', 'Undo'], ['redo', 'Redo'], ['tidy', 'Tidy up'], ['fit', 'Fit to screen'], ['hint', 'Hint'], ['play', 'Pause']].map(([id, name]) => `<button id="b-${id}" aria-label="${name}" title="${name}">${line(UI[id])}</button>`).join('')}</div>
    <div id="toast" role="status" hidden></div><div id="quick" hidden></div></div>
  <div class="side2"><button class="grab" id="grab" aria-label="Open or close the panel"></button><div class="scroll2"><div id="tab" role="tabpanel"></div></div></div>
  <div class="tabs" role="tablist"></div>`;

const TABS = { level: 'Goals', devices: 'Devices', inspect: 'Inspect', traffic: 'Traffic', trace: 'Trace' };

// ---------- The bottom sheet (phones only) ----------
const phone = matchMedia('(max-width: 879px) and (not ((orientation: landscape) and (max-height: 520px)))');
const side = $('.side2'), sheetRoom = () => root.clientHeight - $('.strip').offsetHeight - $('.tabs').offsetHeight;
const snaps = () => { const room = sheetRoom(); return { closed: 0, half: Math.round(room * 0.46), full: room - 8 }; };
function sheet(to, refit = true) {
  if (!s) return;
  s.sheet = to;
  const height = phone.matches ? snaps()[to] : 0;
  root.style.setProperty('--sheet', `${height}px`);
  side.dataset.at = phone.matches ? to : 'side';
  $('#grab').setAttribute('aria-expanded', to !== 'closed');
  if (to === 'full') return;
  board.inset(phone.matches ? height : 60); // leave room for the quick bar
  if (refit) board.fit();
}
phone.addEventListener('change', () => s && sheet(s.sheet));
addEventListener('resize', () => s && phone.matches && sheet(s.sheet, false));
$('#grab').addEventListener('pointerdown', (e) => {
  if (!phone.matches) return;
  const y0 = e.clientY, from = side.offsetHeight;
  let moved = false, height = from, lastY = y0, speed = 0;
  side.classList.add('dragging');
  e.target.setPointerCapture(e.pointerId);
  const move = (m) => { moved ||= Math.abs(m.clientY - y0) > 6; speed = m.clientY - lastY; lastY = m.clientY; height = Math.max(0, Math.min(snaps().full, from + y0 - m.clientY)); root.style.setProperty('--sheet', `${height}px`); };
  const up = () => {
    side.classList.remove('dragging');
    e.target.removeEventListener('pointermove', move); e.target.removeEventListener('pointerup', up); e.target.removeEventListener('pointercancel', up);
    if (!moved) return sheet(s.sheet === 'half' ? 'full' : 'half');
    const flung = height - speed * 9, list = Object.entries(snaps());
    sheet(list.reduce((a, b) => (Math.abs(b[1] - flung) < Math.abs(a[1] - flung) ? b : a))[0]);
  };
  e.target.addEventListener('pointermove', move); e.target.addEventListener('pointerup', up); e.target.addEventListener('pointercancel', up);
});
$('#grab').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sheet(s.sheet === 'closed' ? 'half' : s.sheet === 'half' ? 'full' : 'closed'); } });

const node = (id) => s.net.nodes.find((n) => n.id === id);
const connected = (a, b) => s.net.wires.some((w) => (w[0] === a && w[1] === b) || (w[0] === b && w[1] === a));

function toast(text) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  el.textContent = text; el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

// ---------- Editing, with undo ----------
function remember() { s.past.push(JSON.stringify(s.net)); if (s.past.length > 60) s.past.shift(); s.future = []; }
function edit(change) { remember(); change(); changed(); }
function travel(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(s.net));
  s.net = JSON.parse(from.pop());
  board.show(s.net);
  if (typeof s.selected === 'string' && !node(s.selected)) select(null);
  changed();
}
/** Save the player's own work. Our designs are never saved as theirs. */
function keep() {
  if (s.shownSolution) return;
  store.boards[s.id] = { net: s.net, traffic: s.traffic, flags: s.flags, helped: s.helped };
  save();
}
function changed() {
  s.issues = lint(s.net);
  s.trace = null; board.follow(null);
  s.hint = null; board.point(null); // the board changed, so an old hint may be wrong
  board.show(s.net);
  if (s.session) {
    // Playing with others: tell them what changed. Shared boards are not saved.
    const patch = !s.remote && s.session.patch && diff(s.mirror, s.net);
    if (patch) s.session.patch(patch);
    s.mirror = structuredClone(s.net);
  } else keep();
  s.live = step(s.net, s.traffic, s.live?.state ?? freshState(), s.flags);
  board.update(s.live, s.issues);
  meters(); drawTab(); quick(); check();
  $('#b-undo').disabled = !s.past.length; $('#b-redo').disabled = !s.future.length;
}
/** Each player numbers new devices from a different hundred, so ids never clash. */
function freeId(type) {
  let i = (s.session?.seat ?? 0) * 100 + 1;
  while (node(`${type}${i}`)) i += 1;
  return `${type}${i}`;
}
function add(type, x, y) {
  if (s.net.nodes.length >= 60) return toast('This board is full at 60 devices.');
  const id = freeId(type);
  if (x === undefined) {
    [x, y] = board.centre();
    while (s.net.nodes.some((n) => Math.abs(n.x - x) < 60 && Math.abs(n.y - y) < 70)) { x += 36; y += 78; }
  }
  const byTap = !dragged;
  const n = newDevice(type, id, Math.round(x / 6) * 6, Math.round(y / 6) * 6);
  // If one device is selected and can talk to the new one, cable them.
  const from = typeof s.selected === 'string' && node(s.selected);
  if (byTap) arrangeNew(n, from);
  edit(() => { s.net.nodes.push(n); if (from && canLink(from.type, type)) s.net.wires.push([from.id, n.id]); });
  if (byTap) board.fit();
  toast(from && canLink(from.type, type) ? `${DEVICES[type].name} added and cabled to ${DEVICES[from.type].name.toLowerCase()}.` : `${DEVICES[type].name} added. Select it and drag its + to connect.`);
}
/** Put a tapped-in device in free space beside the one it connects to. */
function arrangeNew(n, from) {
  if (!from) return;
  const free = (x, y) => !s.net.nodes.some((m) => m !== n && Math.abs(m.x - x) < 84 && Math.abs(m.y - y) < 92);
  for (const [dx, dy] of [[138, 0], [138, 104], [138, -104], [0, 112], [0, -112], [138, 208], [138, -208], [276, 0], [276, 104], [276, -104], [-138, 112], [-138, -112]]) {
    if (free(from.x + dx, from.y + dy)) { n.x = from.x + dx; n.y = from.y + dy; return; }
  }
}
function connect(a, b) {
  if (s.custom) return;
  // In connect mode a second tap takes the cable out again.
  if (connected(a, b)) {
    if (s.linking) return edit(() => { s.net.wires = s.net.wires.filter((w) => !(w.includes(a) && w.includes(b))); });
    return toast('These two are already connected.');
  }
  const p = DEVICES[node(a).type].name, q = DEVICES[node(b).type].name;
  if (!canLink(node(a).type, node(b).type)) { toast(`${p} and ${q.toLowerCase()} have nothing to say to each other.`); return; }
  edit(() => s.net.wires.push([a, b]));
}
function remove() {
  const sel = s.selected;
  if (!sel || node(sel)?.type === 'client') return;
  edit(() => {
    if (Array.isArray(sel)) s.net.wires = s.net.wires.filter((w) => w.join('|') !== sel.join('|'));
    else { s.net.nodes = s.net.nodes.filter((n) => n.id !== sel); s.net.wires = s.net.wires.filter((w) => !w.includes(sel)); }
    s.selected = null; board.select(null);
  });
  linkMode(false);
}
function select(what, tab = true) {
  s.selected = what; s.linking = null;
  board.select(what); board.link(null);
  if (s.custom) { if (typeof what === 'string') s.custom.pick(what); return; }
  s.session?.point?.({ sel: typeof what === 'string' ? what : null });
  // On a phone, stay on the device list so you can keep adding to the selected one.
  if (what && tab && !(phone.matches && s.tab === 'devices')) s.tab = 'inspect';
  drawTab(); quick();
  if (s.tab === 'inspect') $('.scroll2').scrollTop = 0;
  if (typeof what === 'string' && phone.matches && s.sheet !== 'full') board.reveal(what);
}
function linkMode(on) { s.linking = on ? s.selected : null; board.link(s.linking); quick(); }

/** The small bar of actions for whatever is selected. */
function quick() {
  const el = $('#quick'), sel = s.selected, n = typeof sel === 'string' && node(sel);
  el.hidden = !sel || !!s.trace || !!s.custom;
  if (el.hidden) return;
  const act = (name, icon2, label, extra = '') => `<button data-do="${name}" aria-label="${label}" title="${label}" ${extra}>${line(UI[icon2])}</button>`;
  if (s.linking) el.innerHTML = `<p>Tap devices to connect</p><button class="main" data-do="linkdone">Done</button>`;
  else if (!n) el.innerHTML = `<p>Cable</p>${act('remove', 'trash', 'Remove cable')}`;
  else {
    const c = DEVICES[n.type].config?.find((x) => x.count), v = n.cfg.copies;
    el.innerHTML = `<button class="wide2" data-do="link">${line(UI.cable)}Connect</button>${c ? `<div class="count"><button data-cfg="copies" data-v="${v - 1}" ${v <= c.count[0] ? 'disabled' : ''} aria-label="Fewer copies">−</button><output>${v}</output><button data-cfg="copies" data-v="${v + 1}" ${v >= c.count[1] ? 'disabled' : ''} aria-label="More copies">+</button></div>` : ''}
      ${n.type === 'client' ? '' : act('copy', 'copy', 'Duplicate') + act('power', 'power', n.off ? 'Switch on' : 'Switch off', n.off ? 'class="off"' : '') + act('remove', 'trash', 'Remove')}`;
  }
}

// ---------- Live numbers ----------
function meters() {
  const r = s.live, questions = r.quality !== null;
  $('#meters').innerHTML = [['Served', share(r.ok), r.ok < 0.995], ['Pages', time(r.ms), r.ms > 400], ...(questions ? [['Resolved', share(r.quality), r.quality < 0.6], ['AI reply', time(r.aiMs), r.aiMs > 8000]] : []), ['A week', rupees(r.cost), false]]
    .map(([name, value, bad]) => `<div>${name}<b class="${bad ? 'bad' : ''}">${value}</b></div>`).join('');
}
function check() {
  clearTimeout(checker);
  if (!s.level) return;
  checker = setTimeout(() => {
    if (!s) return;
    const l = s.level;
    // Goals always use the level's own traffic, whatever the sliders say.
    s.checked = examine(l, s.net);
    const goals = goalList(l, s.checked);
    s.session?.progress?.({ met: goals.filter((g) => g[2]).length, total: goals.length, price: Math.round(s.checked.last.cost), devices: s.net.nodes.length - 1 });
    const won = goals.every((g) => g[2]) && !s.net.nodes.some((n) => n.off);
    if (won && !s.won && !s.cheered) { s.cheered = true; s.tab = 'level'; s.fresh = true; if (phone.matches && s.sheet !== 'half') sheet('half'); $('.scroll2').scrollTop = 0; }
    s.won = won; s.toughNow = false;
    // Two extra badges: as cheap as our solution, and no single point of failure.
    // Spares cost money, so Tough may go over budget once the level itself is solved.
    if (won || (store.done[l.id] && !s.session && !s.shownSolution)) {
      s.par ??= settle(l.solution, l.traffic, l.flags, l.minutes, l.wave).last.cost;
      const tough = toughness(l, s.net, s.checked);
      s.earned = { lean: won && s.checked.last.cost <= s.par * 1.005, tough: tough.earned, weak: tough.weak };
      s.toughNow = !won && tough.earned;
      if (!s.shownSolution && !s.session && (won || tough.earned)) {
        const had = store.badges[l.id] ?? {};
        store.done[l.id] = true;
        store.badges[l.id] = { lean: had.lean || s.earned.lean, tough: had.tough || s.earned.tough, solo: had.solo || (won && !s.helped) };
        store.solved[l.id] = { net: structuredClone(s.net), helped: s.helped };
        save();
      }
    }
    if (s.tab === 'level') drawTab(); else drawTabs();
  }, 160);
}
function pulse() {
  clearTimeout(timer);
  if (!s) return;
  if (s.playing) {
    s.minute += 1;
    const m = s.level?.wave?.(s.minute % 24) ?? {};
    const now = Object.fromEntries(Object.entries(s.traffic).map(([k, v]) => [k, v * (m[k] ?? 1)]));
    s.live = step(s.net, now, s.live.state, s.flags);
    board.update(s.live, s.issues);
    meters();
    if (s.tab === 'inspect') liveStats();
    // Show a sample of real requests, each following its own path.
    const kinds = Object.entries(now).filter(([, v]) => v > 0), total = kinds.reduce((t, [, v]) => t + Math.sqrt(v), 0);
    const count = Math.min(9, 2 + Math.sqrt(total) * 0.8);
    for (let i = 0; i < count; i++) {
      let dice = Math.random() * total, kind = kinds[0]?.[0];
      for (const [k, v] of kinds) { kind = k; dice -= Math.sqrt(v); if (dice <= 0) break; }
      if (kind) { const run = trace(s.net, kind, s.live.state, s.flags); setTimeout(() => s?.playing && board.send(run.events, kind === 'ask' || kind === 'act', kind === 'bot'), Math.random() * 600); }
    }
  }
  timer = setTimeout(pulse, 620);
}

// ---------- Tabs ----------
function drawTabs() {
  $('.tabs').hidden = !!s.custom;
  const names = Object.keys(TABS).filter((t) => t !== 'level' || s.level);
  const html = names.map((t) => `<button role="tab" aria-selected="${s.tab === t}" data-tab="${t}" class="${t === 'level' && s.won ? 'won' : ''}">${line(UI[t])}<span>${TABS[t]}</span></button>`).join('');
  if ($('.tabs', root).innerHTML !== html) $('.tabs', root).innerHTML = html;
}
function drawTab() {
  drawTabs();
  $('#tab').innerHTML = { level: levelTab, devices: devicesTab, inspect: inspectTab, traffic: trafficTab, trace: traceTab }[s.tab]();
  if (s.tab === 'inspect') liveStats();
}
// ---------- Hints ----------
/** Show the next depth of help for the board as it is now. */
function giveHint() {
  if (!s.level || s.session?.battle || s.custom) return;
  if (!s.checked) s.checked = examine(s.level, s.net);
  if (!s.hint) { const found = diagnose(s.level, s.net, s.checked); s.hint = found ? { ...found, depth: 1 } : { depth: 0 }; }
  else if (s.hint.depth && s.hint.depth < 3) { s.hint.depth += 1; if (s.hint.depth === 3) { s.hint.step = nextStep(s.level, s.net, s.hint); s.helped = true; } }
  board.point(s.hint.step?.focus ?? s.hint.focus ?? null);
  s.tab = 'level'; s.trace = null; board.follow(null);
  if (phone.matches && s.sheet === 'closed') sheet('half');
  drawTab(); quick();
  $('.hint')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function hintCard() {
  const h = s.hint;
  if (!h) return '';
  if (!h.depth) return `<div class="hint" role="status"><p><b>All goals are met.</b> ${s.earned?.weak.length ? `For Tough, start with the ${DEVICES[s.earned.weak[0].type].name.toLowerCase()}: if it dies, everything stops.` : s.earned && !s.earned.lean ? `For Lean, get down to ${rupees(s.par)} a week.` : 'Nothing left to fix here.'}</p></div>`;
  const fresh = h.step?.patch.put?.find((n) => !node(n.id) && conceptOf(n.type));
  const step = h.step ? `<p><b>Do this:</b> ${h.step.text}</p>${fresh ? `<button class="link learn" data-concept="${fresh.type}">What is ${/^[AEIOU]/.test(DEVICES[fresh.type].name) ? 'an' : 'a'} ${/^(CDN|LLM)/.test(DEVICES[fresh.type].name) ? DEVICES[fresh.type].name : DEVICES[fresh.type].name.toLowerCase()}?</button>` : ''}` : h.depth === 3 ? '<p>Your board already has everything ours does. Compare the numbers on the goals that are left.</p>' : '';
  return `<div class="hint" role="status"><div class="steps" aria-label="Hint ${h.depth} of 3">${[1, 2, 3].map((n) => `<i class="${n <= h.depth ? 'on' : ''}"></i>`).join('')}</div><p>${h.look}</p>${h.depth > 1 ? `<p>${h.think}</p>` : ''}${step}
    <div class="actions">${h.depth < 3 ? `<button class="link" data-do="hint">${h.depth === 1 ? 'Give me an idea' : 'Tell me the next step'}</button>` : h.step ? '<button class="link" data-do="dostep">Do it for me</button>' : ''}<button class="link quiet2" data-do="nohint">Hide</button></div></div>`;
}
/** New ideas in this level. Closed at first, because the names give part of the answer away. */
function ideaRow(l) {
  const ideas = ideasFor(l.id);
  if (!ideas.length || s.view) return '';
  const left = ideas.filter((id) => !isRead(id)).length;
  if (!s.ideas) return `<button class="link learn" data-do="ideas">${left ? `New to this? Learn ${ideas.length === 1 ? 'the idea' : `the ${ideas.length} ideas`} behind it first` : 'Read the ideas behind it again'}</button>`;
  return `<div class="chips ideas" aria-label="Ideas in this level">${ideas.map((id) => `<button data-concept="${id}" class="${isRead(id) ? 'read' : ''}">${conceptOf(id).name}</button>`).join('')}</div>`;
}
/** Open a tutorial over the board. The board waits underneath. */
const teach = (id, list) => explain(id, { list: list ?? [id], closed: () => { if (s && !s.custom) drawTab(); } });
function levelTab() {
  if (s.custom) return s.custom.html();
  const l = s.level, i = LEVELS.indexOf(l);
  const list = `<ul class="goals">${(s.checked ? goalList(l, s.checked) : []).map(([text, now, met]) => `<li class="${met ? 'met' : ''}"><span>${text}</span><b>${now}</b></li>`).join('')}</ul>`;
  if (s.session?.battle) {
    return `<h2>${l.name}</h2><p>${l.text}</p>${list}<p class="soft">${s.won ? 'Everything works. Use the time left to survive two attacks: add spares, and keep it cheap.' : 'Next, your rival attacks this system twice. Leave room for things to break.'}</p><div class="helpers"><button class="main" data-do="finish">Finish early</button><button class="link" data-do="reset">Start over</button></div>`;
  }
  const chapter = CHAPTERS.find((c) => c.levels.includes(l.id)), best = levelState(l.id), pop = s.fresh ? 'pop' : '';
  s.fresh = false;
  const badge = (name, line2, now, ever) => `<li class="${now ? 'on' : ever ? 'had' : ''}"><i></i><b>${name}</b><span>${line2}</span></li>`;
  const next = LEVELS[i + 1] && !s.session ? '<button class="main" data-do="nextlevel">Next level</button>' : '';
  const badges = () => `<ul class="badges">${badge('Working', 'All goals met', s.won, true)}${badge('Lean', `${rupees(s.par)} a week or less`, s.earned.lean, best.lean)}${badge('Tough', 'No single point of failure', s.earned.tough, best.tough)}</ul>`;
  // For each tick still missing: what stands in the way, and a look at a design that has it.
  const missing = () => {
    if (s.session) return '';
    const weak = [...new Set(s.earned.weak.map((n) => DEVICES[n.type].name.toLowerCase()))], limit = toughLimit(l);
    const row = (name, why, view) => `<div class="missing"><p><b>${name}:</b> ${why[0].toLowerCase()}${why.slice(1)}</p><button class="link" data-do="${view}">Show the ${name} design</button></div>`;
    return `${s.earned.lean || best.lean ? '' : row('Lean', `Yours costs ${rupees(s.checked.last.cost)} a week. It can be done for ${rupees(s.par)}.`, 'showlean')}${s.earned.tough || best.tough ? '' : row('Tough', `If the ${weak.slice(0, 2).join(' or the ')} dies, everything stops.${limit < Infinity && !l.goals.chaos ? ` Spares cost money, so this tick allows up to ${rupees(limit)} a week.` : ''}`, 'showtough')}`;
  };
  let solved = '';
  if (s.view) {
    const d = s.view.diff, title = { solution: 'One way to solve it', lean: 'The Lean design', tough: 'The Tough design' }[s.view.kind];
    const line2 = s.view.kind === 'tough' ? `Any one device can die and the system keeps running. It costs ${rupees(s.view.cost)} a week.` : s.view.kind === 'lean' ? `The same goals for ${rupees(s.view.cost)} a week.` : l.why;
    solved = `<div class="tip"><h3>${title}</h3><p>${line2}</p>${d.lines.length && s.view.kind !== 'solution' ? `<p><b>Different from yours</b></p><ul class="diff">${d.lines.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}<div class="actions"><button class="main" data-do="mine">Back to my design</button>${next.replace('class="main"', 'class="link"')}<button class="link" data-do="leave">Level map</button></div></div>`;
  } else if (s.won && s.earned) {
    solved = `<div class="tip ${pop}"><h3>Solved</h3>${badges()}${s.helped || s.session ? '' : '<p class="solo">Solved on your own, without being told a step.</p>'}<p>${l.why}</p>${missing()}<div class="actions">${next}${s.session ? '' : '<button class="link" data-do="challenge">Challenge a friend</button>'}<button class="link" data-do="leave">${s.session ? 'Back to the room' : 'Level map'}</button></div></div>`;
  } else if (s.toughNow) {
    solved = `<div class="tip"><h3>Tough earned</h3>${badges()}<p>Nothing here can stop everything by dying. It is over the level's budget, which is what spares cost.</p><div class="actions">${next}<button class="link" data-do="leave">Level map</button></div></div>`;
  }
  // Somebody sent a link: show their result as the one to beat.
  const cost = s.checked?.last.cost ?? 0, size = s.net.nodes.length - 1, rival = s.rival;
  const beat = rival && s.won && !s.shownSolution ? (cost < rival.cost - 50 ? `You beat ${rival.name} by ${rupees(rival.cost - cost)} a week.` : cost <= rival.cost + 50 ? (size < rival.devices ? `Same cost as ${rival.name}, with fewer devices. You win.` : `Level with ${rival.name}. Find a cheaper way to win.`) : `It works, but ${rival.name} did it for ${rupees(cost - rival.cost)} less.`) : null;
  const dare = rival ? `<p class="dare">${beat ?? `${rival.name} solved this for <b>${rupees(rival.cost)}</b> a week with <b>${rival.devices}</b> devices. Beat that.`}</p>` : '';
  return `${solved}${dare}<p class="soft">${chapter.name}, level ${i + 1} of ${LEVELS.length}</p><h2>${l.name}</h2><p>${l.text}</p>
    ${ideaRow(l)}${list}
    ${hintCard()}
    <div class="helpers">${s.won || s.hint || s.view ? '' : '<button class="link" data-do="hint">Hint</button>'}<button class="link" data-do="reset">Start over</button>${s.won || s.view ? '' : '<button class="link" data-do="solution">Show a solution</button>'}${store.solved[l.id] && !s.won && !s.view && !s.toughNow && !s.session ? '<button class="link" data-do="last">Open my solved design</button>' : ''}</div>`;
}
function devicesTab() {
  const allowed = s.level ? s.level.devices : Object.keys(DEVICES).filter((t) => t !== 'client');
  const from = typeof s.selected === 'string' && node(s.selected);
  const fits = (t) => from && canLink(from.type, t);
  const price = (t) => { const c = DEVICES[t].cost, first = Array.isArray(c) ? c[0] : c; return t === 'llm' ? 'per token' : first ? `₹${Math.round(first / 1000)}k` : 'free'; };
  const look = !!s.explaining;
  return `<div class="field switch"><p class="soft">${look ? 'Tap a device to read what it does.' : 'Not sure what these are?'}</p><button class="link" data-do="explaining" aria-pressed="${look}">${look ? 'Back to adding' : 'Explain them'}</button></div>${look ? '' : `<p class="soft">${from ? `Connects to <b>${DEVICES[from.type].name.toLowerCase()}</b>: the highlighted devices get a cable as you add them.` : phone.matches ? 'Tap to add. Select a device on the board first, and new ones connect to it.' : 'Click to add, or drag onto the board. Select a device first, and new ones connect to it.'}</p>`}
    ${GROUPS.map((g) => { const list = allowed.filter((t) => DEVICES[t].group === g); return list.length ? `<h3>${g}</h3><div class="palette">${list.map((t) => `<button ${look ? `data-concept="${t}"` : `data-add="${t}"`} title="${escape(DEVICES[t].info)}" class="g-${DEVICES[t].group.toLowerCase()} ${from && !look ? (fits(t) ? 'fits' : 'dim') : ''}">${icon(t)}<span>${DEVICES[t].name}</span><small>${look ? (isRead(t) ? 'Read' : 'Explain') : price(t)}</small></button>`).join('')}</div>` : ''; }).join('')}
    <h3>On the board</h3><div class="placed">${s.net.nodes.map((n) => `<button data-pick="${n.id}">${icon(n.type)}<span>${DEVICES[n.type].name}${/\d/.test(n.id) && s.net.nodes.filter((x) => x.type === n.type).length > 1 ? ` (${n.id})` : ''}</span></button>`).join('')}</div>`;
}
function inspectTab() {
  if (Array.isArray(s.selected)) {
    const [a, b] = s.selected.map((id) => DEVICES[node(id)?.type]?.name);
    return `<h2>Cable</h2><p>${a} to ${b}.</p><p class="soft" id="stat"></p><button class="link bad" data-do="remove">Remove cable</button>`;
  }
  const n = node(s.selected);
  if (!n) {
    const list = s.issues;
    return `<h2>Nothing selected</h2><p class="soft">Tap a device to set it up. Press Connect, then tap the devices it should talk to. Pinch or scroll to zoom.</p>
      ${list.length ? `<h3>Needs attention</h3><ul class="issues">${list.map((i) => `<li>${i.id ? `<button class="link" data-pick="${i.id}">${DEVICES[node(i.id).type].name}</button> ` : ''}${i.text}</li>`).join('')}</ul>` : ''}`;
  }
  const d = DEVICES[n.type], issue = s.issues.filter((i) => i.id === n.id);
  const fields = (d.config ?? []).map((c) => (c.count
    ? `<div class="field"><div class="head"><b>${c.name}</b><div class="count"><button data-cfg="${c.id}" data-v="${n.cfg[c.id] - 1}" ${n.cfg[c.id] <= c.count[0] ? 'disabled' : ''} aria-label="Fewer">−</button><output>${n.cfg[c.id]}</output><button data-cfg="${c.id}" data-v="${n.cfg[c.id] + 1}" ${n.cfg[c.id] >= c.count[1] ? 'disabled' : ''} aria-label="More">+</button></div></div><p class="soft">${c.note}</p></div>`
    : `<div class="field"><b>${c.name}</b><div class="seg" style="--n:${c.options.length};--i:${n.cfg[c.id]}">${c.options.map((o, i) => `<button data-cfg="${c.id}" data-v="${i}" aria-pressed="${n.cfg[c.id] === i}" aria-checked="${n.cfg[c.id] === i}" role="radio">${o}</button>`).join('')}</div><p class="soft">${c.note}</p></div>`)).join('');
  const partners = s.net.nodes.filter((m) => m.id !== n.id && canLink(n.type, m.type));
  return `<div class="title g-${n.type === 'client' ? 'compute' : d.group.toLowerCase()}">${icon(n.type)}<h2>${d.name}</h2></div><p>${d.info}</p>${conceptOf(n.type) ? `<button class="link learn" data-concept="${n.type}">How it works</button>` : ''}${issue.map((i) => `<p class="warnbox">${i.text}</p>`).join('')}
    ${n.type === 'client' ? '' : `<dl class="rows" id="stat"></dl>`}${fields}
    ${partners.length ? `<div class="field"><b>Cables</b><div class="chips">${partners.map((m) => `<button data-wire="${m.id}" aria-pressed="${connected(n.id, m.id)}">${DEVICES[m.type].name}${partners.filter((x) => x.type === m.type).length > 1 ? ` ${m.id.replace(/\D+/, '') || 1}` : ''}</button>`).join('')}</div><p class="soft">Tap to connect or disconnect.</p></div>` : ''}
    `;
}
function liveStats() {
  const el = $('#stat');
  if (!el) return;
  if (Array.isArray(s.selected)) { el.textContent = `Carrying ${Math.round(s.live.wires[[...s.selected].sort().join('|')] ?? 0).toLocaleString('en-IN')} requests a second.`; return; }
  const n = node(s.selected), cap = capacityOf(n), u = s.live.util[n.id] ?? 0, row = (a, b, bad) => `<dt>${a}</dt><dd class="${bad ? 'bad' : ''}">${b}</dd>`;
  el.innerHTML = row('Load', n.off ? 'Switched off' : `${Math.round((s.live.loads[n.id] ?? 0) * 10) / 10} of ${Math.round(cap).toLocaleString('en-IN')} a second`, u > 1)
    + (n.type === 'queue' ? row('Waiting', `${Math.round(s.live.state.backlog[n.id] ?? 0).toLocaleString('en-IN')} of 60,000`) : row('Busy', `${Math.round(u * 100)}%`, u > 1))
    + row('Cost', costOf(n) ? `${rupees(costOf(n))} a week` : n.type === 'llm' ? `Tokens only, ${rupees(s.live.tokenCost)} in total` : 'Free');
}
function trafficTab() {
  return `<p class="soft">Requests a second.${s.level ? ' Goals are always checked with the level\'s own traffic.' : ''}</p>
    ${Object.entries(KINDS).map(([k, { plural }]) => `<div class="slider"><label for="t-${k}">${plural}</label><output>${Math.round(s.traffic[k] ?? 0).toLocaleString('en-IN')}</output><input type="range" id="t-${k}" data-kind="${k}" min="0" max="100" value="${Math.round(Math.sqrt((s.traffic[k] ?? 0) / LIMITS[k]) * 100)}"></div>`).join('')}
    <h3>Things going wrong</h3><div class="flags">${Object.entries(FLAGS).map(([f, [name, line]]) => `<button data-flag="${f}" aria-pressed="${!!s.flags[f]}"><b>${name}</b><span>${line}</span></button>`).join('')}<button data-do="chaos"><b>Find weak points</b><span>Switch off each device in turn.</span></button></div>
    <p id="chaos" role="status"></p>
    ${s.level ? '' : `<h3>Start from an example</h3><div class="chips">${TEMPLATES.map((t) => `<button data-template="${t.id}">${t.name}</button>`).join('')}</div>
    <h3>Share this design</h3><p class="soft">Copy it as text, or paste one below and load it.</p><textarea id="code" rows="3" aria-label="Design as text" spellcheck="false"></textarea><div class="helpers"><button class="link" data-do="copycode">Copy design</button><button class="link" data-do="loadcode">Load pasted design</button></div>`}`;
}
function traceTab() {
  const kinds = Object.keys(KINDS), t = s.trace;
  const list = t?.run.events.slice(0, t.at + 1) ?? [];
  const label = (id) => (id ? DEVICES[node(id).type].name : '');
  const over = t && t.at >= t.run.events.length - 1;
  return `<p class="soft">Send one request and follow it hop by hop.</p><div class="chips">${kinds.map((k) => `<button data-send="${k}" aria-pressed="${t?.kind === k}">${KINDS[k].name}</button>`).join('')}</div>
    ${t ? `${t.run.note ? `<p class="warnbox">${t.run.note}</p>` : ''}<ol class="hops">${list.map((e) => `<li class="${e.fail ? 'bad' : ''}"><span>${label(e.from)} → <b>${label(e.to)}</b></span><i>${time(e.ms)}</i>${e.note ? `<small>${e.note}</small>` : ''}</li>`).join('')}</ol>
      ${over ? `<p class="${t.run.ok ? 'good' : 'bad'}"><b>${t.run.ok ? `Done in ${time(t.run.ms)}.` : 'The request failed.'}</b>${t.run.ok && (t.kind === 'ask' || t.kind === 'act') ? ` Chance that it was resolved: ${share(t.run.quality)}.` : ''}</p>` : ''}
      <div class="helpers">${over ? '' : `<button class="link" data-do="hop">Next hop</button><button class="link" data-do="auto">${t.auto ? 'Stop' : 'Play'}</button>`}<button class="link" data-do="again">Send another</button></div>` : ''}`;
}
function send(kind) {
  s.playing = false; playButton(); board.clear();
  s.trace = { kind, run: trace(s.net, kind, s.live.state, s.flags), at: 0, auto: true };
  board.follow(s.trace.run.events[0] ?? null);
  if (phone.matches && s.sheet === 'full') sheet('half');
  drawTab(); quick(); autoHop();
}
function hop() {
  const t = s?.trace;
  if (!t || t.at >= t.run.events.length - 1) return;
  t.at += 1;
  board.follow(t.run.events[t.at]);
  drawTab();
  $('.hops li:last-child')?.scrollIntoView({ block: 'nearest' });
}
let hopTimer;
function autoHop() {
  clearTimeout(hopTimer);
  hopTimer = setTimeout(() => { if (s?.trace?.auto && s.tab === 'trace') { hop(); autoHop(); } }, 950);
}
function playButton() { const b = $('#b-play'), name = s.playing ? 'Pause' : 'Run'; b.innerHTML = line(UI[s.playing ? 'pause' : 'play']); b.setAttribute('aria-label', name); b.title = name; b.classList.toggle('paused', !s.playing); if (s.playing) board.follow(null); }

// ---------- Input ----------
const load = (net, tidy = true) => { remember(); s.net = structuredClone(net); if (tidy) arrange(s.net, board.size()); s.selected = null; board.select(null); s.live = null; changed(); board.fit(); quick(); };
/** Put one of our designs on the board. The player's own is set aside until they come back to it. */
function show(kind, net) {
  const mine = s.view?.mine ?? { net: structuredClone(s.net), helped: s.helped };
  if (!s.session) { mine.helped = true; if (store.boards[s.id]) { store.boards[s.id].helped = true; save(); } }
  s.view = { kind, mine, diff: compare(mine.net, net), cost: examine(s.level, net).last.cost };
  s.shownSolution = true; s.cheered = true; s.tab = 'level';
  load(net);
  s.past = []; $('#b-undo').disabled = true;
  if (kind !== 'solution') board.point(s.view.diff.ids);
  if (phone.matches && s.sheet !== 'half') sheet('half');
  $('.scroll2').scrollTop = 0;
}
const ACTIONS = {
  finish: () => s.session.finish(),
  ideas: () => { s.ideas = true; const list = ideasFor(s.id); teach(list.find((id) => !isRead(id)) ?? list[0], list); drawTab(); },
  explaining: () => { s.explaining = !s.explaining; drawTab(); },
  hint: giveHint,
  nohint: () => { s.hint = null; board.point(null); drawTab(); },
  dostep: () => { const step = s.hint.step; edit(() => { s.net = applyStep(s.net, step); }); board.fit(); },
  challenge: () => s.onChallenge?.({ id: s.id, cost: s.checked.last.cost, devices: s.net.nodes.length - 1 }),
  link: () => linkMode(true), linkdone: () => linkMode(false),
  remove, hop, leave: () => leave(),
  power: () => edit(() => { const n = node(s.selected); n.off = !n.off; }),
  copy: () => {
    const from = node(s.selected);
    edit(() => {
      const n = { ...structuredClone(from), id: freeId(from.type), x: from.x + 12, y: from.y + 96, off: false };
      s.net.nodes.push(n);
      s.net.wires.push(...s.net.wires.filter((w) => w.includes(from.id)).map((w) => w.map((id) => (id === from.id ? n.id : id))));
    });
    toast('Duplicated, with the same cables.');
  },
  reset: () => { const ours = !!s.view; s.view = null; s.shownSolution = false; s.helped = false; s.cheered = false; s.won = false; s.earned = null; load(s.level.start); if (ours) { s.past = []; $('#b-undo').disabled = true; } }, // undo must not lead back to our design
  solution: () => show('solution', s.level.solution),
  showlean: () => show('lean', s.level.solution),
  showtough: () => show('tough', s.level.tough ?? s.level.solution),
  mine: () => { const { net, helped } = s.view.mine; s.view = null; s.shownSolution = false; s.helped = helped; s.cheered = true; load(net, false); s.past = []; $('#b-undo').disabled = true; $('.scroll2').scrollTop = 0; },
  last: () => { const { net, helped } = store.solved[s.id]; s.helped = helped; load(net, false); },
  nextlevel: () => openBuild(LEVELS[LEVELS.indexOf(s.level) + 1].id, leave),
  auto: () => { s.trace.auto = !s.trace.auto; drawTab(); autoHop(); },
  again: () => send(s.trace.kind),
  chaos: () => {
    const weak = weakPoints(s.net, s.traffic, s.flags);
    $('#chaos').innerHTML = s.live.ok < 0.9 ? 'Fix the failures you already have first.' : weak.length ? `You cannot afford to lose: <b class="bad">${[...new Set(weak.map((n) => DEVICES[n.type].name.toLowerCase()))].join(', ')}</b>.` : '<b class="good">You can lose any one device and keep running.</b>';
  },
  copycode: async () => {
    const text = JSON.stringify({ net: s.net, traffic: s.traffic, flags: s.flags });
    $('#code').value = text;
    try { await navigator.clipboard.writeText(text); toast('Design copied.'); } catch { $('#code').select(); toast('Select the text and copy it.'); }
  },
  loadcode: () => {
    const data = readDesign($('#code').value);
    if (!data) return toast('That is not a design from this game.');
    s.traffic = data.traffic; s.flags = data.flags;
    load(data.net, false);
    toast('Design loaded.');
  },
};
/** Pasted text is untrusted: rebuild it from known devices, options and numbers. */
export function readDesign(text) {
  try {
    const raw = JSON.parse(text), ids = new Set(), num = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
    const nodes = raw.net.nodes.slice(0, 60).filter((n) => Object.hasOwn(DEVICES, n.type) && /^[a-z]+\d*$/.test(n.id) && !ids.has(n.id) && ids.add(n.id)).map((n) => {
      const clean = newDevice(n.type, n.id, num(n.x, -5000, 5000), num(n.y, -5000, 5000));
      for (const c of DEVICES[n.type].config ?? []) clean.cfg[c.id] = Math.round(num(n.cfg?.[c.id], c.count ? c.count[0] : 0, c.count ? c.count[1] : c.options.length - 1));
      clean.off = n.type !== 'client' && !!n.off;
      return clean;
    });
    if (nodes.filter((n) => n.type === 'client').length !== 1) return null;
    const wires = raw.net.wires.filter((w) => Array.isArray(w) && w.length === 2 && w[0] !== w[1] && ids.has(w[0]) && ids.has(w[1])).slice(0, 400).map(([a, b]) => [a, b]);
    return { net: { nodes, wires }, traffic: Object.fromEntries(Object.keys(KINDS).map((k) => [k, num(raw.traffic?.[k], 0, LIMITS[k])])), flags: Object.fromEntries(Object.keys(FLAGS).map((f) => [f, !!raw.flags?.[f]])) };
  } catch { return null; }
}

root.addEventListener('click', ({ target }) => {
  if (!s) return;
  const b = target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.custom) { s.custom?.act(d.custom); return; }
  if (d.concept) return teach(d.concept, s.level && ideasFor(s.id).includes(d.concept) && s.tab === 'level' ? ideasFor(s.id) : undefined);
  if (d.tab) {
    // Tapping the open tab again puts the sheet away.
    if (phone.matches) sheet(s.sheet === 'closed' ? 'half' : s.tab === d.tab ? 'closed' : s.sheet);
    s.tab = d.tab; if (d.tab !== 'trace') { s.trace = null; board.follow(null); } drawTab(); quick(); $('.scroll2').scrollTop = 0;
  }
  if (d.do) ACTIONS[d.do]();
  if (d.add && !dragged) add(d.add);
  if (d.pick) select(d.pick);
  if (d.cfg) edit(() => { node(s.selected).cfg[d.cfg] = Number(d.v); });
  if (d.wire) { if (connected(s.selected, d.wire)) edit(() => { s.net.wires = s.net.wires.filter((w) => !(w.includes(s.selected) && w.includes(d.wire))); }); else connect(s.selected, d.wire); }
  if (d.send) send(d.send);
  if (d.flag) { s.flags = { ...s.flags, [d.flag]: !s.flags[d.flag] }; s.session?.setting?.({ traffic: s.traffic, flags: s.flags }); changed(); }
  if (d.template) { const t = TEMPLATES.find((x) => x.id === d.template); s.traffic = { ...t.traffic }; s.flags = {}; load(t.net); toast(`Loaded: ${t.name}. Undo brings your board back.`); }
});
root.addEventListener('input', ({ target }) => {
  const k = target.dataset.kind;
  if (!k) return;
  s.traffic = { ...s.traffic, [k]: Math.round((target.value / 100) ** 2 * LIMITS[k]) };
  target.previousElementSibling.textContent = s.traffic[k].toLocaleString('en-IN');
  if (s.session) s.session.setting?.({ traffic: s.traffic, flags: s.flags });
  else keep();
});
// Drag a device out of the palette. A plain tap still adds it to the middle.
let dragged = false;
root.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-add]');
  dragged = false;
  if (!b || !s) return;
  const type = b.dataset.add, x0 = e.clientX, y0 = e.clientY, touch = e.pointerType === 'touch';
  let over = false;
  const move = (m) => {
    // On a phone the list must still scroll, so only an upward pull starts a drag.
    if (!dragged && (touch ? y0 - m.clientY > 14 : Math.hypot(m.clientX - x0, m.clientY - y0) > 6)) dragged = true;
    if (dragged) over = board.ghost(type, m.clientX, m.clientY);
  };
  const up = (m) => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    board.ghost(null);
    if (dragged && over && m.type === 'pointerup') { const box = $('#board').getBoundingClientRect(); add(type, ...board.toWorld(m.clientX - box.left, m.clientY - box.top)); }
    setTimeout(() => { dragged = false; }, 0);
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
});
addEventListener('keydown', (e) => {
  if (!s || s.custom || /INPUT|TEXTAREA/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) travel(s.future, s.past); else travel(s.past, s.future); }
  if (e.key === 'Escape') select(null);
});
$('#b-undo').onclick = () => travel(s.past, s.future);
$('#b-redo').onclick = () => travel(s.future, s.past);
$('#b-tidy').onclick = () => { edit(() => arrange(s.net, board.size())); board.fit(); };
$('#b-fit').onclick = () => board.fit();
$('#b-hint').onclick = () => { if (s.hint?.depth !== 3) giveHint(); else ACTIONS.nohint(); };
$('#b-play').onclick = () => { s.playing = !s.playing; s.trace = null; playButton(); quick(); if (s.tab === 'trace') drawTab(); };

let leave = () => {};
/** Open a level by id, or the sandbox with id "sandbox". */
/**
 * Extras: `net` a board to start from, `session` hooks for playing with others,
 * `custom` a read-only board with its own panel, `rival` a result to beat.
 */
export function openBuild(id, onLeave, { net, traffic, flags, session = null, custom = null, rival = null, onChallenge } = {}) {
  closeBuild();
  board?.point(null);
  leave = onLeave;
  const level = LEVELS.find((l) => l.id === id), kept = session || custom ? null : store.boards[id], base = level ?? { start: TEMPLATES[1].net, traffic: TEMPLATES[1].traffic, flags: {} };
  // A saved board that was never changed is laid out afresh, so it gets the current layout.
  const bare = (x) => JSON.stringify([x.nodes.map((n) => [n.id, n.cfg, n.off]), x.wires]);
  // A level you come back to starts from its problem, not from a finished answer.
  // Your working design is kept, one tap away.
  let saved = kept && !(level && (kept.shown || bare(kept.net) === bare(level.start))) ? kept : null;
  if (saved && level) {
    const same = store.solved[id] && bare(saved.net) === bare(store.solved[id].net);
    if (same || goalList(level, examine(level, saved.net)).every((g) => g[2])) { store.solved[id] = { net: saved.net, helped: !!saved.helped }; saved = null; }
  }
  root.hidden = false;
  document.body.classList.add('building');
  board ??= createBoard($('#board'), {
    select, selectWire: (w) => select(w), connect, beforeMove: remember, moved: changed, hover: (x, y) => s?.session?.point?.({ x, y }),
  });
  s = {
    id, level, net: structuredClone(net ?? saved?.net ?? base.start), traffic: { ...(level ? level.traffic : traffic ?? saved?.traffic ?? base.traffic) }, flags: { ...(level ? level.flags : flags ?? saved?.flags) },
    session, custom, rival, onChallenge, remote: true, mirror: null,
    past: [], future: [], selected: null, linking: null, tab: level ? 'level' : 'devices', playing: true, minute: 0, live: null, issues: [], trace: null, checked: null, won: false, view: null, toughNow: false, shownSolution: false, helped: !!saved?.helped, hint: null, sheet: 'half', par: null, earned: null, fresh: false,
  };
  board.select(null); board.link(null); board.clear(); board.show(s.net); board.freeze(!!custom); board.guests([]);
  root.classList.toggle('viewing', !!custom);
  $('#vs').hidden = !session && !custom;
  $('#b-hint').hidden = !level || !!custom || !!session?.battle;
  changed(); playButton();
  sheet('half', false);
  // A shared board keeps its host's layout. Any other new one is fitted to this screen.
  if (!saved && !net) arrange(s.net, board.size());
  s.mirror = structuredClone(s.net); s.remote = false;
  board.start(); board.fit(true); pulse();
  $('.scroll2').scrollTop = 0;
}
export function closeBuild() {
  if (!s) return;
  s = null;
  clearTimeout(timer); clearTimeout(checker);
  board.stop();
  root.hidden = true;
  document.body.classList.remove('building');
}

// ---------- Hooks for playing with others (used by friends.js) ----------
export const currentBoard = () => s && { net: structuredClone(s.net), traffic: { ...s.traffic }, flags: { ...s.flags } };
/** Apply somebody else's patch. Their work also enters our undo history, so undo only takes back our own. */
export function applyPatch(patch, message) {
  if (!s) return;
  let clean;
  try { clean = readDesign(JSON.stringify({ net: merge(s.net, patch) })); } catch { return; }
  // Keep only what survived the checks, so nothing unchecked reaches the undo history.
  patch = clean && diff(s.net, clean.net);
  if (!patch) return;
  const rebase = (list) => list.map((old) => JSON.stringify(merge(JSON.parse(old), patch)));
  s.net = clean.net; s.past = rebase(s.past); s.future = rebase(s.future);
  if (typeof s.selected === 'string' && !node(s.selected)) select(null);
  s.remote = true; changed(); s.remote = false;
  if (message) toast(message);
}
export function applySettings({ traffic, flags }) {
  const clean = readDesign(JSON.stringify({ net: s.net, traffic, flags }));
  if (!s || s.level || !clean) return;
  s.traffic = clean.traffic; s.flags = clean.flags;
  s.remote = true; changed(); s.remote = false;
}
export const showGuests = (list) => board?.guests(list);
export const markDevices = (ids) => board?.mark(ids);
export const redrawPanel = () => s && drawTab();
/** The strip above the board: who is here, or the battle clock. */
export const setStrip = (html) => { const el = $('#vs'); if (el.innerHTML !== html) el.innerHTML = html; };
