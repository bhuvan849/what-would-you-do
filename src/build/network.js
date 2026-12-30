// Simulates ANY network the player draws. Cables have no direction: each device
// knows which neighbours it needs for each kind of request.
//
// One function, `visit`, walks a request through the network. It is used twice:
//  - with a rate, to spread load over every possible path (the simulation)
//  - with a recorder, to follow one single request (the trace and the dots)

import { DEVICES, baseMs, canLink, capacityOf, costOf } from './devices.js';

export const KINDS = {
  static: { name: 'File', plural: 'Files' }, read: { name: 'Read', plural: 'Reads' }, write: { name: 'Write', plural: 'Writes' },
  search: { name: 'Search', plural: 'Searches' }, live: { name: 'Live message', plural: 'Live messages' },
  ask: { name: 'AI question', plural: 'AI questions' }, act: { name: 'AI action', plural: 'AI actions' }, bot: { name: 'Bot', plural: 'Bots' },
};
const HIT = [0.5, 0.75, 0.92];
const MODEL = { quality: [0.62, 0.76, 0.86], price: [1, 2.5, 8] };
const TOPK = { quality: [0.06, 0.1, 0.11], tokens: [1.5, 2.5, 5] };
const STYLE = { skill: [0.93, 0.97, 0.99], tokens: [2, 5, 9], ms: [1.6, 3, 4.5], askTokens: [1, 2, 4], askQuality: [0, 0.02, 0.04] };
const TOKEN_PRICE = 480;       // rupees a week for one token unit a second
const QUEUE_LIMIT = 60000;     // jobs a queue can hold
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export const freshState = () => ({ util: {}, warm: {}, backlog: {}, drain: {} });

function indexOf(net) {
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const near = new Map(net.nodes.map((n) => [n.id, []]));
  for (const [a, b] of net.wires) {
    const p = nodes.get(a), q = nodes.get(b);
    if (!p || !q || !canLink(p.type, q.type)) continue;
    near.get(a).push(q); near.get(b).push(p);
  }
  return { nodes, near: (n, ...types) => near.get(n.id).filter((m) => types.includes(m.type)) };
}

