// The board: a pan-and-zoom canvas where devices are dragged and cabled.
// It draws what it is given and reports what the player did through `on`.

import { DEVICES, canLink } from './devices.js';

const FONT = "Anek, system-ui, sans-serif";
const SIZE = 54, still = matchMedia('(prefers-reduced-motion: reduce)');
const paths = Object.fromEntries(Object.entries(DEVICES).map(([type, d]) => [type, new Path2D(d.icon)]));
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
const css = (c, alpha = 1) => `rgba(${c.join()},${alpha})`;

export function createBoard(canvas, on) {
  const ctx = canvas.getContext('2d');
  let net = { nodes: [], wires: [] }, live = null, problems = new Set(), badWires = new Set();
  let selected = null, linking = null, width = 0, height = 0, running = false, last = 0;
  const view = { x: 0, y: 0, k: 1 }, goal = { x: 0, y: 0, k: 1 };
  const shown = new Map();        // smoothed position and fill per device
  let dots = [], colours = {}, drag = null, dropType = null, dropAt = null, follow = null;
  const fingers = new Map();
  let pointed = new Set(), frozen = false, visitors = [], marked = new Set(), hoverAt = 0;
  let top = 56, bottom = 0; // parts of the canvas covered by the toolbar and the sheet

  const probe = document.createElement('i');
  probe.hidden = true;
  canvas.after(probe);
  function readColours() {
    for (const name of ['bg', 'ink', 'soft', 'line', 'accent', 'warn', 'bad', 'fill', 'on', 'edge', 'compute', 'data', 'models', 'ai', 'hint']) {
      probe.style.color = `var(--${name})`;
      colours[name] = getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number);
    }
  }
  const watchTheme = new MutationObserver(readColours);
  watchTheme.observe(document.documentElement, { attributes: true });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColours);

  function resize() {
    const box = canvas.getBoundingClientRect(), ratio = Math.min(devicePixelRatio || 1, 2.5);
    if (!box.width) return;
    const first = !width;
    width = box.width; height = box.height;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (first) fit(true); else if (!drag) fit();
  }
  const watchSize = new ResizeObserver(resize);
  watchSize.observe(canvas);

  const node = (id) => net.nodes.find((n) => n.id === id);
  const toWorld = (x, y) => [(x - view.x) / view.k, (y - view.y) / view.k];
  const local = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const spot = (id) => { const s = shown.get(id); return s && [s.x, s.y]; };

  /** Zoom and pan so everything is visible. */
  function fit(now) {
    if (!width) return;
    const xs = net.nodes.map((n) => n.x), ys = net.nodes.map((n) => n.y);
    if (!xs.length) { xs.push(0); ys.push(0); }
    const w = Math.max(...xs) - Math.min(...xs) + 118, h = Math.max(...ys) - Math.min(...ys) + 112, room = Math.max(120, height - top - bottom);
    goal.k = Math.max(0.3, Math.min(1.2, width / w, room / h));
    goal.x = width / 2 - ((Math.max(...xs) + Math.min(...xs)) / 2) * goal.k;
    goal.y = top + room / 2 - ((Math.max(...ys) + Math.min(...ys)) / 2 + 12) * goal.k;
    if (now || still.matches) Object.assign(view, goal);
  }
  function zoom(factor, cx = width / 2, cy = height / 2, now) {
    const k = Math.max(0.3, Math.min(2.2, goal.k * factor)), f = k / goal.k;
    goal.x = cx - (cx - goal.x) * f; goal.y = cy - (cy - goal.y) * f; goal.k = k;
    if (now) Object.assign(view, goal);
  }

  /** Cables are gentle S-curves, the same seen from either end. */
  function bend(p, q) {
    const dx = q[0] - p[0], dy = q[1] - p[1];
    return Math.abs(dx) > Math.abs(dy) * 0.3 ? [[p[0] + dx * 0.45, p[1]], [q[0] - dx * 0.45, q[1]]] : [[p[0] + 34, p[1] + dy * 0.3], [q[0] + 34, q[1] - dy * 0.3]];
  }
  function onCable(p, q, t) {
    const [c, d] = bend(p, q), u = 1 - t;
    return [0, 1].map((i) => u * u * u * p[i] + 3 * u * u * t * c[i] + 3 * u * t * t * d[i] + t * t * t * q[i]);
  }

  function hitNode(x, y, touch) {
    const [wx, wy] = toWorld(x, y), reach = SIZE / 2 + (touch ? 8 : 3);
    return [...net.nodes].reverse().find((n) => Math.abs(n.x - wx) < reach && Math.abs(n.y - wy) < reach);
  }
  /** The round cable socket on the right of the selected device. */
  function hitSocket(x, y, touch) {
    const n = node(selected);
    if (!n) return null;
    const [wx, wy] = toWorld(x, y);
    return Math.hypot(wx - (n.x + SIZE / 2 + 13), wy - n.y) < (touch ? 22 : 13) / Math.min(1, view.k) ? n : null;
  }
  function hitWire(x, y) {
    const [wx, wy] = toWorld(x, y);
    let best = null, near = 13 / view.k;
    for (const w of net.wires) {
      const a = node(w[0]), b = node(w[1]);
      if (!a || !b) continue;
      for (let t = 0.06; t < 0.95; t += 0.04) {
        const [cx, cy] = onCable([a.x, a.y], [b.x, b.y], t), d = Math.hypot(wx - cx, wy - cy);
        if (d < near) { near = d; best = w; }
      }
    }
    return best;
  }

  canvas.addEventListener('pointerdown', (e) => {
    const [x, y] = local(e), touch = e.pointerType === 'touch';
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [x, y]);
    if (fingers.size === 2) { const [p, q] = [...fingers.values()]; drag = { kind: 'pinch', gap: Math.hypot(p[0] - q[0], p[1] - q[1]) }; return; }
    const socket = !linking && !frozen && hitSocket(x, y, touch), n = hitNode(x, y, touch);
    if (socket) drag = { kind: 'wire', from: socket.id, x, y };
    else if (n) { const [wx, wy] = toWorld(x, y); drag = { kind: 'node', id: n.id, dx: n.x - wx, dy: n.y - wy, x, y, moved: false }; }
    else drag = { kind: 'pan', x, y, vx: goal.x, vy: goal.y, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = local(e);
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [x, y]);
    if (performance.now() - hoverAt > 60) { hoverAt = performance.now(); on.hover(...toWorld(x, y).map(Math.round)); }
    if (!drag) { canvas.style.cursor = hitSocket(x, y) ? 'crosshair' : hitNode(x, y) ? 'grab' : 'default'; return; }
    if (drag.kind === 'pinch' && fingers.size === 2) {
      const [p, q] = [...fingers.values()], gap = Math.hypot(p[0] - q[0], p[1] - q[1]);
      zoom(gap / drag.gap, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, true); drag.gap = gap;
    }
    if (drag.kind === 'wire') { drag.x = x; drag.y = y; drag.over = hitNode(x, y, true)?.id; }
    if (!drag.moved && drag.x !== undefined && Math.hypot(x - drag.x, y - drag.y) > 5 && drag.kind !== 'wire') { drag.moved = true; if (drag.kind === 'node') { if (frozen) drag = { kind: 'pan', x, y, vx: goal.x, vy: goal.y, moved: true }; else on.beforeMove(); } }
    if (drag.kind === 'node' && drag.moved) {
      const [wx, wy] = toWorld(x, y), n = node(drag.id);
      if (n) { n.x = Math.round((wx + drag.dx) / 6) * 6; n.y = Math.round((wy + drag.dy) / 6) * 6; }
    }
    if (drag.kind === 'pan' && drag.moved) { goal.x = view.x = drag.vx + x - drag.x; goal.y = view.y = drag.vy + y - drag.y; }
  });
  function release(e) {
    const [x, y] = local(e), was = drag;
    fingers.delete(e.pointerId);
    drag = null;
    if (!was || was.kind === 'pinch' || e.type === 'pointercancel') return;
    if (was.kind === 'wire') { const n = hitNode(x, y, true); if (n && n.id !== was.from) on.connect(was.from, n.id); return; }
    if (was.moved) { if (was.kind === 'node') on.moved(); return; }
    if (was.kind === 'node') { if (linking && linking !== was.id) on.connect(linking, was.id); else on.select(was.id); return; }
    const wire = hitWire(x, y);
    if (wire) on.selectWire(wire); else on.select(null);
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.0015), ...local(e)); }, { passive: false });

  const loadColour = (u) => (u < 0.7 ? colours.accent : u < 0.95 ? mix(colours.accent, colours.warn, (u - 0.7) / 0.25) : mix(colours.warn, colours.bad, Math.min(1, (u - 0.95) / 0.08)));

  function drawNode(n) {
    const s = shown.get(n.id), d = DEVICES[n.type], half = SIZE / 2, dead = n.off, u = s.load, picked = selected === n.id;
    const source = linking ?? (drag?.kind === 'wire' ? drag.from : null);
    const target = source && source !== n.id && canLink(node(source)?.type, n.type);
    const joined = target && net.wires.some((w) => w.includes(source) && w.includes(n.id));
    const size = SIZE * (0.7 + 0.3 * s.alpha), r = size / 2;
    ctx.globalAlpha = s.alpha * (source && !target && source !== n.id ? 0.3 : 1);

    // Tile, tinted by what kind of device it is.
    const tint = colours[n.type === 'client' ? 'compute' : d.group.toLowerCase()];
    ctx.beginPath(); ctx.roundRect(s.x - r, s.y - r, size, size, 15);
    ctx.fillStyle = css(colours.bg); ctx.fill();
    ctx.fillStyle = css(dead ? colours.line : tint, dead ? 0.4 : 0.13); ctx.fill();
    if (target || picked) { ctx.strokeStyle = css(colours.accent, target && !joined ? 0.28 : 0.18); ctx.lineWidth = 9; ctx.stroke(); }
    const trouble = !dead && u > 1;
    ctx.strokeStyle = css(picked || target ? colours.accent : trouble ? colours.bad : dead ? colours.soft : tint, picked || target || trouble ? 1 : 0.45);
    ctx.lineWidth = picked || trouble ? 2.2 : 1.3;
    if (dead || (target && !joined)) ctx.setLineDash([4, 4]); // dashed means: not connected yet
    ctx.stroke(); ctx.setLineDash([]);
    ctx.save(); ctx.translate(s.x - 13, s.y - 16); ctx.scale(1.08, 1.08); ctx.strokeStyle = css(dead ? colours.soft : tint); ctx.lineWidth = 1.65; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(paths[n.type]); ctx.restore();

    // Load bar along the bottom of the tile.
    if (n.type !== 'client' && !dead) {
      const w = size - 20, fill = Math.max(0, Math.min(1, u)) * w;
      ctx.beginPath(); ctx.roundRect(s.x - w / 2, s.y + r - 10, w, 4, 2); ctx.fillStyle = css(tint, 0.2); ctx.fill();
      if (fill > 1) { ctx.beginPath(); ctx.roundRect(s.x - w / 2, s.y + r - 10, fill, 4, 2); ctx.fillStyle = css(u < 0.7 ? tint : loadColour(u)); ctx.fill(); }
    }
    // Badge: number of copies, or a warning.
    const badge = problems.has(n.id) && !dead ? '!' : (n.cfg.copies ?? 1) > 1 ? `×${n.cfg.copies}` : '';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    if (badge) {
      const w = badge === '!' ? 18 : 26;
      ctx.beginPath(); ctx.roundRect(s.x + r - w + 7, s.y - r - 7, w, 18, 9); ctx.fillStyle = css(badge === '!' ? colours.warn : colours.ink); ctx.fill();
      ctx.font = '600 12px ' + FONT; ctx.fillStyle = css(colours.bg); ctx.fillText(badge, s.x + r - w / 2 + 7, s.y - r + 2.5);
    }
    // Labels keep a readable size on screen, however far you zoom out.
    const px = Math.max(12, 11 / view.k), write = (text, y, weight, colour, fs) => { ctx.font = `${weight} ${fs}px ${FONT}`; ctx.lineWidth = 4; ctx.strokeStyle = css(colours.bg); ctx.strokeText(text, s.x, y); ctx.fillStyle = css(colour); ctx.fillText(text, s.x, y); };
    write(view.k < 0.75 ? d.short ?? d.name : d.name, s.y + half + px * 0.95, 500, picked ? colours.accent : colours.ink, px);
    const waiting = n.type === 'queue' ? Math.round(live?.state.backlog[n.id] ?? 0) : 0;
    const status = dead ? 'off' : waiting ? `${waiting.toLocaleString('en-IN')} waiting` : u > 0.7 ? `${Math.round(u * 100)}%` : '';
    if (status && view.k > 0.5) write(status, s.y + half + px * 2.15, 600, dead ? colours.soft : loadColour(waiting ? 0 : u), px);
    ctx.globalAlpha = 1;
    if (pointed.has(n.id)) {
      const beat = still.matches ? 0.5 : (Math.sin(performance.now() / 260) + 1) / 2, d2 = 3 + beat * 2;
      ctx.beginPath(); ctx.roundRect(s.x - half - d2, s.y - half - d2, SIZE + d2 * 2, SIZE + d2 * 2, 15 + d2); ctx.strokeStyle = css(colours.hint, 1 - beat * 0.55); ctx.lineWidth = 3; ctx.stroke();
    }
    if (marked.has(n.id)) {
      ctx.beginPath(); ctx.roundRect(s.x - half - 5, s.y - half - 5, SIZE + 10, SIZE + 10, 19); ctx.strokeStyle = css(colours.bad); ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(s.x - 15, s.y - 15); ctx.lineTo(s.x + 15, s.y + 15); ctx.moveTo(s.x + 15, s.y - 15); ctx.lineTo(s.x - 15, s.y + 15); ctx.stroke();
    }
    for (const v of visitors) if (v.sel === n.id) { ctx.beginPath(); ctx.roundRect(s.x - half - 4, s.y - half - 4, SIZE + 8, SIZE + 8, 18); ctx.strokeStyle = css(colours[v.tone]); ctx.lineWidth = 2.5; ctx.stroke(); }
    if (picked && !linking && !frozen) {
      ctx.beginPath(); ctx.arc(s.x + half + 14, s.y, 10, 0, 7); ctx.fillStyle = css(colours.accent); ctx.fill();
      ctx.beginPath(); ctx.moveTo(s.x + half + 9.5, s.y); ctx.lineTo(s.x + half + 18.5, s.y); ctx.moveTo(s.x + half + 14, s.y - 4.500); ctx.lineTo(s.x + half + 14, s.y + 4.500);
      ctx.strokeStyle = css(colours.on); ctx.lineWidth = 2; ctx.stroke();
    }
  }

  function frame(time) {
    if (!running) return;
    const dt = Math.min(0.05, Math.max(0, (time - last) / 1000)), k = still.matches ? 1 : 1 - Math.exp(-dt * 12);
    last = time;
    for (const key in view) view[key] += (goal[key] - view[key]) * k;
    for (const n of net.nodes) {
      const want = { x: n.x, y: n.y, load: n.off ? 0 : Math.min(2, live?.util[n.id] ?? 0), alpha: 1 };
      const s = shown.get(n.id) ?? shown.set(n.id, { ...want, alpha: 0, load: 0 }).get(n.id);
      const quick = drag?.kind === 'node' && drag.id === n.id ? 1 : k;
      s.x += (want.x - s.x) * quick; s.y += (want.y - s.y) * quick; s.alpha += (1 - s.alpha) * k; s.load += (want.load - s.load) * k * 0.5;
    }
    ctx.clearRect(0, 0, width, height);
    // Dot grid.
    const gap = 30 * view.k * (view.k < 0.6 ? 2 : 1);
    ctx.fillStyle = css(colours.line);
    for (let x = ((view.x % gap) + gap) % gap; x < width; x += gap) for (let y = ((view.y % gap) + gap) % gap; y < height; y += gap) ctx.fillRect(x, y, 1.4, 1.4);

    ctx.save(); ctx.translate(view.x, view.y); ctx.scale(view.k, view.k);
    for (const [a, b] of net.wires) {
      const p = spot(a), q = spot(b), key = [a, b].sort().join('|');
      if (!p || !q) continue;
      const bad = badWires.has(key), rate = live?.wires[key] ?? 0, picked = Array.isArray(selected) && selected.join('|') === [a, b].join('|');
      const [c, d] = bend(p, q);
      ctx.beginPath(); ctx.moveTo(...p); ctx.bezierCurveTo(...c, ...d, ...q);
      ctx.strokeStyle = css(picked ? colours.accent : bad ? colours.warn : rate > 0 ? colours.soft : colours.line, picked || bad ? 1 : rate > 0 ? 0.5 : 0.9);
      ctx.lineWidth = picked ? 3 : 1.2 + Math.min(2.2, Math.log10(1 + rate) * 0.7);
      if (bad) ctx.setLineDash([5, 5]);
      ctx.stroke(); ctx.setLineDash([]);
    }
    if (drag?.kind === 'wire' || linking) {
      const from = spot(drag?.from ?? linking);
      if (from && drag?.kind === 'wire') { ctx.beginPath(); ctx.moveTo(...from); ctx.lineTo(...toWorld(drag.x, drag.y)); ctx.strokeStyle = css(colours.accent); ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]); }
    }
    dots = dots.filter((d) => {
      d.t += dt * d.speed;
      const i = Math.floor(d.t);
      if (i >= d.hops.length) return false;
      const [a, b] = d.hops[i], p = spot(a), q = spot(b);
      if (!p || !q) return false;
      const f = d.t - i, ease = f * f * (3 - 2 * f), end = d.hops.length - d.t;
      ctx.globalAlpha = Math.min(1, end * 4, d.t * 6 + 0.2);
      ctx.beginPath(); ctx.arc(...onCable(p, q, ease), (d.ai ? 4 : 3) / Math.max(0.7, Math.min(1, view.k)), 0, 7);
      ctx.fillStyle = css(d.fail && i >= d.hops.length - 1 ? colours.bad : d.bot ? colours.soft : colours.accent); ctx.fill();
      if (d.ai) { ctx.strokeStyle = css(colours.bg); ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.globalAlpha = 1;
      return true;
    });
    for (const n of net.nodes) drawNode(n);
    // The other players' cursors, with their names.
    for (const v of visitors) {
      if (v.x === undefined) continue;
      v.px = (v.px ?? v.x) + (v.x - (v.px ?? v.x)) * k; v.py = (v.py ?? v.y) + (v.y - (v.py ?? v.y)) * k;
      const z = 1 / view.k;
      ctx.save(); ctx.translate(v.px, v.py); ctx.scale(z, z);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(4.5, 15); ctx.lineTo(8, 9.500); ctx.lineTo(15, 7.500); ctx.closePath();
      ctx.fillStyle = css(colours[v.tone]); ctx.strokeStyle = css(colours.bg); ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke(); ctx.fill();
      ctx.font = `600 13px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(v.name).width + 14;
      ctx.beginPath(); ctx.roundRect(12, 14, w, 21, 7); ctx.fill(); ctx.fillStyle = css(colours.bg); ctx.fillText(v.name, 19, 25.5);
      ctx.restore();
    }
    if (follow) {
      follow.t = Math.min(1, follow.t + dt * 1.9);
      const p = spot(follow.from), q = spot(follow.to), f = still.matches ? 1 : follow.t * follow.t * (3 - 2 * follow.t);
      if (p && q) {
        const [x, y0] = onCable(p, q, f), y = y0 - 6;
        ctx.beginPath(); ctx.roundRect(x - 15, y - 10, 30, 21, 5); ctx.fillStyle = css(follow.fail && f > 0.95 ? colours.bad : colours.accent); ctx.fill();
        ctx.beginPath(); ctx.moveTo(x - 12, y - 6); ctx.lineTo(x, y + 2); ctx.lineTo(x + 12, y - 6); ctx.strokeStyle = css(colours.bg); ctx.lineWidth = 1.8; ctx.stroke();
      }
    }
    ctx.restore();
    if (dropType && dropAt) {
      ctx.globalAlpha = 0.75; ctx.beginPath(); ctx.roundRect(dropAt[0] - 27, dropAt[1] - 27, 54, 54, 14); ctx.fillStyle = css(colours.bg); ctx.fill(); ctx.strokeStyle = css(colours.accent); ctx.lineWidth = 2; ctx.stroke();
      ctx.save(); ctx.translate(dropAt[0] - 12, dropAt[1] - 12); ctx.lineWidth = 1.6; ctx.stroke(paths[dropType]); ctx.restore(); ctx.globalAlpha = 1;
    }
    requestAnimationFrame(frame);
  }

  return {
    fit, zoom, toWorld,
    show(next) { net = next; for (const id of shown.keys()) if (!node(id)) shown.delete(id); },
    update(result, issues) { live = result; problems = new Set(issues.map((i) => i.id).filter(Boolean)); badWires = new Set(issues.filter((i) => i.wire).map((i) => [...i.wire].sort().join('|'))); },
    select(id) { selected = id; }, link(id) { linking = id; },
    /** A frozen board can be looked at and tapped, not changed. */
    freeze(yes) { frozen = yes; marked = new Set(); },
    /** Draw attention to one device, or several, for hints. */
    point(ids) { pointed = new Set([ids ?? []].flat()); },
    mark(ids) { marked = new Set(ids); },
    /** Other players: { id, name, tone, x, y, sel }. Keeps their glide going. */
    guests(list) { visitors = list.map((v) => { const old = visitors.find((o) => o.id === v.id); return { ...v, px: old?.px, py: old?.py }; }); },
    /** Animate one sampled request, given its hops in order. */
    send(events, ai, bot) {
      if (still.matches || dots.length > 110) return;
      const hops = [];
      for (const e of events) { const end = hops.at(-1)?.[1]; if (end && end !== e.from) hops.push([end, e.from]); if (e.from) hops.push([e.from, e.to]); }
      if (hops.length) dots.push({ hops, t: 0, speed: 2.6 + Math.random(), ai, bot, fail: events.at(-1)?.fail });
    },
    clear() { dots = []; },
    follow(event) { follow = event && { ...event, t: 0 }; },
    ghost(type, x, y) { dropType = type; const b = canvas.getBoundingClientRect(); dropAt = type ? [x - b.left, y - b.top] : null; return type && x > b.left && x < b.right && y > b.top && y < b.bottom; },
    size() { const b = canvas.getBoundingClientRect(); return b.height ? { width: b.width, height: Math.max(120, b.height - top - bottom) } : {}; },
    centre() { return toWorld(width / 2, top + (height - top - bottom) / 2); },
    /** Tell the board how much of it the bottom sheet covers. */
    inset(px, above = top) { bottom = px; top = above; },
    /** Slide the view just enough to bring a device out from under the controls. */
    reveal(id) {
      const n = node(id);
      if (!n) return;
      const x = n.x * goal.k + goal.x, y = n.y * goal.k + goal.y, low = height - bottom - 110;
      goal.x += x < 50 ? 50 - x : x > width - 60 ? width - 60 - x : 0;
      goal.y += y > low ? low - y : y < top + 34 ? top + 34 - y : 0;
    },
    start() { readColours(); resize(); if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } },
    stop() { running = false; width = 0; if (!canvas.isConnected) { watchSize.disconnect(); watchTheme.disconnect(); } },
  };
}
