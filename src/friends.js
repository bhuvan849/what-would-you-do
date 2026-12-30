// Playing with others: rooms, building together, battles and challenge links.
// This file runs the screens and the conversation between players. The rules
// are in build/match.js and the connection itself is in build/net.js.

import { CHAPTERS, LEVELS, TEMPLATES } from './build/levels.js';
import { DEVICES } from './build/devices.js';
import { rupees } from './build/goals.js';
import { ATTACKS, PICKS, canHit, cardsFor, challengeHash, cleanAttacks, cleanCode, cleanName, computerBoard, describe, scoreBoard, verdict, worstAttacks } from './build/match.js';
import { canConnect, openRoom } from './build/net.js';
import { applyPatch, applySettings, currentBoard, markDevices, openBuild, readDesign, redrawPanel, setStrip, showGuests } from './build/build.js';

const PUBLIC = 'https://bhuvan849.github.io/what-would-you-do/';
const TONES = ['accent', 'models', 'data', 'ai'], MINUTES = [3, 5, 8], ATTACK_SECONDS = 45;
const escape = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.ceil(s)) % 60).padStart(2, '0')}`;
const link = (hash) => (canConnect() && /^https?:$/.test(location.protocol) ? location.href.split('#')[0] : PUBLIC) + hash;
const levelOf = (id) => LEVELS.find((l) => l.id === id);
const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

let ui = null;     // what ui.js gives us: panel, setBar, go, modes, dialog helpers
let me = cleanName(read('wwyd-name')) || '';
let room = null, players = [], setup = null, error = '', busy = false, prefill = '';
let match = null;  // the battle being played
let guests = new Map(), ticker = null;

// Tell the others at once when this page closes.
addEventListener('pagehide', () => room?.close());
export const connectUi = (tools) => { ui = tools; };
export const inRoom = () => !!room;
const myName = () => me || 'You';
const other = (id) => players.find((p) => p.id === id)?.name ?? 'Your friend';
const seat = () => room?.me ?? 0;

export function leaveRoom() {
  room?.close(); room = null; players = []; match = null; guests.clear(); clearInterval(ticker);
}

// ---------- The Friends screen ----------
export function friends() {
  if (match?.result) return result();
  if (room) return lobby();
  const live = canConnect();
  ui.panel.innerHTML = `${ui.modes('friends')}<div><h2>Design with a friend, or against one</h2><p class="lead">Share one board, or race on the same problem and then attack each other's system.</p></div>
    ${error ? `<p class="warnbox" role="alert">${escape(error)}</p>` : ''}
    <div class="field2"><label for="myname">Your name</label><input id="myname" maxlength="16" autocomplete="nickname" value="${escape(me)}" placeholder="What friends will see"></div>
    ${live ? `<form class="field2" id="joinform"><label for="code">Have a room code?</label><div class="row"><input id="code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${escape(prefill)}" placeholder="Five letters"><button class="main" ${busy ? 'disabled' : ''}>${busy === 'join' ? 'Joining…' : 'Join'}</button></div></form>` : ''}
    <div class="ways">
      <section><h3>Co-architects</h3><p>Up to four people build on one board. You see each other's cursors and changes as they happen.</p>${live ? `<button class="choice" data-host="coop" ${busy ? 'disabled' : ''}>${busy === 'coop' ? 'Opening a room…' : 'Open a shared board'}</button>` : ''}</section>
      <section><h3>Architect battle</h3><p>Two people, one problem, one clock. When time is up, each picks two attacks on the other's system. Highest score wins.</p><div class="row wrap">${live ? `<button class="choice" data-host="battle" ${busy ? 'disabled' : ''}>${busy === 'battle' ? 'Opening a room…' : 'Battle a friend'}</button>` : ''}<button class="choice" data-computer>Battle the computer</button></div></section>
      <section><h3>Challenge link</h3><p>Solve any Build level, press Challenge a friend, and send the link. They play whenever they like and try to do it for less.</p></section>
    </div>
    ${live ? '' : `<p class="warnbox">Rooms need a direct connection between browsers, which is blocked here. Play with friends at <a href="${PUBLIC}" target="_blank" rel="noopener">${PUBLIC.replace('https://', '')}</a>. Battles against the computer work here.</p>`}`;
  prefill = '';
  ui.setBar(live ? 'No account needed' : 'No friend around?', 'Battle the computer', () => computerLobby());
  const name = document.querySelector('#myname');
  name.oninput = () => { me = cleanName(name.value); write('wwyd-name', me); };
  const form = document.querySelector('#joinform');
  if (form) form.onsubmit = (e) => { e.preventDefault(); const code = cleanCode(form.code.value); if (code) connect(code); else fail('Room codes have five letters or numbers, such as KT4PX.'); };
  ui.panel.onclick = ({ target }) => {
    const host = target.closest('[data-host]')?.dataset.host;
    if (host) connect(null, host);
    if (target.closest('[data-computer]')) computerLobby();
  };
}
const fail = (text) => { error = text; busy = false; if (ui.screen() === 'friends') ui.go('friends'); };

/** Open a room, or join one by its code. */
export async function connect(code, kind) {
  if (busy) return;
  busy = code ? 'join' : kind; error = '';
  if (ui.screen() === 'friends') friends();
  setup = { kind: kind ?? 'coop', levelId: 'sale', minutes: 5 };
  try {
    room = await openRoom({ code, name: me, on: {
      players: (list) => { const before = players; players = list; arrivals(before); },
      message: receive,
      closed: (why) => { const building = document.body.classList.contains('building'); room = null; players = []; guests.clear(); showGuests([]); clearInterval(ticker); match = null; error = why; if (building) { setStrip(`<span>${escape(why)} This board is yours to keep using.</span>`); } else ui.go('friends'); },
    } });
    busy = false;
    ui.go('friends');
  } catch (e) { fail(e.message); }
}
function arrivals(before) {
  if (!room) return;
  if (room.host) {
    room.send({ t: 'setup', setup });
    // Somebody joined while a shared board is open: bring them straight in.
    if (setup.kind === 'coop' && players.length > before.length && document.body.classList.contains('building')) room.send({ t: 'open', levelId: setup.levelId, ...currentBoard() });
    if (match && !match.computer && players.length < 2) { match = null; clearInterval(ticker); error = 'Your rival left the battle.'; ui.go('friends'); return; }
  }
  for (const id of guests.keys()) if (!players.some((p) => p.id === id)) guests.delete(id);
  if (document.body.classList.contains('building')) { drawGuests(); if (!match) coopStrip(); } else if (ui.screen() === 'friends') ui.go('friends');
}

// ---------- Lobby ----------
const picker = (chosen, all) => `<select id="picklevel" aria-label="Level">${all ? `<option value="sandbox" ${chosen === 'sandbox' ? 'selected' : ''}>Sandbox, no goals</option>` : ''}${CHAPTERS.map((c) => `<optgroup label="${c.name}">${c.levels.map((id) => `<option value="${id}" ${id === chosen ? 'selected' : ''}>${levelOf(id).name}</option>`).join('')}</optgroup>`).join('')}</select>`;
const seg = (id, options, at) => `<div class="seg" data-pick="${id}" style="--n:${options.length};--i:${at}">${options.map((o, i) => `<button data-n="${i}" aria-pressed="${i === at}" aria-checked="${i === at}" role="radio">${o}</button>`).join('')}</div>`;
const who = () => `<ul class="crew">${players.map((p) => `<li><i style="background:var(--${TONES[p.id % 4]})">${escape([...p.name][0]?.toUpperCase() ?? '?')}</i>${escape(p.name)}${p.id === seat() ? ' (you)' : ''}${p.id === 0 ? '<span class="soft">Host</span>' : ''}</li>`).join('')}</ul>`;

function lobby() {
  const battle = setup.kind === 'battle', enough = players.length >= 2, level = levelOf(setup.levelId);
  ui.panel.innerHTML = `<div><h2>${battle ? 'Architect battle' : 'Co-architects'}</h2><p class="lead">${battle ? 'Same problem, same clock. Then you attack each other.' : 'One board, everyone at once.'}</p></div>
    <div class="ticket"><p>Room code</p><output>${room.code}</output><div class="row"><button class="choice" id="copylink">Copy invite link</button></div></div>
    <div class="stack"><h3>In the room</h3>${who()}${enough ? '' : '<p class="soft">Waiting for a friend. Send them the link, and keep this page open.</p>'}</div>
    ${room.host ? `<div class="stack"><h3>What to build</h3>${picker(setup.levelId, !battle)}${battle ? `<h3>Building time</h3>${seg('minutes', MINUTES.map((m) => `${m} min`), MINUTES.indexOf(setup.minutes))}` : ''}</div>`
      : `<p>${escape(other(0))} is choosing. Right now: <b>${level?.name ?? 'Sandbox'}</b>${battle ? `, ${setup.minutes} minutes` : ''}.</p>`}`;
  const ready = battle ? enough : true;
  ui.setBar('<button class="text" id="exit">Leave room</button>', room.host ? (battle ? 'Start battle' : 'Open the board') : 'Waiting for host', () => (battle ? startBattle() : startCoop()));
  document.querySelector('#next').disabled = !room.host || !ready;
  document.querySelector('#exit').onclick = () => { leaveRoom(); error = ''; ui.go('friends'); };
  document.querySelector('#copylink').onclick = ({ target }) => ui.copy(link(`#join-${room.code}`), target, 'Link copied');
  bindSetup(() => room.send({ t: 'setup', setup }));
}
function bindSetup(changed) {
  const select = document.querySelector('#picklevel');
  if (select) select.onchange = () => { setup.levelId = select.value; changed(); };
  ui.panel.onclick = ({ target }) => {
    const b = target.closest('[data-pick] button');
    if (!b) return;
    const box = b.parentElement, n = Number(b.dataset.n);
    box.style.setProperty('--i', n);
    box.querySelectorAll('button').forEach((x, i) => { x.setAttribute('aria-pressed', i === n); x.setAttribute('aria-checked', i === n); });
    if (box.dataset.pick === 'minutes') setup.minutes = MINUTES[n]; else setup.hard = n === 1;
    changed();
  };
}
function computerLobby() {
  setup = { kind: 'battle', levelId: 'sale', minutes: 5, hard: false, ...setup, computer: true };
  if (setup.levelId === 'sandbox') setup.levelId = 'sale';
  match = null; error = '';
  ui.go('friends', () => {
    ui.panel.innerHTML = `<div><h2>Battle the computer</h2><p class="lead">You build against the clock while it does the same. Then you each choose two attacks on the other's system.</p></div>
      <div class="stack"><h3>Problem</h3>${picker(setup.levelId, false)}</div><div class="stack"><h3>Building time</h3>${seg('minutes', MINUTES.map((m) => `${m} min`), MINUTES.indexOf(setup.minutes))}</div>
      <div class="stack"><h3>Opponent</h3>${seg('hard', ['Junior', 'Senior'], setup.hard ? 1 : 0)}<p class="soft">Junior leaves a hole in its design. Senior does not.</p></div>`;
    ui.setBar('<button class="text" id="exit">Back</button>', 'Start battle', () => { players = [{ id: 0, name: myName() }, { id: 1, name: 'Computer' }]; beginBattle(setup, true); });
    document.querySelector('#exit').onclick = () => ui.go('friends');
    bindSetup(() => {});
  });
}