/** Build the request walker for this network and moment. */
function walker(net, state, flags, sink, rec) {
  const { near } = indexOf(net);
  const down = (n) => n.off || (n.type === 'llm' && flags.outage && !n.cfg.provider);
  const util = (n) => state.util[n.id] ?? 0;
  const fail = (note) => ({ ok: 0, ms: 0, note });
  /** The share that continues: a fraction for the simulation, 0 or 1 for a trace. */
  const share = (p) => (rec ? (rec.random() < p ? 1 : 0) : p);
  const say = (note) => { if (rec?.events.length) rec.events.at(-1).note = note; };

  /** Send `rate` from one device to a group of equal targets. */
  function call(from, targets, kind, rate, aware = true, extra) {
    if (!targets.length) return fail('Nowhere to go');
    let group = aware ? targets.filter((t) => !down(t)) : targets;
    if (!group.length) { if (rec) visit(from, targets[0], kind, rate, extra); return fail('Everything here is down'); }
    if (rec) {
      const total = group.reduce((s, t) => s + capacityOf(t), 0);
      let dice = rec.random() * total;
      group = [group.find((t) => (dice -= capacityOf(t)) <= 0) ?? group[0]];
    }
    const total = group.reduce((s, t) => s + capacityOf(t), 0);
    const sum = { ok: 0, ms: 0, quality: 0 };
    for (const t of group) {
      const part = Number.isFinite(total) ? capacityOf(t) / total : 1 / group.length;
      const r = visit(from, t, kind, rate * part, extra);
      sum.ok += r.ok * part; sum.ms += r.ms * part; sum.quality += (r.quality ?? 0) * part;
    }
    return sum;
  }

  /** One device handles a request, then whatever it needs from others. */
  function visit(from, n, kind, rate, extra) {
    const event = rec && { from: from?.id, to: n.id, kind: extra?.as ?? kind, ms: 0, note: '', fail: false };
    if (rec) rec.events.push(event);
    if (down(n)) { if (rec) { event.fail = true; event.note = 'Device is down'; } return fail(); }
    sink.wire(from, n, rate);
    sink.load(n, rate * unitsFor(n, kind, extra));
    const u = util(n);
    const own = { ok: u > 1 ? 1 / u : 1, ms: baseMs(n) / (1 - Math.min(u, 0.95)) };
    if (rec) {
      event.ms = own.ms;
      if (rec.random() > own.ok) { event.fail = true; event.note = `Overloaded at ${Math.round(u * 100)}%`; return fail(); }
    }
    const next = (HANDLERS[n.type] ?? (() => ({ ok: 1, ms: 0 })))(n, kind, rate * own.ok, extra);
    return { ok: own.ok * next.ok, ms: own.ms + next.ms, quality: next.quality ?? 0 };
  }

  function unitsFor(n, kind, extra) {
    if (n.type === 'app') return kind === 'ask' || kind === 'act' ? 4 : kind === 'live' ? (extra?.pushed ? 0.05 : 6) : 1;
    if (n.type === 'db' || n.type === 'replica') return kind === 'write' ? 3 : kind === 'search' ? 15 : 1;
    if (n.type === 'llm' || n.type === 'gpu') return extra?.steps ?? 1;
    return 1;
  }

  const door = (n, kind) => {
    if (kind === 'live' && n.type === 'client' && near(n, 'socket').length) return near(n, 'socket');
    for (const type of kind === 'static' && n.type === 'client' ? ['cdn', 'waf', 'lb', 'app'] : kind === 'static' && n.type === 'cdn' ? ['storage', 'waf', 'lb', 'app'] : n.type === 'client' ? ['waf', 'lb', 'app', 'cdn'] : ['waf', 'lb', 'app']) {
      const found = near(n, type).filter((m) => !(n.type === 'waf' && m.type === 'waf'));
      if (found.length) return found;
    }
    return [];
  };

  const HANDLERS = {
    client: (n, kind, rate) => { const to = door(n, kind); return call(n, to, kind, rate, to[0]?.type === 'socket'); }, // live clients reconnect by themselves
    socket: (n, kind, rate) => {
      const all = net.nodes.filter((m) => m.type === 'socket' && !down(m) && near(m, 'client').length);
      const total = all.reduce((sum, m) => sum + m.cfg.copies, 0), hub = near(n, 'pubsub').filter((p) => near(p, 'app').length);
      const from = hub.length ? hub : near(n, 'app');
      if (!from.length) return fail('Not connected to anything that sends messages');
      const source = call(n, from, kind, rate, true, { pushed: true });
      if (hub.length || total < 2) { say('Pushed to the user at once'); return source; }
      const found = share(1 / total);
      say(found ? 'Pushed to the user at once' : 'The user is connected to another copy');
      return { ok: source.ok * found, ms: source.ms };
    },
    pubsub: (n, kind, rate, extra) => call(n, near(n, 'app'), kind, rate, true, extra),
    cdn: (n, kind, rate) => {
      if (kind !== 'static') return call(n, door(n, kind), kind, rate, false);
      const miss = share(0.05);
      say(miss ? 'Not at the edge yet, asking the origin' : 'Served from the edge');
      if (!miss) return { ok: 1, ms: 0 };
      const origin = call(n, door(n, kind), kind, rate * miss, false);
      return { ok: 1 - miss + miss * origin.ok, ms: miss * origin.ms };
    },
    waf: (n, kind, rate) => {
      const pass = kind === 'bot' ? share(0.1) : 1;
      if (kind === 'bot') say(pass ? 'Looked human enough, let through' : 'Blocked');
      if (!pass) return { ok: 1, ms: 0 };
      return call(n, near(n, 'lb').length ? near(n, 'lb') : near(n, 'app'), kind, rate * pass, false);
    },
    lb: (n, kind, rate) => { say('Picking a healthy server'); return call(n, near(n, 'app'), kind, rate); },
    app: (n, kind, rate, extra) => {
      if (kind === 'static') { say('Sending the file itself'); return { ok: 1, ms: 40 }; }
      if (kind === 'read' || kind === 'bot') return readData(n, rate);
      if (kind === 'write') return writeData(n, rate);
      if (kind === 'search') {
        const index = near(n, 'search').filter((i) => near(i, 'db').length);
        if (index.some((i) => !down(i))) { const r = call(n, index, kind, rate); say('Found in the index'); return r; }
        const r = scan(n, rate); say('Scanned the whole table'); return r;
      }
      if (kind === 'live') {
        if (extra?.pushed) return { ok: 1, ms: 0 };
        say('No live connection, so the app keeps asking');
        const r = readData(n, rate); return { ok: r.ok, ms: r.ms + 2500 };
      }
      const agents = near(n, 'agent');
      if (agents.length) return call(n, agents, kind, rate, true, { app: n });
      say(kind === 'act' ? 'No agent runtime, it can only reply' : '');
      return think(n, [n], kind, rate, null);
    },
    agent: (n, kind, rate, extra) => think(n, [n, extra.app], kind, rate, n.cfg.mode),
    gateway: (n, kind, rate, extra) => {
      const models = near(n, 'llm', 'gpu');
      const alive = models.filter((m) => !down(m));
      if (!alive.length) { if (rec && models[0]) visit(n, models[0], kind, rate, extra); return fail(); }
      const strength = (m) => (m.type === 'gpu' ? 0.7 : MODEL.quality[m.cfg.size]);
      if (n.cfg.mode === 1 && alive.length > 1) {
        const order = [...alive].sort((a, b) => strength(a) - strength(b));
        const easy = share(0.65), low = order[0], high = order.at(-1);
        say(easy ? 'Easy question, using the cheaper model' : 'Hard question, using the best model');
        const a = easy ? visit(n, low, kind, rate * easy, { ...extra, easy: true }) : { ok: 0, ms: 0, quality: 0 };
        const b = easy < 1 ? visit(n, high, kind, rate * (1 - easy), extra) : { ok: 0, ms: 0, quality: 0 };
        return { ok: a.ok * easy + b.ok * (1 - easy), ms: a.ms * easy + b.ms * (1 - easy), quality: a.quality * easy + b.quality * (1 - easy) };
      }
      say(alive.length < models.length ? 'One model is down, using another' : 'Sharing calls between the models');
      return call(n, alive, kind, rate, true, extra);
    },
    llm: (n, kind, rate, { tokens, easy }) => {
      sink.tokens(rate * tokens * MODEL.price[n.cfg.size]);
      say(`Writing the answer, ${tokens.toFixed(1)} times the tokens of a plain question`);
      return { ok: 1, ms: tokens * 60, quality: MODEL.quality[n.cfg.size] + (easy ? 0.14 - n.cfg.size * 0.05 : 0) + (n.cfg.tuned ? (flags.docs ? -0.25 : 0.05) : 0) };
    },
    gpu: (n, kind, rate, { tokens, easy }) => { say('Answering on your own hardware'); return { ok: 1, ms: tokens * 90, quality: 0.7 + (easy ? 0.1 : 0) }; },
    queue: (n) => { say('Accepted, a worker will save it'); return { ok: (state.backlog[n.id] ?? 0) < QUEUE_LIMIT ? 1 : 0.2, ms: 0 }; },
  };

  function readData(app, rate) {
    const caches = near(app, 'cache').filter((c) => !down(c));
    let miss = 1, ms = 0;
    if (caches.length) {
      const c = caches[0];
      const looked = call(app, caches, 'read', rate);
      miss = share(1 - HIT[c.cfg.ttl] * (state.warm[c.id] ?? 1) * looked.ok);
      ms = looked.ms;
      say(miss ? 'Miss' : 'Hit, answered from memory');
      if (!miss) return { ok: 1, ms };
    }
    const primary = near(app, 'db'), copies = near(app, 'replica').filter((r) => near(r, 'db').length);
    const alive = copies.filter((c) => !down(c));
    if (!primary.length && !alive.length) return fail('No database');
    const fromCopies = alive.length ? (primary.some((p) => !down(p)) ? 0.8 : 1) : 0;
    const toCopies = rec ? share(fromCopies) : fromCopies;
    const a = toCopies ? call(app, alive, 'read', rate * miss * toCopies) : { ok: 0, ms: 0 };
    const b = toCopies < 1 ? call(app, primary, 'read', rate * miss * (1 - toCopies)) : { ok: 0, ms: 0 };
    const ok = a.ok * toCopies + b.ok * (1 - toCopies);
    return { ok: 1 - miss + miss * ok, ms: ms + miss * (a.ms * toCopies + b.ms * (1 - toCopies)) };
  }

  /** Text search without an index: heavy, and the cache cannot help. */
  function scan(app, rate) {
    const copies = near(app, 'replica').filter((r) => !down(r) && near(r, 'db').length);
    const targets = copies.length ? copies : near(app, 'db');
    return targets.length ? call(app, targets, 'search', rate) : fail('No database');
  }

  /** The primary, or a connected replica promoted in its place. */
  function writable(n) {
    const primaries = near(n, 'db');
    if (primaries.some((p) => !down(p))) return primaries.filter((p) => !down(p));
    return near(n, 'replica').filter((r) => !down(r) && near(r, 'db').length);
  }
  function writeData(app, rate) {
    const queues = near(app, 'queue').filter((q) => near(q, 'worker').some((w) => writable(w).length || near(w, 'db').some((d) => near(d, 'replica').some((r) => !down(r)))));
    if (queues.length) return call(app, queues, 'write', rate);
    const targets = writable(app);
    return targets.length ? call(app, targets, 'write', rate) : call(app, near(app, 'db'), 'write', rate, false);
  }

  /** Answer an AI request. `style` is the agent mode, or null without an agent. */
  function think(host, hosts, kind, rate, style) {
    const have = (...types) => [...new Set(hosts.flatMap((h) => near(h, ...types)))].filter((n) => !down(n));
    let ok = 1, ms = 0, go = 1, tokens = 1, quality = 0;
    const use = (devices, r = rate) => { const x = call(host, devices, kind, r); ok *= x.ok; ms += x.ms * go; return x; };

    const guards = have('guard');
    if (guards.length) { use(guards); say('Prompt checked'); }
    if (flags.injection && !guards.length) quality -= 0.35;

    const embed = have('embed');
    const vectors = have('vector'), semantic = have('semcache');
    if (embed.length && (vectors.length || semantic.length)) { use(embed); say('Question turned into a vector'); }
    if (embed.length && semantic.length && kind === 'ask') {
      use(semantic);
      go = share(0.7);
      say(go ? 'Nothing similar asked before' : 'Same meaning as an earlier question, reusing the answer');
      if (!go) return { ok, ms, quality: 0.85 };
    }
    const work = rate * go;
    if (embed.length && vectors.length) {
      const v = vectors[0];
      use(vectors, work);
      say(`Found the ${['3', '8', '20'][v.cfg.topk]} closest passages`);
      const fresh = vectors.some((x) => near(x, 'docs').some((d) => !down(d) && near(d, 'embed').length));
      quality += TOPK.quality[v.cfg.topk] + (v.cfg.index ? 0 : 0.02) - (flags.docs && !fresh ? 0.3 : 0);
      tokens = TOPK.tokens[v.cfg.topk];
      const rerank = have('rerank');
      if (rerank.length) { use(rerank, work); say('Kept only the best passages'); quality += 0.06; tokens *= 0.6; }
    } else quality -= 0.2; // it knows nothing about your company
    const memory = have('memory');
    if (memory.length) { use(memory, work); say('Loaded the conversation so far'); quality += 0.04; tokens += 0.3; }

    let steps = 1, slow = 1, skill = 1;
    if (kind === 'act') {
      const tools = have('tool');
      if (style === null || !tools.length) skill = 0.15;
      else {
        steps = STYLE.tokens[style]; slow = STYLE.ms[style]; skill = STYLE.skill[style];
        use(tools, work); say('Action carried out');
      }
    } else if (style !== null) { steps = STYLE.askTokens[style]; slow = steps > 1 ? STYLE.ms[style] * 0.7 : 1; quality += STYLE.askQuality[style]; }

    const doors = have('gateway');
    const models = doors.length ? doors : [...new Set(hosts.flatMap((h) => near(h, 'llm', 'gpu')))];
    if (!models.length) return fail('No model connected');
    const answer = call(host, models, kind, work, doors.length > 0, { tokens: tokens * steps, steps });
    ms += answer.ms * slow * go;
    const solved = clamp(answer.quality + quality, 0.02, 0.97) * skill;
    return { ok: ok * (1 - go + go * answer.ok), ms, quality: (1 - go) * 0.85 + go * solved };
  }
  return { visit };
}

