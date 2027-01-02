// Screens and input. Rules live in engine.js and game.js, drawing in diagram.js.
// The diagram, stats and bottom bar stay on the page the whole time; only the
// panel changes between screens, which is what keeps the app feeling smooth.

import { PARTS, byId, effortBetween, limits, partCost, setup, weeklyCost } from './parts.js';
import { bestAlternative, simulateWeek, tick, trafficFor } from './engine.js';
import { LEVELS, STARTS, WEEKS, WORLDS, buildEvents, companyValue, fairSeed, levelOf, newGame, rivalRun, worldOf } from './game.js';
import { createDiagram } from './diagram.js';
import { morphChart, setProgress, slowestOf, weekChart } from './chart.js';
import { clock, diagnosis, incidentLog } from './story.js';
import { CONCEPTS, CONCEPT_GROUPS, conceptForPart } from './concepts.js';
import { explain, iconOf, isRead, readCount, toneOf } from './explain.js';
import { boardTour, companyTour, firstTime, helloTour, runTour } from './tour.js';
import { boardOf, buildProgress, closeBuild, levelState, nextLevel, openBuild } from './build/build.js';
import { CHAPTERS as BUILD_CHAPTERS, LEVELS as BUILD_LEVELS } from './build/levels.js';
import { diff, readHash } from './build/match.js';
import { DEVICES } from './build/devices.js';
import { challenge, connectUi, friends, inRoom, joinFromLink, leaveRoom, quitFriends } from './friends.js';
import { CHAPTERS, COACH, practiceEvents, practiceState, testLoad, tryLesson } from './tutorial.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const stage = $('#stage'), panel = $('#panel'), bar = $('#bar'), stats = $('#stats'), caption = $('#caption');
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
const diagram = createDiagram($('#diagram'));
const KEY = 'uptime-street-2';
const FRESH = { screen: 'builds', worldId: 'food', startId: 'lean', levelId: 'senior', state: null, plan: null, before: null, trial: null, history: [], tips: 3, tip: null, chapter: 0, lesson: 0, attempt: null, slider: 1, done: {}, coach: 0, buildId: 'first' };
const SCREENS = { home, builds, build, friends: () => { showStats(null); backdrop('Two architects, one system'); (friendsView ?? friends)(); }, shared: () => sharedBoard(), lessons, learn, plan, report, end };

let game = { ...FRESH };
let session = 0; // goes up on every screen change, so old timers know to stop
const eventsOf = (s) => (s.practice ? practiceEvents() : buildEvents(worldOf(s.worldId), s.levelId, s.seed));
const weeksIn = (s) => (s?.practice ? 2 : WEEKS);

// ---------- Formatting ----------
const rupees = (n) => {
  const a = Math.abs(n), sign = n < 0 ? '−' : '';
  if (a >= 9.95e6) return `${sign}₹${(a / 1e7).toFixed(2)}Cr`;
  if (a >= 99950) return `${sign}₹${(a / 1e5).toFixed(a >= 1e6 ? 1 : 2)}L`;
  return `${sign}₹${(Math.round(a / 100) * 100).toLocaleString('en-IN')}`;
};
const people = (n) => (n >= 99950 ? `${(n / 1e5).toFixed(2)}L` : `${(n / 1000).toFixed(1)}k`);
const percent = (n) => (n > 9.9 ? 'down' : `${Math.round(n * 100)}%`);
const uptime = (ok) => `${(Math.floor(ok * 10000) / 100).toFixed(2)}%`;

