// The live architecture diagram. One canvas, one animation loop.
// `set()` only changes targets; every frame moves positions, fill levels and
// opacity a little closer to them, so any change glides instead of jumping.

import { DEVICES } from './build/devices.js';

const FONT = 'Anek, system-ui, sans-serif';
// Which board device each part of the diagram looks like.
const LOOK = { users: 'client', cdn: 'cdn', limiter: 'waf', lb: 'lb', cache: 'cache', queue: 'queue', db: 'db', vector: 'vector', llm: 'llm' };
const icons = Object.fromEntries(Object.entries(LOOK).map(([id, type]) => [id, new Path2D(DEVICES[type].icon)]));
const toneOf = (id) => (id.startsWith('server') || id === 'users' ? 'compute' : id.startsWith('replica') ? 'data' : DEVICES[LOOK[id]]?.group.toLowerCase() ?? 'compute');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const mixColour = (a, b, k) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join()})`;

export function createDiagram(canvas) {
  const ctx = canvas.getContext('2d');
  const nodes = new Map();
  let edges = [], routes = [], dots = [], colours = {};
  let width = 0, height = 0, unit = 1, last = 0, debt = 0, flow = { rate: 0, kinds: [] };

  const probe = document.createElement('i');
  probe.hidden = true;
  canvas.after(probe);
  function readColours() {
    for (const name of ['bg', 'ink', 'soft', 'line', 'accent', 'warn', 'bad', 'edge', 'compute', 'data', 'models', 'ai']) {
      probe.style.color = `var(--${name})`;
      const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
      colours[name] = [r, g, b];
    }
  }
  function resize() {
    const box = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    width = box.width; height = box.height;
    unit = Math.max(0.82, Math.min(width / 560, height / 300, 1.45));
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  /** Describe the picture for this setup and this moment. */
  function set(world, infra, now) {
    const want = [];
    const add = (id, x, y, label, load, extra = {}) => want.push({ id, x, y, label, load, size: 34, ...extra });
    const f = now.faults;
    add('users', 0.075, 0.5, world.client, null);
    if (infra.cdn) add('cdn', 0.27, 0.17, 'CDN', null);
    if (infra.limiter) add('limiter', 0.205, 0.5, 'Limiter', null, { size: 30, above: true });
    if (infra.lb) add('lb', 0.335, 0.5, 'Balancer', null, { size: 30, above: true });

    // Servers are one cluster of small squares.
    const total = Math.max(now.fleet, infra.servers);
    const rows = Math.min(total, total > 15 ? 6 : total > 8 ? 5 : 4);
    const columns = Math.ceil(total / rows);
    for (let i = 0; i < total; i++) {
      const col = Math.floor(i / rows), inColumn = col === columns - 1 ? total - col * rows : rows;
      const used = infra.lb || i === 0;
      add(`server${i}`, 0.53, 0.5, '', used ? now.appUtil : 0, {
        size: 17, dx: (col - (columns - 1) / 2) * 23, dy: ((i % rows) - (inColumn - 1) / 2) * 23,
        dead: used && i >= now.alive && i < Math.max(now.fleet, 1) && (infra.lb > 0 || now.alive === 0), quiet: !used,
      });
    }
    add('servers', 0.53, 0.5, `${total} server${total > 1 ? 's' : ''}`, now.appUtil, { ghost: true, dy: rows * 11.5 + 2, text: now.alive ? null : 'down' });

    if (infra.cache) add('cache', 0.72, 0.17, 'Cache', now.cacheUtil, { text: `${Math.round(now.hit * 100)}% hits`, dead: !!f.cache && infra.cache === 1 });
    if (infra.queue) add('queue', 0.7, 0.83, 'Queue', now.backlogFull);
    const dbY = world.ai ? 0.8 : 0.5, dead = !!(f.db && !infra.replicas && !infra.shards) || !!(f.zone && !infra.zones);
    for (let i = 0; i < infra.replicas; i++) add(`replica${i}`, 0.9, dbY, '', now.dbUtil, { size: 16, dx: 32, dy: (i - (infra.replicas - 1) / 2) * 21, dead: !!(f.zone && !infra.zones) });
    add('db', world.ai ? 0.88 : 0.9, dbY, `${'SMLX'[infra.db - 1]}${infra.db === 4 ? 'L' : ''} database${infra.shards ? ` ×${2 ** infra.shards}` : ''}`, now.dbUtil, { size: 38, dead });
    if (world.ai) {
      if (infra.context === 1) add('vector', 0.71, 0.5, 'Vector store', null, { size: 30, text: 'RAG' });
      add('llm', 0.89, 0.22, `${['Small', 'Medium', 'Large'][infra.model]} model`, null, { size: 38, text: `${Math.round(now.quality * 100)}%`, dead: !!f.provider && !infra.fallback });
    }

    const seen = new Set(want.map((n) => n.id));
    for (const n of want) {
      const goal = { x: n.x, y: n.y, dx: n.dx ?? 0, dy: n.dy ?? 0, load: Math.min(1.2, n.load ?? 0), alpha: n.quiet ? 0.45 : 1, size: n.size, dead: n.dead ? 1 : 0 };
      const old = nodes.get(n.id);
      if (old) Object.assign(old, { goal, info: n });
      else nodes.set(n.id, { goal, info: n, now: still.matches ? { ...goal } : { ...goal, alpha: 0, size: n.size * 0.4, load: 0 } });
    }
    for (const [id, n] of nodes) if (!seen.has(id)) n.goal.alpha = 0, n.goal.size = 6;

    // Routes are lists of node ids. Edges are every hop used by a route.
    const door = ['users', infra.limiter && 'limiter', infra.lb && 'lb'].filter(Boolean);
    const inUse = infra.lb ? Math.max(1, now.fleet) : 1;
    const app = (i) => [...door, `server${i % inUse}`];
    const nodeFor = (i) => (infra.replicas && i % (infra.replicas + 1) ? `replica${(i % (infra.replicas + 1)) - 1}` : 'db');
    routes = {
      static: (i) => (infra.cdn && i % 20 ? ['users', 'cdn'] : app(i)),
      read: (i) => (infra.cache && Math.random() < now.hit ? [...app(i), 'cache'] : [...app(i), nodeFor(i)]),
      write: (i) => [...app(i), ...(infra.queue ? ['queue'] : []), 'db'],
      ai: (i) => [...app(i), ...(infra.context === 1 ? ['vector'] : []), 'llm'],
      bot: (i) => (infra.limiter && Math.random() < [0, 0.85, 0.98][infra.limiter] ? ['users', 'limiter'] : [...app(i), nodeFor(i)]),
    };
    const pairs = new Set();
    const link = (path) => path.forEach((id, i) => i && pairs.add(`${path[i - 1]}|${id}`));
    if (infra.cdn) link(['users', 'cdn']);
    link(door);
    link([door.at(-1), 'servers*']);
    if (infra.cache) link(['servers*', 'cache']);
    if (infra.queue) link(['servers*', 'queue', 'db']);
    link(['servers*', 'db']);
    if (world.ai) link(infra.context === 1 ? ['servers*', 'vector', 'llm'] : ['servers*', 'llm']);
    edges = [...pairs].map((p) => p.split('|').map((id) => (id === 'servers*' ? 'server*' : id)));

    const amounts = Object.entries(now.load).filter(([, v]) => v > 0);
    const sum = amounts.reduce((s, [, v]) => s + v, 0);
    const broken = now.appUtil > 1 || !now.alive || f.deploy || f.partner || now.alive < Math.min(inUse, now.fleet);
    flow = {
      rate: sum ? Math.min(64, 6 + Math.sqrt(sum) * 1.05) : 0,
      kinds: amounts.map(([k, v]) => [k, v / sum]),
      ok: { static: now.staticOk, read: now.readOk, write: now.writeOk, ai: now.chatOk, bot: 1 },
      failAt: broken ? 'server' : 'end',
    };
    canvas.setAttribute('aria-label', `${world.name}: ${total} servers at ${Math.round(now.appUtil * 100)}% load, database at ${Math.round(now.dbUtil * 100)}%, ${Math.round(now.ok * 100)}% of requests served.`);
  }

  let serial = 0;
  function spawn() {
    let pick = Math.random(), kind = flow.kinds[0][0];
    for (const [k, share] of flow.kinds) { kind = k; pick -= share; if (pick <= 0) break; }
    serial += 1;
    const path = routes[kind](serial);
    const fail = kind !== 'bot' && path.at(-1) !== 'cdn' && Math.random() > flow.ok[kind];
    if (fail && flow.failAt === 'server') {
      const cut = path.findIndex((id) => id.startsWith('server'));
      if (cut > 0) path.length = cut + 1;
    }
    dots.push({ path, t: 0, fail, bot: kind === 'bot', speed: 1.25 + Math.random() * 0.35, lane: (Math.random() - 0.5) * 7 });
  }

  const place = (id) => {
    const n = id === 'server*' ? nodes.get('servers') : nodes.get(id);
    if (!n) return null;
    const spread = id === 'server*' ? 0 : n.now.dy;
    return [n.now.x * width + (id === 'server*' ? 0 : n.now.dx) * unit, n.now.y * height + spread * unit];
  };
  /** A point on the curve between two nodes; leaves and arrives horizontally. */
  const along = (a, b, t) => {
    const mid = (a[0] + b[0]) / 2, u = 1 - t;
    return [u * u * u * a[0] + 3 * u * u * t * mid + 3 * u * t * t * mid + t * t * t * b[0],
      u * u * u * a[1] + 3 * u * u * t * a[1] + 3 * u * t * t * b[1] + t * t * t * b[1]];
  };
  const loadColour = (load) => (load < 0.7 ? mixColour(colours.accent, colours.accent, 0)
    : load < 0.95 ? mixColour(colours.accent, colours.warn, (load - 0.7) / 0.25)
      : mixColour(colours.warn, colours.bad, Math.min(1, (load - 0.95) / 0.08)));

  function drawNode(n) {
    const { now, info } = n;
    if (now.alpha < 0.01) return;
    const x = now.x * width + now.dx * unit, y = now.y * height + now.dy * unit;
    const s = now.size * unit, r = Math.min(9 * unit, s * 0.27);
    ctx.globalAlpha = now.alpha;
    const small = info.size < 20, tone = colours[toneOf(info.id)], dead = now.dead > 0.5, level = Math.min(1, now.load);
    const size = Math.max(12, 12 * unit);
    if (!info.ghost) {
      ctx.beginPath(); ctx.roundRect(x - s / 2, y - s / 2, s, s, r);
      ctx.fillStyle = mixColour(colours.bg, dead ? colours.line : tone, dead ? 0.4 : 0.13); ctx.fill();
      ctx.strokeStyle = dead || now.load > 1 ? mixColour(colours.bad, colours.bad, 0) : mixColour(colours.bg, tone, 0.5);
      ctx.lineWidth = dead || now.load > 1 ? 2 : 1.3; ctx.stroke();
      if (small && !dead) {
        // Servers and replicas are too small for an icon, so they fill up instead.
        ctx.save(); ctx.clip(); ctx.fillStyle = now.load < 0.7 ? mixColour(tone, tone, 0) : loadColour(now.load); ctx.fillRect(x - s / 2, y + s / 2 - level * s, s, level * s); ctx.restore();
      }
      if (!small) {
        const k = s / 42;
        ctx.save(); ctx.translate(x - 12 * k, y - (info.load === null ? 12 : 14.5) * k); ctx.scale(k, k);
        ctx.strokeStyle = mixColour(dead ? colours.soft : tone, colours.bg, 0); ctx.lineWidth = 1.7; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(icons[info.id]); ctx.restore();
        if (info.load !== null && !dead) {
          const w = s * 0.62, h = Math.max(3, 3.2 * unit), top = y + s / 2 - h * 2.2;
          ctx.beginPath(); ctx.roundRect(x - w / 2, top, w, h, h / 2); ctx.fillStyle = mixColour(colours.bg, tone, 0.3); ctx.fill();
          if (level > 0.03) { ctx.beginPath(); ctx.roundRect(x - w / 2, top, w * level, h, h / 2); ctx.fillStyle = now.load < 0.7 ? mixColour(tone, tone, 0) : loadColour(now.load); ctx.fill(); }
        }
      }
      if (dead) {
        const c = s * 0.18;
        ctx.strokeStyle = mixColour(colours.bad, colours.bad, 0);
        ctx.beginPath(); ctx.moveTo(x - c, y - c); ctx.lineTo(x + c, y + c); ctx.moveTo(x + c, y - c); ctx.lineTo(x - c, y + c); ctx.stroke();
      }
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (info.label) {
      // Numbers used to sit inside the tile. They now follow the name.
      const extra = info.text ?? (info.load === null ? '' : `${Math.round(Math.min(9.99, info.load) * 100)}%`);
      const label = info.ghost ? `${info.label}, ${info.text ?? `${Math.round(Math.min(9.99, info.load) * 100)}%`}` : extra && extra !== 'RAG' ? `${info.label} ${extra}` : info.label;
      ctx.font = `500 ${size}px ${FONT}`;
      const half = ctx.measureText(label).width / 2, ly = info.above ? y - s / 2 - 9 * unit : y + (info.ghost ? 0 : s / 2) + 11 * unit;
      const lx = Math.min(width - half - 4, Math.max(half + 4, x));
      ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = mixColour(colours.bg, colours.bg, 0); ctx.strokeText(label, lx, ly);
      ctx.fillStyle = mixColour(colours.soft, colours.soft, 0); ctx.fillText(label, lx, ly);
    }
    ctx.globalAlpha = 1;
  }

  function frame(time) {
    const dt = Math.min(0.05, Math.max(0, (time - last) / 1000));
    last = time;
    const k = still.matches ? 1 : 1 - Math.exp(-dt * 8);
    for (const [id, n] of nodes) {
      for (const key in n.goal) n.now[key] += (n.goal[key] - n.now[key]) * k;
      if (n.goal.alpha === 0 && n.now.alpha < 0.01) nodes.delete(id);
    }
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = 1; ctx.strokeStyle = mixColour(colours.line, colours.line, 0);
    for (const [a, b] of edges) {
      const p = place(a), q = place(b);
      if (!p || !q) continue;
      const mid = (p[0] + q[0]) / 2;
      ctx.beginPath(); ctx.moveTo(...p); ctx.bezierCurveTo(mid, p[1], mid, q[1], ...q); ctx.stroke();
    }
    if (!still.matches && flow.kinds.length) {
      debt = Math.min(6, debt + flow.rate * dt);
      while (debt >= 1) { debt -= 1; if (dots.length < 190) spawn(); }
      dots = dots.filter((d) => {
        d.t += dt * d.speed;
        const i = Math.floor(d.t), total = d.path.length - 1;
        if (i >= total) return false;
        const a = place(d.path[i]), b = place(d.path[i + 1]);
        if (!a || !b) return false;
        const [x, y] = along(a, b, d.t - i), end = total - d.t;
        ctx.globalAlpha = Math.min(1, d.t * 5, end * 4) * (d.bot ? 0.45 : 1);
        ctx.fillStyle = mixColour(d.fail ? colours.bad : d.bot ? colours.soft : colours.accent, colours.bg, 0);
        ctx.beginPath(); ctx.arc(x, y + d.lane * Math.sin(Math.PI * (d.t - i)), (d.fail ? 2.7 : 1.9) * Math.max(1, unit * 0.9), 0, 7); ctx.fill();
        return true;
      });
      ctx.globalAlpha = 1;
    }
    for (const n of nodes.values()) drawNode(n);
    requestAnimationFrame(frame);
  }

  const watchSize = new ResizeObserver(resize);
  watchSize.observe(canvas);
  const watchTheme = new MutationObserver(readColours);
  watchTheme.observe(document.documentElement, { attributes: true });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColours);
  readColours(); resize();
  requestAnimationFrame(frame);
  return { set };
}