// ---------- Messages ----------
const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
function receive(from, m) {
  if (!room || typeof m.t !== 'string') return;
  const fromHost = from === 0;
  if (m.t === 'setup' && fromHost && m.setup) {
    const x = m.setup;
    setup = { kind: x.kind === 'battle' ? 'battle' : 'coop', levelId: x.levelId === 'sandbox' || levelOf(x.levelId) ? x.levelId : 'sale', minutes: MINUTES.includes(x.minutes) ? x.minutes : 5 };
    if (ui.screen() === 'friends' && !match) ui.go('friends');
  }
  if (m.t === 'open' && fromHost) { const board = readDesign(JSON.stringify(m)); if (board) openShared(levelOf(m.levelId) ? m.levelId : 'sandbox', board); }
  if (m.t === 'patch' && !match && m.patch) {
    const before = currentBoard()?.net;
    if (!before) return;
    let words = null;
    try { words = describe({ put: [], drop: [], join: [], cut: [], ...m.patch }, before); } catch { return; }
    applyPatch(m.patch, words && `${other(from)} ${words}.`);
    if (room.host) settleBoards();
  }
  if (m.t === 'sync' && fromHost && !match) {
    // The host's board is the reference. It only matters if two edits crossed.
    const board = readDesign(JSON.stringify(m)), mine = currentBoard();
    if (board && mine && Date.now() - lastEdit > 1500) { const p = ui.diff(mine.net, board.net); if (p) applyPatch(p); }
  }
  if (m.t === 'setting') applySettings(m);
  if (m.t === 'point') {
    const g = guests.get(from) ?? { id: from, name: other(from), tone: TONES[from % 4] };
    if (m.x !== undefined) { g.x = num(m.x, -9000, 9000); g.y = num(m.y, -9000, 9000); }
    if ('sel' in m) g.sel = typeof m.sel === 'string' ? m.sel : null;
    guests.set(from, g); drawGuests();
  }
  if (m.t === 'battle' && fromHost && levelOf(m.levelId) && MINUTES.includes(m.minutes)) beginBattle({ levelId: m.levelId, minutes: m.minutes }, false);
  if (match && !match.computer) {
    if (m.t === 'progress') { match.theirs = { met: num(m.met, 0, 9), total: num(m.total, 1, 9), price: num(m.price, 0, 1e8), done: match.theirs.done }; battleStrip(); }
    if (m.t === 'board' && !match.theirNet) { const board = readDesign(JSON.stringify(m)); if (board) { match.theirNet = board.net; match.theirTime = num(m.seconds, 0, 600); match.theirs.done = true; battleStrip(); advance(); } }
    if (m.t === 'attacks' && match.myNet && !match.theirAttacks) { match.theirAttacks = cleanAttacks(m.list, match.level, match.myNet); advance(); }
  }
}

