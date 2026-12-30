// The rules of a playthrough: worlds, difficulty, random events, saving a score.

import { setup } from './parts.js';
import { autopilot, simulateWeek } from './engine.js';
import { CALM } from './worlds/shared.js';
import food from './worlds/food.js';
import video from './worlds/video.js';
import payments from './worlds/payments.js';
import support from './worlds/support.js';

export const WORLDS = [food, video, payments, support];
export const worldOf = (id) => WORLDS.find((w) => w.id === id);
export const WEEKS = 8;

// effort = engineering days a week. doubles = weeks with a second event.
export const LEVELS = [
  { id: 'engineer', name: 'Engineer', income: 1, blame: 1, effort: 6, doubles: 0, hidden: false,
    line: 'One event a week, 6 engineering days.' },
  { id: 'senior', name: 'Senior', income: 0.9, blame: 1.4, effort: 5, doubles: 4, hidden: false,
    line: 'Events overlap, users forgive less, 5 engineering days.' },
  { id: 'principal', name: 'Principal', income: 0.82, blame: 1.8, effort: 4, doubles: 6, hidden: true,
    line: 'The second event is not announced. 4 engineering days.' },
];
export const levelOf = (id) => LEVELS.find((l) => l.id === id);

export const STARTS = [
  { id: 'lean', name: 'Bootstrapped', line: 'Little cash, minimal setup.' },
  { id: 'funded', name: 'Funded', line: 'Plenty of cash, users arriving fast.' },
  { id: 'legacy', name: 'Inherited', line: 'Overbuilt and losing money.' },
];

/** Small seeded random generator, so a seed always replays the same game. */
export function randomFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildEvents(world, levelId, seed) {
  const level = levelOf(levelId);
  const random = randomFrom(seed);
  const shuffled = () => world.events.map((e) => [random(), e]).sort((a, b) => a[0] - b[0]).map(([, e]) => e);
  const make = (e) => ({ ...e, windows: e.windows(random()) });
  const weeks = [CALM, ...shuffled().slice(0, WEEKS - 2), world.finale].map(make);
  const extras = shuffled();
  for (let i = 0; i < level.doubles; i++) {
    const week = WEEKS - 2 - i; // the later weeks get the second event
    const pick = extras.findIndex((e) => e.id !== weeks[week].id && e.windows(0).every((w) => !weeks[week].windows.some((x) => x.fault && x.fault === w.fault)));
    const second = make(extras.splice(pick, 1)[0]);
    weeks[week] = { ...weeks[week], windows: [...weeks[week].windows, ...second.windows], second, hidden: level.hidden };
  }
  return weeks;
}

export function newGame(worldId, startId, levelId, seed) {
  const world = worldOf(worldId);
  const { income, blame, effort } = levelOf(levelId);
  let { users, cash, growth, infra } = world.start;
  if (startId === 'funded') { users = Math.round(users * 1.8); cash *= 4; growth *= 1.25; infra = { ...infra, servers: 3, lb: 1 }; }
  if (startId === 'legacy') {
    users = Math.round(users * 1.4); cash *= 1.5; growth *= 0.85;
    infra = { servers: 6, lb: 2, cache: 2, db: 3, replicas: 1, cdn: 0, monitoring: 1, deploy: 1, queue: world.parts.includes('queue') ? 1 : 0,
      ...(world.ai ? { model: 1, db: 2 } : {}) };
  }
  const only = Object.fromEntries(Object.entries(infra).filter(([id]) => world.parts.includes(id)));
  return { worldId, startId, levelId, seed, users, cash, growth, income, blame, effort, trust: 70, week: 0, status: 'playing', infra: setup(only) };
}

/** Cash plus what the user base is worth, discounted by trust. */
export const companyValue = (s) => (s.status === 'bankrupt' || s.status === 'abandoned' ? 0 : s.cash + s.users * 10 * (s.trust / 100));

/** Pick random events that the autopilot can survive, so no deal is hopeless. */
export function fairSeed(worldId, startId, levelId, tries = 8) {
  let seed;
  for (let i = 0; i < tries; i++) {
    seed = Math.floor(Math.random() * 1e9);
    if (rivalRun(worldId, startId, levelId, seed).status === 'playing') break;
  }
  return seed;
}

/** Let the autopilot play the same events, for comparison. */
export function rivalRun(worldId, startId, levelId, seed) {
  const world = worldOf(worldId);
  let state = newGame(worldId, startId, levelId, seed);
  for (const event of buildEvents(world, levelId, seed)) {
    state = simulateWeek(world, state, autopilot(world, state, event), event, false).next;
    if (state.status !== 'playing') break;
  }
  return state;
}