/** Glide a number from what is shown to a new value. */
function glide(el, to, format) {
  const from = el.shown ?? to, begin = performance.now();
  el.goal = to;
  if (calmMotion.matches || from === to) { el.shown = to; el.textContent = format(to); return; }
  const step = (t) => {
    if (el.goal !== to) return;
    const k = Math.min(1, Math.max(0, (t - begin) / 450));
    el.shown = from + (to - from) * (1 - (1 - k) ** 3);
    el.textContent = format(el.shown);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- Shell ----------
function save() {
  // Shared play lives in memory, so a reload returns to the Friends screen.
  try { localStorage.setItem(KEY, JSON.stringify(game.screen === 'shared' ? { ...game, screen: 'friends' } : game)); } catch { /* private mode */ }
}
function go(screen, change = {}) {
  session += 1;
  game = { ...game, ...change, screen };
  save();
  $('#quit').hidden = MENUS.includes(screen);
  document.body.classList.toggle('menu', MENUS.includes(screen));
  $('#coach').hidden = true;
  closeBuild();
  const draw = () => {
    panel.onclick = null;
    SCREENS[screen]();
    offerTour();
    scrollTo(0, 0);
    if (!calmMotion.matches) panel.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  if (calmMotion.matches || !panel.children.length) return draw();
  const mine = session;
  panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, fill: 'none' }).finished.then(() => mine === session && draw(), () => {});
}
function showStats(s, week = s?.week) {
  if (!s) { stats.innerHTML = ''; return; }
  if (!stats.children.length) stats.innerHTML = ['Cash', 'Users', 'Trust', 'Week'].map((n) => `<div>${n}<b></b></div>`).join('');
  const [cash, users, trust, when] = $$('b', stats);
  glide(cash, s.cash, rupees); glide(users, s.users, people); glide(trust, s.trust, (n) => `${Math.round(n)}%`);
  when.textContent = `${week + 1} of ${weeksIn(s)}`;
}
function setBar(left, label, action, extra = '') {
  bar.innerHTML = `<div>${left}</div><div style="display:flex;gap:18px">${extra}<button class="main" id="next">${label}</button></div>`;
  $('#next').onclick = action;
  document.body.classList.remove('coached');
}
const segment = (id, options, chosen) => `<div class="seg" role="radiogroup" data-seg="${id}" style="--n:${options.length};--i:${chosen}">${options.map((o, i) => `<button role="radio" aria-checked="${i === chosen}" data-n="${i}">${o}</button>`).join('')}</div>`;
function moveSegment(seg, n) {
  seg.style.setProperty('--i', n);
  $$('button', seg).forEach((b, i) => b.setAttribute('aria-checked', i === n));
}
function describe(world, r) {
  // Skip the response time when requests are failing, to keep this on one line.
  const parts = [...(r.ok < 0.985 ? [] : [`${Math.round(r.latency)} ms`]), `servers ${percent(r.appUtil)}`, `database ${percent(r.dbUtil)}`];
  if (world.ai) parts[parts.length - 1] = `${Math.round(r.quality * 100)}% resolved`;
  return parts.join(', ');
}

// ---------- Home ----------
const MENUS = ['builds', 'lessons', 'home', 'friends'];
/** The three ways to play, shown at the top of each menu screen. */
const modes = (active) => `<nav class="modes" aria-label="Ways to play">${[['lessons', 'Learn'], ['builds', 'Build'], ['home', 'Company'], ['friends', 'Friends']].map(([id, name]) => `<button data-mode="${id}" ${id === active ? 'aria-current="page"' : ''}>${name}</button>`).join('')}</nav>`;
document.addEventListener('click', ({ target }) => { const id = target.closest('[data-mode]')?.dataset.mode; if (id === 'friends') friendsView = null; if (id && id !== game.screen) go(id === 'sandbox' ? 'build' : id, id === 'sandbox' ? { buildId: 'sandbox' } : {}); });

const DEMOS = [{}, { servers: 2, lb: 1 }, { servers: 4, lb: 2, cache: 1, cdn: 1 }, { servers: 6, lb: 2, cache: 2, cdn: 1, db: 3, replicas: 2, queue: 1, limiter: 1, context: 1 }];
function home() {
  showStats(null);
  let turn = 0, timer;
  const demo = () => {
    clearTimeout(timer);
    if (game.screen !== 'home') return;
    const world = worldOf(game.worldId);
    const infra = setup(Object.fromEntries(Object.entries(DEMOS[turn % 4]).filter(([k]) => world.parts.includes(k))));
    const users = [9000, 22000, 60000, 110000][turn % 4] * (world.start.users / 20000);
    diagram.set(world, infra, tick(world, infra, trafficFor(world, users)));
    caption.textContent = `${people(users)} users`;
    turn += 1;
    timer = setTimeout(demo, 3200);
  };

  panel.innerHTML = `${modes('home')}<div><h2>Can your architecture survive eight weeks?</h2>
    <p class="lead">Read the news, change the system, then watch the week play out hour by hour. Crashes cost trust. Overbuilding costs the company.</p>
    </div>
    <div class="stack"><h3>Company</h3><div class="worlds" role="radiogroup" aria-label="Company">${WORLDS.map((w) => `<button class="world" role="radio" data-world="${w.id}" aria-checked="${w.id === game.worldId}"><b>${w.name}</b><span>${w.line}</span><span class="mix">${Object.keys(w.kinds).map((k) => `<i style="flex:${w.mix[k]}"></i>`).join('')}</span></button>`).join('')}</div><p class="soft" id="mix"></p></div>
    <div class="stack"><h3>Starting point</h3>${segment('start', STARTS.map((s) => s.name), STARTS.findIndex((s) => s.id === game.startId))}<p class="soft" id="startLine"></p></div>
    <div class="stack"><h3>Difficulty</h3>${segment('level', LEVELS.map((l) => l.name), LEVELS.findIndex((l) => l.id === game.levelId))}<p class="soft" id="levelLine"></p></div>`;

  const refresh = () => {
    const world = worldOf(game.worldId);
    const s = newGame(game.worldId, game.startId, game.levelId, 1);
    $('#mix').textContent = `Traffic: ${Object.entries(world.kinds).map(([k, name]) => `${name.toLowerCase()} ${Math.round(world.mix[k] * 100)}%`).join(', ')}.`;
    $('#startLine').textContent = `${STARTS.find((x) => x.id === game.startId).line} ${rupees(s.cash)} cash, ${people(s.users)} users.`;
    $('#levelLine').textContent = levelOf(game.levelId).line;
    save();
  };
  const start = (worldId, startId) => {
    $('#next').disabled = true;
    $('#next').textContent = 'Preparing…';
    // Let the button repaint before the search for a fair set of events.
    setTimeout(() => {
      const seed = fairSeed(worldId, startId, game.levelId);
      const state = newGame(worldId, startId, game.levelId, seed);
      go('plan', { worldId, startId, state, plan: { ...state.infra }, before: null, history: [], tips: 3, tip: null });
    }, 30);
  };
  panel.onclick = ({ target }) => {
    const world = target.closest('[data-world]'), option = target.closest('[data-seg] button');
    if (world) {
      game.worldId = world.dataset.world;
      $$('.world').forEach((w) => w.setAttribute('aria-checked', w === world));
      turn = 2;
      refresh(); demo();
    }
    if (option) {
      const seg = option.parentElement, n = Number(option.dataset.n);
      moveSegment(seg, n);
      if (seg.dataset.seg === 'start') game.startId = STARTS[n].id; else game.levelId = LEVELS[n].id;
      refresh();
    }
  };
  refresh(); demo();
  const random = (list) => list[Math.floor(Math.random() * list.length)].id;
  setBar('', 'Start', () => start(game.worldId, game.startId), '<button class="text" id="random">Surprise me</button>');
  $('#random').onclick = () => start(random(WORLDS), random(STARTS));
}

// ---------- Build levels and sandbox ----------
/** A busy example system behind the menus. */
function backdrop(words) {
  const world = worldOf('support'), infra = setup({ servers: 4, lb: 2, cache: 1, limiter: 1, context: 1, model: 1, agent: 1, db: 2, replicas: 1 });
  diagram.set(world, infra, tick(world, infra, trafficFor(world, 60000)));
  caption.textContent = words;
}
function builds() {
  showStats(null);
  backdrop('Web and AI, one system');
  const next = nextLevel().id, total = buildProgress();
  let number = 0;
  // Each level shows the shape of its system: the player's own once started.
  const sketch = (net) => {
    const xs = net.nodes.map((n) => n.x), ys = net.nodes.map((n) => n.y), x0 = Math.min(...xs), y0 = Math.min(...ys), k = Math.min(76 / Math.max(1, Math.max(...xs) - x0), 34 / Math.max(1, Math.max(...ys) - y0), 0.26);
    const dx = (90 - (Math.max(...xs) - x0) * k) / 2, dy = (46 - (Math.max(...ys) - y0) * k) / 2, at = new Map(net.nodes.map((n) => [n.id, [(n.x - x0) * k + dx, (n.y - y0) * k + dy]]));
    return `<svg class="sketch" viewBox="0 0 90 46" aria-hidden="true">${net.wires.filter((w) => at.has(w[0]) && at.has(w[1])).map(([a, b]) => `<path d="M${at.get(a).map((v) => v.toFixed(1))}L${at.get(b).map((v) => v.toFixed(1))}"/>`).join('')}${net.nodes.map((n) => { const [x, y] = at.get(n.id); return `<rect class="g-${n.type === 'client' ? 'compute' : DEVICES[n.type].group.toLowerCase()}" x="${(x - 4).toFixed(1)}" y="${(y - 4).toFixed(1)}" width="8" height="8" rx="2.4"/>`; }).join('')}</svg>`;
  };
  const node = (id) => {
    const l = BUILD_LEVELS.find((x) => x.id === id), got = levelState(id);
    number += 1;
    return `<li class="${got.done ? 'done' : ''} ${id === next && total < BUILD_LEVELS.length ? 'next' : ''}"><button data-level-id="${id}"><i>${got.done ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.500l4 4 8-9"/></svg>' : number}</i> <b>${l.name}${got.done ? `<span class="pins" aria-label="${got.lean ? 'Lean. ' : ''}${got.tough ? 'Tough.' : ''}"><u class="${got.lean ? 'on' : ''}">Lean</u><u class="${got.tough ? 'on' : ''}">Tough</u></span>` : ''}</b>${sketch(boardOf(id) ?? l.start)}</button></li>`;
  };
  panel.innerHTML = `${modes('builds')}<div><h2>Build it, then try to break it</h2><p class="lead">Put devices on a board, connect them, and send real traffic through. Web and AI in one system.</p></div>
    <button class="learncard" data-mode="sandbox"><b>Sandbox</b><span>Every device, any traffic, no goals. Break things on purpose.</span></button>
    <div class="map">${BUILD_CHAPTERS.map((c) => `<section><h3>${c.name}<em>${c.levels.filter((id) => levelState(id).done).length} of ${c.levels.length}</em></h3><p class="soft">${c.line}</p><ol>${c.levels.map(node).join('')}</ol></section>`).join('')}</div>`;
  panel.onclick = ({ target }) => { const b = target.closest('[data-level-id]'); if (b) go('build', { buildId: b.dataset.levelId }); };
  setBar(`<b>${total} of ${BUILD_LEVELS.length}</b> levels solved`, total ? 'Next level' : 'Start building', () => go('build', { buildId: next }));
}
function build() {
  showStats(null);
  panel.innerHTML = '<p></p>';
  openBuild(game.buildId, () => go('builds'), { rival: game.rival?.id === game.buildId ? game.rival : null, onChallenge: challenge });
}

// ---------- Friends ----------
let friendsView = null, sharedBoard = () => {};
/** Copy text, and say so on the button or in a passing note. */
async function copy(text, button, words) {
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { ok = false; }
  if (button) { const old = button.textContent; button.textContent = ok ? words : 'Copy it from below'; setTimeout(() => { button.textContent = old; }, 2200); }
  if (!ok || !button) note(ok ? words : text);
}
let noteTimer;
function note(text) {
  const el = $('#note');
  clearTimeout(noteTimer);
  el.textContent = text; el.hidden = false;
  noteTimer = setTimeout(() => { el.hidden = true; }, text.length > 60 ? 12000 : 2800);
}
connectUi({
  panel, modes, setBar, copy, diff, screen: () => game.screen,
  go: (screen, view = null) => { friendsView = view; go(screen); },
  build: (open) => { sharedBoard = () => { showStats(null); panel.innerHTML = '<p></p>'; open(); }; go('shared'); },
});
/** Links into the game: #join-CODE opens a room, #vs-... is a challenge. */
function followLink() {
  const to = readHash(location.hash, BUILD_LEVELS);
  if (!to) return false;
  history.replaceState(null, '', location.pathname + location.search);
  if (to.join) joinFromLink(to.join);
  else go('build', { buildId: to.challenge.id, rival: to.challenge });
  return true;
}
addEventListener('hashchange', followLink);

// ---------- Tutorial ----------
const TOTAL = CHAPTERS.reduce((n, c) => n + c.lessons.length, 1); // plus the practice game
function lessons() {
  showStats(null);
  const world = WORLDS[0], infra = setup({ servers: 3, lb: 2, cache: 1, cdn: 1, db: 2, replicas: 1 });
  diagram.set(world, infra, tick(world, infra, trafficFor(world, 60000)));
  caption.textContent = 'You will build this, one part at a time';
  const card = (attrs, name, line, done, all) => `<button class="world" ${attrs}><b>${name}</b><span>${line}</span><em>${done === all ? 'Done' : `${done} of ${all}`}</em></button>`;
  const rows = CHAPTERS.map((c, i) => card(`data-chapter="${i}"`, c.name, c.line, c.lessons.filter((l) => game.done[l.id]).length, c.lessons.length));
  rows.splice(1, 0, card('data-practice', 'Practice game', 'Two real weeks with a coach beside you.', game.done.practice ? 1 : 0, 1));
  panel.innerHTML = `${modes('lessons')}<div><h2>Learn by fixing things</h2><p class="lead">Traffic and the practice game are enough to start playing. The rest prepares you for Senior and Principal.</p></div><div class="worlds">${rows.join('')}</div>
    <div class="stack" id="ideas"></div>`;
  // The library: one short tutorial for each idea and device.
  const library = () => { if ($('#ideas')) $('#ideas').innerHTML = `<h3>Every idea, one at a time</h3><p class="soft">About two minutes each: what it is, how it works and when to use it. Most have a live demo. ${readCount()} of ${CONCEPTS.length} read.</p>
    ${CONCEPT_GROUPS.map((g) => `<h4>${g.name}</h4><div class="palette">${g.list.map((c) => `<button data-idea-id="${c.id}" class="${toneOf(c)} ${isRead(c.id) ? 'read' : ''}">${iconOf(c)}<span>${c.name}</span></button>`).join('')}</div>`).join('')}`; };
  library();
  const openChapter = (i) => {
    const next = CHAPTERS[i].lessons.findIndex((l) => !game.done[l.id]);
    startLesson(i, Math.max(0, next));
  };
  panel.onclick = ({ target }) => {
    const chapter = target.closest('[data-chapter]');
    if (chapter) openChapter(Number(chapter.dataset.chapter));
    if (target.closest('[data-practice]')) startPractice();
    const idea = target.closest('[data-idea-id]')?.dataset.ideaId;
    if (idea) {
      explain(idea, {
        level: (buildId) => go('build', { buildId }), closed: library,
        lesson: (id) => { const c = CHAPTERS.findIndex((x) => x.lessons.some((l) => l.id === id)); startLesson(c, CHAPTERS[c].lessons.findIndex((l) => l.id === id)); },
      });
    }
  };
  const unfinished = CHAPTERS.findIndex((c) => c.lessons.some((l) => !game.done[l.id]));
  const practiceNext = !game.done.practice && unfinished !== 0;
  setBar(`<b>${Object.keys(game.done).length} of ${TOTAL}</b> lessons done`, practiceNext ? 'Start practice game' : Object.keys(game.done).length ? 'Next lesson' : 'Start', () => (practiceNext ? startPractice() : openChapter(Math.max(0, unfinished))));
}
const startLesson = (chapter, lesson) => go('learn', { chapter, lesson, attempt: { ...CHAPTERS[chapter].lessons[lesson].infra }, slider: 1 });
function startPractice() {
  const state = practiceState();
  go('plan', { state, plan: { ...state.infra }, before: null, history: [], coach: 0 });
}

function learn() {
  showStats(null);
  const chapter = CHAPTERS[game.chapter], lesson = chapter.lessons[game.lesson], mine = session;
  const owned = setup(lesson.infra), last = game.lesson === chapter.lessons.length - 1;
  let solved = !!game.done[lesson.id], hinted = false, current, hour = 0, timer;

  panel.innerHTML = `<div class="stack"><p class="soft">${chapter.name}, lesson ${game.lesson + 1} of ${chapter.lessons.length}</p><h2>${lesson.title}</h2><p class="lead">${lesson.text}</p></div>
    ${lesson.hours ? '<div class="hours" aria-hidden="true"></div>' : ''}
    <ul class="goals"></ul>
    ${lesson.slider ? `<div><label for="traffic">Traffic: <b id="times"></b></label><input type="range" id="traffic" min="1" max="${lesson.slider}" step="0.1" value="${game.slider}"></div>` : ''}
    <div class="group">${lesson.parts.map((id) => partRow(byId[id], owned)).join('')}</div>
    <div id="why" role="status"></div>
    <div class="helpers"><button class="link" id="hint">Hint</button><button class="link" id="reset">Reset</button></div>`;
  setBar('<button class="text" id="leave">All lessons</button>', last ? 'Finish chapter' : 'Next lesson', () => (last ? go('lessons') : startLesson(game.chapter, game.lesson + 1)));
  $('#leave').onclick = () => go('lessons');

  // Lessons with several hours play in a loop, so cause and effect are visible.
  const show = () => {
    const r = current.results[hour];
    diagram.set(current.world, current.infra, r);
    const time = lesson.hours ? `Hour ${hour}: ` : '';
    caption.innerHTML = `${time}${r.ok < 0.985 ? `<span class="bad">${Math.round((1 - r.ok) * 100)}% failing</span>, ` : ''}${describe(current.world, r)}`;
    $$('.hours i').forEach((el, i) => el.classList.toggle('on', i === hour));
  };
  const play = () => {
    clearTimeout(timer);
    if (mine !== session) return;
    show();
    hour = (hour + 1) % lesson.hours;
    timer = setTimeout(play, 620);
  };
  const refresh = (acted) => {
    current = tryLesson(lesson, game.attempt, game.slider);
    const { infra, goals, results } = current;
    syncRows(infra, owned, () => true);
    if (lesson.slider) $('#times').textContent = `${game.slider.toFixed(1)}×`;
    if (lesson.hours) {
      const loads = results.map((r) => r.load.static + r.load.read + r.load.write + r.load.ai), top = Math.max(...loads);
      const box = $('.hours');
      if (!box.children.length) box.innerHTML = loads.map(() => '<i><u></u></i>').join('');
      $$('i', box).forEach((el, i) => { el.style.height = `${18 + (loads[i] / top) * 82}%`; el.firstChild.style.height = `${(1 - results[i].ok) * 100}%`; });
    }
    $('.goals').innerHTML = goals.map((g) => `<li class="${g.met ? 'met' : ''}"><span>${g.text}</span><b>${g.now}</b></li>`).join('');
    const won = goals.every((g) => g.met);
    if (won && !game.done[lesson.id]) game.done = { ...game.done, [lesson.id]: true };
    solved ||= won;
    const nudge = lesson.nudges?.find(([when]) => when(infra))?.[1];
    $('#why').innerHTML = won ? `<div class="tip"><h3>Solved</h3><p>${lesson.why}</p></div>` : (acted && nudge) || hinted ? `<div class="news"><p>${acted && nudge ? nudge : lesson.hint}</p></div>` : '';
    $('#hint').textContent = hinted ? 'Show me' : 'Hint';
    $('#hint').hidden = won;
    $('#next').disabled = !solved;
    save();
    if (!lesson.hours) show();
    if (won && acted) {
      if (!calmMotion.matches) $('#why').firstChild.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'ease-out' });
      const under = $('#why').getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 14;
      if (under > 0 && !lesson.slider) scrollBy({ top: under, behavior: calmMotion.matches ? 'auto' : 'smooth' });
    }
  };
  if (lesson.slider) $('#traffic').oninput = ({ target }) => { game.slider = Number(target.value); refresh(true); };
  if (lesson.slider) $('#traffic').onchange = () => $('.tip')?.scrollIntoView({ block: 'center', behavior: calmMotion.matches ? 'auto' : 'smooth' });
  panel.onclick = ({ target }) => {
    const changed = rowClick(target, setup(game.attempt));
    if (changed) { game.attempt = changed; refresh(true); }
    if (target.closest('#reset')) { game.attempt = { ...lesson.infra }; game.slider = 1; hinted = false; if (lesson.slider) $('#traffic').value = 1; refresh(); }
    if (target.closest('#hint')) {
      if (hinted) {
        game.attempt = { ...lesson.solution };
        if (lesson.slider) { game.slider = lesson.solutionSlider; $('#traffic').value = game.slider; }
        refresh(true);
      } else { hinted = true; refresh(); }
    }
  };
  refresh();
  if (lesson.hours) play();
}