// ---------- Building together ----------
let lastEdit = 0, syncTimer = null;
/** After a quiet moment, the host sends its whole board so nobody drifts apart. */
function settleBoards() { clearTimeout(syncTimer); syncTimer = setTimeout(() => room && !match && currentBoard() && room.send({ t: 'sync', ...currentBoard() }), 1200); }
const drawGuests = () => showGuests([...guests.values()]);
function coopStrip() {
  setStrip(`<span class="crowd">${players.map((p) => `<i style="background:var(--${TONES[p.id % 4]})" title="${escape(p.name)}">${escape([...p.name][0]?.toUpperCase() ?? '?')}</i>`).join('')}</span><span>${players.length > 1 ? `Building with ${escape(players.filter((p) => p.id !== seat()).map((p) => p.name).join(', '))}` : 'Nobody else is here yet'}</span><b>${room?.code ?? ''}</b>`);
}
function startCoop() {
  const level = levelOf(setup.levelId), base = level ? { net: level.start, traffic: level.traffic, flags: level.flags ?? {} } : { net: TEMPLATES[1].net, traffic: TEMPLATES[1].traffic, flags: {} };
  room.send({ t: 'open', levelId: setup.levelId, ...base });
  openShared(setup.levelId, base);
}
function openShared(levelId, { net, traffic, flags }) {
  guests.clear(); match = null; setup.levelId = levelId;
  let waiting = null, sent = 0;
  const send = (data) => room?.send(data);
  ui.build(() => openBuild(levelId, () => ui.go('friends'), { net, traffic, flags, session: {
    seat: seat(),
    patch: (patch) => { lastEdit = Date.now(); send({ t: 'patch', patch }); if (room?.host) settleBoards(); },
    setting: (x) => send({ t: 'setting', ...x }),
    // Cursors are frequent and unimportant, so only the latest one is sent.
    point: (p) => { waiting = { ...waiting, ...p }; const wait = Math.max(0, 70 - (Date.now() - sent)); if (!sent || wait === 0) { sent = Date.now(); send({ t: 'point', ...waiting }); waiting = null; } else setTimeout(() => { if (waiting) { sent = Date.now(); send({ t: 'point', ...waiting }); waiting = null; } }, wait); },
  } }));
  coopStrip();
}

