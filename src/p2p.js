/* Online mode for the standalone page: the host's browser keeps the game, friends join with a link.
   Messages go through free public MQTT relays over secure WebSocket, so it works on any network (no peer-to-peer).
   Wire protocol: the host sends numbered deltas (full doc on create, merge patch on update); a friend that
   misses a number asks for a fresh copy. Friends only download the tables they open. */
const P2P = (() => {
  'use strict';
  const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://mqtt.eclipseprojects.io:443/mqtt'];
  const ROOT = 'tarot-entre-potes/v2/';
  const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };
  const rand = n => { let s = ''; while (s.length < n) s += Math.random().toString(36).slice(2).replace(/[0o1il]/g, ''); return s.slice(0, n); };
  const clone = x => JSON.parse(JSON.stringify(x));
  const merge = (a, b) => { const o = Object.assign({}, a); for (const k in b) { const x = b[k], y = o[k]; o[k] = x && typeof x === 'object' && !Array.isArray(x) && y && typeof y === 'object' && !Array.isArray(y) ? merge(y, x) : x; } return o; };
  const q = new URLSearchParams(location.search);
  const brokers = () => (q.get('mq') ? q.get('mq').split(',') : BROKERS);
  const tidOf = p => p.split('/')[1];
  const isRounds = c => /^tables\/[^/]+\/rounds$/.test(c);

  /* ---- minimal MQTT 3.1.1 client (QoS 0) over WebSocket ---- */
  function Mqtt(url, onMsg, onState) {
    const enc = new TextEncoder(), dec = new TextDecoder();
    const cat = (...parts) => { const o = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let i = 0; for (const x of parts) { o.set(x, i); i += x.length; } return o; };
    const u16 = n => [(n >> 8) & 255, n & 255];
    const s16 = s => { const b = enc.encode(s); return cat(u16(b.length), b); };
    const varint = n => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0); return o; };
    const packet = (type, body) => cat([type], varint(body.length), body);
    let ws = null, buf = new Uint8Array(0), pid = 1, ping = null, alive = false, closed = false, retry = 1000;
    const subs = [];
    const sub = t => ws.send(packet(0x82, cat(u16(pid = (pid % 65000) + 1), s16(t), [0])));
    function connect() {
      try { ws = new WebSocket(url, ['mqtt']); } catch (e) { onState('fail'); return; }
      ws.binaryType = 'arraybuffer';
      buf = new Uint8Array(0);
      ws.onopen = () => ws.send(packet(0x10, cat(s16('MQTT'), [4, 2], u16(40), s16('tep' + rand(12)))));
      ws.onmessage = e => { buf = buf.length ? cat(buf, new Uint8Array(e.data)) : new Uint8Array(e.data); parse(); };
      ws.onerror = () => {};
      ws.onclose = () => {
        const was = alive; alive = false; clearInterval(ping);
        onState(was ? 'down' : 'fail');
        if (!closed) { setTimeout(connect, retry); retry = Math.min(retry * 2, 10000); }
      };
    }
    function parse() {
      let off = 0;
      for (;;) {
        if (buf.length - off < 2) break;
        let mult = 1, len = 0, i = off + 1, b;
        do { if (i >= buf.length) { b = -1; break; } b = buf[i++]; len += (b & 127) * mult; mult *= 128; } while (b & 128);
        if (b === -1 || buf.length < i + len) break;
        const h = buf[off], body = buf.subarray(i, i + len), type = h >> 4;
        off = i + len;
        if (type === 2) {
          if (body[1] === 0) {
            alive = true; retry = 1000;
            for (const t of subs) sub(t);
            ping = setInterval(() => { try { ws.send(new Uint8Array([0xC0, 0])); } catch (e) { /* ignore */ } }, 25000);
            onState('up');
          } else { closed = true; ws.close(); onState('fail'); }
        } else if (type === 3) {
          const tl = (body[0] << 8) | body[1];
          const start = 2 + tl + (((h >> 1) & 3) ? 2 : 0);
          try { onMsg(dec.decode(body.subarray(2, 2 + tl)), dec.decode(body.subarray(start))); } catch (e) { /* bad message */ }
        }
      }
      buf = off ? buf.slice(off) : buf;
    }
    connect();
    return {
      alive: () => alive,
      subscribe(t) { subs.push(t); if (alive) sub(t); },
      publish(t, text) { if (!alive) return false; try { ws.send(packet(0x30, cat(s16(t), enc.encode(text)))); return true; } catch (e) { return false; } },
      close() { closed = true; try { ws.send(new Uint8Array([0xE0, 0])); ws.close(); } catch (e) { /* ignore */ } }
    };
  }

  /* ---- in-memory document store with the same API subset as the shared db ---- */
  function makeStore(write, opts = {}) {
    const docs = new Map(), subs = new Set(), gate = opts.gate || (() => true);
    let ready = false, flushT = 0;
    const parent = p => p.slice(0, p.lastIndexOf('/'));
    const snap = p => { const d = docs.get(p); return { id: p.slice(p.lastIndexOf('/') + 1), exists: !!d, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } }; };
    function run(c, qq) {
      let a = [];
      for (const p of docs.keys()) if (parent(p) === c) a.push(snap(p));
      if (qq.order) { const [f, dir] = qq.order; a.sort((x, y) => (x.data()[f] > y.data()[f] ? 1 : -1) * (dir === 'desc' ? -1 : 1)); } else a.sort((x, y) => (x.id < y.id ? -1 : 1));
      if (qq.lim) a = a.slice(0, qq.lim);
      return { docs: a, size: a.length, empty: !a.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] };
    }
    // coalesce: many changes in one tick give one snapshot per listener
    function flush() { flushT = 0; for (const s of subs) if (s.dirty && s.on && ready && gate(s.c)) { s.dirty = false; s.next(run(s.c, s.q)); } }
    const notify = p => {
      for (const s of subs) if (p === '*' || s.c === parent(p) || (p.endsWith('/*') && s.c.startsWith(p.slice(0, -1)))) s.dirty = true;
      if (!flushT) flushT = setTimeout(flush);
    };
    const doc = p => ({
      id: p.slice(p.lastIndexOf('/') + 1), path: p,
      get: async () => snap(p),
      set: d => write('set', p, d),
      update: d => write('update', p, d),
      delete: () => write('delete', p, null)
    });
    const coll = (c, qq = {}) => ({
      path: c,
      doc: id => doc(c + '/' + (id || rand(12))),
      orderBy: (f, dir = 'asc') => coll(c, Object.assign({}, qq, { order: [f, dir] })),
      limit: n => coll(c, Object.assign({}, qq, { lim: n })),
      where: () => coll(c, qq),
      get: async () => run(c, qq),
      onSnapshot(next) {
        const s = { c, q: qq, next, on: true, dirty: true };
        subs.add(s);
        if (opts.onSub) opts.onSub(c);
        if (!flushT) flushT = setTimeout(flush);
        return () => { s.on = false; subs.delete(s); };
      }
    });
    const valid = p => typeof p === 'string' && /^tables(\/[A-Za-z0-9_.~:@+-]+)*$/.test(p) && p.split('/').length % 2 === 0;
    const store = {
      docs, subs, api: { doc, collection: coll }, valid, notify,
      put(p, d) { if (d) docs.set(p, d); else docs.delete(p); notify(p); },
      apply(op, p, d) {
        if (!valid(p)) return 'invalid_argument';
        if (op === 'set') { if (!d || typeof d !== 'object') return 'invalid_argument'; store.put(p, clone(d)); }
        else if (op === 'update') { if (!docs.has(p) || !d || typeof d !== 'object') return 'invalid_argument'; store.put(p, merge(docs.get(p), clone(d))); }
        else if (op === 'delete') store.put(p, null);
        else return 'invalid_argument';
        return null;
      },
      load(entries) { docs.clear(); for (const [p, d] of entries) docs.set(p, d); ready = true; notify('*'); },
      ready: () => ready
    };
    return store;
  }
  function makeRoom(sendMine) {
    let mine = {}, list = [];
    const subs = new Set();
    return {
      presence: async patch => { for (const k in patch) { if (patch[k] === null) delete mine[k]; else mine[k] = patch[k]; } sendMine(clone(mine)); },
      onPeers(fn) { subs.add(fn); setTimeout(() => fn({ peers: list, joined: list, left: [], updated: [] })); return () => subs.delete(fn); },
      peers: () => list, connected: () => true, mine: () => mine,
      _set(raw, me) {
        list = raw.map(x => ({ peer: x.peer, by: null, presence: x.presence || {}, isMe: x.peer === me, sameTab: x.peer === me, kind: 'viewer', guest: false, updatedAt: Date.now() }));
        for (const f of subs) f({ peers: list, joined: [], left: [], updated: [] });
      }
    };
  }
  const chunk = (entries, max = 40000) => {
    const parts = []; let cur = [], size = 0;
    for (const e of entries) { const z = JSON.stringify(e).length; if (cur.length && size + z > max) { parts.push(cur); cur = []; size = 0; } cur.push(e); size += z; }
    parts.push(cur);
    return parts;
  };

  /* ---- host: owns the game state, playable at once, even before (or without) a relay ---- */
  function startHost(status) {
    let code = ls.get('tarot.hostCode');
    if (!code) { code = rand(6); ls.set('tarot.hostCode', code); }
    const base = ROOT + code, hs = rand(8), clients = new Map();
    let conns = [], hostPres = {}, seq = 0, lastPeers = '';
    const anyUp = () => conns.some(m => m.alive());
    const down = msg => { const txt = JSON.stringify(msg); for (const m of conns) m.publish(base + '/down', txt); };
    let saveT = null;
    const save = () => {
      clearTimeout(saveT);
      saveT = setTimeout(() => {
        const ids = [...store.docs.entries()].filter(([p]) => p.split('/').length === 2).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 6).map(([p]) => tidOf(p));
        ls.set('tarot.hostStore', JSON.stringify([...store.docs.entries()].filter(([p]) => ids.includes(tidOf(p)))));
      }, 600);
    };
    function commit(op, p, d) {
      const err = store.apply(op, p, d);
      if (err) return err;
      seq++;
      if (op === 'update') down({ t: 'mrg', n: seq, p, d });
      else down({ t: 'put', n: seq, p, d: store.docs.get(p) || null });
      save();
      return null;
    }
    const store = makeStore(async (op, p, d) => { const err = commit(op, p, d); if (err) throw { code: err }; });
    try { store.load(JSON.parse(ls.get('tarot.hostStore') || '[]')); } catch (e) { store.load([]); }
    const room = makeRoom(m => { hostPres = m; sendPeers(); });
    function sendPeers() {
      const list = [{ peer: 'host', presence: hostPres }].concat([...clients.entries()].map(([id, c]) => ({ peer: id, presence: c.pres })));
      const key = JSON.stringify(list);
      if (key === lastPeers) return;
      lastPeers = key;
      room._set(list, 'host');
      down({ t: 'peers', list });
      status(anyUp() ? 'hosting' : 'relay-wait');
    }
    const tableEntries = tid => [...store.docs.entries()].filter(([p]) => p.split('/').length > 2 && tidOf(p) === tid);
    function sendDump(to, tid) {
      const tables = [...store.docs.entries()].filter(([p]) => p.split('/').length === 2).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
      const want = tid && store.docs.has('tables/' + tid) ? tid : tables.length ? tidOf(tables[0][0]) : null;
      const parts = chunk(tables.concat(want ? tableEntries(want) : []));
      parts.forEach((e, k) => down({ t: 'dump', to, hs, n: seq, k, of: parts.length, tids: want ? [want] : [], e }));
    }
    function onUp(topic, text) {
      let msg; try { msg = JSON.parse(text); } catch (e) { return; }
      if (!msg || typeof msg.cid !== 'string' || msg.cid.length > 40) return;
      const c = clients.get(msg.cid);
      if (c) c.seen = Date.now();
      if (msg.t === 'hello') {
        clients.set(msg.cid, { pres: (c && c.pres) || {}, seen: Date.now() });
        sendDump(msg.cid, typeof msg.tid === 'string' ? msg.tid : null);
        sendPeers();
      } else if (msg.t === 'need' && typeof msg.tid === 'string') {
        const parts = chunk(tableEntries(msg.tid));
        parts.forEach((e, k) => down({ t: 'tbl', to: msg.cid, tid: msg.tid, n: seq, k, of: parts.length, e }));
      } else if (msg.t === 'w') {
        down({ t: 'ack', to: msg.cid, id: msg.id, err: commit(msg.op, msg.p, msg.d) });
      } else if (msg.t === 'pres' && msg.m && typeof msg.m === 'object' && JSON.stringify(msg.m).length < 4096) {
        clients.set(msg.cid, { pres: msg.m, seen: Date.now() });
        sendPeers();
      } else if (msg.t === 'bye') { clients.delete(msg.cid); sendPeers(); }
    }
    conns = brokers().map(url => {
      const m = Mqtt(url, onUp, st => {
        if (st === 'up') setTimeout(() => { down({ t: 'hb', hs, n: seq }); lastPeers = ''; sendPeers(); }, 150);
        status(anyUp() ? 'hosting' : 'relay-down');
      });
      m.subscribe(base + '/up');
      return m;
    });
    setTimeout(() => { if (!anyUp()) status('relay-wait'); }, 4000);
    setInterval(() => {
      down({ t: 'hb', hs, n: seq });
      let changed = false;
      for (const [id, c] of clients) if (Date.now() - c.seen > 45000) { clients.delete(id); changed = true; }
      if (changed) sendPeers();
    }, 8000);
    status('hosting');
    return { isHost: true, code, b: 0, db: store.api, room, count: () => clients.size };
  }

  /* ---- friend: mirrors the host's state, rotates relays until the host answers ---- */
  function startClient(code, b, status) {
    const base = ROOT + code, cid = 'c' + rand(12), acks = new Map(), loaded = new Set(), asked = new Set(), tblParts = {};
    let conn = null, hostHs = null, parts = null, lastHost = 0, wseq = 0, joined = false, helloT = null, lastN = 0;
    const up = msg => conn && conn.m.publish(base + '/up', JSON.stringify(Object.assign({ cid }, msg)));
    const store = makeStore((op, p, d) => new Promise((resolve, reject) => {
      if (!joined || !conn || !conn.m.alive()) return reject({ code: 'unavailable' });
      const id = ++wseq;
      const t = setTimeout(() => { acks.delete(id); reject({ code: 'unavailable' }); }, 9000);
      acks.set(id, { resolve, reject, t });
      up({ t: 'w', id, op, p, d });
    }), {
      gate: c => !isRounds(c) || loaded.has(c.split('/')[1]),
      onSub: c => { if (isRounds(c)) need(c.split('/')[1]); }
    });
    function need(tid) { if (joined && !loaded.has(tid) && !asked.has(tid)) { asked.add(tid); up({ t: 'need', tid }); } }
    const room = makeRoom(m => up({ t: 'pres', m }));
    function hello() {
      clearTimeout(helloT);
      const h = location.hash.match(/^#t-(t[a-z0-9]{4,16})$/);
      up({ t: 'hello', tid: h ? h[1] : null });
      helloT = setTimeout(() => { if (!joined) hello(); }, 2500);
    }
    function resync() { joined = false; parts = null; hello(); }
    function seqOk(n) { // apply only the next numbered change; a gap means we missed one
      if (!joined || typeof n !== 'number' || n <= lastN) return false;
      if (n > lastN + 1) { resync(); return false; }
      lastN = n;
      return true;
    }
    function onDown(topic, text) {
      let msg; try { msg = JSON.parse(text); } catch (e) { return; }
      if (!msg) return;
      switch (msg.t) {
        case 'hb':
          lastHost = Date.now();
          if (hostHs && msg.hs !== hostHs) { hostHs = null; resync(); }
          else if (joined && msg.n > lastN) resync();
          else if (!joined && !parts) hello();
          break;
        case 'dump':
          if (msg.to !== cid) break;
          lastHost = Date.now();
          if (!parts || parts.n !== msg.n) parts = { n: msg.n, e: [] };
          parts.e[msg.k] = msg.e || [];
          if (parts.e.filter(Boolean).length === msg.of) {
            loaded.clear(); asked.clear();
            (msg.tids || []).forEach(t => loaded.add(t));
            store.load([].concat(...parts.e));
            lastN = msg.n; hostHs = msg.hs; joined = true; parts = null;
            clearTimeout(helloT); status('joined');
            up({ t: 'pres', m: room.mine() });
            for (const s of store.subs) if (isRounds(s.c)) need(s.c.split('/')[1]);
          }
          break;
        case 'tbl': {
          if (msg.to !== cid || !joined) break;
          const box = tblParts[msg.tid] && tblParts[msg.tid].n === msg.n ? tblParts[msg.tid] : (tblParts[msg.tid] = { n: msg.n, e: [] });
          box.e[msg.k] = msg.e || [];
          if (box.e.filter(Boolean).length === msg.of) {
            delete tblParts[msg.tid];
            if (msg.n !== lastN) { asked.delete(msg.tid); need(msg.tid); break; } // copy taken at another moment: ask again
            for (const [p, d] of [].concat(...box.e)) store.docs.set(p, d);
            loaded.add(msg.tid);
            store.notify('tables/' + msg.tid + '/*');
          }
          break;
        }
        case 'put':
          if (seqOk(msg.n) && store.valid(msg.p) && (msg.p.split('/').length === 2 || loaded.has(tidOf(msg.p)))) store.put(msg.p, msg.d);
          break;
        case 'mrg':
          if (seqOk(msg.n) && store.valid(msg.p) && loaded.has(tidOf(msg.p))) {
            const cur = store.docs.get(msg.p);
            if (cur) store.put(msg.p, merge(cur, msg.d)); else resync();
          }
          break;
        case 'ack': {
          if (msg.to !== cid) break;
          const a = acks.get(msg.id);
          if (a) { clearTimeout(a.t); acks.delete(msg.id); msg.err ? a.reject({ code: msg.err }) : a.resolve(); }
          break;
        }
        case 'peers':
          if (Array.isArray(msg.list)) { lastHost = Date.now(); room._set(msg.list, cid); }
          break;
      }
    }
    status('connecting');
    const list = brokers();
    let bi = Math.min(Math.max(b, 0), list.length - 1), switchT = null, tries = 0;
    function useBroker(i) {
      if (conn) conn.m.close();
      joined = false; parts = null; hostHs = null; bi = i; tries++;
      const m = Mqtt(list[i], onDown, st => { if (st === 'up') hello(); else if (joined) status('relay-down'); });
      m.subscribe(base + '/down');
      conn = { m };
      clearTimeout(switchT);
      switchT = setTimeout(() => {
        if (joined) return;
        status(tries >= list.length ? 'notfound' : 'connecting');
        useBroker((i + 1) % list.length);
      }, 8000);
    }
    useBroker(bi);
    setInterval(() => {
      up({ t: 'pres', m: room.mine() });
      if (joined && Date.now() - lastHost > 30000) { status('lost'); useBroker((bi + 1) % list.length); }
    }, 12000);
    window.addEventListener('pagehide', () => up({ t: 'bye' }));
    return { isHost: false, code, b, db: store.api, room, count: () => 0 };
  }

  async function start(status) {
    if (typeof WebSocket === 'undefined' || typeof TextEncoder === 'undefined') return null;
    const code = (q.get('j') || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const b = parseInt(q.get('b') || '0', 10) || 0;
    try { return code ? startClient(code, b, status) : startHost(status); }
    catch (e) { status('failed'); return null; }
  }
  function link(code, hash, b) {
    const u = new URL(location.href);
    u.search = ''; u.hash = '';
    u.searchParams.set('j', code);
    if (b) u.searchParams.set('b', String(b));
    if (q.get('mq')) u.searchParams.set('mq', q.get('mq'));
    return u.toString() + (hash ? '#' + hash : '');
  }
  function joinUrl(input) {
    const s = String(input || '').trim();
    const m = s.match(/[?&]j=([a-z0-9]+)/i);
    if (m) { const bm = s.match(/[?&]b=(\d)/); return link(m[1].toLowerCase(), null, bm ? +bm[1] : 0); }
    const code = s.toLowerCase().replace(/[^a-z0-9]/g, '');
    return code ? link(code) : null;
  }
  return { start, link, joinUrl };
})();
