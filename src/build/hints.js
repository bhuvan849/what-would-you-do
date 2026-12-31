// Hints that read the player's own board. Three depths:
//   look   where the problem is, and which device to point at
//   think  the idea that solves it
//   step   one exact move, which the game can also do for them
// The first two come from the simulation. The last compares with our solution.

import { DEVICES, newDevice } from './devices.js';
import { lint } from './network.js';
import { merge } from './match.js';
import { goalList, rupees, share, time } from './goals.js';

const low = (type) => { const n = DEVICES[type].name; return /^(CDN|LLM)/.test(n) ? n : n[0].toLowerCase() + n.slice(1); };
const an = (type) => type === 'pubsub' ? 'pub/sub' : `${/^[aeiouL]/.test(low(type)) && !/^load/.test(low(type)) && !/^live/.test(low(type)) ? 'an' : 'a'} ${low(type)}`;
const listOf = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** What is wrong, in words, for a board that has been examined. Null when all goals are met. */
export function diagnose(level, net, seen) {
  const has = (...types) => net.nodes.some((n) => types.includes(n.type) && !n.off), find = (...types) => net.nodes.find((n) => types.includes(n.type))?.id ?? null;
  const t = level.traffic, flags = level.flags ?? {}, failed = goalList(level, seen).filter((g) => !g[2]);
  const off = net.nodes.find((n) => n.off);
  if (off) return { focus: off.id, look: `The ${low(off.type)} is switched off.`, think: 'Switch it back on, or remove it if you no longer need it.' };
  if (!failed.length) return null;
  const issue = lint(net)[0];
  if (issue?.id) return { focus: issue.id, look: `Check the ${low(net.nodes.find((n) => n.id === issue.id).type)}. ${issue.text}`, think: 'A device only works when it is cabled to the ones it depends on. Select it and press Connect to see what it can talk to.' };

  const w = seen.worst;
  if (w.ok < level.goals.ok) {
    const hot = net.nodes.filter((n) => (w.util[n.id] ?? 0) > 1.001).sort((a, b) => w.util[b.id] - w.util[a.id])[0];
    if (hot) {
      const load = w.util[hot.id], look = `The ${low(hot.type)} is ${hot.type === 'queue' ? 'full' : load > 10 ? `getting ${Math.round(load)} times what it can handle` : `at ${Math.round(load * 100)}%`}, so requests fail there first. Fix this one before anything else.`;
      const [think, ...wants] = why(hot.type);
      return { focus: hot.id, look, think, wants };
    }
    const lost = Object.entries(w.kinds).filter(([k]) => k !== 'bot').sort((a, b) => a[1].ok - b[1].ok)[0];
    return { focus: find('client'), look: `Follow a request in the Trace tab. ${{ static: 'Files', read: 'Reads', write: 'Writes', search: 'Searches', live: 'Live messages', ask: 'AI questions', act: 'AI actions' }[lost?.[0]] ?? 'Requests'} are not getting through.`, think: lost?.[0] === 'ask' || lost?.[0] === 'act' ? (flags.outage ? 'Provider A is down. You need a model from somewhere else, and something that switches to it.' : 'The app server needs a model it can call.') : lost?.[0] === 'live' ? 'Several live gateways do not know about each other. Something has to pass each message to all of them.' : 'Every request needs a path from the users to a device that can answer it.' };
  }
  // The idea, followed by the devices it is about, so the exact step matches it.
  function why(type) {
    const total = (t.static ?? 0) + (t.read ?? 0) || 1;
    if (type === 'app') {
      if (t.live && !has('socket')) return ['Phones keep asking "anything new?" and every question costs you. What if the server could speak first?', 'socket'];
      if (t.bot && !has('waf')) return ['Look at who is sending this traffic. Most of it will never buy anything, so stop it before it gets here.', 'waf'];
      if ((t.static ?? 0) / total > 0.45 && !has('cdn')) return ['Most of what it sends is the same files, again and again. Those do not have to come from your server at all.', 'cdn', 'storage'];
      return ['One server can only do so much. Run more copies, and put something in front that shares the work.'];
    }
    if (type === 'db' || type === 'replica') {
      if (t.search && !has('search')) return ['Finding words inside text makes a database read the whole table. There is a tool made for exactly that.', 'search'];
      if (t.bot && !has('waf')) return ['Bots are reaching your database. Block them at the door.', 'waf'];
      if ((t.read ?? 0) > 3 * (t.write ?? 0) && !has('cache')) return ['It answers the same reads over and over. Keep the popular answers somewhere faster.', 'cache'];
      if (level.wave && !(has('queue') && has('worker'))) return ['Orders come in bursts, and the database has quiet minutes in between. Let the work wait in line.', 'queue', 'worker'];
      return ['It is doing real work that cannot be avoided. Give it a bigger size, or a replica to take the reads.'];
    }
    if (type === 'llm') return ['Model providers limit how many calls you can make. Call it less often, or share the calls between several models.', 'gateway', 'llm', 'semcache', 'gpu'];
    if (type === 'gpu') return ['Each GPU server answers about 18 questions a second. Add copies, or reuse answers so fewer questions reach it.', 'semcache'];
    if (type === 'cache') return ['One cache node serves 1,500 reads a second. Two of them share the load.', 'cache'];
    if (type === 'socket') return ['One gateway holds about 3,000 messages a second. Add copies, and make sure they can pass messages to each other.', 'pubsub'];
    if (type === 'agent' || type === 'worker') return ['It works through tasks at a fixed speed. More copies means more speed.', type];
    if (type === 'vector') return ['One vector database has a limit on searches. Check its index type, or add a second one.', 'vector'];
    return ['It needs more capacity, or less traffic reaching it.'];
  }

  const g = level.goals, r = seen.last, key = failed[0];
  if (g.live && (r.kinds.live?.ms ?? Infinity) > g.live) return { focus: find('app'), look: `Live messages take ${time(r.kinds.live?.ms ?? 0)}. The waiting happens between one question from the phone and the next.`, wants: ['socket'], think: 'Asking again and again will always lag. Keep a connection open, so the server can push.' };
  if (g.quality && (r.quality ?? 0) < g.quality) {
    const look = `Only ${share(r.quality ?? 0)} of AI requests are resolved, and you need ${share(g.quality)}.`;
    if (t.act && !(has('agent') && has('tool'))) return { focus: find('app', 'agent'), look: `${look} Customers want things done, and nothing here can act.`, wants: ['agent', 'tool'], think: 'You need something that runs the steps of a task, and safe tools it is allowed to use.' };
    if (flags.injection && !has('guard')) return { focus: find('llm', 'gpu', 'app'), look: `${look} Users are tricking the model.`, wants: ['guard'], think: 'Treat what users type as untrusted. Check it before the model sees it.' };
    if (flags.docs && (!has('docs') || net.nodes.some((n) => n.type === 'llm' && n.cfg.tuned))) return { focus: find('llm', 'vector'), look: `${look} It is confident about things that are no longer true.`, wants: ['docs'], think: 'Facts that change should not live inside the model. Keep them in a store that is updated whenever the documents change.' };
    if (!has('vector') || !has('embed')) return { focus: find('llm', 'gpu', 'app'), look: `${look} The model knows nothing about this company.`, wants: ['embed', 'vector'], think: 'Before answering, find the passages that matter and give them to the model. That takes something to compare meaning, and somewhere to search.' };
    if (!has('rerank')) return { focus: find('vector'), look: `${look} The model gets the right topic, but not always the best passages.`, wants: ['rerank'], think: 'Read the search results a second time and keep only the best ones.' };
    return { focus: find('llm', 'gpu'), look: `${look} The context is good, so look at the model itself.`, think: 'Try a larger model, chat memory, or more results per search.' };
  }
  if (g.aiMs && r.aiMs > g.aiMs) return { focus: find('agent', 'llm', 'gpu'), look: `AI replies take ${time(r.aiMs)}, and the limit is ${time(g.aiMs)}.`, think: 'Time goes into model size, prompt length and the number of steps. A busy model is slow too, so check how loaded it is.' };
  if (key[3] === 'cost') {
    const spare = net.nodes.filter((n) => !DEVICES[n.type].managed && n.type !== 'client' && (r.util[n.id] ?? 0) < 0.25 && DEVICES[n.type].cost)[0];
    if (r.tokenCost > r.cost * 0.3) return { focus: find('llm'), look: `You are ${rupees(r.cost - g.cost)} a week over. ${rupees(r.tokenCost)} of the bill is model tokens.`, wants: ['semcache', 'rerank', 'gateway', 'gpu'], think: 'Token bills shrink in three ways: ask less often, send shorter prompts, or use a cheaper model for easy questions. At high volume, your own GPUs also help.' };
    return { focus: spare?.id ?? find('db'), look: `Everything works, but you are ${rupees(r.cost - g.cost)} a week over budget.${spare ? ` The ${low(spare.type)} is barely used.` : ''}`, think: 'Look for devices under 25% busy. A smaller size or fewer copies may be enough, and a cache or CDN is often cheaper than more servers.' };
  }
  if (seen.weak.length) { const n = seen.weak[0]; return { focus: n.id, look: `If the ${low(n.type)} dies, everything stops.`, wants: n.type === 'db' ? ['replica'] : [n.type], think: n.type === 'db' ? 'It needs a copy that is kept up to date and can take over.' : 'It needs a spare: a second copy, or a second device next to it.' }; }
  return { focus: null, look: `One goal is left: ${key[0].toLowerCase()}.`, think: 'Compare the number you have with the number you need, then find the device it depends on.' };
}

