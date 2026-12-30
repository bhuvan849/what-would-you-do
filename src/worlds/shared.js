// Events that can happen to any company, and helpers for writing new ones.
// Hours count from Monday 00:00, so at(4, 20) is Friday 20:00.

export const at = (day, hour) => day * 24 + hour;
/** The same window repeated on several days. */
export const daily = (days, hour, hours, effect) => days.map((d) => ({ from: at(d, hour), hours, ...effect }));

export const COMMON = {
  server: { id: 'server', title: 'Hardware retirement', hits: 'One app server',
    brief: 'The cloud provider is retiring old machines. One of your app servers will disappear on Thursday morning, for up to 12 hours.',
    windows: () => [{ from: at(3, 9), hours: 12, fault: 'server' }],
    lesson: 'Redundancy needs two things: a spare, and something that notices the failure. Round robin keeps sending users to a dead server until health checks remove it.' },
  db: { id: 'db', title: 'Disk errors on the primary', hits: 'The database primary',
    brief: 'The primary database is logging disk errors. If it goes on Friday evening, a restore from backup takes 10 hours.',
    windows: () => [{ from: at(4, 18), hours: 10, fault: 'db' }],
    lesson: 'A replica turns a ten-hour restore into a failover. Async replication still loses the last writes, so where every write is money, sync earns its extra latency.' },
  zone: { id: 'zone', title: 'Power work at the data centre', hits: 'A whole zone',
    brief: 'Your provider has scheduled electrical work on Wednesday afternoon. A full zone could go dark for 6 hours.',
    windows: () => [{ from: at(2, 14), hours: 6, fault: 'zone' }],
    lesson: 'Ten servers in one building are one point of failure. Two zones cost about a quarter more and only help if traffic is redirected automatically.' },
  deploy: { id: 'deploy', title: 'Big release on Tuesday', hits: 'Everyone on the new version',
    brief: 'Product wants a large rewrite live on Tuesday evening. Test coverage is thin, and a rollback takes about 6 hours.',
    windows: () => [{ from: at(1, 18), hours: 6, fault: 'deploy' }],
    lesson: 'Bad code cannot be scaled away. Limit how many users see a release first, and shorten the time it takes to notice.' },
  cache: { id: 'cache', title: 'Cache security patch', hits: 'The cache',
    brief: 'A critical patch has to go out on Saturday at 19:00. A single cache node will be down for 3 hours and come back empty.',
    windows: () => [{ from: at(5, 19), hours: 3, fault: 'cache' }],
    lesson: 'A cache hides how small the database behind it is. When it empties, every read lands on the database at once, and it stays slow until the cache warms up.' },
  bots: { id: 'bots', title: 'Scrapers', hits: 'Servers and the database',
    brief: 'A competitor is scraping you. Expect bots at 2 to 4 times your normal peak from Tuesday to Friday, around the clock.',
    windows: (r) => [{ from: at(1, 0), hours: 96, bot: 2 + r * 2 }],
    lesson: 'Scaling for bots means paying to serve traffic that never pays you. Drop it at the edge. A strict limit catches more, but also rejects real customers.' },
  partner: { id: 'partner', title: 'Payment partner is unstable', hits: 'Writes, then everything',
    brief: 'The payment gateway has had two incidents this month. Another could leave calls hanging for 8 hours on Saturday.',
    windows: () => [{ from: at(5, 14), hours: 8, fault: 'partner', fixed: true }],
    lesson: 'A slow partner is worse than a dead one, because waiting calls hold your threads. A circuit breaker fails fast and keeps the rest of the product alive. Monitoring cannot fix someone else\'s outage.' },
  slump: { id: 'slump', title: 'Quiet season', hits: 'Revenue',
    brief: 'Half your customers are on holiday. Expect about 55% of normal traffic all week.',
    windows: () => [{ from: 0, hours: 168, all: 0.55 }],
    lesson: 'Scaling down is a skill. Idle capacity is money you could have carried into the next spike.' },
};

export const CALM = { id: 'calm', title: 'A normal week', hits: 'Nothing in particular',
  brief: 'No incidents expected. Use the time to build something you will need later.',
  windows: () => [],
  lesson: 'Quiet weeks are when resilience gets built. Big changes take engineering days you will not have during a crisis.' };

/** A daily traffic curve from 0 to 1, made of bumps: [hour, width, height]. */
export function curve(base, ...bumps) {
  const raw = Array.from({ length: 24 }, (_, h) => bumps.reduce((sum, [hour, width, height]) => {
    const gap = Math.min(Math.abs(h - hour), 24 - Math.abs(h - hour));
    return sum + height * Math.exp(-(gap * gap) / (2 * width * width));
  }, base));
  const top = Math.max(...raw);
  return raw.map((x) => x / top);
}
