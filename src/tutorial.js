// The tutorial. Each lesson is a small broken system that the player fixes with
// the real controls, and the real engine decides whether it worked.
//
// Lesson fields
//   infra, load, faults   the starting system and what is happening to it
//   hours + windows       instead of `faults`: play several hours in a row
//   parts                 the controls the player may use
//   goals                 ok, cap (weekly bill), tokens (rupees an hour), quality, noLoss, freshest
//   nudges                feedback for common wrong turns, first match wins
//   solution              one setup that works, used by "Show me" and the tests

import { tick, conditionsAt, freshMemory, trafficFor } from './engine.js';
import { setup, weeklyCost } from './parts.js';
import { newGame, worldOf } from './game.js';

const load = (l) => ({ static: 80, read: 96, write: 24, ai: 0, bot: 0, ...l });
const only = (l) => ({ static: 0, read: 0, write: 0, ai: 0, bot: 0, ...l });
const two = { servers: 2, lb: 2 };
const chat = only({ static: 26, read: 40, ai: 22 });

export const CHAPTERS = [
  { id: 'traffic', name: 'Traffic', line: 'Servers, load balancers, CDNs and bots.', lessons: [
    { id: 'flow', title: 'Find the breaking point', infra: {}, load: load(), slider: 4, parts: [],
      text: 'Each dot is a request going from a customer to an app server and on to the database. The number on a part is how busy it is. Drag the traffic up until something breaks.',
      goals: { breaks: true }, hint: 'Keep dragging right and watch which part turns red first.', solution: {}, solutionSlider: 2.5,
      why: 'The first part to pass 100% is your bottleneck. Here the database gives up just before the server does. Upgrading anything else first would be wasted money. Finding the bottleneck is most of this game.' },
    { id: 'scale', title: 'Scale out', infra: {}, load: load({ static: 420, read: 100, write: 20 }), parts: ['servers', 'lb'],
      text: '540 requests a second are arriving, and one server handles 400.', goals: { ok: 0.995 },
      hint: 'A second server only helps if something sends traffic to it.', solution: { servers: 2, lb: 1 },
      nudges: [[(i) => i.servers > 1 && !i.lb, 'The new server is idle. Nothing is sending it traffic yet.'], [(i) => i.lb && i.servers < 2, 'The balancer has only one server to choose from.']],
      why: 'The balancer spreads requests, so capacity is now the sum of your servers. This works because app servers keep no data of their own.' },
    { id: 'health', title: 'A server dies', infra: { servers: 3, lb: 1 }, load: load(), faults: { server: true }, parts: ['servers', 'lb'],
      text: 'You have three servers and plenty of capacity, yet a third of requests are failing.', goals: { ok: 0.995 },
      hint: 'Look at how the balancer chooses a server.', solution: { servers: 3, lb: 2 },
      nudges: [[(i) => i.servers > 3 && i.lb === 1, 'Fewer requests fail, but some still go to the dead server.'], [(i) => !i.lb, 'Now everything goes to the server that died.']],
      why: 'Round robin takes turns without looking. Health checks ask each server if it is alive, and skip the ones that do not answer.' },
    { id: 'cdn', title: 'Move files to the edge', infra: two, load: load({ static: 900, read: 100, write: 20 }), parts: ['servers', 'cdn'],
      text: 'Most of this traffic is photos, and they are the same for everyone. Fix it within the budget.', goals: { ok: 0.995, cap: 55000 },
      hint: 'Which part is built to serve identical files to many people?', solution: { ...two, cdn: 1 },
      nudges: [[(i) => i.servers > 2 && !i.cdn, 'It works, but costs more and leaves the servers busy.']],
      why: 'A CDN keeps copies close to users, so 95% of photo requests never reach you. In the video company it is worth even more, because bandwidth is the main bill.' },
    { id: 'bots', title: 'Turn bots away', infra: two, load: load({ bot: 700 }), parts: ['servers', 'db', 'limiter'],
      text: 'Scrapers are sending 700 requests a second. Serve every real customer without paying for the bots.', goals: { ok: 0.995, cap: 50000 },
      hint: 'Try both limiter settings and watch the share of real users served.', solution: { ...two, limiter: 1 },
      nudges: [[(i) => i.limiter === 2, 'Strict also blocks 3% of real customers. Is there a gentler setting?'], [(i) => i.servers > 2 || i.db > 1, 'You are paying to serve bots that will never buy anything.']],
      why: 'Reject bad traffic as early as you can. Strict is worth its false positives only when an attack is so big that Loose lets too much through.' },
  ] },
  { id: 'data', name: 'Data', line: 'Caches, queues, replicas and shards.', lessons: [
    { id: 'cache', title: 'Cache repeated reads', infra: two, load: load({ static: 60, read: 500, write: 20 }), parts: ['servers', 'cache', 'db'],
      text: 'The servers are coping and the database is red. Thousands of people are reading the same few pages. Stay within budget.', goals: { ok: 0.995, cap: 56000 },
      hint: 'The same answer is being computed again and again.', solution: { ...two, cache: 1 },
      nudges: [[(i) => i.db > 1 && !i.cache, 'A bigger database works, at more than twice the price of a cache.'], [(i) => i.servers > 2, 'The servers were never the problem. Fix the part that is red.']],
      why: 'Three in four reads now come from memory, so the database does a quarter of the work.' },
    { id: 'queue', title: 'Writes are different', infra: two, load: load({ static: 60, read: 20, write: 40 }), hours: 12, windows: [{ from: 4, hours: 2, write: 3.75 }], parts: ['cache', 'replicas', 'queue'],
      text: 'A two-hour rush of orders hits at hour 4. Each write costs the database three times as much as a read. No customer should see an error.', goals: { ok: 0.995 },
      hint: 'The database has spare time after the rush. Which part lets work wait?', solution: { ...two, queue: 1 },
      nudges: [[(i) => i.cache && !i.queue, 'A cache repeats old answers. Every order is new.'], [(i) => i.replicas && !i.queue, 'Replicas copy the data, but every write still goes through the one primary.']],
      why: 'The queue accepts orders at once and the database works through them after the rush. Watch the queue fill up, then drain.' },
    { id: 'sustained', title: 'When a queue is not enough', infra: { ...two, queue: 1 }, load: load({ static: 60, read: 20, write: 40 }), hours: 12, windows: [{ from: 2, hours: 9, write: 3.75 }], parts: ['queue', 'db', 'shards'],
      text: 'Now the rush lasts nine hours. The queue fills up and starts refusing orders.', goals: { ok: 0.995 },
      hint: 'You need the database itself to do more work.', solution: { ...two, queue: 1, shards: 1 },
      nudges: [[(i) => !i.queue && i.db === 1 && !i.shards, 'Without the queue it fails from the first hour of the rush.']],
      why: 'Queues move work in time, they do not remove it. For long rushes you need write capacity: a bigger primary, or shards. Sharding takes four engineering days, so in a real game you must start before the news arrives.' },
    { id: 'failover', title: 'Lose the database, keep the money', world: 'payments', infra: two, load: load({ static: 10, read: 60, write: 40 }), faults: { db: true }, parts: ['db', 'replicas', 'sync'],
      text: 'This is a payments company and the primary database has died. Keep serving, and do not lose a single payment.', goals: { ok: 0.995, noLoss: true },
      hint: 'You need a spare, and you need to be sure the spare is up to date.', solution: { ...two, replicas: 1, sync: 1 },
      nudges: [[(i) => i.replicas && !i.sync, 'You are back online, but the replica was a moment behind and the last payments are gone.'], [(i) => i.db > 1 && !i.replicas, 'Bigger, but still only one.'], [(i) => i.sync && !i.replicas, 'Sync needs a replica to write to.']],
      why: 'Sync replication confirms each write on both machines, for 30 ms and some write capacity. For payments that is cheap. For watch history it would be a waste.' },
    { id: 'ttl', title: 'How old may the data be?', world: 'payments', infra: { ...two, cache: 1, ttl: 2 }, load: load({ static: 10, read: 380, write: 30 }), parts: ['cache', 'ttl'],
      text: 'People are seeing yesterday\'s bank balance. The balance may be one minute old at most, and the database must still cope.', goals: { ok: 0.995, freshest: true },
      hint: 'You do not have to remove the cache.', solution: { ...two, cache: 1, ttl: 0 },
      nudges: [[(i) => !i.cache, 'Fresh, but the database cannot answer every read itself.'], [(i) => i.ttl === 1, 'Ten minutes is still too old for a balance.']],
      why: 'A shorter lifetime means a lower hit rate and more database load. Menus can be hours old. Money cannot.' },
  ] },
  { id: 'failure', name: 'Failure and time', line: 'Spikes, bad releases and outages.', lessons: [
    { id: 'autoscale', title: 'Autoscaling is always late', infra: { ...two, db: 3 }, load: only({ static: 300 }), hours: 12, windows: [{ from: 5, hours: 4, static: 5 }], parts: ['servers', 'autoscale'],
      text: 'A push notification goes out at hour 5 and traffic jumps five times in one minute. Serve every hour.', goals: { ok: 0.995 },
      hint: 'Turn autoscaling on first and look at the hour the spike starts.', solution: { ...two, db: 3, servers: 4 },
      nudges: [[(i) => i.autoscale && i.servers < 4, 'Autoscaling recovers from the second hour. It sizes the fleet from the hour before, so the first hour still fails.']],
      why: 'Autoscaling is great for ramps and useless for the first minutes of a spike. If the spike is on your own calendar, add servers beforehand.' },
    { id: 'cold', title: 'The cold cache', infra: { ...two, cache: 1 }, load: load({ static: 60, read: 500, write: 10 }), hours: 12, windows: [{ from: 3, hours: 2, fault: 'cache' }], parts: ['cache', 'replicas', 'db'],
      text: 'The cache restarts at hour 3 and is down for two hours. See how long the damage lasts after it comes back, then prevent it.', goals: { ok: 0.995 },
      hint: 'Either the cache must survive losing a node, or the database must cope without it.', solution: { ...two, cache: 2 },
      why: 'A restarted cache is empty, so reads flood the database until it warms up. A cluster loses only one node at a time. A stronger database also works, for more money.' },
    { id: 'deploy', title: 'Ship a bad release safely', infra: { ...two, servers: 3 }, load: load(), hours: 12, windows: [{ from: 3, hours: 6, fault: 'deploy' }], parts: ['servers', 'deploy', 'monitoring'],
      text: 'The release at hour 3 has a bug. You cannot stop that, but you can limit who sees it. Keep every hour above 95%.', goals: { ok: 0.95 },
      hint: 'How many users should get new code first?', solution: { ...two, servers: 3, deploy: 2 },
      nudges: [[(i) => i.deploy === 1, 'Better. A rolling release still reaches a third of users before it stops.'], [(i) => i.monitoring && !i.deploy, 'You notice in half the time, but everybody is still affected until then.'], [(i) => i.servers > 3, 'More servers are just running more copies of the bug.']],
      why: 'A canary shows new code to 5% of users first. Monitoring shortens the incident, so the two work well together.' },
    { id: 'zone', title: 'Lose a whole data centre', infra: { ...two, servers: 4, replicas: 1 }, load: load(), faults: { zone: true }, parts: ['servers', 'replicas', 'zones'],
      text: 'You have four servers and a database replica. The building they are all in just lost power.', goals: { ok: 0.995 },
      hint: 'Spares only help if they fail separately.', solution: { ...two, servers: 4, replicas: 1, zones: 1 },
      nudges: [[(i) => i.servers > 4 || i.replicas > 1, 'More machines in the same dark building.']],
      why: 'Redundancy means failing independently. Two zones add about a quarter to the cost and take three engineering days.' },
    { id: 'breaker', title: 'Somebody else is down', infra: two, load: load({ static: 300 }), faults: { partner: true }, parts: ['servers', 'breaker'],
      text: 'The payment partner is hanging. Only orders need it, but the whole site is failing. Get above 98%.', goals: { ok: 0.98 },
      hint: 'Your servers are busy waiting for replies that never come.', solution: { ...two, breaker: 1 },
      nudges: [[(i) => i.servers > 2 && !i.breaker, 'More servers means more threads to get stuck. Orders still fail.']],
      why: 'A circuit breaker stops calling a partner that is not answering. Pages that never needed it recover at once, and most orders take a backup path.' },
  ] },
  { id: 'ai', name: 'AI systems', line: 'RAG, model size, agents and guardrails.', lessons: [
    { id: 'rag', title: 'Give the model the right context', world: 'support', infra: two, load: chat, parts: ['model', 'context'],
      text: 'The bot pastes every company document into each prompt. It is expensive and still wrong half the time. The number on the model is the share of questions it resolves.', goals: { quality: 0.5, tokens: 400 },
      hint: 'Send the model less, but choose it better.', solution: { ...two, context: 1 },
      nudges: [[(i) => i.model > 0 && !i.context, 'A bigger model helps a little and multiplies a bill that was already too high.'], [(i) => i.context === 2, 'Cheap and close. It learned your documents, but looks nothing up.']],
      why: 'RAG finds the few passages that matter and sends only those. Fewer tokens and better answers. Fix the context before you pay for a bigger model.' },
    { id: 'docs', title: 'The policy changed', world: 'support', infra: { ...two, context: 2 }, load: chat, faults: { docs: true }, parts: ['model', 'context'],
      text: 'You fine-tuned the model on your documents. Today the refund policy changed, and the bot is confidently quoting the old one.', goals: { quality: 0.5, tokens: 400 },
      hint: 'Where should facts that change be stored?', solution: { ...two, context: 1 },
      nudges: [[(i) => i.context === 2 && i.model, 'A bigger model that learned the wrong policy is still wrong.'], [(i) => i.context === 0, 'The new text is in the prompt, along with everything else. Expensive.']],
      why: 'With RAG you update a document. With fine-tuning you train again. Fine-tune for tone and format, retrieve for facts.' },
    { id: 'agent', title: 'From answering to doing', world: 'support', infra: { ...two, context: 1, model: 1 }, load: chat, parts: ['model', 'agent'],
      text: 'Three in ten customers want something done, such as a refund, and the bot can only talk. Resolve 80% without the token bill running away.', goals: { quality: 0.8, tokens: 900 },
      hint: 'The steps of a refund are always the same.', solution: { ...two, context: 1, model: 1, agent: 1 },
      nudges: [[(i) => i.agent === 2, 'It gets there, but a free agent uses two and a half times the tokens of a workflow and takes twice as long.'], [(i) => i.model === 2 && !i.agent, 'A smarter model that cannot press any buttons.']],
      why: 'Use a fixed workflow when you know the steps, and an agent only when you do not. Agents cost more, take longer and can loop.' },
    { id: 'safety', title: 'A bad day for the bot', world: 'support', infra: { ...two, context: 1, model: 1, agent: 1 }, load: chat, faults: { injection: true, provider: true }, parts: ['model', 'guard', 'fallback'],
      text: 'Your model provider is down, and users are sharing a prompt that makes the bot promise free products. Handle both.', goals: { ok: 0.995, quality: 0.75 },
      hint: 'Two problems, two parts.', solution: { ...two, context: 1, model: 1, agent: 1, guard: 1, fallback: 1 },
      nudges: [[(i) => i.fallback && !i.guard, 'You are answering again. Now stop the free promises.'], [(i) => i.guard && !i.fallback, 'The prompts are filtered, but there is no model to answer.']],
      why: 'Treat user text as untrusted input, and treat a model as a dependency that will go down some day.' },
  ] },
];

