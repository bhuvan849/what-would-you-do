// Build levels. Each starts from a real situation and asks for a working design.
// `solution` is one valid answer: "Show a solution" uses it, and so do the tests.

import { DEVICES, newDevice } from './devices.js';

/** Write a network as text: make('client app db', 'client-app app-db', { app: { copies: 2 } }) */
export function make(devices, wires, cfg = {}) {
  const nodes = devices.split(' ').map((id) => newDevice(id.replace(/\d+$/, ''), id, 0, 0, cfg[id]));
  return arrange({ nodes, wires: wires.split(' ').filter(Boolean).flatMap((w) => { const [a, ...rest] = w.split('-'); return rest.join('-').split(',').map((b) => [a, b]); }) });
}

/**
 * Tidy layout for a board of `width` by `height`. Devices go left to right by
 * job and every column is centred, so a simple chain is a straight line.
 * Columns only merge when the devices would otherwise have to shrink.
 */
export function arrange(net, { width = 900, height = 520 } = {}) {
  const byRank = new Map();
  for (const n of net.nodes) { const r = DEVICES[n.type].rank; byRank.set(r, [...(byRank.get(r) ?? []), n]); }
  let columns = [...byRank.keys()].sort((a, b) => a - b).map((r) => byRank.get(r));
  const X = 132, Y = 104, scale = (c) => Math.min(width / ((c.length - 1) * X + 124), height / ((Math.max(...c.map((x) => x.length)) - 1) * Y + 124));
  while (columns.length > 2 && scale(columns) < 0.98) {
    // Try every pair of neighbours (never the users) and keep the one that helps most.
    let best = null;
    for (let k = 1; k < columns.length - 1; k++) {
      const next = columns.toSpliced(k, 2, [...columns[k], ...columns[k + 1]]);
      if (!best || scale(next) > scale(best) + 1e-6 || (scale(next) > scale(best) - 1e-6 && next[k].length < Math.max(...best.map((c) => c.length)))) best = next;
    }
    if (!best || scale(best) <= scale(columns)) break;
    columns = best;
  }

  const near = new Map(net.nodes.map((n) => [n.id, []])), at = new Map(net.nodes.map((n) => [n.id, n]));
  for (const [a, b] of net.wires) if (at.has(a) && at.has(b)) { near.get(a).push(at.get(b)); near.get(b).push(at.get(a)); }
  // Use spare width for air between columns.
  const gap = Math.round(Math.max(X, Math.min(196, (width / Math.min(1.2, scale(columns)) - 150) / Math.max(1, columns.length - 1))));
  const place = () => columns.forEach((list, i) => {
    const inner = list.some((n) => near.get(n.id).some((m) => list.includes(m)));
    list.forEach((n, j) => { n.x = i * gap + (inner && list.length > 2 ? (j % 2 ? 24 : -24) : 0); n.y = (j - (list.length - 1) / 2) * Y; });
  });
  place();
  // Order each column by where its neighbours sit, so cables cross less.
  for (let round = 0; round < 4; round++) {
    for (const list of columns) {
      const pull = new Map(list.map((n) => { const m = near.get(n.id).filter((x) => !list.includes(x)); return [n, m.length ? m.reduce((t, x) => t + x.y, 0) / m.length : n.y]; }));
      list.sort((a, b) => pull.get(a) - pull.get(b));
    }
    place();
  }
  // A device sitting on somebody else's cable steps aside, a whole row's half at a time.
  for (let round = 0; round < 6; round++) {
    let moved = false;
    for (const [a, b] of net.wires) {
      const p = at.get(a), q = at.get(b);
      if (!p || !q || Math.abs(p.x - q.x) < gap * 1.2) continue;
      for (const n of net.nodes) {
        if (n === p || n === q || n.x <= Math.min(p.x, q.x) + 30 || n.x >= Math.max(p.x, q.x) - 30) continue;
        const y = p.y + ((q.y - p.y) * (n.x - p.x)) / (q.x - p.x);
        if (Math.abs(n.y - y) > 40) continue;
        const list = columns.find((c) => c.includes(n)), way = DEVICES[n.type].group === 'Edge' || n.y < y ? -1 : 1;
        for (const m of list) if (way < 0 ? m.y <= n.y : m.y >= n.y) m.y += way * 52;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return net;
}

const WEB = ['cdn', 'waf', 'lb', 'app', 'cache', 'storage', 'db', 'replica', 'queue', 'worker', 'search', 'socket', 'pubsub'];
const RAG = ['llm', 'embed', 'vector', 'docs', 'rerank', 'semcache', 'memory'];
const ALL = Object.keys(DEVICES).filter((t) => t !== 'client');
const shop = 'client cdn storage lb app cache db replica';
const shopWires = 'client-cdn,lb cdn-storage,lb lb-app app-cache,db,replica db-replica';
const web = { static: 300, read: 200, write: 15 };

// `tough` is a design with no single point of failure, on levels where `solution` still has one.
export const LEVELS = [
  { id: 'first', name: 'First website', devices: ['app', 'db', 'cache', 'lb', 'replica'], traffic: { static: 60, read: 80, write: 10 },
    text: 'A small shop is going online. Users need to reach an app server, and the server needs a database. Add both, then cable them: users to app, app to database.',
    start: make('client', ''), goals: { ok: 0.995 },
    solution: make('client app db', 'client-app app-db'), tough: make('client lb app db replica', 'client-lb lb-app app-db,replica db-replica', { app: { copies: 2 } }),
    why: 'This three-part shape is behind almost everything. Every other device exists to protect one of these.' },
  { id: 'sale', name: 'Festival sale', devices: WEB, traffic: { static: 900, read: 500, write: 20 },
    text: 'Traffic is ten times higher, mostly photos and product pages. Serve everyone for ₹70,000 a week.',
    start: make('client app db', 'client-app app-db'), goals: { ok: 0.995, cost: 70000 },
    solution: make('client cdn storage lb app cache db', 'client-cdn,lb cdn-storage lb-app app-cache,db', { app: { copies: 2 } }),
    tough: make('client cdn storage lb app cache cache2 db replica', 'client-cdn,lb cdn-storage lb-app app-cache,cache2,db,replica db-replica', { app: { copies: 2 } }),
    why: 'Files go to the edge and never touch your servers. Repeated reads stay in the cache. The expensive database barely notices.' },
  { id: 'rush', name: 'Order rush', devices: WEB, traffic: { read: 60, write: 40 }, minutes: 34, wave: (t) => ({ write: t >= 6 && t < 14 ? 4 : 1 }),
    text: 'Orders jump four times for eight minutes, again and again. No customer may see an error. Budget: ₹60,000 a week.',
    start: make('client lb app db', 'client-lb lb-app app-db', { app: { copies: 2 } }), goals: { ok: 0.995, cost: 60000 },
    solution: make('client lb app queue worker db', 'client-lb lb-app app-queue,db queue-worker worker-db', { app: { copies: 2 } }),
    tough: make('client lb app queue worker db replica', 'client-lb lb-app app-queue,db,replica queue-worker worker-db,replica db-replica', { app: { copies: 2 } }),
    why: 'The queue takes orders at the speed customers send them. The worker saves them at the speed the database can manage.' },
  { id: 'spof', name: 'No single point of failure', devices: WEB, traffic: { read: 250, write: 20 },
    text: 'The game will switch off each device in turn. The shop has to keep working every time.',
    start: make('client app db', 'client-app app-db'), goals: { ok: 0.995, chaos: true, cost: 90000 },
    solution: make('client lb app cache db replica', 'client-lb lb-app app-cache,db,replica db-replica', { app: { copies: 2 } }),
    why: 'Two of everything that can die, and something in front that notices. The cache is allowed to die here only because the database can carry the reads without it.' },
  { id: 'viral', name: 'A link goes viral', devices: WEB, traffic: { read: 2400, write: 30 },
    text: 'You run a link shortener, and one link is everywhere. 2,400 people click every second. Links never change once created. Budget: ₹1.25 lakh a week.',
    start: make('client lb app db', 'client-lb lb-app app-db', { app: { copies: 2 } }), goals: { ok: 0.995, cost: 125000 },
    solution: make('client lb app cache cache2 db', 'client-lb lb-app app-cache,cache2,db', { app: { copies: 7 }, cache: { ttl: 2 }, cache2: { ttl: 2 } }),
    tough: make('client lb app cache cache2 cache3 db', 'client-lb lb-app app-cache,cache2,cache3,db', { app: { copies: 7 }, cache: { ttl: 2 }, cache2: { ttl: 2 }, cache3: { ttl: 2 } }),
    why: 'Data that never changes can be cached for as long as you like, so the smallest database is enough. Always ask how old an answer may be.' },
  { id: 'search', name: 'Search that finds things', devices: WEB, traffic: { static: 60, read: 100, search: 120, write: 10 },
    text: 'Customers search your catalogue, and every search makes the database read the whole table. Fix it for ₹70,000 a week.',
    start: make('client lb app db', 'client-lb lb-app app-db', { app: { copies: 2 } }), goals: { ok: 0.995, cost: 70000 },
    solution: make('client lb app db search', 'client-lb lb-app app-db,search search-db', { app: { copies: 2 } }),
    tough: make('client lb app db replica search', 'client-lb lb-app app-db,replica,search db-replica search-db', { app: { copies: 2 }, search: { copies: 2 } }),
    why: 'A database is good at finding a row by its key and bad at finding words inside text. A search index is the opposite, so keep both and copy changes across.' },
  { id: 'track', name: 'Where is my rider?', devices: WEB, traffic: { read: 120, write: 30, live: 900 },
    text: 'Customers watch their rider move on a map. Right now every phone asks for the position again and again, and it still lags. Updates must arrive within half a second.',
    start: make('client lb app db', 'client-lb lb-app app-db', { app: { copies: 2 } }), goals: { ok: 0.995, live: 500, cost: 75000 },
    solution: make('client lb socket app db', 'client-lb,socket lb-app socket-app app-db', { app: { copies: 2 } }),
    tough: make('client lb socket pubsub app db replica', 'client-lb,socket lb-app socket-pubsub pubsub-app app-db,replica db-replica', { app: { copies: 2 }, socket: { copies: 2 } }),
    why: 'Polling makes users pay in delay and you pay in servers. An open connection lets the server speak first.' },
  { id: 'group', name: 'Group chat', devices: WEB, traffic: { read: 200, write: 150, live: 7000 },
    text: 'Now it is a chat app: 7,000 messages a second to deliver, more than one gateway can hold. Every message must reach its reader, whichever gateway they are on.',
    start: make('client lb socket app db', 'client-lb,socket lb-app socket-app app-db', { app: { copies: 2 } }), goals: { ok: 0.995, live: 500, cost: 120000 },
    solution: make('client lb socket pubsub app db', 'client-lb,socket lb-app socket-pubsub pubsub-app app-db', { app: { copies: 2 }, socket: { copies: 3 }, db: { size: 1 } }),
    tough: make('client lb socket pubsub app db', 'client-lb,socket lb-app socket-pubsub pubsub-app app-db', { app: { copies: 3 }, socket: { copies: 4 }, db: { size: 1 } }),
    why: 'Sender and reader are usually on different gateways. Pub/sub passes each message to all of them, and the right one delivers it.' },
  { id: 'feed', name: 'Photo feed', devices: WEB, traffic: { static: 3000, read: 1800, write: 60, search: 60 },
    text: 'A photo app with an endless feed. It has to stay up when any one device dies, for ₹2.1 lakh a week.',
    start: make('client lb app cache db', 'client-lb lb-app app-cache,db', { app: { copies: 3 } }), goals: { ok: 0.995, chaos: true, cost: 210000 },
    solution: make('client cdn storage lb app cache cache2 db replica search', 'client-cdn,lb cdn-storage lb-app app-cache,cache2,db,replica,search db-replica search-db', { app: { copies: 6 }, db: { size: 1 }, replica: { size: 1 }, search: { copies: 2 } }),
    why: 'Each kind of request got its own path: photos at the edge, the feed in the cache, words in the index. The database only sees what nobody else can answer.' },
  { id: 'premiere', name: 'Premiere night', devices: WEB, traffic: { static: 4800, read: 500, write: 20, live: 1500 },
    text: 'A film premieres at nine. Everyone streams at once and comments live. Stay under ₹90,000 a week, with comments arriving within half a second.',
    start: make('client lb app db', 'client-lb lb-app app-db', { app: { copies: 4 } }), goals: { ok: 0.995, live: 500, cost: 90000 },
    solution: make('client cdn storage lb socket app cache db', 'client-cdn,lb,socket cdn-storage lb-app socket-app app-cache,db', { app: { copies: 2 } }),
    tough: make('client cdn storage lb socket pubsub app cache db', 'client-cdn,lb,socket cdn-storage lb-app socket-pubsub pubsub-app app-cache,db', { app: { copies: 2 }, socket: { copies: 2 } }),
    why: 'The film is the biggest traffic and the easiest problem, because everybody watches the same file. The small live part needed the real thought.' },
  { id: 'money', name: 'Move money', devices: WEB, traffic: { read: 150, write: 220 },
    text: 'A payments service, all day long at full speed. Payments cannot wait in a long queue, and losing any one device must not stop them. Budget: ₹1.1 lakh a week.',
    start: make('client lb app db', 'client-lb lb-app app-db', { app: { copies: 2 } }), goals: { ok: 0.995, chaos: true, cost: 110000 },
    solution: make('client lb app db replica', 'client-lb lb-app app-db,replica db-replica', { app: { copies: 2 }, db: { size: 1 }, replica: { size: 1 } }),
    why: 'When writes never slow down, a queue only delays the problem. You need a primary that can take them, and an equal partner ready to replace it.' },
  { id: 'chat', name: 'Add an AI help chat', devices: [...WEB, 'llm'], traffic: { ...web, ask: 20 },
    text: 'The shop works. Now customers want to ask questions. Connect a language model to the app server and keep the shop healthy.',
    start: make(shop, shopWires), goals: { ok: 0.995, quality: 0.5 },
    solution: make(`${shop} llm`, `${shopWires} app-llm`, { app: { copies: 2 } }),
    why: 'Each question holds a server connection open while the model thinks, so AI traffic needs more app servers than its request count suggests. And the bot still knows nothing about your shop.' },
  { id: 'rag', name: 'Teach it your shop', devices: [...WEB, ...RAG], traffic: { ...web, ask: 20 },
    text: 'The bot invents delivery times. Build retrieval: an embedding model turns the question into a vector, a vector database finds matching passages, and the model answers from them.',
    start: make(`${shop} llm`, `${shopWires} app-llm`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.85, cost: 190000 },
    solution: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }),
    why: 'Better context improved the answers more than a bigger model would have. Try swapping in Large without retrieval to compare.' },
  { id: 'bill', name: 'Cut the token bill', devices: [...WEB, ...RAG, 'gateway', 'gpu'], traffic: { ...web, ask: 45 },
    text: 'The chat is a hit and the model bill is out of control. Get the whole system under ₹1.5 lakh a week and still resolve 84% of questions.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 }, llm: { size: 1 } }), goals: { ok: 0.995, quality: 0.84, cost: 150000 },
    solution: make(`${shop} embed vector rerank semcache gateway llm llm2`, `${shopWires} app-embed,vector,rerank,semcache,gateway gateway-llm,llm2`, { app: { copies: 2 }, llm: { size: 0 }, llm2: { size: 1 }, gateway: { mode: 1 } }),
    why: 'Three separate savings: do not ask twice, send fewer tokens, and use the big model only for hard questions. They multiply.' },
  { id: 'assist', name: 'Shopping assistant', devices: [...WEB, ...RAG, 'gateway'], traffic: { ...web, search: 80, ask: 20 },
    text: 'The shop now has a search box and an AI assistant, and the database is drowning. Fix search, and raise the assistant to 90% resolved with answers in under 3 seconds.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.9, aiMs: 3000, cost: 190000 },
    solution: make(`${shop} search llm embed vector rerank`, `${shopWires} app-search,llm,embed,vector,rerank search-db`, { app: { copies: 2 } }),
    tough: make(`${shop} search llm embed vector rerank`, `${shopWires} app-search,llm,embed,vector,rerank search-db`, { app: { copies: 2 }, search: { copies: 2 } }),
    why: 'Word search and meaning search are different tools. People who type "blue shirt size M" want the index. People who ask "what do I wear to a wedding in May" need the vectors.' },
  { id: 'stale', name: 'The policy changed overnight', devices: ALL, traffic: { ...web, ask: 20 }, flags: { docs: true },
    text: 'Someone fine-tuned the model on last month\'s policy. Today the policy is different, and so are 200 documents. Make the answers right again, and keep them right.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 }, llm: { tuned: 1 } }), goals: { ok: 0.995, quality: 0.84 },
    solution: make(`${shop} llm embed vector docs`, `${shopWires} app-llm,embed,vector docs-embed,vector`, { app: { copies: 2 } }),
    why: 'Facts belong in retrieval, with a pipeline that updates them. Fine-tuning freezes them inside the model.' },
  { id: 'agent', name: 'Refunds without humans', devices: [...WEB, ...RAG, 'gateway', 'agent', 'tool', 'guard'], traffic: { ...web, ask: 12, act: 8 },
    text: 'Customers want refunds done, not explained. Add an agent runtime with a tools API that can reach the database. Answers must take under 5 seconds, for at most ₹1.8 lakh a week.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.82, aiMs: 5000, cost: 180000 },
    solution: make(`${shop} agent llm embed vector rerank tool`, `${shopWires} app-agent agent-llm,embed,vector,rerank,tool tool-db`, { app: { copies: 2 } }),
    why: 'A fixed workflow is enough, because a refund always has the same steps. Switch the runtime to Multi-agent and watch the cost and the waiting time.' },
  { id: 'outage', name: 'The model provider goes down', devices: [...WEB, ...RAG, 'gateway', 'gpu', 'agent', 'tool', 'guard'], traffic: { ...web, ask: 20 }, flags: { outage: true },
    text: 'Provider A has an outage, and your chat with it. Keep answering through this and the next one.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.8 },
    solution: make(`${shop} gateway llm llm2 embed vector`, `${shopWires} app-gateway,embed,vector gateway-llm,llm2`, { app: { copies: 2 }, llm2: { provider: 1 } }),
    why: 'A gateway makes models replaceable. The second model has to come from another provider, or your own GPUs, because models from one provider fail together.' },
  { id: 'attack', name: 'Attack on two fronts', devices: ALL, traffic: { ...web, ask: 20, bot: 900 }, flags: { injection: true },
    text: 'Bots are flooding the shop while people trick the chat into free orders. One attack hits the web side and one hits the AI side.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.8, cost: 200000 },
    solution: make(`${shop} waf guard llm embed vector`, 'client-cdn,waf cdn-storage waf-lb lb-app app-cache,db,replica,guard,llm,embed,vector db-replica', { app: { copies: 2 } }),
    why: 'A rate limiter counts requests and cannot read them. Guardrails read them and cannot absorb a flood. You need both.' },
  { id: 'home', name: 'Bring the model home', devices: [...WEB, ...RAG, 'gateway', 'gpu'], traffic: { read: 100, write: 10, ask: 160 },
    text: 'At 160 questions a second, the token bill is bigger than the rest of the company. Resolve 84% for under ₹3.4 lakh a week.',
    start: make('client lb app db embed vector gateway llm llm2 llm3', 'client-lb lb-app app-db,embed,vector,gateway gateway-llm,llm2,llm3', { app: { copies: 2 }, llm3: { provider: 1 } }), goals: { ok: 0.995, quality: 0.84, cost: 340000 },
    solution: make('client lb app db embed vector rerank semcache gpu', 'client-lb lb-app app-db,embed,vector,rerank,semcache,gpu', { app: { copies: 3 }, gpu: { copies: 7 } }),
    tough: make('client lb app db replica embed vector rerank semcache gpu', 'client-lb lb-app app-db,replica,embed,vector,rerank,semcache,gpu db-replica', { app: { copies: 3 }, gpu: { copies: 7 } }),
    why: 'APIs charge for each token and GPUs charge for each week, so high steady volume favours your own. The open model is weaker, and good retrieval made up the difference.' },
  { id: 'gpt', name: 'Your own ChatGPT', devices: ALL, traffic: { read: 60, write: 40, ask: 200 }, flags: { injection: true },
    text: 'A chat product where the AI is everything. It must remember conversations, resist prompt attacks, answer within 4 seconds and survive losing any one device.',
    start: make('client lb app db llm', 'client-lb lb-app app-db,llm', { app: { copies: 3 } }), goals: { ok: 0.995, quality: 0.88, aiMs: 4000, chaos: true, cost: 500000 },
    solution: make('client lb app db replica guard memory embed vector vector2 rerank semcache gateway llm llm2 llm3 llm4', 'client-lb lb-app app-db,replica,guard,memory,embed,vector,vector2,rerank,semcache,gateway db-replica gateway-llm,llm2,llm3,llm4', { app: { copies: 4 }, llm3: { provider: 1 }, llm4: { provider: 1 } }),
    why: 'Provider limits, not your servers, decide how many people you can serve. Several models behind one gateway raise the limit and remove the single point of failure together.' },
  { id: 'fleet', name: 'A call centre of agents', devices: ALL, traffic: { read: 100, write: 20, ask: 30, act: 90 },
    text: '90 customers a second want something done. Run a fleet of agents that resolves 80%, replies within 8 seconds and has no single point of failure.',
    start: make('client lb app agent db llm embed vector tool', 'client-lb lb-app app-agent,db agent-llm,embed,vector,tool tool-db', { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.8, aiMs: 8000, chaos: true, cost: 620000 },
    solution: make('client lb app agent db replica embed vector vector2 rerank tool gateway llm llm2 llm3 llm4 llm5', 'client-lb lb-app app-agent,db,replica db-replica agent-embed,vector,vector2,rerank,tool,gateway tool-db gateway-llm,llm2,llm3,llm4,llm5', { app: { copies: 3 }, agent: { copies: 2 }, llm3: { provider: 1 }, llm4: { provider: 1 }, llm5: { provider: 1 } }),
    why: 'One customer is several model calls, so agents reach provider limits long before the traffic looks big. Count steps, not requests.' },
  { id: 'final', name: 'AI-native marketplace', devices: ALL, traffic: { static: 2500, read: 1400, write: 120, ask: 60, act: 25, bot: 800 }, flags: { injection: true },
    text: 'Launch day for the whole thing. Files, pages, orders, questions, refunds, bots and prompt attacks, all at once. And it has to survive losing any one device.',
    start: make(shop, shopWires), goals: { ok: 0.995, quality: 0.84, chaos: true, cost: 650000 },
    solution: make('client cdn storage waf lb app agent agent2 cache cache2 queue worker db replica guard embed vector vector2 rerank semcache tool gateway llm llm2 llm3',
      'client-cdn,waf cdn-storage waf-lb lb-app app-agent,agent2,cache,cache2,queue,db,replica queue-worker worker-db,replica db-replica agent-guard,embed,vector,vector2,rerank,semcache,tool,gateway agent2-guard,embed,vector,vector2,rerank,semcache,tool,gateway tool-db gateway-llm,llm2,llm3',
      { app: { copies: 6 }, worker: { copies: 2 }, db: { size: 2 }, replica: { size: 2 }, llm: { size: 1 }, llm2: { size: 1, provider: 1 }, llm3: { size: 1, provider: 1 } }),
    why: 'Look at the board from a distance. The AI half has the same shape as the web half: something at the door, a cache, a place for facts, spares for whatever can die, and a queue for work that can wait.' },
  { id: 'super', name: 'The super app', devices: ALL, traffic: { static: 3000, read: 1500, write: 100, search: 100, live: 3000, ask: 60, act: 30, bot: 800 }, flags: { injection: true, outage: true },
    text: 'Shopping, search, chat, payments, an assistant and agents, in one app. Provider A is down, bots and prompt attacks are up, and no single device may bring you down.',
    start: make(shop, shopWires), goals: { ok: 0.995, quality: 0.84, live: 500, chaos: true, cost: 800000 },
    solution: make('client cdn storage waf lb socket pubsub app agent agent2 cache cache2 queue worker db replica search guard embed vector vector2 rerank semcache tool gateway llm llm2 llm3',
      'client-cdn,waf,socket cdn-storage waf-lb lb-app socket-pubsub pubsub-app app-agent,agent2,cache,cache2,queue,db,replica,search search-db queue-worker worker-db,replica db-replica agent-guard,embed,vector,vector2,rerank,semcache,tool,gateway agent2-guard,embed,vector,vector2,rerank,semcache,tool,gateway tool-db gateway-llm,llm2,llm3',
      { app: { copies: 7 }, socket: { copies: 2 }, worker: { copies: 2 }, db: { size: 2 }, replica: { size: 2 }, search: { copies: 2 }, llm: { provider: 1 }, llm2: { provider: 1 }, llm3: { provider: 1 } }),
    why: 'Nothing here is new. It is every earlier level on one board, and that is what large systems are: small, well understood pieces with clear edges.' },
];

/** The level map. */
export const CHAPTERS = [
  { name: 'Web basics', line: 'Servers, caches, queues and spares.', levels: ['first', 'sale', 'rush', 'spof', 'viral'] },
  { name: 'Real products', line: 'Search, live updates, feeds and payments.', levels: ['search', 'track', 'group', 'feed', 'premiere', 'money'] },
  { name: 'Add AI', line: 'Chat, retrieval and the token bill.', levels: ['chat', 'rag', 'bill', 'assist', 'stale'] },
  { name: 'Agents and trouble', line: 'AI that acts, and what goes wrong.', levels: ['agent', 'outage', 'attack'] },
  { name: 'AI at scale', line: 'Your own GPUs, chat products and agent fleets.', levels: ['home', 'gpt', 'fleet'] },
  { name: 'Final exams', line: 'Everything on one board.', levels: ['final', 'super'] },
];

const byId = (id) => LEVELS.find((l) => l.id === id).solution;
export const TEMPLATES = [
  { id: 'blank', name: 'Empty board', net: make('client', ''), traffic: { static: 60, read: 80, write: 10 } },
  { id: 'web', name: 'Scalable web app', net: byId('spof'), traffic: { static: 100, read: 250, write: 20 } },
  { id: 'rag', name: 'Shop with a RAG chatbot', net: byId('rag'), traffic: { ...web, ask: 20 } },
  { id: 'agent', name: 'Shop with a refund agent', net: byId('agent'), traffic: { ...web, ask: 12, act: 8 } },
  { id: 'all', name: 'AI-native marketplace', net: byId('final'), traffic: LEVELS.find((l) => l.id === 'final').traffic },
];