// ---------- The coach in the practice game ----------
let coachTest = 1;
function coach() {
  const box = $('#coach'), step = COACH[game.coach], { state } = game;
  $$('.spot').forEach((el) => el.classList.remove('spot'));
  document.body.classList.remove('coached');
  box.hidden = true;
  if (!state?.practice || !step || step.screen !== game.screen || step.week !== state.week) return;
  if (step.until?.({ plan: game.plan, test: coachTest })) return nextStep();
  const target = $(step.target);
  if (!target) return;
  target.classList.add('spot');
  document.body.classList.add('coached');
  box.hidden = false;
  box.innerHTML = `<p>${step.text}</p>${step.until ? '' : '<button class="link" id="ok">Got it</button>'}`;
  if (!step.until) $('#ok').onclick = nextStep;
  box.style.bottom = `${bar.offsetHeight + 10}px`;
  if (coach.seen !== step && panel.contains(target)) {
    const above = innerWidth < 880 ? stage.offsetHeight + 14 : 24;
    scrollTo({ top: scrollY + target.getBoundingClientRect().top - above, behavior: calmMotion.matches ? 'auto' : 'smooth' });
  }
  if (coach.seen !== step && !calmMotion.matches) box.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
  coach.seen = step;
}
function nextStep() {
  game.coach += 1;
  save();
  coach();
}
/** Entering a screen skips any coach steps left over from an earlier one. */
function coachEnters() {
  if (!game.state?.practice) return;
  const here = COACH.findIndex((s, i) => i >= game.coach && s.screen === game.screen && s.week === game.state.week);
  if (here >= 0) game.coach = here;
  coach.seen = null;
  setTimeout(coach, calmMotion.matches ? 0 : 420);
}