/** Run a lesson with the player's setup: one result, or one per hour. */
export function tryLesson(lesson, changes, slider = 1) {
  const world = worldOf(lesson.world ?? 'food');
  const infra = setup(changes);
  const traffic = (m) => Object.fromEntries(Object.entries(lesson.load).map(([k, v]) => [k, v * slider * m.all * (m[k] || 1)]));
  const results = [];
  let memory = freshMemory();
  memory.appLoad = Object.values(lesson.load).reduce((a, b) => a + b, 0);
  for (let hour = 0; hour < (lesson.hours ?? 1); hour++) {
    const { m, faults } = conditionsAt({ windows: lesson.windows ?? [] }, hour, infra.monitoring);
    const r = tick(world, infra, traffic(m), { ...faults, ...lesson.faults }, memory);
    memory = r.memory;
    results.push(r);
  }
  return { world, infra, results, goals: checkGoals(lesson, infra, results) };
}

const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
function checkGoals({ goals: g, hours }, infra, results) {
  const worst = Math.min(...results.map((r) => r.ok)), last = results.at(-1), bill = weeklyCost(infra);
  const list = [];
  const add = (text, now, met) => list.push({ text, now, met });
  if (g.breaks) add('Make requests fail', `${Math.round((1 - worst) * 100)}% failing`, worst < 0.985);
  if (g.ok) add(`Serve ${g.ok > 0.99 ? 'every request' : `${g.ok * 100}% of requests`}${hours ? ', every hour' : ''}`, `${Math.floor(worst * 100 + 1e-6)}%${hours ? ' in the worst hour' : ''}`, worst >= g.ok);
  if (g.cap) add(`Spend at most ${inr(g.cap)} a week`, inr(bill), bill <= g.cap);
  if (g.quality) add(`Resolve ${g.quality * 100}% of questions`, `${Math.round(last.quality * last.chatOk * 100)}%`, last.quality * last.chatOk >= g.quality);
  if (g.tokens) add(`Keep the model bill under ${inr(g.tokens)} an hour`, inr(last.metered), last.metered <= g.tokens);
  if (g.noLoss) add('Lose no writes', last.dataLoss ? 'Some lost' : last.ok > 0.99 ? 'None lost' : 'Offline', !last.dataLoss && last.ok > 0.99);
  if (g.freshest) add('Data at most 1 minute old', !infra.cache ? 'Live' : ['1 minute', '10 minutes', '1 day'][infra.ttl], !infra.cache || infra.ttl === 0);
  return list;
}

