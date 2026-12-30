// Everything you can place on the board. `links` lists what a device can talk to
// (one direction is enough). `icon` is an SVG path on a 24 x 24 grid.

const copies = (max, note) => ({ id: 'copies', name: 'Copies', count: [1, max], note });

export const DEVICES = {
  client: { name: 'Users', group: 'Edge', rank: 0, cost: 0, fixed: true, links: ['cdn', 'waf', 'lb', 'app'],
    icon: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21c0-5 3.500-7 8-7s8 2 8 7',
    info: 'Where all traffic comes from. Set how much in the Traffic tab.' },
  cdn: { name: 'CDN', group: 'Edge', rank: 1, cost: 8000, capacity: 20000, ms: 12, managed: true, links: ['storage', 'waf', 'lb', 'app'],
    icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
    info: 'Serves 95% of files near the user. Connect it to file storage and files never touch your servers.' },
  waf: { name: 'Rate limiter', short: 'Limiter', group: 'Edge', rank: 2, cost: 3000, capacity: 8000, ms: 2, managed: true, links: ['lb', 'app'],
    icon: 'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM9 12l2 2 4-4',
    info: 'Drops 90% of bot traffic before it reaches your servers.' },
  lb: { name: 'Load balancer', short: 'Balancer', group: 'Edge', rank: 3, cost: 7000, capacity: 8000, ms: 2, managed: true, links: ['app'],
    icon: 'M4 12h6M10 12l8-7M10 12h9M10 12l8 7M15 5h3v3M16 9l3 3-3 3M18 16v3h-3',
    info: 'Shares traffic between healthy app servers and skips dead ones.' },

  socket: { name: 'Live gateway', short: 'Live', group: 'Edge', rank: 3, cost: 9000, capacity: 3000, ms: 4, config: [copies(8, 'With more than one, connect pub/sub, or messages miss users on the other copies.')], links: ['client', 'app', 'pubsub'],
    icon: 'M12 13.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3M8 16a6 6 0 0 1 0-8M16 8a6 6 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14',
    info: 'Keeps a connection open to every online user, so the server can push messages. Without it, apps must ask again and again.' },

  app: { name: 'App server', short: 'App', group: 'Compute', rank: 4, cost: 11000, capacity: 400, ms: 25, config: [copies(12, 'Several copies survive one of them dying.')],
    links: ['cache', 'db', 'replica', 'queue', 'search', 'pubsub', 'agent', 'guard', 'semcache', 'embed', 'vector', 'rerank', 'gateway', 'llm', 'gpu', 'memory', 'tool'],
    icon: 'M4 4h16v7H4zM4 13h16v7H4zM8 7.500h.010M8 16.500h.010M12 7.500h5M12 16.500h5',
    info: 'Runs your code. Each copy handles 400 requests a second. An AI question holds a connection open, so it counts as 4.' },
  worker: { name: 'Worker', group: 'Compute', rank: 6, cost: 8000, capacity: 200, ms: 0, config: [copies(8, 'More copies drain the queue faster.')], links: ['db', 'replica'],
    icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M5 19l3-3M16 8l3-3',
    info: 'Takes jobs from a queue and writes them to the database, up to 200 a second per copy.' },

  storage: { name: 'File storage', short: 'Files', group: 'Data', rank: 2, cost: 2000, capacity: 20000, ms: 30, managed: true, links: [],
    icon: 'M3 7h6l2 2h10v11H3z', info: 'Holds photos and video. Practically unlimited. Put a CDN in front.' },
  cache: { name: 'Cache', group: 'Data', rank: 5, cost: 9000, capacity: 1500, ms: 2, links: [],
    config: [{ id: 'ttl', name: 'Lifetime', options: ['1 min', '10 min', '1 day'], start: 1, note: 'Hit rates are 50%, 75% and 92%. Longer means older data.' }],
    icon: 'M13 2L5 13h6l-1 9 9-12h-6z', info: 'Answers repeated reads from memory. Useless for writes.' },
  queue: { name: 'Queue', group: 'Data', rank: 5, cost: 6000, capacity: 5000, ms: 4, managed: true, links: ['worker'],
    icon: 'M3 7h5v10H3zM10 7h5v10h-5zM17 12h5M19.500 9.500L22 12l-2.500 2.500', info: 'Accepts writes at once and holds them for workers. It needs a worker connected to a database.' },
  pubsub: { name: 'Pub/sub', group: 'Data', rank: 5, cost: 5000, capacity: 20000, ms: 3, managed: true, links: [],
    icon: 'M12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5M4 6a1.500 1.500 0 1 0 .010 0M20 6a1.500 1.500 0 1 0 .010 0M4 21a1.500 1.500 0 1 0 .010 0M20 21a1.500 1.500 0 1 0 .010 0M5.500 8l4.500 2.500M18.500 8L14 10.500M5.500 18.500l4.500-5M18.500 18.500l-4.500-5',
    info: 'Passes each message to every server that subscribed. It lets several live gateways act as one.' },
  search: { name: 'Search index', short: 'Search', group: 'Data', rank: 7, cost: 12000, capacity: 1200, ms: 18, config: [copies(4, 'A second copy keeps search alive if one dies.')], links: ['db'],
    icon: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13M15.500 15.500L21 21M8 9h5M8 12h3', info: 'Finds words inside text quickly. Cable it to the database to stay in sync. Without it, one search scans the database and costs 15 units.' },
  db: { name: 'Database', short: 'Database', group: 'Data', rank: 7, cost: [15000, 38000, 88000, 200000], capacity: [300, 900, 2400, 6000], ms: 12, links: ['replica'],
    config: [{ id: 'size', name: 'Size', options: ['S', 'M', 'L', 'XL'], note: '300, 900, 2,400 or 6,000 units a second. A read is 1 unit, a write 3.' }],
    icon: 'M4 6c0-4 16-4 16 0v12c0 4-16 4-16 0zM4 6c0 4 16 4 16 0M4 12c0 4 16 4 16 0', info: 'The source of truth. All writes end up here.' },
  replica: { name: 'Read replica', short: 'Replica', group: 'Data', rank: 8, cost: [11000, 27000, 62000, 140000], capacity: [300, 900, 2400, 6000], ms: 12, links: [],
    config: [{ id: 'size', name: 'Size', options: ['S', 'M', 'L', 'XL'], note: 'Usually the same size as the primary, so it can take over.' }],
    icon: 'M3 6c0-3 12-3 12 0v9c0 3-12 3-12 0zM3 6c0 3 12 3 12 0M18 8c2 .5 3 1 3 2v8c0 3-9 3-11 1', info: 'A live copy. Cable it to the database to receive data, and to the app to serve reads. It takes over if the primary dies.' },

  llm: { name: 'LLM API', short: 'LLM', group: 'Models', rank: 9, cost: 0, capacity: [120, 60, 25], ms: [500, 900, 1900], links: [],
    config: [{ id: 'size', name: 'Model', options: ['Small', 'Medium', 'Large'], start: 1, note: 'Better answers cost more: 1, 2.5 and 8 times the price per token.' },
      { id: 'provider', name: 'Provider', options: ['Provider A', 'Provider B'], note: 'Two models from one provider go down together.' },
      { id: 'tuned', name: 'Fine-tuned', options: ['No', 'Yes'], note: 'Adds 5% quality, until your documents change.' }],
    icon: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 16l.8 2.200 2.200.8-2.200.8-.8 2.200-.8-2.200-2.200-.8 2.200-.8z', info: 'A hosted model, billed per token. The provider limits calls to 120, 60 or 25 a second.' },
  gpu: { name: 'Own model on GPUs', short: 'GPUs', group: 'Models', rank: 9, cost: 32000, capacity: 18, ms: 700, config: [copies(10, 'Each GPU server handles 18 calls a second.')], links: [],
    icon: 'M3 6h18v12H3zM8 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M16 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M6 18v3M12 18v3M18 18v3', info: 'An open model you host. Fixed cost and no token bill, so it pays off at high volume. Quality sits between Small and Medium.' },
  gateway: { name: 'Model gateway', short: 'Gateway', group: 'Models', rank: 8, cost: 4000, capacity: 1000, ms: 8, managed: true, links: ['llm', 'gpu'],
    config: [{ id: 'mode', name: 'Routing', options: ['Balanced', 'By difficulty'], note: 'Balanced shares calls between all models that are up. By difficulty sends easy questions to the cheapest and hard ones to the best.' }],
    icon: 'M4 12h5M9 12l6-6h5M9 12l6 6h5M17 3l3 3-3 3M17 15l3 3-3 3', info: 'One door to several models. It shares the calls and skips any model that is down.' },
  embed: { name: 'Embedding model', short: 'Embedder', group: 'Models', rank: 6, cost: 3000, capacity: 600, ms: 25, managed: true, links: ['docs'],
    icon: 'M5 5h.010M12 5h.010M19 5h.010M5 12h.010M12 12h.010M19 12h.010M5 19h.010M12 19h.010M19 19h.010M5 5l7 7 7-7M5 19l7-7 7 7', info: 'Turns text into numbers so that meaning can be compared. Vector search and the semantic cache both need it.' },
  rerank: { name: 'Reranker', short: 'Reranker', group: 'Models', rank: 7, cost: 5000, capacity: 200, ms: 110, managed: true, links: [],
    icon: 'M4 6h10M4 12h7M4 18h4M18 4v16M15 17l3 3 3-3', info: 'Reads the search results again and keeps only the best. Adds 6% quality and cuts prompt tokens by 40%.' },

  vector: { name: 'Vector database', short: 'Vectors', group: 'AI', rank: 7, cost: 11000, capacity: [120, 1500], ms: [90, 15], links: ['docs'],
    config: [{ id: 'index', name: 'Index', options: ['Exact', 'HNSW'], start: 1, note: 'Exact checks every vector: 2% better, but only 120 searches a second. HNSW is approximate and fast.' },
      { id: 'topk', name: 'Results per search', options: ['3', '8', '20'], start: 1, note: 'More results help a little and make every prompt longer.' }],
    icon: 'M12 3v18M3 12h18M12 12l6-6M12 12l-5 6M18 6h.010M7 18h.010', info: 'Finds the passages closest in meaning to the question. This is the R in RAG.' },
  docs: { name: 'Document pipeline', short: 'Documents', group: 'AI', rank: 8, cost: 4000, capacity: 1000, ms: 0, managed: true, links: [],
    icon: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h7', info: 'Splits, embeds and loads documents whenever they change. Needs cables to the embedding model and the vector database.' },
  semcache: { name: 'Semantic cache', short: 'Sem. cache', group: 'AI', rank: 6, cost: 6000, capacity: 1200, ms: 8, managed: true, links: [],
    icon: 'M4 5h16v11H9l-5 4zM12 7l-2 4h4l-2 4', info: 'Reuses answers when a new question means the same as an old one. Skips the model for 30% of questions. Needs the embedding model.' },
  guard: { name: 'Guardrails', short: 'Guard', group: 'AI', rank: 5, cost: 5000, capacity: 800, ms: 70, managed: true, links: [],
    icon: 'M6 11V8a6 6 0 0 1 12 0v3M4 11h16v10H4zM12 15v3', info: 'Checks prompts and answers for injection and unsafe content.' },
  agent: { name: 'Agent runtime', short: 'Agent', group: 'AI', rank: 5, cost: 6000, capacity: 150, ms: 20, config: [copies(6, 'Each copy runs 150 tasks a second.'),
    { id: 'mode', name: 'Style', options: ['Workflow', 'Agent', 'Multi-agent'], note: 'Workflow follows fixed steps: 2 times the tokens. An agent plans for itself: 5 times. Several agents check each other: 9 times, and slow.' }],
    links: ['guard', 'semcache', 'embed', 'vector', 'rerank', 'gateway', 'llm', 'gpu', 'memory', 'tool'],
    icon: 'M7 8h10v9H7zM12 4v4M10 12h.010M14 12h.010M4 11v4M20 11v4M10 21v-4M14 21v-4', info: 'Runs multi-step tasks. Needs a tools API to act on anything.' },
  tool: { name: 'Tools API', short: 'Tools', group: 'AI', rank: 6, cost: 3000, capacity: 400, ms: 120, managed: true, links: ['db'],
    icon: 'M14 6a4 4 0 0 1 5-3l-2.500 2.500 2 2L21 5a4 4 0 0 1-5 5l-8 8a2 2 0 0 1-3-3z', info: 'Safe functions the agent may call: refund an order, change an address.' },
  memory: { name: 'Chat memory', short: 'Memory', group: 'AI', rank: 6, cost: 4000, capacity: 1500, ms: 6, managed: true, links: [],
    icon: 'M5 4h14v16H5zM9 4v16M12 8h4M12 12h4', info: 'Remembers the conversation. Adds 4% quality and a few more tokens.' },
};

export const GROUPS = ['Edge', 'Compute', 'Data', 'Models', 'AI'];

/** Can these two devices use a cable between them? */
export const canLink = (a, b) => DEVICES[a].links.includes(b) || DEVICES[b].links.includes(a);

export function newDevice(type, id, x = 0, y = 0, cfg = {}) {
  const defaults = Object.fromEntries((DEVICES[type].config ?? []).map((c) => [c.id, c.count ? c.count[0] : c.start ?? 0]));
  return { id, type, x, y, off: false, cfg: { ...defaults, ...cfg } };
}

const pick = (value, node, key) => (Array.isArray(value) ? value[node.cfg[key] ?? 0] : value);
export const costOf = (n) => pick(DEVICES[n.type].cost, n, 'size') * (n.cfg.copies ?? 1);
export const capacityOf = (n) => pick(DEVICES[n.type].capacity ?? Infinity, n, n.type === 'vector' ? 'index' : 'size') * (n.cfg.copies ?? 1);
export const baseMs = (n) => pick(DEVICES[n.type].ms ?? 0, n, n.type === 'vector' ? 'index' : 'size');