const nothing = { wire() {}, load() {}, tokens() {} };
const entry = (net) => net.nodes.find((n) => n.type === 'client');

/** Advance the whole network by one minute. `traffic` is requests a second by kind. */
export function step(net, traffic, state = freshState(), flags = {}) {
  let result, loads, wires, tokens, util = { ...state.util };
  const kinds = Object.keys(KINDS).filter((k) => traffic[k] > 0);
  const start = entry(net), { near } = indexOf(net);
  // Load depends on what survives upstream, so repeat until it settles.
  for (let round = 0; round < 7; round++) {
    loads = {}; wires = {}; tokens = 0; result = {};
    const sink = {
      wire: (a, b, r) => { if (a) { const key = [a.id, b.id].sort().join('|'); wires[key] = (wires[key] ?? 0) + r; } },
      load: (n, units) => { loads[n.id] = (loads[n.id] ?? 0) + units; },
      tokens: (t) => { tokens += t; },
    };
    for (const id in state.drain) loads[id] = (loads[id] ?? 0) + state.drain[id]; // workers writing
    const walk = walker(net, { ...state, util }, flags, sink);
    for (const k of kinds) result[k] = start ? walk.visit(null, start, k, traffic[k]) : { ok: 0, ms: 0, quality: 0 };
    for (const n of net.nodes) {
      const fresh = n.type === 'client' ? 0 : (loads[n.id] ?? 0) / capacityOf(n);
      util[n.id] = round ? (util[n.id] ?? 0) * 0.35 + fresh * 0.65 : fresh;
    }
  }

  // Queues fill with new writes and drain through workers into a database.
  const backlog = {}, drain = {}, warm = {};
  for (const q of net.nodes.filter((n) => n.type === 'queue')) {
    const waiting = state.backlog[q.id] ?? 0, incoming = (loads[q.id] ?? 0);
    let speed = 0;
    for (const w of near(q, 'worker').filter((x) => !x.off)) {
      let target = near(w, 'db').find((d) => !d.off) ?? near(w, 'replica').find((r) => !r.off) ?? near(w, 'db').flatMap((d) => near(d, 'replica')).find((r) => !r.off);
      if (!target) continue;
      const others = (loads[target.id] ?? 0) - (state.drain[target.id] ?? 0);
      const room = Math.max(0, capacityOf(target) * 0.9 - others) / 3;
      const take = Math.min(capacityOf(w), room, incoming + waiting / 60 - speed);
      drain[target.id] = (drain[target.id] ?? 0) + take * 3;
      const key = [q.id, w.id].sort().join('|'), key2 = [w.id, target.id].sort().join('|');
      wires[key] = (wires[key] ?? 0) + take; wires[key2] = (wires[key2] ?? 0) + take;
      util[w.id] = take / capacityOf(w);
      speed += take;
    }
    backlog[q.id] = clamp(waiting + (incoming - speed) * 60, 0, QUEUE_LIMIT);
    util[q.id] = backlog[q.id] / QUEUE_LIMIT;
  }
  for (const c of net.nodes.filter((n) => n.type === 'cache')) warm[c.id] = c.off ? 0 : (state.warm[c.id] ?? 1) + (1 - (state.warm[c.id] ?? 1)) * 0.12;

  const people = kinds.filter((k) => k !== 'bot'), total = people.reduce((s, k) => s + traffic[k], 0);
  const mean = (f) => (total ? people.reduce((s, k) => s + traffic[k] * f(result[k]), 0) / total : 0);
  const smart = people.filter((k) => k === 'ask' || k === 'act'), questions = smart.reduce((s, k) => s + traffic[k], 0);
  const plain = people.filter((k) => !smart.includes(k)), pages = plain.reduce((s, k) => s + traffic[k], 0);
  return {
    kinds: result, util, loads, wires,
    ok: total ? mean((r) => r.ok) : 1,
    ms: pages ? plain.reduce((s, k) => s + traffic[k] * result[k].ms, 0) / pages : 0,
    aiMs: questions ? smart.reduce((s, k) => s + traffic[k] * result[k].ms, 0) / questions : 0,
    quality: questions ? smart.reduce((s, k) => s + traffic[k] * result[k].quality * result[k].ok, 0) / questions : null,
    cost: net.nodes.reduce((s, n) => s + costOf(n), 0) + tokens * TOKEN_PRICE, tokenCost: tokens * TOKEN_PRICE,
    state: { util, warm, backlog, drain },
  };
}