// ---------- The practice game ----------
// Two real weeks with a coach. `until` holds a step open until the player does it.
export const practiceState = () => ({ ...newGame('food', 'lean', 'engineer', 1), practice: true });
export const practiceEvents = () => [
  { id: 'p1', title: 'A food vlogger visits', hits: 'Menu reads', brief: 'The video drops on Tuesday. Menu views will run at 5 times normal for three evenings. Orders stay flat.',
    windows: [1, 2, 3].map((d) => ({ from: d * 24 + 17, hours: 6, read: 5 })),
    lesson: 'You read the news, found the parts it would hit, and fixed those before it happened. That is the whole loop.' },
  { id: 'p2', title: 'Quiet season', hits: 'Revenue', brief: 'Many customers are on holiday. Expect about half of normal traffic all week.',
    windows: [{ from: 0, hours: 168, all: 0.55 }],
    lesson: 'Capacity you do not use is money you cannot spend on the next spike. But removing something that takes days to rebuild is a bet that you will not need it soon.' },
];

export const COACH = [
  { screen: 'plan', week: 0, target: '.news', text: 'Always start here. Menu reads will be five times higher, and orders will not change. So ask: which parts do reads pass through?' },
  { screen: 'plan', week: 0, target: '#stage', text: 'This is your system at a normal dinner peak. One server is half busy, and so is the database. Neither has room for five times the reads.' },
  { screen: 'plan', week: 0, target: '#loadtest', text: 'Check before you spend. Drag the load test to 5×.', until: ({ test }) => test >= 5 },
  { screen: 'plan', week: 0, target: '[data-part=servers]', text: 'Both parts are red. Start with the servers: press + to get two.', until: ({ plan }) => plan.servers >= 2 },
  { screen: 'plan', week: 0, target: '[data-part=lb]', text: 'The second one is idle. Choose Health checks, so traffic is shared and a dead server gets skipped.', until: ({ plan }) => plan.lb === 2 },
  { screen: 'plan', week: 0, target: '[data-part=cache]', text: 'Now the database. This is the same menus over and over, so add one cache node.', until: ({ plan }) => plan.cache >= 1 },
  { screen: 'plan', week: 0, target: '#stage', text: 'It is still red at 5×, and that is fine. The load test multiplies everything, including orders. The news only raises reads, so your setup will hold.' },
  { screen: 'plan', week: 0, target: '#bar', text: 'You used 4 of your 6 engineering days. They reset each week and do not carry over. Below that is your profit in a normal week.' },
  { screen: 'plan', week: 0, target: '#next', text: 'Ready. Press Run week and watch Tuesday evening.', until: () => false },
  { screen: 'report', week: 1, target: '#replay', text: 'Drag the slider to Tuesday evening. The diagram shows exactly what your system was doing in that hour.' },
  { screen: 'report', week: 1, target: '.tip', text: 'The game replays each week with every possible change and shows the best one. Here it prefers the cheaper balancer, because no server died. Safety only pays off when something breaks, so weigh this against next week\'s news. Try this change lets you test any idea on the same week.' },
  { screen: 'report', week: 1, target: '.rows', text: 'Trust matters more than one week of profit, because it decides how fast your users grow.' },
  { screen: 'report', week: 1, target: '#next', text: 'One more week, and this time you decide. Press Plan next week.', until: () => false },
  { screen: 'plan', week: 1, target: '.news', text: 'Traffic will halve. Removing parts is free, but adding a cache back later takes two days. Look at what is under 30% busy, decide what to keep, then run the week.' },
];
/** Traffic the load test sends, shared with the planning screen. */
export const testLoad = (world, users, times) => trafficFor(world, users, 1, { all: times });