// ---------- Planning ----------
const newsItem = (e) => `<h3>${e.title}</h3><p>${e.brief}</p><p class="soft">Likely to hit: ${e.hits[0].toLowerCase()}${e.hits.slice(1)}.</p>`;

function partRow(part, infra) {
  const small = part.options && limits(part)[1] - limits(part)[0] === 1;
  const first = limits(part)[0];
  const control = part.options ? segment(part.id, part.options.slice(first), infra[part.id] - first)
    : `<div class="count"><button data-step="-1" aria-label="Fewer: ${part.name}">−</button><output></output><button data-step="1" aria-label="More: ${part.name}">+</button></div>`;
  const inline = !part.options || (small && part.options.join('').length < 12);
  return `<div class="part" data-part="${part.id}"><div class="head"><button class="name" aria-expanded="false">${part.name}<small></small></button>${inline ? control : ''}</div>${inline ? '' : control}
    <div class="more"><div><p>${part.what}</p><p>${part.trade}</p>${conceptForPart(part.id) ? `<button class="link" data-learn="${conceptForPart(part.id).id}">Learn how it works</button>` : ''}</div></div></div>`;
}

/** Bring every control in line with `infra`. `allowed(id, n)` says what can be picked. */
function syncRows(infra, owned, allowed) {
  for (const row of $$('.part')) {
    const p = byId[row.dataset.part], n = infra[p.id], [min, max] = limits(p), cost = partCost(p.id, infra);
    row.classList.toggle('changed', n !== owned[p.id]);
    $('small', row).textContent = `${cost ? `${rupees(cost)} a week` : p.costs?.[1] ? `From ${rupees(p.costs[1])} a week` : 'No fixed cost'}${p.effort ? `, ${p.effort} day${p.effort > 1 ? 's' : ''} to ${p.options ? 'upgrade' : 'add'}` : ''}`;
    if (p.options) {
      const seg = $('.seg', row);
      moveSegment(seg, n - min);
      $$('button', seg).forEach((b, i) => { b.disabled = i + min !== n && !allowed(p.id, i + min); });
    } else {
      $('output', row).textContent = n;
      $$('[data-step]', row).forEach((b) => { const to = n + Number(b.dataset.step); b.disabled = to < min || to > max || !allowed(p.id, to); });
    }
  }
}
/** Handle a click inside a part row. Returns the new setup, or null if nothing changed. */
function rowClick(target, infra) {
  const row = target.closest('.part');
  if (!row) return null;
  const id = row.dataset.part, option = target.closest('.seg button'), step = target.closest('[data-step]'), name = target.closest('.name');
  if (name) name.setAttribute('aria-expanded', row.classList.toggle('open'));
  if (option) return { ...infra, [id]: Number(option.dataset.n) + limits(byId[id])[0] };
  if (step) return { ...infra, [id]: infra[id] + Number(step.dataset.step) };
  return null;
}

