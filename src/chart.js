// The week chart: requests served (blue) with failures stacked on top (red),
// and response time underneath against its target.

const W = 700, H = 150, L = 46;
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const realLoad = (h) => h.load.static + h.load.read + h.load.write + h.load.ai;
/** Top of the response time scale. Pass both results to compare them fairly. */
export const slowestOf = (target, ...runs) => Math.max(target * 1.5, ...runs.flat().map((h) => h.latency));

function shapes(hours, target, slowest) {
  const real = hours.map(realLoad), top = Math.max(...real) * 1.06;
  const x = (i) => ((i / 167) * W).toFixed(1);
  const area = (values) => `M0 ${H}${values.map((v, i) => `L${x(i)} ${(H - (v / top) * H).toFixed(1)}`).join('')}L${W} ${H}Z`;
  const ly = (v) => (H + 24 + L - (Math.min(v, slowest) / slowest) * L).toFixed(1);
  return {
    failed: area(real.map((v, i) => (hours[i].ok < 0.99 ? v : 0))),
    served: area(real.map((v, i) => v * hours[i].ok)),
    latency: hours.map((h, i) => `${i ? 'L' : 'M'}${x(i)} ${ly(h.latency)}`).join(''),
    target: `M0 ${ly(target)}H${W}`,
  };
}

export function weekChart(hours, target, slowest = slowestOf(target, hours)) {
  const d = shapes(hours, target, slowest);
  return `<svg class="chart" viewBox="0 0 ${W} ${H + 24 + L}" preserveAspectRatio="none" aria-hidden="true">
    <defs><clipPath id="reveal"><rect class="reveal" width="${W}" height="${H + 24 + L}"/></clipPath></defs>
    ${DAYS.map((_, day) => `<path class="grid" d="M${(day * 24 / 167) * W} 0V${H + 24 + L}"/>`).join('')}
    <g clip-path="url(#reveal)"><path class="failed" d="${d.failed}"/><path class="served" d="${d.served}"/><path class="latency" d="${d.latency}"/></g>
    <path class="target" d="${d.target}"/><path class="cursor" d="M0 0V${H + 24 + L}"/></svg>
    <div class="axis">${DAYS.map((day) => `<span>${day}</span>`).join('')}</div>
    <div class="key"><span class="k1">Served</span><span class="k2">Failed</span><span class="k3">Response time, dashed line is the ${target} ms target</span></div>`;
}

/** Glide the chart from one result to another. Both saw the same traffic. */
let morphing = 0;
export function morphChart(root, from, to, target, slowest, instant) {
  const mine = ++morphing, begin = performance.now();
  const draw = (k) => {
    const mixed = to.map((h, i) => ({ load: h.load, ok: from[i].ok + (h.ok - from[i].ok) * k, latency: from[i].latency + (h.latency - from[i].latency) * k }));
    for (const [name, d] of Object.entries(shapes(mixed, target, slowest))) root.querySelector(`.${name}`)?.setAttribute('d', d);
  };
  if (instant) return draw(1);
  const step = (t) => {
    if (mine !== morphing || !root.isConnected) return;
    const k = Math.min(1, Math.max(0, (t - begin) / 420));
    draw(1 - (1 - k) ** 3);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Show the chart up to an hour (0 to 168) and move the cursor there. */
export function setProgress(root, hour, whole = false) {
  const at = (Math.min(167, hour) / 167) * W;
  root.querySelector('.reveal').setAttribute('width', whole ? W : at);
  root.querySelector('.cursor').setAttribute('transform', `translate(${at} 0)`);
}