// ---------- Battle ----------
function startBattle() { room.send({ t: 'battle', levelId: setup.levelId, minutes: setup.minutes }); beginBattle(setup, false); }
function beginBattle({ levelId, minutes, hard }, computer) {
  clearInterval(ticker);
  const level = levelOf(levelId);
  match = { level, computer, hard, phase: 'build', ends: Date.now() + minutes * 60000, began: Date.now(), mine: { met: 0, total: 1, price: 0 }, theirs: { met: 0, total: Object.keys(level.goals).length, price: 0 }, myNet: null, theirNet: null, myAttacks: null, theirAttacks: null };
  if (computer) {
    // The computer "works" for part of the time, then hands in its board.
    match.plan = { net: computerBoard(level, hard), at: match.began + minutes * 60000 * (0.45 + Math.random() * 0.3) };
    match.plan.final = scoreBoard(level, match.plan.net, []);
  }
  ui.build(() => openBuild(levelId, () => { leaveMatch(); }, { net: null, session: {
    battle: true, seat: 0,
    progress: (p) => { if (!match) return; match.mine = { ...p, done: match.mine.done }; room?.send({ t: 'progress', ...p }); battleStrip(); },
    finish: () => submit(),
  } }));
  battleStrip();
  ticker = setInterval(beat, 250);
}
function leaveMatch() { clearInterval(ticker); const solo = match?.computer; match = null; if (solo) { players = []; ui.go('friends'); } else { leaveRoom(); ui.go('friends'); } }
export function quitFriends() { if (match && !match.computer) leaveRoom(); clearInterval(ticker); if (match?.computer) players = []; match = null; }

