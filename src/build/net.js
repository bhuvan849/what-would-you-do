// Connects players browser to browser with WebRTC, through the PeerJS library.
// A small public server introduces the browsers. After that, messages travel
// directly between them. The player who made the room relays to everyone else.
//
// Everything that arrives here comes from someone else's computer. It is only
// size-checked in this file; whoever uses a message must validate it.

import { cleanName, newCode } from './match.js';

const PREFIX = 'wwyd-room-', MAX_BYTES = 60000, MAX_PLAYERS = 4;

/** Rooms need WebRTC, which Claude's preview does not allow. */
export const canConnect = () => typeof RTCPeerConnection === 'function' && !window.claude && !/claude/.test(location.hostname);

let library;
const load = () => (library ??= new Promise((done, fail) => {
  const tag = document.createElement('script');
  tag.src = new URL('../vendor/peerjs.min.js', import.meta.url).href;
  tag.onload = () => done(window.Peer);
  tag.onerror = () => { library = null; fail(new Error('Could not load the connection library.')); };
  document.head.append(tag);
}));

const WORDS = {
  'peer-unavailable': 'No room has that code. Check it, or ask your friend to open the room again.',
  'unavailable-id': 'busy', network: 'Cannot reach the connection service. Check your internet and try again.',
  'browser-incompatible': 'This browser cannot connect to other players. Try Chrome, Safari, Firefox or Edge.',
};
for (const type of ['server-error', 'socket-error', 'socket-closed', 'disconnected']) WORDS[type] = WORDS.network;
const explain = (e) => new Error(WORDS[e?.type] ?? 'The connection failed. Some mobile and office networks block direct connections, so try another network.');

/**
 * Open or join a room. `on` receives players(list), message(from, data) and closed(reason).
 * Returns { code, me, host, send(data), close() }. Player 0 is always the host.
 */
export async function openRoom({ code, name, limit = MAX_PLAYERS, on }) {
  const Peer = await load(), options = { debug: 0, ...window.WWYD_PEER };
  const host = !code, links = new Map();
  let players = [{ id: 0, name: cleanName(name) || 'Player 1' }], me = 0, open = true, next = 1;

  const start = (id) => new Promise((done, fail) => {
    const peer = id ? new Peer(id, options) : new Peer(options), slow = setTimeout(() => { peer.destroy(); fail(explain({ type: 'network' })); }, 15000);
    peer.once('open', () => { clearTimeout(slow); done(peer); });
    peer.once('error', (e) => { clearTimeout(slow); peer.destroy(); fail(e?.type === 'unavailable-id' ? e : explain(e)); });
  });
  const pack = (data) => JSON.stringify(data);
  const unpack = (text) => { if (typeof text !== 'string' || text.length > MAX_BYTES) return null; try { return JSON.parse(text); } catch { return null; } };

  let peer;
  if (host) {
    for (let i = 0; !peer; i++) {
      code = newCode();
      try { peer = await start(PREFIX + code); } catch (e) { if (e?.type !== 'unavailable-id' || i > 3) throw e instanceof Error && e.message !== undefined && !e.type ? e : explain(e); }
    }
    const tell = (data, except) => { for (const [id, l] of links) if (id !== except && l.open) l.send(pack(data)); };
    const list = () => { on.players(players); for (const [id, l] of links) if (l.open) l.send(pack({ sys: 'players', players, you: id })); };
    peer.on('connection', (link) => {
      let id = null;
      link.on('data', (text) => {
        const m = unpack(text);
        if (!m || !open) return;
        if (id === null) {
          if (m.sys !== 'hello') return;
          if (players.length >= limit) { link.send(pack({ sys: 'full' })); setTimeout(() => link.close(), 400); return; }
          id = next++;
          links.set(id, link);
          players = [...players, { id, name: cleanName(m.name) || `Player ${id + 1}` }];
          list();
          return;
        }
        on.message(id, m);
        if (m.all) tell({ sys: 'from', from: id, data: m }, id);
      });
      const gone = () => { if (id !== null && links.delete(id) && open) { players = players.filter((p) => p.id !== id); list(); } };
      link.on('close', gone); link.on('error', gone);
      // A closed laptop never says goodbye, so watch the connection itself.
      link.peerConnection?.addEventListener('connectionstatechange', () => { if (['failed', 'closed'].includes(link.peerConnection.connectionState)) gone(); });
    });
    // The introduction server may drop us. Rooms already joined keep working.
    peer.on('disconnected', () => open && setTimeout(() => open && !peer.destroyed && peer.reconnect(), 1500));
    peer.on('error', () => {});
    on.players(players);
    return { code, host, get me() { return 0; }, send: (data) => tell({ sys: 'from', from: 0, data }), close() { open = false; tell({ sys: 'bye' }); setTimeout(() => peer.destroy(), 200); } };
  }

  peer = await start();
  const link = peer.connect(PREFIX + code, { reliable: true });
  const end = (why) => { if (!open) return; open = false; peer.destroy(); on.closed(why); };
  await new Promise((done, fail) => {
    const slow = setTimeout(() => { peer.destroy(); fail(explain()); }, 20000);
    peer.on('error', (e) => { clearTimeout(slow); if (link.open) return; peer.destroy(); fail(explain(e)); });
    link.on('open', () => link.send(pack({ sys: 'hello', name: cleanName(name) })));
    link.on('data', (text) => {
      const m = unpack(text);
      if (!m) return;
      if (m.sys === 'full') { clearTimeout(slow); open = false; peer.destroy(); fail(new Error('That room is already full.')); }
      if (m.sys === 'bye') end('The host closed the room.');
      if (m.sys === 'players' && Array.isArray(m.players)) {
        players = m.players.slice(0, MAX_PLAYERS).map((p) => ({ id: Number(p.id) || 0, name: cleanName(p.name) || 'Player' }));
        me = Number(m.you) || 0;
        clearTimeout(slow); done(); on.players(players);
      }
      if (m.sys === 'from' && m.data && typeof m.data === 'object') on.message(Number(m.from) || 0, m.data);
    });
    link.on('close', () => { clearTimeout(slow); end('The host left the room.'); });
  });
  link.peerConnection?.addEventListener('connectionstatechange', () => { if (link.peerConnection.connectionState === 'failed') end('The connection was lost.'); });
  return { code, host, get me() { return me; }, send: (data) => link.open && link.send(pack({ ...data, all: true })), close() { open = false; link.close(); setTimeout(() => peer.destroy(), 200); } };
}