/** Follow one request, hop by hop. Works on the state left by `step`. */
export function trace(net, kind, state, flags = {}, random = Math.random) {
  const start = entry(net), rec = { events: [], random };
  if (!start) return { events: [], ok: false, ms: 0 };
  const r = walker(net, state, flags, nothing, rec).visit(null, start, kind, 1);
  const events = rec.events.slice(1);
  return { events, ok: r.ok > 0.5, ms: r.ms, quality: r.quality, note: events.length ? '' : 'The users are not connected to anything that can answer.' };
}

/** Run for a while. `wave(minute)` can change the traffic. Returns the worst minute after warm-up. */
export function settle(net, traffic, flags = {}, minutes = 24, wave) {
  let state = freshState(), worst = null, last;
  for (let t = 0; t < minutes; t++) {
    const m = wave?.(t) ?? {};
    last = step(net, Object.fromEntries(Object.entries(traffic).map(([k, v]) => [k, v * (m[k] ?? 1)])), state, flags);
    state = last.state;
    if (t > 2 && (!worst || last.ok < worst.ok)) worst = last;
  }
  return { last, worst };
}

/** Chaos test: switch off one thing at a time. Returns the devices you cannot lose. */
export function weakPoints(net, traffic, flags = {}) {
  const weak = [];
  for (const n of net.nodes) {
    if (DEVICES[n.type].managed || n.type === 'client') continue;
    const broken = structuredClone(net), victim = broken.nodes.find((x) => x.id === n.id);
    if ((n.cfg.copies ?? 1) > 1) victim.cfg.copies -= 1; else victim.off = true;
    if (settle(broken, traffic, flags, 10).last.ok < 0.9) weak.push(n);
  }
  return weak;
}