function beat() {
  if (!match) return clearInterval(ticker);
  const now = Date.now();
  if (match.computer && match.phase === 'build') {
    const p = match.plan, f = Math.min(1, (now - match.began) / (p.at - match.began));
    match.theirs = { met: Math.floor(f * p.final.met + 1e-6), total: p.final.total, price: p.final.price * f, done: f >= 1 };
    if (f >= 1 && !match.theirNet) { match.theirNet = p.net; match.theirTime = (p.at - match.began) / 1000; advance(); }
  }
  if (now >= match.ends) {
    if (match.phase === 'build' && !match.myNet) submit();
    if (match.phase === 'attack' && !match.myAttacks) choose();
    // If the other side has gone silent, do not wait for ever.
    if (match.computer && !match.theirNet) { match.theirNet = match.plan.net; match.theirTime = 999; advance(); }
    if (!match.computer && now > match.ends + 20000) { error = 'Your rival stopped responding, so the battle ended.'; match = null; clearInterval(ticker); ui.go('friends'); return; }
  }
  if (match) battleStrip();
}
function submit() {
  if (!match || match.myNet) return;
  match.myNet = currentBoard().net;
  match.myTime = (Date.now() - match.began) / 1000;
  match.mine.done = true;
  room?.send({ t: 'board', net: match.myNet, seconds: match.myTime });
  if (match.computer) match.plan.at = Math.min(match.plan.at, Date.now() + 2500); // no need to wait around
  if (!match.theirNet) {
    ui.build(() => openBuild(match.level.id, leaveMatch, { net: match.myNet, custom: { html: () => `<h2>Handed in</h2><p>Waiting for ${escape(rivalName())} to finish. Then you attack.</p>`, pick() {}, act() {} } }));
    battleStrip();
  }
  advance();
}
const rivalName = () => players.find((p) => p.id !== (match?.computer ? 0 : seat()))?.name ?? 'your rival';
function battleStrip() {
  if (!match || match.result) return;
  const side = (name, x) => `<span class="side"><b>${escape(name)}</b>${x.done && match.phase === 'build' ? 'Done' : `${x.met} of ${x.total}`}</span>`, left = (match.ends - Date.now()) / 1000;
  setStrip(`${side('You', match.mine)}<time class="${left < 20 ? 'bad' : ''}">${clock(left)}</time>${side(rivalName(), match.theirs)}`);
}
/** Move to the next phase once both sides have handed in what it needs. */
function advance() {
  if (!match) return;
  if (match.phase === 'build' && match.myNet && match.theirNet) {
    match.phase = 'attack';
    match.ends = Date.now() + ATTACK_SECONDS * 1000;
    match.picks = [];
    const { level, theirNet } = match, cards = cardsFor(level);
    ui.build(() => openBuild(level.id, leaveMatch, { net: theirNet, custom: {
      html: () => {
        if (match.myAttacks) return `<h2>Attacks sent</h2><p>Waiting for ${escape(rivalName())} to choose.</p>`;
        const has = (kind) => match.picks.some((a) => a.kind === kind), hits = match.picks.filter((a) => a.kind === 'hit');
        return `<h2>Attack ${escape(rivalName())}'s system</h2><p>Pick two. Tap a device on the board to knock it out, or choose an event below. Look for anything without a spare.</p>
          <div class="flags">${cards.map((k) => `<button data-custom="${k}" aria-pressed="${has(k)}"><b>${ATTACKS[k].name}</b><span>${ATTACKS[k].line}</span></button>`).join('')}</div>
          ${hits.length ? `<div class="chips">${hits.map((a) => `<button data-custom="un-${a.id}" aria-pressed="true">Knock out ${DEVICES[theirNet.nodes.find((n) => n.id === a.id).type].name.toLowerCase()}</button>`).join('')}</div>` : ''}
          <button class="main" data-custom="send" ${match.picks.length === PICKS ? '' : 'disabled'}>${match.picks.length === PICKS ? 'Launch both attacks' : `Pick ${PICKS - match.picks.length} more`}</button>`;
      },
      pick: (id) => { const n = theirNet.nodes.find((x) => x.id === id); if (!canHit(n)) { setStrip(`<span>${DEVICES[n.type].name} runs on many machines and cannot be knocked out.</span>`); return; } toggle({ kind: 'hit', id }); },
      act: (name) => { if (name === 'send') choose(); else if (name.startsWith('un-')) toggle({ kind: 'hit', id: name.slice(3) }); else toggle({ kind: name }); },
    } }));
    battleStrip();
    if (match.computer) match.theirAttacks = worstAttacks(level, match.myNet);
  }
  if (match.phase === 'attack' && match.myAttacks && match.theirAttacks) finishBattle();
}
function toggle(attack) {
  if (match.myAttacks) return;
  const at = match.picks.findIndex((a) => a.kind === attack.kind && a.id === attack.id);
  if (at >= 0) match.picks.splice(at, 1); else { if (match.picks.length === PICKS) match.picks.shift(); match.picks.push(attack); }
  markDevices(match.picks.filter((a) => a.kind === 'hit').map((a) => a.id));
  redrawPanel();
}
function choose() {
  match.myAttacks = cleanAttacks(match.picks, match.level, match.theirNet);
  room?.send({ t: 'attacks', list: match.myAttacks });
  redrawPanel(); advance();
}
function finishBattle() {
  clearInterval(ticker);
  const { level, myNet, theirNet } = match;
  const mine = scoreBoard(level, myNet, match.theirAttacks), theirs = scoreBoard(level, theirNet, match.myAttacks);
  match.result = { mine, theirs, end: verdict(mine.score, theirs.score, match.myTime, match.theirTime), rival: rivalName() };
  ui.go('friends');
}
const attackName = (a, net) => (a.kind === 'hit' ? `knocked out ${DEVICES[net.nodes.find((n) => n.id === a.id).type].name.toLowerCase()}` : ATTACKS[a.kind].name.toLowerCase());
function result() {
  const { mine, theirs, end, rival } = match.result, tie = mine.score === theirs.score;
  const list = (attacks, net) => attacks.map((a) => attackName(a, net)).join(' and ') || 'no attacks';
  const row = (name, a, b, top) => `<div class="duel"><span>${a}</span><b>${name}</b><span>${b}</span><i style="--w:${(a / top) * 100}%"></i><i class="r" style="--w:${(b / top) * 100}%"></i></div>`;
  ui.panel.innerHTML = `<div><h2>${end === 'win' ? 'You win' : end === 'lose' ? `${escape(rival)} wins` : 'A perfect draw'}</h2><p class="lead">${match.level.name}. ${tie && end !== 'draw' ? 'The scores are equal, so the faster builder takes it.' : end === 'win' ? 'Your system took the hits better.' : end === 'lose' ? 'Look at what broke, then ask for a rematch.' : 'Same score, same time.'}</p></div>
    <div class="score"><div><output>${mine.score}</output><span>You</span></div><div><output>${theirs.score}</output><span>${escape(rival)}</span></div></div>
    <div class="stack">${row('Goals met, of 50', mine.points.goals, theirs.points.goals, 50)}${row('Low cost, of 20', mine.points.cost, theirs.points.cost, 20)}${row('Survived attack, of 30', mine.points.alive, theirs.points.alive, 30)}</div>
    <div class="stack"><h3>What happened</h3><p>${escape(rival)} attacked with ${list(match.theirAttacks, match.myNet)}. Your system kept ${Math.round(mine.alive * 100)}% of its value, at ${rupees(mine.price)} a week.</p><p>You attacked with ${list(match.myAttacks, match.theirNet)}. ${escape(rival)}'s system kept ${Math.round(theirs.alive * 100)}%, at ${rupees(theirs.price)} a week.</p></div>
    <div class="row wrap"><button class="choice" id="seemine">See your board</button><button class="choice" id="seetheirs">See ${escape(rival)}'s board</button></div>`;
  const solo = match.computer, m = match;
  const again = () => { if (solo) { const x = setup; match = null; players = [{ id: 0, name: myName() }, { id: 1, name: 'Computer' }]; beginBattle(x, true); } else { match = null; ui.go('friends'); } };
  ui.setBar('<button class="text" id="exit">Leave</button>', solo ? 'Rematch' : 'Back to the room', again);
  document.querySelector('#exit').onclick = () => { quitFriends(); leaveRoom(); ui.go('friends'); };
  const see = (net, name, attacks) => ui.build(() => { openBuild(m.level.id, () => ui.go('friends'), { net, custom: { html: () => `<h2>${escape(name)}</h2><p>Hit by ${list(attacks, net)}.</p><button class="main" data-custom="back">Back to the result</button>`, pick() {}, act: () => ui.go('friends') } }); markDevices(attacks.filter((a) => a.kind === 'hit').map((a) => a.id)); setStrip(`<span>${escape(m.level.name)}, final board</span>`); });
  document.querySelector('#seemine').onclick = () => see(m.myNet, 'Your board', m.theirAttacks);
  document.querySelector('#seetheirs').onclick = () => see(m.theirNet, `${rival}'s board`, m.myAttacks);
}

// ---------- Links ----------
/** Copy a link that dares a friend to beat this result. */
export function challenge({ id, cost, devices }) {
  const url = link(challengeHash(id, cost, devices, me));
  ui.copy(`I solved "${levelOf(id).name}" for ${rupees(cost)} a week with ${devices} devices. What would you do? ${url}`, null, 'Challenge copied. Paste it to a friend.');
}
export function joinFromLink(code) { prefill = code; error = ''; ui.go('friends'); if (canConnect() && me) connect(code); }