function plan() {
  const { state } = game, world = worldOf(state.worldId);
  const events = eventsOf(state), event = events[state.week], next = events[state.week + 1];
  const quiet = { windows: [] };
  const parts = PARTS.filter((p) => world.parts.includes(p.id));
  const groups = [...new Set(world.ai ? ['AI', 'Traffic', 'Data', 'Reliability'] : ['Traffic', 'Data', 'Reliability'])];
  let test = 1;

  panel.innerHTML = `<section class="news" aria-label="This week">${newsItem(event)}${event.second ? `<hr>${event.hidden ? '<h3>Something else</h3><p>There will be one more incident this week. You do not get to know which.</p>' : newsItem(event.second)}` : ''}</section>
    <div id="advice"></div>
    ${next ? `<p class="soft">Next week: ${next.title}</p>` : ''}
    <div id="loadtest"><label for="test">Load test at <b id="times">1×</b> your normal peak</label><input type="range" id="test" min="1" max="6" step="0.5" value="1"></div>
    ${groups.map((g) => `<div class="group"><h3>${g}</h3>${parts.filter((p) => p.group === g).map((p) => partRow(p, game.plan)).join('')}</div>`).join('')}`;
  setBar(`<b id="cost"></b> a week<br><span id="days"></span>`, 'Run week', () => run(event));

  const refresh = () => {
    const infra = game.plan, used = effortBetween(state.infra, infra), left = state.effort - used;
    syncRows(infra, state.infra, (id, to) => effortBetween(state.infra, { ...infra, [id]: to }) <= state.effort);
    const now = tick(world, infra, testLoad(world, state.users, test));
    diagram.set(world, infra, now);
    const normal = simulateWeek(world, { ...state, infra }, infra, quiet, false).report;
    caption.innerHTML = now.ok > 0.985 ? `${test}× peak: ${describe(world, now)}` : `${test}× peak: <span class="bad">${Math.round((1 - now.ok) * 100)}% failing</span>, ${describe(world, now)}`;
    glide($('#cost'), normal.running + normal.metered, rupees);
    $('#days').innerHTML = `${left} of ${state.effort} days left <span class="pips">${Array.from({ length: state.effort }, (_, i) => `<i class="${i < left ? 'on' : ''}"></i>`).join('')}</span><br>Normal week: ${normal.profit >= 0 ? 'profit' : 'loss'} ${rupees(Math.abs(normal.profit))}`;
  };
  // Three times per company, a senior colleague looks at the plan. They see the news you see, not surprises.
  const advise = () => {
    const known = event.hidden ? { ...event, windows: event.windows.filter((w) => !event.second.windows.includes(w)) } : event;
    const infra = game.plan, seen = simulateWeek(world, state, infra, known).report, best = bestAlternative(world, state, infra, known);
    const move = best ? advice(best, infra)[0].replace(/ would have been better$/, '') : null;
    if (move) game.tips -= 1; // no charge for "leave it alone"
    game.tip = { week: state.week, text: `${diagnosis(seen, world, infra).replace('The worst moment was', 'Run it like this, and the worst moment would be').replace('failed because', 'fail because').replace(' was at ', ' is at ').replace(' were at ', ' are at ').replace('Every request was served', 'Every request would be served')} ${move ? `${move} is the change that helps most right now.` : 'I would not change anything else.'}` };
    save(); showTip();
  };
  const showTip = () => {
    const tip = game.tip?.week === state.week ? game.tip : null;
    $('#advice').innerHTML = `${tip ? `<div class="hint" role="status"><p>${tip.text}</p></div>` : ''}${state.practice ? '' : `<button class="link" id="ask" ${game.tips > 0 ? '' : 'disabled'}>${game.tips > 0 ? `${tip ? 'Ask again' : 'Ask a senior engineer'}, ${game.tips} left` : 'No advice left for this company'}</button>`}`;
    if ($('#ask')) $('#ask').onclick = advise;
  };
  $('#test').oninput = ({ target }) => { test = Number(target.value); coachTest = test; $('#times').textContent = `${test}×`; refresh(); coach(); };
  coachTest = 1;
  panel.onclick = ({ target }) => {
    const changed = rowClick(target, game.plan);
    if (changed) { game.plan = changed; save(); refresh(); coach(); }
  };
  showStats(state);
  refresh();
  showTip();
  coachEnters();
}

