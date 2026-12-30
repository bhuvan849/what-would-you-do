// Every decision a player can make. `infra` is a plain object of numbers:
// a count for stepper parts, or an index into `options` for the rest.
//
// effort = engineering days per step up. Removing or shrinking is free.
// costs  = game rupees per week for each option.

export const SERVER = { capacity: 400, cost: 11000 };
export const DB = {
  capacity: [0, 300, 900, 2400, 6000], // work units a second, per shard
  cost: [0, 15000, 38000, 88000, 200000],
};
export const SHARDS = [1, 2, 4];

export const PARTS = [
  // Traffic
  { id: 'servers', group: 'Traffic', name: 'App servers', min: 1, max: 12, effort: 0,
    what: 'Stateless machines running your code. Each handles 400 requests a second.',
    trade: 'Useful from about 70% busy. Without a load balancer only the first one gets traffic.' },
  { id: 'autoscale', group: 'Traffic', name: 'Autoscaling', options: ['Off', 'On'], costs: [0, 2000], effort: 2,
    what: 'Adds servers when load rises, up to 2.5 times your count, then removes them.',
    trade: 'It reacts an hour late, so slow ramps are fine but sudden spikes still hurt. Extra servers cost 40% more per hour.' },
  { id: 'lb', group: 'Traffic', name: 'Load balancer', options: ['None', 'Round robin', 'Health checks'], costs: [0, 5000, 9000], effort: 1,
    what: 'Spreads requests across servers.',
    trade: 'Round robin keeps sending traffic to a dead server. Health checks stop that.' },
  { id: 'cdn', group: 'Traffic', name: 'CDN', options: ['Off', 'On'], costs: [0, 8000], effort: 1,
    what: 'Serves 95% of static files from edge locations and cuts bandwidth cost by two thirds.',
    trade: 'Does nothing for API reads or writes.' },
  { id: 'limiter', group: 'Traffic', name: 'Rate limiter', options: ['Off', 'Loose', 'Strict'], costs: [0, 3000, 3000], effort: 1,
    what: 'Rejects clients that send too many requests. Loose stops 85% of bots, Strict 98%.',
    trade: 'Strict also blocks 3% of real users, every hour of the week.' },

  // Data
  { id: 'cache', group: 'Data', name: 'Cache', options: ['None', 'One node', 'Cluster'], costs: [0, 9000, 21000], effort: 2,
    what: 'Keeps recent reads in memory. One node serves 1,500 hits a second, a cluster 8,000.',
    trade: 'One node is a single point of failure. After a restart it takes hours to warm up.' },
  { id: 'ttl', group: 'Data', name: 'Cache lifetime', options: ['1 min', '10 min', '1 day'], costs: [0, 0, 0], effort: 0,
    what: 'How long an answer stays cached. Hit rates are 50%, 75% and 92%.',
    trade: 'Longer means more users see old data, which costs trust. Worst where money is shown.' },
  { id: 'db', group: 'Data', name: 'Database size', options: [null, 'S', 'M', 'L', 'XL'], min: 1, max: 4, effort: 2,
    what: 'S handles 300 work units a second, M 900, L 2,400, XL 6,000. A read is 1 unit, a write 3.',
    trade: 'The simplest fix and the priciest. XL is the ceiling, and after that you must shard.' },
  { id: 'replicas', group: 'Data', name: 'Read replicas', min: 0, max: 4, effort: 1,
    what: 'Copies of the database that serve reads, and take over if the primary dies.',
    trade: 'No help with writes. Each costs 70% of the primary.' },
  { id: 'sync', group: 'Data', name: 'Replication', options: ['Async', 'Sync'], costs: [0, 0], effort: 1,
    what: 'Sync waits for a replica to confirm each write, so a failover loses nothing.',
    trade: 'Costs 15% of write capacity and 30 ms. Async is faster but drops the last few writes in a failover.' },
  { id: 'shards', group: 'Data', name: 'Sharding', options: ['1 shard', '2 shards', '4 shards'], costs: [0, 0, 0], effort: 4,
    what: 'Splits data across several primaries, multiplying write capacity.',
    trade: 'Slow to build, and you pay for every shard and its replicas. One dead shard only hurts its own users.' },
  { id: 'queue', group: 'Data', name: 'Write queue', options: ['Off', 'On'], costs: [0, 6000], effort: 2,
    what: 'Accepts writes immediately and works through them at the speed the database allows.',
    trade: 'The backlog has a limit of two hours. Users wait longer for confirmation while it drains.' },

  // Reliability
  { id: 'zones', group: 'Reliability', name: 'Zones', options: ['One', 'Two'], costs: [0, 0], effort: 3,
    what: 'Runs everything across two data centres, so losing one costs half your servers instead of all.',
    trade: 'Adds 25% to server and database cost. Needs health checks to redirect traffic.' },
  { id: 'deploy', group: 'Reliability', name: 'Deploys', options: ['All at once', 'Rolling', 'Canary'], costs: [0, 2000, 6000], effort: 1,
    what: 'How new code goes out. A bad release reaches everyone, a third of users, or 5%.',
    trade: 'Only pays off when a release goes wrong, which it will.' },
  { id: 'monitoring', group: 'Reliability', name: 'Monitoring', options: ['None', 'Alerts and tracing'], costs: [0, 6000], effort: 1,
    what: 'Finds and fixes incidents in half the time.',
    trade: 'Does not prevent anything.' },
  { id: 'breaker', group: 'Reliability', name: 'Circuit breaker', options: ['Off', 'On'], costs: [0, 2000], effort: 1,
    what: 'Stops calling a partner that is timing out and uses a backup path instead.',
    trade: 'Without it, stuck calls hold your threads and take down pages that never needed the partner.' },

  // AI
  { id: 'model', group: 'AI', name: 'Model', options: ['Small', 'Medium', 'Large'], costs: [0, 0, 0], effort: 1, ai: true,
    what: 'Base answer quality is 62%, 76% or 86%. Price per answer rises 1, 2.5 and 8 times.',
    trade: 'Large is slower and usually not needed once the context is good.' },
  { id: 'context', group: 'AI', name: 'Company knowledge', options: ['Long prompt', 'RAG', 'Fine-tuned'], costs: [0, 12000, 14000], effort: 2, ai: true,
    what: 'Long prompt pastes every document in: 8 times the tokens. RAG retrieves the few that matter: 2 times. Fine-tuning bakes them in: 1 time.',
    trade: 'RAG adds the most quality here and stays current. A fine-tuned model is wrong the day a policy changes.' },
  { id: 'agent', group: 'AI', name: 'Orchestration', options: ['Single call', 'Fixed workflow', 'Free agent'], costs: [0, 4000, 6000], effort: 3, ai: true,
    what: 'Some requests need an action, such as a refund. A single call cannot act. A workflow follows set steps, an agent decides its own.',
    trade: 'A workflow uses 2 times the tokens, an agent 5 times, and agents are slow and can loop.' },
  { id: 'semcache', group: 'AI', name: 'Semantic cache', options: ['Off', 'On'], costs: [0, 7000], effort: 2, ai: true,
    what: 'Reuses an old answer when a new question means the same thing. Saves 30% of model calls.',
    trade: 'Sometimes matches the wrong question, costing 3% quality.' },
  { id: 'guard', group: 'AI', name: 'Guardrails', options: ['Off', 'On'], costs: [0, 5000], effort: 1, ai: true,
    what: 'Checks inputs and outputs for prompt injection and unsafe replies.',
    trade: 'Adds 120 ms to every answer.' },
  { id: 'fallback', group: 'AI', name: 'Second provider', options: ['Off', 'On'], costs: [0, 5000], effort: 2, ai: true,
    what: 'Switches to another model provider when the main one is down.',
    trade: 'Prompts behave slightly differently there, so quality drops 5% during the switch.' },
];

