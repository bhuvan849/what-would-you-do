// A short tour that points at the real screen, one thing at a time.
// The text is data. `runTour` draws it. Each tour is offered once per browser.

const KEY = 'wwyd-tour', calm = matchMedia('(prefers-reduced-motion: reduce)');
let seen = {};
try { seen = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* nothing saved */ }

/** True the first time only. If the browser cannot remember, never, so it does not nag on each visit. */
export function firstTime(id) {
  if (seen[id]) return false;
  seen[id] = 1;
  try { localStorage.setItem(KEY, JSON.stringify(seen)); return true; } catch { return false; }
}

/** First visit. `show(screen)` switches the page behind the tour, so people see what is being described. */
export const helloTour = ({ show, start, levels, companies, ideas }) => [
  { title: 'Welcome. What would you do?', text: 'You design real systems, like a delivery app or an AI assistant, and then traffic arrives. Here is a one-minute look at where everything is.', next: 'Show me around' },
  { at: '.modes [data-mode=lessons]', before: () => show('lessons'), title: 'Learn', text: 'New to system design? Start here. Each short lesson gives you one problem and lets you fix it.' },
  { at: '#ideas > h3, #ideas > .soft, #ideas > h4:first-of-type, #ideas > div:first-of-type', before: () => show('lessons'), title: 'Every idea explained', text: `Further down the same page: ${ideas} small tutorials, from cache to RAG. Open one whenever a word is new to you.` },
  { at: '.modes [data-mode=builds]', before: () => show('builds'), title: 'Build', text: `Puzzles on a board. Add devices, connect them with cables, and watch requests flow through. ${levels} levels, and a sandbox with no rules.` },
  { at: '.modes [data-mode=home]', before: () => show('home'), title: 'Company', text: `Run one of ${companies} companies for eight weeks. Each week brings news, and you decide what to spend money and engineers on.` },
  { at: '.modes [data-mode=friends]', before: () => show('friends'), title: 'Friends', text: 'Design on one board together, battle each other, or play against the computer. No account needed.' },
  { at: '#help', title: 'Guide', text: 'What the numbers and parts mean. You can also take this tour again from there.' },
  { title: 'Where do you want to start?', text: 'You can switch at any time, and your progress is saved in this browser.', choices: [
    ['I am new to this', 'Start with the lessons', () => start('lessons')],
    ['I know the basics', 'Open the first Build level', () => start('build')],
    ['Just let me look around', '', () => start(null)],
  ] },
];

/** The first time somebody opens a Build level. */
export const boardTour = () => [
  { at: '.boardwrap', title: 'This is your system', text: 'Requests travel from the users on the left. A device that turns red has more work than it can do.' },
  { at: '#meters', title: 'How it is doing', text: 'How many requests get an answer, how long a page takes, and what you pay each week.' },
  { at: '[data-tab=level]', title: 'Goals', text: 'What this level wants from you. Goals tick themselves off as you meet them.' },
  { at: '[data-tab=devices], [data-tab=inspect]', title: 'Devices and Inspect', text: 'Add a device here. Then tap it on the board to connect it, resize it or remove it.' },
  { at: '[data-tab=traffic], [data-tab=trace]', title: 'Traffic and Trace', text: 'See what users are asking for, and follow a single request step by step.' },
  { at: '#b-hint', title: 'Stuck?', text: 'The bulb looks at your own board. First it says where the problem is, then the idea, and then the exact step.', next: 'Start building' },
];

/** The first week of a company. */
export const companyTour = () => [
  { at: '.news', title: 'This week', text: 'Read this first. It tells you what is about to happen to your system.' },
  { at: '#stats', title: 'Your company', text: 'Cash and trust keep you alive. Failures cost trust, and without trust users leave.' },
  { at: '#loadtest', title: 'Load test', text: 'Drag this to see how your design copes with more traffic, before it is real.' },
  { at: '.group .part', one: true, title: 'Your parts', text: 'Change what you run here. Tap a name to read what it does and what it costs you.' },
  { at: '#advice', title: 'Ask for advice', text: 'Three times in each company, a senior engineer will look at your plan.' },
  { at: '#next', title: 'Run the week', text: 'When you are ready, press this and watch what happens. The engineering days you have left are shown on the same bar.', next: 'Start' },
];