// ---------- Running the week ----------
function run(event) {
  const { state, plan: infra } = game, world = worldOf(state.worldId);
  const { next, report } = simulateWeek(world, state, infra, event);
  const finish = () => go('report', { state: next, before: state, trial: null, history: [...game.history, { title: event.title, ok: report.ok, profit: report.profit }] });
  if (calmMotion.matches) return finish();

  session += 1;
  $('#coach').hidden = true;
  document.body.classList.remove('coached');
  const mine = session, log = incidentLog(report.hours, infra);
  panel.innerHTML = `<div><h2 id="now">Mon 00:00</h2><p class="lead" id="status">${event.title}</p></div><div>${weekChart(report.hours, world.latencyTarget)}</div><ol class="log"></ol>`;
  scrollTo(0, 0);
  let speed = 1;
  setBar('Running the week', 'Skip', finish, '<button class="text" id="faster">Faster</button>');
  $('#faster').onclick = ({ target }) => { speed = speed === 1 ? 3 : 1; target.textContent = speed === 1 ? 'Faster' : 'Slower'; };

  let clockHour = 0, shown = -1, last = performance.now(), earned = 0;
  const hourlyCost = (report.running + report.metered) / 168;
  const step = (time) => {
    if (mine !== session) return;
    clockHour += (Math.min(100, Math.max(0, time - last)) / 1000) * 15 * speed;
    last = time;
    setProgress(panel, clockHour);
    while (shown < Math.min(167, Math.floor(clockHour))) {
      shown += 1;
      const h = report.hours[shown];
      earned += h.revenue - hourlyCost;
      for (const line of log.filter((l) => l.hour === shown)) {
        $('.log').insertAdjacentHTML('afterbegin', `<li><time>${clock(line.hour)}</time><span class="${line.tone}">${line.text}</span></li>`);
      }
      $('#now').textContent = clock(shown);
      diagram.set(world, infra, h);
      caption.innerHTML = h.ok < 0.96 ? `<span class="bad">${Math.round((1 - h.ok) * 100)}% failing</span>, ${describe(world, h)}` : describe(world, h);
    }
    const [cash, , trust] = $$('b', stats);
    cash.goal = trust.goal = null;
    cash.shown = state.cash + earned; cash.textContent = rupees(cash.shown);
    trust.shown = report.hours[Math.max(0, shown)].trust; trust.textContent = `${Math.round(trust.shown)}%`;
    if (clockHour >= 170) finish(); else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- Report ----------
/** Words for a suggested change to `from`. */
function advice(best, from) {
  if (!best) return ['No better single change', 'No other single change would have done clearly better this week.'];
  const p = best.part, name = p.name.toLowerCase().replace('cdn', 'CDN');
  const what = p.options ? `Setting ${name} to ${p.id === 'db' ? p.options[best.to] : p.options[best.to].toLowerCase()}`
    : `Running ${best.to} ${best.to === 1 ? name.replace(/s$/, '') : name}${best.infra.lb && p.id === 'servers' && !from.lb ? ' behind a load balancer' : ''}${best.infra.sync && !from.sync ? ' with sync replication' : ''}`;
  const trust = Math.round(best.trust);
  return [`${what} would have been better`, `On the same week, that change gives ${rupees(Math.abs(best.profit))} ${best.profit >= 0 ? 'more' : 'less'} profit${trust ? ` and ${Math.abs(trust)} points ${trust > 0 ? 'more' : 'less'} trust` : ''}.`];
}
const signed = (n, digits = 1) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(digits)}`;

function report() {
  const { before, state, plan: infra } = game, world = worldOf(state.worldId);
  const events = eventsOf(before), event = events[before.week], upcoming = events[state.week];
  const { report: r } = simulateWeek(world, before, infra, event);
  const first = bestAlternative(world, before, infra, event);
  const [title, text] = advice(first, infra);
  const over = state.status !== 'playing' || state.week >= weeksIn(state);
  const log = incidentLog(r.hours, infra);
  const real = (h) => h.load.static + h.load.read + h.load.write + h.load.ai;
  const busiest = r.hours.reduce((a, b) => (real(b) > real(a) + 1e-6 ? b : a)).hour;
  // Open the replay on the worst hour, or the busiest one if nothing failed.
  const worst = r.worst.ok < 0.985 ? r.worst.hour : busiest;
  const row = (name, value, tone = '') => `<dt>${name}</dt><dd class="${tone}">${value}</dd>`;
  const parts = PARTS.filter((p) => world.parts.includes(p.id));
  const groups = world.ai ? ['AI', 'Traffic', 'Data', 'Reliability'] : ['Traffic', 'Data', 'Reliability'];

  panel.innerHTML = `<div><h2>${uptime(r.ok)} of requests served</h2><p class="lead">${diagnosis(r, world, infra)}</p></div>
    <div><div id="weekchart">${weekChart(r.hours, world.latencyTarget)}</div><div id="replay"><label class="soft" for="scrub">Drag to replay any hour: <b id="hour"></b></label><input type="range" id="scrub" min="0" max="167" value="${worst}">
      <div class="helpers">${worst !== busiest ? `<button class="link" data-jump="${worst}">Worst hour</button>` : ''}<button class="link" data-jump="${busiest}">Peak hour</button></div></div></div>
    <section class="tip"><h3>${title}</h3><p>${text}</p><div class="actions">${first ? '<button class="main" id="try">Try this change</button>' : ''}<button class="link" id="edit">Edit the setup myself</button></div></section>
    <section id="lab" class="stack" hidden><h3>Try it on the same week</h3><p class="soft">Nothing here changes your real result.</p>
      ${segment('view', ['What you ran', 'Your edit'], 1)}
      <div class="compare" role="status"></div><div id="more"></div><p class="soft" id="labdays"></p>
      ${groups.map((g) => `<div class="group"><h3>${g}</h3>${parts.filter((p) => p.group === g).map((p) => partRow(p, infra)).join('')}</div>`).join('')}
      <div class="helpers"><button class="link" id="undo">Undo my edits</button><button class="link" id="shut">Close</button></div></section>
    <dl class="rows">${row('Revenue', rupees(r.revenue))}${row('Lost to errors and slowness', rupees(r.lost), r.lost > r.revenue * 0.05 ? 'bad' : '')}${row('Infrastructure and team', rupees(-r.running))}${row(world.ai ? 'Model calls and usage' : 'Bandwidth and usage', rupees(-r.metered))}
      <dt class="sum">Profit</dt><dd class="sum ${r.profit < 0 ? 'bad' : ''}">${rupees(r.profit)}</dd>${row('Trust', signed(r.trustChange), r.trustChange < 0 ? 'bad' : '')}${r.stale > 1 ? row('Trust lost to stale data', `−${r.stale.toFixed(1)}`, 'bad') : ''}${r.dropped ? row('Trust lost to missing writes', `−${r.dropped.toFixed(1)}`, 'bad') : ''}${row('Users', `${signed(r.growth * 100, 0)}%`, r.growth < 0 ? 'bad' : '')}</dl>
    <div class="stack"><h3>What this week teaches</h3><p>${event.lesson}</p>${event.second ? `<p>${event.hidden ? `<b>The surprise was: ${event.second.title}.</b> ` : ''}${event.second.lesson}</p>` : ''}</div>
    ${log.length ? `<div class="stack"><h3>Incident log</h3><ol class="log">${log.map((l) => `<li><time>${clock(l.hour)}</time><span class="${l.tone}">${l.text}</span></li>`).join('')}</ol></div>` : ''}`;

  // `game.trial` is the edited copy of this week's setup, or null while the lab is closed.
  let hour = worst, view = 1, shown = r, tried = r, further = null;
  const nextLabel = state.practice && over ? 'Finish practice' : over ? 'See result' : 'Plan next week';
  const leave = (change = {}) => (state.practice && over ? go('lessons', { done: { ...game.done, practice: true }, state: null, plan: null, trial: null })
    : go(over ? 'end' : 'plan', { trial: null, ...change }));

  const look = () => {
    const h = shown.hours[hour];
    diagram.set(world, shown === r ? infra : game.trial, h);
    setProgress(panel, hour, true);
    $('#hour').textContent = clock(hour);
    const failing = (x) => Math.round((1 - x.hours[hour].ok) * 100);
    caption.innerHTML = `${h.ok < 0.985 ? `<span class="bad">${Math.max(1, failing(shown))}% failing</span>, ` : ''}${describe(world, h)}`;
    if (game.trial) compare();
  };
  const compare = () => {
    const a = r.hours[hour], b = tried.hours[hour];
    const line = (name, x, y, format, higherIsBetter = true) => {
      const same = format(x) === format(y) || (format(x).endsWith('ms') && Math.abs(y - x) < x * 0.1);
      return `<span>${name}</span><span>${format(x)}</span><b class="${same ? '' : (y > x) === higherIsBetter ? 'good' : 'bad'}">${format(y)}</b>`;
    };
    $('.compare').innerHTML = `<span></span><span>You ran</span><span>Your edit</span>
      ${line(`Served, ${clock(hour)}`, a.ok, b.ok, (n) => `${Math.floor(n * 100 + 1e-6)}%`)}${line(`Response, ${clock(hour)}`, a.latency, b.latency, (n) => `${Math.round(n)} ms`, false)}
      ${line('Served, all week', r.ok, tried.ok, uptime)}${line('Costs', r.running + r.metered, tried.running + tried.metered, rupees, false)}${line('Profit', r.profit, tried.profit, rupees)}${line('Trust', r.trustChange, tried.trustChange, (n) => signed(n))}`;
  };
  const display = (next) => {
    const last = shown;
    shown = next;
    morphChart($('#weekchart'), last.hours, next.hours, world.latencyTarget, slowestOf(world.latencyTarget, r.hours, tried.hours), calmMotion.matches);
    look();
  };
  const bottom = () => {
    const edited = game.trial && effortBetween(infra, game.trial) + effortBetween(game.trial, infra) + Math.abs(game.trial.servers - infra.servers) + Math.abs(game.trial.ttl - infra.ttl) > 0;
    const profit = tried.profit - r.profit, trust = tried.trustChange - r.trustChange;
    setBar(edited ? `Profit with your edit: <b class="${profit < 0 ? 'bad' : 'good'}">${profit >= 0 ? '+' : ''}${rupees(profit)}</b><br>Trust ${signed(trust)}` : over ? 'That was the last week' : `Up next, week ${state.week + 1} of ${weeksIn(state)}`, nextLabel, () => leave());
    const more = $('#more');
    if (!game.trial) return;
    const [name, detail] = advice(further, game.trial);
    const fits = effortBetween(infra, game.trial) <= state.effort;
    more.innerHTML = `<div class="news"><h3>${further ? `Next: ${name[0].toLowerCase()}${name.slice(1)}` : 'This is as good as single changes get'}</h3><p>${further ? detail : 'No further change would have done clearly better.'}</p>${further ? '<button class="link" id="trymore">Try this too</button>' : ''}</div>
      ${edited && !over ? `<div class="carry"><button class="choice" id="carry" ${fits ? '' : 'disabled'}>Start next week's plan with this setup</button><p class="soft">${fits ? `Takes ${effortBetween(infra, game.trial)} of next week's ${state.effort} engineering days. The news then is: ${upcoming.title}.` : 'This needs more engineering days than you have next week.'}</p></div>` : ''}`;
  };
  /** Recalculate after any edit. */
  const refresh = () => {
    const trial = game.trial;
    $('#lab').hidden = !trial;
    if (trial) {
      tried = simulateWeek(world, before, trial, event).report;
      further = bestAlternative(world, before, trial, event);
      syncRows(trial, infra, (id, to) => effortBetween(before.infra, { ...trial, [id]: to }) <= before.effort);
      $('#labdays').textContent = `Edits use the same limit you had: ${effortBetween(before.infra, trial)} of ${before.effort} engineering days.`;
      moveSegment($('[data-seg=view]'), view);
    } else { tried = r; view = 1; }
    display(view ? tried : r);
    bottom();
    save();
  };
  const reveal = () => {
    const top = scrollY + $('#lab').getBoundingClientRect().top - (innerWidth < 880 ? stage.offsetHeight + 14 : 24);
    scrollTo({ top, behavior: calmMotion.matches ? 'auto' : 'smooth' });
  };
  const change = (setupNow, scroll) => { game.trial = setupNow; view = 1; refresh(); if (scroll) reveal(); };

  $('#scrub').oninput = ({ target }) => { hour = Number(target.value); look(); };
  panel.onclick = ({ target }) => {
    const hit = (selector) => target.closest(selector);
    const jump = hit('[data-jump]'), side = hit('[data-seg=view] button');
    if (jump) { hour = Number(jump.dataset.jump); $('#scrub').value = hour; look(); return; }
    if (hit('#try')) return change({ ...first.infra }, true);
    if (hit('#edit')) return change(game.trial ?? { ...infra }, true);
    if (hit('#trymore')) return change({ ...further.infra });
    if (hit('#undo')) return change({ ...infra });
    if (hit('#shut')) return change(null);
    if (hit('#carry')) return leave({ plan: { ...game.trial } });
    if (side) { view = Number(side.dataset.n); moveSegment(side.parentElement, view); display(view ? tried : r); return; }
    if (game.trial) { const edited = rowClick(target, game.trial); if (edited) change(edited); }
  };
  showStats(state, before.week);
  refresh();
  coachEnters();
}