export const byId = Object.fromEntries(PARTS.map((p) => [p.id, p]));
export const limits = (p) => [p.min ?? 0, p.max ?? p.options.length - 1];

const BASE = Object.fromEntries(PARTS.map((p) => [p.id, limits(p)[0]]));
export const setup = (changes = {}) => ({ ...BASE, ttl: 1, ...changes });

/** What one part adds to the weekly bill. */
export function partCost(id, infra) {
  const primary = DB.cost[infra.db] * SHARDS[infra.shards];
  if (id === 'servers') return infra.servers * SERVER.cost;
  if (id === 'db') return DB.cost[infra.db];
  if (id === 'shards') return primary - DB.cost[infra.db];
  if (id === 'replicas') return infra.replicas * primary * 0.7;
  if (id === 'zones') return infra.zones ? 0.25 * (infra.servers * SERVER.cost + primary * (1 + infra.replicas * 0.7)) : 0;
  return byId[id].costs[infra[id]];
}
export const weeklyCost = (infra) => PARTS.reduce((sum, p) => sum + partCost(p.id, infra), 0);

/** Engineering days needed to get from one setup to another. */
export const effortBetween = (from, to) =>
  PARTS.reduce((sum, p) => sum + Math.max(0, to[p.id] - from[p.id]) * p.effort, 0);