let box = null;
/** Show a tour. `done(skipped)` runs when it ends, unless a choice took over. */
export function runTour(steps, done = () => {}) {
  box?.close();
  const mine = box = document.createElement('dialog');
  let index = 0, frame, last = '', found = false, ready = 0, result = () => done(true);
  box.className = 'tour';
  box.setAttribute('aria-labelledby', 'tourtitle');
  box.innerHTML = '<div class="light" aria-hidden="true"></div><div class="tourcard" role="document"></div>';
  document.body.append(box);
  const spot = box.querySelector('.light'), card = box.querySelector('.tourcard');

  const draw = () => {
    const s = steps[index], end = index === steps.length - 1;
    s.before?.();
    found = false; last = '';
    ready = performance.now() + (s.before ? 260 : 0); // a new screen fades in first, and scrolls to its top
    card.innerHTML = `<div class="row"><small>${index + 1} of ${steps.length}</small>${end ? '' : '<button class="text" data-tour="skip">Skip tour</button>'}</div>
      <h2 id="tourtitle">${s.title}</h2><p>${s.text}</p>
      ${s.choices ? `<div class="choices">${s.choices.map(([name, note], i) => `<button data-choice="${i}"><b>${name}</b>${note ? `<span>${note}</span>` : ''}</button>`).join('')}</div>` : ''}
      <div class="row">${index ? '<button class="link" data-tour="back">Back</button>' : '<span></span>'}${s.choices ? '' : `<button class="main" data-tour="next">${s.next ?? (end ? 'Done' : 'Next')}</button>`}</div>`;
    card.querySelector('.main, [data-choice]').focus({ preventScroll: true });
    if (!calm.matches) card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
  };
  const move = (to) => {
    if (to < 0) return;
    if (to >= steps.length) { result = () => done(false); mine.close(); return; }
    index = to; draw();
  };

  /** Keep the light on its target while the page scrolls, redraws or changes size. */
  const follow = () => {
    frame = requestAnimationFrame(follow);
    const s = steps[index], targets = s.at ? [...document.querySelectorAll(s.at)].filter((n) => n.getClientRects().length) : [];
    if (s.one) targets.splice(1);
    const W = innerWidth, H = innerHeight, pad = 6, fixed = targets[0]?.closest('#bar, #build');
    const bar = document.querySelector('#bar'), floor = !fixed && bar?.offsetHeight ? bar.getBoundingClientRect().top : H;
    const around = () => { const r = targets.map((n) => n.getBoundingClientRect()); return { left: Math.min(...r.map((x) => x.left)) - pad, top: Math.min(...r.map((x) => x.top)) - pad, right: Math.max(...r.map((x) => x.right)) + pad, bottom: Math.max(...r.map((x) => x.bottom)) + pad }; };
    let area = targets.length ? around() : null;
    if (area && !found && performance.now() > ready) {
      found = true;
      const tall = area.bottom - area.top, stage = document.querySelector('#stage'), covered = W < 880 && !stage.contains(targets[0]) && getComputedStyle(stage).position === 'sticky' ? stage.offsetHeight + 8 : 0;
      // Scroll only when the target is out of sight, and leave room for the card.
      if (!fixed && (area.top < covered || area.bottom > floor - 8 || (H < 520 && area.top > 60))) {
        const want = H < 520 ? 12 : tall > floor - 300 ? Math.min(230, H * 0.3) : (floor - tall) / 2;
        scrollBy({ top: area.top - Math.max(want, covered), behavior: 'instant' });
        area = around();
      }
    }
    if (area) area = { left: Math.max(4, area.left), top: Math.max(4, area.top), right: Math.min(W - 4, area.right), bottom: Math.min(floor - 4, area.bottom) };
    const cw = card.offsetWidth, ch = card.offsetHeight, now = JSON.stringify([area, W, H, cw, ch]);
    if (now === last) return;
    last = now;
    let x = (W - cw) / 2, y = (H - ch) / 2;
    spot.classList.toggle('none', !area);
    if (area) {
      Object.assign(spot.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.right - area.left}px`, height: `${area.bottom - area.top}px` });
      x = Math.max(12, Math.min(W - cw - 12, (area.left + area.right - cw) / 2));
      // Below if it fits, then above, then beside. A very large target gets the card inside it.
      if (area.bottom + 12 + ch < H - 8) y = area.bottom + 12;
      else if (area.top - 12 - ch > 8) y = area.top - 12 - ch;
      else {
        y = Math.max(8, Math.min(H - ch - 8, (area.top + area.bottom - ch) / 2));
        if (area.left - 12 - cw > 8) x = area.left - 12 - cw;
        else if (area.right + 12 + cw < W - 8) x = area.right + 12;
        else y = Math.max(8, Math.min(area.bottom, H) - ch - 12);
      }
    }
    Object.assign(card.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
  };

  box.addEventListener('click', ({ target }) => {
    const b = target.closest('button');
    if (!b) { if (!card.contains(target) && index < steps.length - 1) move(index + 1); return; } // a tap anywhere goes on
    if (b.dataset.choice) { const act = steps[index].choices[b.dataset.choice][2]; result = act; mine.close(); return; }
    if (b.dataset.tour === 'next') move(index + 1);
    if (b.dataset.tour === 'back') move(index - 1);
    if (b.dataset.tour === 'skip') mine.close();
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' && index < steps.length - 1) move(index + 1);
    if (e.key === 'ArrowLeft') move(index - 1);
    e.stopPropagation();
  });
  box.addEventListener('close', () => { cancelAnimationFrame(frame); mine.remove(); if (box === mine) box = null; result(); });
  box.showModal();
  draw(); follow();
}