// ---------- End ----------
function end() {
  const { state, history } = game, world = worldOf(state.worldId), mine = session;
  const worth = companyValue(state);
  const title = { bankrupt: 'You ran out of money', abandoned: 'Your users gave up on you', playing: 'You made it through eight weeks' }[state.status];
  const text = { bankrupt: 'Costs grew faster than revenue. Look for parts that sat below 30% busy, and for usage bills that grow with traffic.',
    abandoned: 'Trust hit the floor. Before each week, name the first part that will break, and spend your engineering days there.',
    playing: `${world.name}, ${levelOf(state.levelId).name} level.` }[state.status];
  panel.innerHTML = `<div><h2>${title}</h2><p class="lead">${text}</p></div>
    <div class="stack"><h3>Company value</h3><div class="versus"><div class="you"><span>You</span><b>${rupees(worth)}</b><i></i></div><div class="them"><span>Autopilot, which could see every week coming</span><b>Playing your events…</b><i></i></div></div><p id="verdict" role="status"></p></div>
    <div class="stack"><h3>Your weeks</h3><dl class="rows">${history.map((h, i) => `<dt>${i + 1}. ${h.title}</dt><dd class="${h.ok < 0.98 ? 'bad' : ''}">${uptime(h.ok)}, ${rupees(h.profit)}</dd>`).join('')}</dl></div>
    <button class="link" id="again" style="justify-self:start">Choose another company</button>`;
  $('#again').onclick = () => go('home');
  showStats(state, state.week - 1);
  diagram.set(world, state.infra, tick(world, state.infra, trafficFor(world, state.users)));
  caption.textContent = 'Your final architecture';
  setBar('Same events, new decisions', 'Try again', () => {
    const fresh = newGame(state.worldId, state.startId, state.levelId, state.seed);
    go('plan', { state: fresh, plan: { ...fresh.infra }, before: null, history: [], tips: 3, tip: null });
  });
  setTimeout(() => {
    const rival = companyValue(rivalRun(state.worldId, state.startId, state.levelId, state.seed));
    if (mine !== session) return;
    const top = Math.max(worth, rival, 1), share = worth / Math.max(rival, 1);
    $('.them b').textContent = rival ? rupees(rival) : 'Did not survive';
    $('.you i').style.width = `${(worth / top) * 100}%`; $('.them i').style.width = `${(rival / top) * 100}%`;
    $('#verdict').textContent = !worth ? (rival ? 'These weeks were survivable. Try again with the same events.' : 'Even the autopilot failed on these weeks.')
      : share >= 1 ? 'You beat it. That takes planning ahead, which it cannot do.' : share > 0.8 ? 'Very close to optimal.' : share > 0.5 ? 'Solid. The gap is mostly weeks where one part was too small or too big.' : 'You survived, but growth suffered. Protect trust early, because it compounds.';
  }, 500);
}

