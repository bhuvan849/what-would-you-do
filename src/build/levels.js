// Build levels. Each starts from a real situation and asks for a working design.
// `solution` is one valid answer: "Show a solution" uses it, and so do the tests.

import { DEVICES, newDevice } from './devices.js';

/** Write a network as text: make('client app db', 'client-app app-db', { app: { copies: 2 } }) */
export function make(devices, wires, cfg = {}) {
  const nodes = devices.split(' ').map((id) => newDevice(id.replace(/\d+$/, ''), id, 0, 0, cfg[id]));
  return arrange({ nodes, wires: wires.split(' ').filter(Boolean).flatMap((w) => { const [a, ...rest] = w.split('-'); return rest.join('-').split(',').map((b) => [a, b]); }) });
}

/**
 * Tidy layout: left to right by job. `aspect` is the board's width divided by
 * its height. On a narrow board, neighbouring columns merge so devices stay big.
 */
export function arrange(net, aspect = 1.7) {
  const byRank = new Map();
  for (const n of net.nodes) { const r = DEVICES[n.type].rank; byRank.set(r, [...(byRank.get(r) ?? []), n]); }
  const columns = [...byRank.keys()].sort((a, b) => a - b).map((r) => byRank.get(r));
  const shape = (c) => ((c.length - 1) * 132 + 130) / ((Math.max(...c.map((x) => x.length)) - 1) * 104 + 130);
  while (columns.length > 2 && shape(columns) > aspect * 1.15) {
    let best = 1; // never merge the users' column
    for (let k = 1; k < columns.length - 1; k++) if (columns[k].length + columns[k + 1].length < columns[best].length + columns[best + 1]?.length) best = k;
    columns.splice(best, 2, [...columns[best], ...columns[best + 1]]);
  }
  columns.forEach((list, i) => list.forEach((n, j) => {
    // Stagger tall columns, so cables between their own devices stay visible.
    n.x = i * 132 + (list.length > 2 ? (j % 2 ? 22 : -22) : 0);
    n.y = (j - (list.length - 1) / 2) * 104 + (i % 2 ? 14 : -14);
  }));
  return net;
}

const WEB = ['cdn', 'waf', 'lb', 'app', 'cache', 'storage', 'db', 'replica', 'queue', 'worker'];
const RAG = ['llm', 'embed', 'vector', 'docs', 'rerank', 'semcache', 'memory'];
const ALL = Object.keys(DEVICES).filter((t) => t !== 'client');
const shop = 'client cdn storage lb app cache db replica';
const shopWires = 'client-cdn,lb cdn-storage,lb lb-app app-cache,db,replica db-replica';
const web = { static: 300, read: 200, write: 15 };