/** Plain-language problems with the wiring, for the device panel. */
export function lint(net) {
  const { near } = indexOf(net), list = [];
  const add = (n, text) => list.push({ id: n.id, text });
  for (const n of net.nodes) {
    const has = (...types) => near(n, ...types).length > 0;
    if (n.type === 'client') { if (!has('cdn', 'waf', 'lb', 'app', 'socket')) add(n, 'Users are not connected to anything yet.'); continue; }
    if (!net.wires.some((w) => w.includes(n.id))) { add(n, 'Not cabled to anything.'); continue; }
    if (['cdn', 'waf'].includes(n.type) && !has('lb', 'app', 'storage', 'waf')) add(n, 'Nothing behind it to forward requests to.');
    if (n.type === 'lb' && !has('app')) add(n, 'Has no app servers to choose from.');
    if (n.type === 'search' && !has('db')) add(n, 'Cable it to the database, or it has nothing to search.');
    if (n.type === 'socket' && !has('app', 'pubsub')) add(n, 'Connect it to an app server or pub/sub, where messages come from.');
    if (n.type === 'socket' && !has('pubsub') && net.nodes.filter((m) => m.type === 'socket').reduce((t, m) => t + m.cfg.copies, 0) > 1) add(n, 'Several gateways need pub/sub between them and the app.');
    if (n.type === 'pubsub' && !has('app')) add(n, 'No app server is publishing to it.');
    if (n.type === 'replica' && !has('db')) add(n, 'Cable it to a database, or it has no data.');
    if (n.type === 'queue' && !has('worker')) add(n, 'Nobody is taking jobs out. Add a worker.');
    if (n.type === 'worker' && !has('db')) add(n, 'Has no database to write to.');
    if (n.type === 'vector' || n.type === 'semcache') {
      const hosts = near(n, 'app', 'agent');
      if (hosts.length && !hosts.some((h) => near(h, 'embed').length || near(h, 'app', 'agent').some((x) => near(x, 'embed').length))) add(n, 'Needs an embedding model on the same app server or agent.');
    }
    if (n.type === 'docs' && !(has('embed') && has('vector'))) add(n, 'Needs both the embedding model and the vector database.');
    if (n.type === 'agent' && !has('tool')) add(n, 'Can plan but not act. Connect a tools API.');
    if (n.type === 'agent' && !has('app')) add(n, 'Connect it to an app server to receive work.');
    if (n.type === 'gateway' && !has('llm', 'gpu')) add(n, 'Has no models behind it.');
  }
  for (const [a, b] of net.wires) {
    const p = net.nodes.find((n) => n.id === a), q = net.nodes.find((n) => n.id === b);
    if (p && q && !canLink(p.type, q.type)) list.push({ wire: [a, b], text: `${DEVICES[p.type].name} and ${DEVICES[q.type].name.toLowerCase()} have nothing to say to each other.` });
  }
  return list;
}