// ---------- Guide and start-up ----------
const guide = $('#guide');
guide.innerHTML = `<div class="top"><h2>Guide</h2><button class="text" id="close">Close</button></div>
  <button class="link" id="retour">Take the tour again</button>
  <h3>The numbers</h3><dl><dt>Busy %</dt><dd>Load divided by capacity. Response time doubles at 50% and is ten times slower at 90%. Above 100%, requests fail.</dd>
  <dt>Trust</dt><dd>Falls with failures, slowness, stale or lost data. It decides how fast users grow. At 5% the company is finished.</dd>
  <dt>Engineering days</dt><dd>Your team's time each week. Adding or upgrading most parts uses it. Shrinking and removing is free. Unused days do not carry over.</dd>
  <dt>Company value</dt><dd>Your score: cash, plus ₹10 for each user, reduced by missing trust.</dd></dl>
  ${['Traffic', 'Data', 'Reliability', 'AI'].map((g) => `<h3>${g}</h3><dl>${PARTS.filter((p) => p.group === g).map((p) => `<dt>${p.name}</dt><dd>${p.what} ${p.trade}</dd>`).join('')}</dl>`).join('')}`;
document.addEventListener('click', ({ target }) => { const id = target.closest('[data-learn]')?.dataset.learn; if (id) explain(id, { list: [id] }); });
// ---------- Tours ----------
/** The tour for the screen we are on, if it has one. */
const tourHere = () => (MENUS.includes(game.screen) ? 'hello' : game.screen === 'build' && game.buildId !== 'sandbox' ? 'board' : game.screen === 'plan' && !game.state.practice ? 'company' : null);
function tour(id) {
  const from = game.screen;
  if (id === 'board') return runTour(boardTour());
  if (id === 'company') return runTour(companyTour(), () => scrollTo(0, 0));
  const show = (screen) => { if (game.screen !== screen) go(screen); };
  runTour(helloTour({
    show, levels: BUILD_LEVELS.length, companies: WORLDS.length, ideas: CONCEPTS.length,
    start: (to) => { if (to === 'build') go('build', { buildId: BUILD_LEVELS[0].id }); else show(to ?? from); },
  }), () => show(from));
}
/** Offer a tour the first time a screen opens, once it has been drawn. */
function offerTour() {
  const id = tourHere(), mine = session;
  if (id !== 'board' && id !== 'company') return;
  setTimeout(() => { if (mine === session && !document.querySelector('dialog[open]') && firstTime(id)) tour(id); }, calmMotion.matches ? 60 : 650);
}
$('#retour').onclick = () => { guide.close(); tour(tourHere()); };
$('#help').onclick = () => { $('#retour').hidden = !tourHere(); guide.showModal(); };
$('#close').onclick = () => guide.close();
guide.onclick = (e) => e.target === guide && guide.close();
$('#quit').onclick = () => { if (game.screen === 'shared') { quitFriends(); friendsView = null; go('friends'); return; } go(game.screen === 'build' ? 'builds' : game.screen === 'learn' || game.state?.practice ? 'lessons' : 'home', game.state?.practice ? { state: null, plan: null } : {}); };

function boot(live) {
  let saved = live;
  try { saved ??= JSON.parse(localStorage.getItem(KEY)); } catch { /* nothing saved */ }
  game = { ...FRESH, ...saved };
  // People who come by a friend's link get straight to it. So does anybody who has played before.
  const fresh = !saved;
  if (followLink()) return;
  try { SCREENS[game.screen](); $('#quit').hidden = MENUS.includes(game.screen); document.body.classList.toggle('menu', MENUS.includes(game.screen)); } catch { game = { ...FRESH }; builds(); }
  if (fresh && firstTime('hello')) tour('hello');
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => game);
if (hot?.ready) hot.ready((data) => boot(data?.screen ? data : null));
else boot(null);
