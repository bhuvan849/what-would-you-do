// Turns hourly numbers into words: the incident log and the diagnosis.

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const clock = (hour) => `${DAYS[Math.floor(hour / 24)]} ${String(hour % 24).padStart(2, '0')}:00`;
const percent = (x) => (x > 9.9 ? 'over 990%' : `${Math.round(x * 100)}%`);

const FAULTS = {
  server: (i) => (!i.lb ? 'The only server taking traffic is down.' : i.lb === 1 ? 'A server died, and round robin is still sending users to it.' : 'A server died. Health checks took it out of rotation.'),
  db: (i) => (i.replicas ? `The primary database died. A replica took over${i.sync ? ' with nothing lost' : ', but the last writes are gone'}.` : i.shards ? 'One shard died. Its users are offline.' : 'The database died and there is no replica.'),
  zone: (i) => (!i.zones ? 'The data centre lost power. Everything you run was in it.' : i.lb === 2 ? 'A zone went dark. Traffic moved to the other one.' : 'A zone went dark, and the balancer keeps sending traffic there.'),
  deploy: (i) => ['The release is broken for everyone.', 'The release is broken. It had reached a third of users.', 'The release is broken. The canary caught it at 5% of users.'][i.deploy],
  cache: (i) => (i.cache === 1 ? 'The cache went down. Every read now hits the database.' : i.cache === 2 ? 'The cache was patched one node at a time. No impact.' : null),
  partner: (i) => (i.breaker ? 'The payment partner hangs. The circuit breaker opened and the backup path is in use.' : 'The payment partner hangs, and your threads are stuck waiting for it.'),
  provider: (i) => (i.fallback ? 'The model provider is down. Switched to the second one.' : 'The model provider is down. No answers at all.'),
  docs: (i) => (i.context === 2 ? 'The fine-tuned model is still quoting the old policy.' : 'The new policy text is live in the assistant.'),
  injection: (i) => (i.guard ? 'Injection attempts are being filtered.' : 'Users are talking the bot into false promises.'),
  actions: () => 'Most chats now need an action, not only an answer.',
  longChats: () => 'Conversations are twice as long as usual.',
  loops: (i) => (i.agent === 2 ? 'Agents are retrying in circles and burning tokens.' : 'Tool errors are appearing. Nothing is looping.'),
};

export function cause(r, infra) {
  if (r.faults.provider && !infra.fallback) return 'the model provider was down';
  if (!r.alive) return 'no server was reachable';
  if (r.faults.deploy && infra.deploy < 2) return 'a bad release was live';
  if (r.faults.partner && r.appUtil <= 1) return 'the payment partner was failing';
  if (r.appUtil > 1) return `the app servers were at ${percent(r.appUtil)}`;
  if (r.dbUtil > 9.9) return 'the database was down';
  if (r.dbUtil > 1) return `the database was at ${percent(r.dbUtil)}`;
  if (r.faults.server || r.faults.zone) return 'traffic was still going to dead servers';
  if (infra.queue && r.backlogFull > 0.98) return 'the write queue was full';
  return 'the strict rate limit rejected real users';
}

export function incidentLog(hours, infra) {
  const log = [];
  let failing = false, before = {}, mostServers = infra.servers, queued = false;
  for (const h of hours) {
    const say = (text, tone = '') => text && log.push({ hour: h.hour, text, tone });
    for (const f in h.faults) if (!before[f]) say(FAULTS[f](infra));
    before = h.faults;
    if (h.fleet > mostServers) { mostServers = h.fleet; say(`Autoscaling is running ${h.fleet} servers.`); }
    if (!queued && h.backlogFull > 0.25) { queued = true; say('The write queue is backing up.'); }
    if (h.backlogFull < 0.02) queued = false;
    if (!failing && h.ok < 0.96) { failing = true; say(`${Math.round((1 - h.ok) * 100)}% of requests failing, because ${cause(h, infra)}.`, 'bad'); }
    else if (failing && h.ok > 0.985) { failing = false; say('Recovered.', 'good'); }
  }
  return log;
}

export function diagnosis(report, world, infra) {
  const w = report.worst;
  if (w.ok > 0.985) {
    const slow = report.hours.reduce((a, b) => (b.latency > a.latency ? b : a));
    if (slow.latency > world.latencyTarget * 1.4) return `Nothing failed, but ${clock(slow.hour)} was slow at ${Math.round(slow.latency)} ms, and impatient users left.`;
    if (world.ai && w.quality < 0.7) return `The system stayed up, but only ${Math.round(w.quality * 100)}% of questions were resolved. Below 70% you lose trust.`;
    return 'Every request was served, close to the response time target.';
  }
  return `The worst moment was ${clock(w.hour)}, when ${Math.max(1, Math.round((1 - w.ok) * 100))}% of requests failed because ${cause(w, infra)}.`;
}