export const LEVELS = [
  { id: 'first', name: 'First website', tag: 'Web', devices: ['app', 'db', 'cache', 'lb'], traffic: { static: 60, read: 80, write: 10 },
    text: 'A small shop is going online. Users need to reach an app server, and the server needs a database. Add both, then cable them: users to app, app to database.',
    start: make('client', ''), goals: { ok: 0.995 },
    solution: make('client app db', 'client-app app-db'), why: 'This three-part shape is behind almost everything. Every other device exists to protect one of these.' },
  { id: 'sale', name: 'Festival sale', tag: 'Web', devices: WEB, traffic: { static: 900, read: 500, write: 20 },
    text: 'Traffic is ten times higher, mostly photos and product pages. Serve everyone for ₹70,000 a week.',
    start: make('client app db', 'client-app app-db'), goals: { ok: 0.995, cost: 70000 },
    solution: make('client cdn storage lb app cache db', 'client-cdn,lb cdn-storage lb-app app-cache,db', { app: { copies: 2 } }),
    why: 'Files go to the edge and never touch your servers. Repeated reads stay in the cache. The expensive database barely notices.' },
  { id: 'rush', name: 'Order rush', tag: 'Web', devices: WEB, traffic: { read: 60, write: 40 }, minutes: 34, wave: (t) => ({ write: t >= 6 && t < 14 ? 4 : 1 }),
    text: 'Orders jump four times for eight minutes, again and again. No customer may see an error. Budget: ₹60,000 a week.',
    start: make('client lb app db', 'client-lb lb-app app-db', { app: { copies: 2 } }), goals: { ok: 0.995, cost: 60000 },
    solution: make('client lb app queue worker db', 'client-lb lb-app app-queue,db queue-worker worker-db', { app: { copies: 2 } }),
    why: 'The queue takes orders at the speed customers send them. The worker saves them at the speed the database can manage.' },
  { id: 'spof', name: 'No single point of failure', tag: 'Web', devices: WEB, traffic: { read: 250, write: 20 },
    text: 'The game will switch off each device in turn. The shop has to keep working every time.',
    start: make('client app db', 'client-app app-db'), goals: { ok: 0.995, chaos: true, cost: 90000 },
    solution: make('client lb app cache db replica', 'client-lb lb-app app-cache,db,replica db-replica', { app: { copies: 2 } }),
    why: 'Two of everything that can die, and something in front that notices. The cache is allowed to die here only because the database can carry the reads without it.' },
  { id: 'chat', name: 'Add an AI help chat', tag: 'Web + AI', devices: [...WEB, 'llm'], traffic: { ...web, ask: 20 },
    text: 'The shop works. Now customers want to ask questions. Connect a language model to the app server and keep the shop healthy.',
    start: make(shop, shopWires), goals: { ok: 0.995, quality: 0.5 },
    solution: make(`${shop} llm`, `${shopWires} app-llm`, { app: { copies: 2 } }),
    why: 'Each question holds a server connection open while the model thinks, so AI traffic needs more app servers than its request count suggests. And the bot still knows nothing about your shop.' },
  { id: 'rag', name: 'Teach it your shop', tag: 'Web + AI', devices: [...WEB, ...RAG], traffic: { ...web, ask: 20 },
    text: 'The bot invents delivery times. Build retrieval: an embedding model turns the question into a vector, a vector database finds matching passages, and the model answers from them.',
    start: make(`${shop} llm`, `${shopWires} app-llm`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.85, cost: 190000 },
    solution: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }),
    why: 'Better context improved the answers more than a bigger model would have. Try swapping in Large without retrieval to compare.' },
  { id: 'bill', name: 'Cut the token bill', tag: 'Web + AI', devices: [...WEB, ...RAG, 'gateway', 'gpu'], traffic: { ...web, ask: 45 },
    text: 'The chat is a hit and the model bill is out of control. Get the whole system under ₹1.5 lakh a week and still resolve 84% of questions.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 }, llm: { size: 1 } }), goals: { ok: 0.995, quality: 0.84, cost: 150000 },
    solution: make(`${shop} embed vector rerank semcache gateway llm llm2`, `${shopWires} app-embed,vector,rerank,semcache,gateway gateway-llm,llm2`, { app: { copies: 2 }, llm: { size: 0 }, llm2: { size: 1 }, gateway: { mode: 1 } }),
    why: 'Three separate savings: do not ask twice, send fewer tokens, and use the big model only for hard questions. They multiply.' },
  { id: 'agent', name: 'Refunds without humans', tag: 'Agents', devices: [...WEB, ...RAG, 'gateway', 'agent', 'tool', 'guard'], traffic: { ...web, ask: 12, act: 8 },
    text: 'Customers want refunds done, not explained. Add an agent runtime with a tools API that can reach the database. Answers must take under 5 seconds, for at most ₹1.8 lakh a week.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.82, aiMs: 5000, cost: 180000 },
    solution: make(`${shop} agent llm embed vector rerank tool`, `${shopWires} app-agent agent-llm,embed,vector,rerank,tool tool-db`, { app: { copies: 2 } }),
    why: 'A fixed workflow is enough, because a refund always has the same steps. Switch the runtime to Multi-agent and watch the cost and the waiting time.' },
  { id: 'outage', name: 'The model provider goes down', tag: 'Agents', devices: [...WEB, ...RAG, 'gateway', 'gpu', 'agent', 'tool', 'guard'], traffic: { ...web, ask: 20 }, flags: { outage: true },
    text: 'Provider A has an outage, and your chat with it. Keep answering through this and the next one.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.8 },
    solution: make(`${shop} gateway llm llm2 embed vector`, `${shopWires} app-gateway,embed,vector gateway-llm,llm2`, { app: { copies: 2 }, llm2: { provider: 1 } }),
    why: 'A gateway makes models replaceable. The second model has to come from another provider, or your own GPUs, because models from one provider fail together.' },
  { id: 'attack', name: 'Attack on two fronts', tag: 'Agents', devices: ALL, traffic: { ...web, ask: 20, bot: 900 }, flags: { injection: true },
    text: 'Bots are flooding the shop while people trick the chat into free orders. One attack hits the web side and one hits the AI side.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 } }), goals: { ok: 0.995, quality: 0.8, cost: 200000 },
    solution: make(`${shop} waf guard llm embed vector`, 'client-cdn,waf cdn-storage waf-lb lb-app app-cache,db,replica,guard,llm,embed,vector db-replica', { app: { copies: 2 } }),
    why: 'A rate limiter counts requests and cannot read them. Guardrails read them and cannot absorb a flood. You need both.' },
  { id: 'stale', name: 'The policy changed overnight', tag: 'Agents', devices: ALL, traffic: { ...web, ask: 20 }, flags: { docs: true },
    text: 'Someone fine-tuned the model on last month\'s policy. Today the policy is different, and so are 200 documents. Make the answers right again, and keep them right.',
    start: make(`${shop} llm embed vector`, `${shopWires} app-llm,embed,vector`, { app: { copies: 2 }, llm: { tuned: 1 } }), goals: { ok: 0.995, quality: 0.84 },
    solution: make(`${shop} llm embed vector docs`, `${shopWires} app-llm,embed,vector docs-embed,vector`, { app: { copies: 2 } }),
    why: 'Facts belong in retrieval, with a pipeline that updates them. Fine-tuning freezes them inside the model.' },
  { id: 'final', name: 'AI-native marketplace', tag: 'Everything', devices: ALL, traffic: { static: 2500, read: 1400, write: 120, ask: 60, act: 25, bot: 800 }, flags: { injection: true },
    text: 'Launch day for the whole thing. Files, pages, orders, questions, refunds, bots and prompt attacks, all at once. And it has to survive losing any one device.',
    start: make(shop, shopWires), goals: { ok: 0.995, quality: 0.84, chaos: true, cost: 650000 },
    solution: make('client cdn storage waf lb app agent agent2 cache cache2 queue worker db replica guard embed vector vector2 rerank semcache tool gateway llm llm2 llm3',
      'client-cdn,waf cdn-storage waf-lb lb-app app-agent,agent2,cache,cache2,queue,db,replica queue-worker worker-db,replica db-replica agent-guard,embed,vector,vector2,rerank,semcache,tool,gateway agent2-guard,embed,vector,vector2,rerank,semcache,tool,gateway tool-db gateway-llm,llm2,llm3',
      { app: { copies: 6 }, worker: { copies: 2 }, db: { size: 2 }, replica: { size: 2 }, llm: { size: 1 }, llm2: { size: 1, provider: 1 }, llm3: { size: 1, provider: 1 } }),
    why: 'Look at the board from a distance. The AI half has the same shape as the web half: something at the door, a cache, a place for facts, spares for whatever can die, and a queue for work that can wait.' },
];

const byId = (id) => LEVELS.find((l) => l.id === id).solution;
export const TEMPLATES = [
  { id: 'blank', name: 'Empty board', net: make('client', ''), traffic: { static: 60, read: 80, write: 10 } },
  { id: 'web', name: 'Scalable web app', net: byId('spof'), traffic: { static: 100, read: 250, write: 20 } },
  { id: 'rag', name: 'Shop with a RAG chatbot', net: byId('rag'), traffic: { ...web, ask: 20 } },
  { id: 'agent', name: 'Shop with a refund agent', net: byId('agent'), traffic: { ...web, ask: 12, act: 8 } },
  { id: 'all', name: 'AI-native marketplace', net: byId('final'), traffic: LEVELS.at(-1).traffic },
];