/**
 * One move towards our solution, as { text, patch }. Null once the boards match.
 * `help` is the diagnosis, so the move answers the problem just described.
 */
export function nextStep(level, net, help) {
  const goal = level.solution, mine = new Map(), used = new Set();
  // Pair up devices of the same type, in order.
  for (const g of goal.nodes) { const m = net.nodes.find((n) => n.type === g.type && !used.has(n.id)); if (m) { mine.set(g.id, m); used.add(m.id); } }
  const linked = (a, b) => net.wires.some((w) => w.includes(a) && w.includes(b));
  const partners = (id) => goal.wires.filter((w) => w.includes(id)).map((w) => (w[0] === id ? w[1] : w[0]));
  const nameOf = (id) => { const g = goal.nodes.find((n) => n.id === id); return low(g.type); };

  const change = (g) => {
    const m = mine.get(g.id), c = (DEVICES[g.type].config ?? []).find((x) => m.cfg[x.id] !== g.cfg[x.id]);
    if (m.off) return { text: `Switch the ${low(m.type)} on.`, patch: { put: [{ ...m, off: false }] }, focus: m.id };
    if (c) return { text: c.count ? `Run ${g.cfg[c.id]} ${g.cfg[c.id] === 1 ? 'copy' : 'copies'} of the ${low(m.type)}.` : `On the ${low(m.type)}, set ${c.name.toLowerCase()} to ${c.options[g.cfg[c.id]]}.`, patch: { put: [{ ...m, cfg: { ...m.cfg, [c.id]: g.cfg[c.id] } }] }, focus: m.id };
    return null;
  };
  const wants = help?.wants ?? [], rank = (g) => (wants.includes(g.type) ? wants.indexOf(g.type) : 99);
  const missing = goal.nodes.filter((g) => !mine.has(g.id) && partners(g.id).some((p) => mine.has(p)));
  missing.sort((a, b) => rank(a) - rank(b));
  // If the problem is the device itself, and nothing we want is missing, change that device first.
  const sick = goal.nodes.find((g) => mine.get(g.id)?.id === help?.focus), cure = sick && !(missing[0] && rank(missing[0]) < 99) && change(sick);
  if (cure) return cure;
  if (missing.length) {
    const g = missing[0], to = partners(g.id).filter((p) => mine.has(p));
    let i = 1; while (net.nodes.some((n) => n.id === `${g.type}${i}`)) i += 1;
    const near = mine.get(to[0]), node = newDevice(g.type, `${g.type}${i}`, near.x + 138, near.y, g.cfg);
    // The closest free place next to the device it connects to.
    const taken = () => net.nodes.some((n) => Math.abs(n.x - node.x) < 100 && Math.abs(n.y - node.y) < 96);
    for (let k = 1; taken(); k++) node.y = near.y + Math.ceil(k / 2) * (k % 2 ? 104 : -104);
    const extra = (DEVICES[g.type].config ?? []).filter((c) => g.cfg[c.id] !== (c.count ? c.count[0] : c.start ?? 0)).map((c) => `${c.name.toLowerCase()} to ${c.count ? g.cfg[c.id] : c.options[g.cfg[c.id]]}`);
    return { text: `Add ${an(g.type)} and connect it to the ${listOf([...new Set(to.map(nameOf))])}.${extra.length ? ` Set ${listOf(extra)}.` : ''}`, patch: { put: [node], join: to.map((p) => [mine.get(p).id, node.id]) }, focus: near.id };
  }
  for (const [a, b] of goal.wires) {
    const p = mine.get(a), q = mine.get(b);
    if (p && q && !linked(p.id, q.id)) return { text: `Connect the ${low(p.type)} to the ${low(q.type)}.`, patch: { join: [[p.id, q.id]] }, focus: p.id };
  }
  for (const g of goal.nodes) { const step = change(g); if (step) return step; }
  const extra = net.nodes.find((n) => !used.has(n.id));
  return extra ? { text: `Remove the ${low(extra.type)}. This design does not need it.`, patch: { drop: [extra.id] }, focus: extra.id } : null;
}

export const applyStep = (net, step) => merge(net, step.patch);
