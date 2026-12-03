{
const T = Tarot;
const app = document.getElementById('app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const SYM = { S: '♠︎', H: '♥︎', C: '♣︎', D: '♦︎' };
const SUITN = { S: 'pique', H: 'cœur', C: 'trèfle', D: 'carreau' };
const RL = { 11: 'V', 12: 'C', 13: 'D', 14: 'R' };
const RN = { 11: 'Valet', 12: 'Cavalier', 13: 'Dame', 14: 'Roi' };
const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };
const rid = k => 'r' + String(k).padStart(3, '0');
const rand = n => { let s = ''; while (s.length < n) s += Math.random().toString(36).slice(2); return s.slice(0, n); };
const hover = matchMedia('(hover: hover) and (pointer: fine)').matches;
const fmtPts = x => String(x).replace('.', ',');
const signed = x => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x);
const cleanTitle = x => String(x || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);

function cardName(c) {
  if (c === 'EX') return 'l’Excuse';
  if (T.isTrump(c)) return c === 'T1' ? 'le Petit' : c === 'T21' ? 'le 21' : 'le ' + T.rank(c) + ' d’atout';
  const r = T.rank(c);
  return (r > 10 ? RN[r] : r) + ' de ' + SUITN[c[0]];
}
const shortCard = c => (c === 'EX' ? 'Excuse' : T.isTrump(c) ? T.rank(c) : (T.rank(c) > 10 ? RL[T.rank(c)] : T.rank(c)) + SYM[c[0]]);
function cardHTML(c, cls = '', btn = false, attrs = '') {
  let k = '', inner;
  if (c === 'EX') { k = 'ex'; inner = '<b>EXCUSE</b><i class="star">★</i>'; }
  else if (T.isTrump(c)) { k = 'tr'; const r = T.rank(c); inner = `<i class="ix">${r}</i><b>${r}</b>`; }
  else {
    const s = c[0], r = T.rank(c);
    k = (s === 'H' || s === 'D' ? 'red' : '') + (r > 10 ? ' face' : '');
    inner = `<i class="ix">${r > 10 ? RL[r] : r}<br>${SYM[s]}</i><b>${r > 10 ? RL[r] : SYM[s]}</b>`;
  }
  const tag = btn ? 'button type="button"' : 'span';
  return `<${tag} class="card ${k} ${cls}" ${attrs} aria-label="${esc(cardName(c))}">${inner}</${btn ? 'button' : 'span'}>`;
}

/* ---------- local fallback store (same API subset as the shared db) ---------- */
function LocalDB() {
  const docs = new Map(), subs = new Set();
  const parent = p => p.split('/').slice(0, -1).join('/');
  const clone = x => JSON.parse(JSON.stringify(x));
  const snap = p => { const d = docs.get(p); return { id: p.split('/').pop(), exists: !!d, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } }; };
  const merge = (a, b) => { const o = Object.assign({}, a); for (const k in b) { const x = b[k], y = o[k]; o[k] = x && typeof x === 'object' && !Array.isArray(x) && y && typeof y === 'object' && !Array.isArray(y) ? merge(y, x) : x; } return o; };
  function run(c, q) {
    let a = [...docs.keys()].filter(p => parent(p) === c).map(snap);
    if (q.order) { const [f, dir] = q.order; a.sort((x, y) => (x.data()[f] > y.data()[f] ? 1 : -1) * (dir === 'desc' ? -1 : 1)); } else a.sort((x, y) => (x.id < y.id ? -1 : 1));
    if (q.lim) a = a.slice(0, q.lim);
    return { docs: a, size: a.length, empty: !a.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] };
  }
  const notify = p => { for (const s of subs) if (s.c === parent(p)) setTimeout(() => s.on && s.next(run(s.c, s.q))); };
  const doc = p => ({
    id: p.split('/').pop(), path: p,
    get: async () => snap(p),
    set: async d => { docs.set(p, clone(d)); notify(p); },
    update: async d => { if (!docs.has(p)) throw { code: 'invalid_argument', message: 'missing' }; docs.set(p, merge(docs.get(p), clone(d))); notify(p); },
    delete: async () => { docs.delete(p); notify(p); }
  });
  const coll = (c, q = {}) => ({
    path: c,
    doc: id => doc(c + '/' + (id || rand(12))),
    orderBy: (f, dir = 'asc') => coll(c, Object.assign({}, q, { order: [f, dir] })),
    limit: n => coll(c, Object.assign({}, q, { lim: n })),
    where: () => coll(c, q),
    get: async () => run(c, q),
    onSnapshot(next) { const s = { c, q, next, on: true }; subs.add(s); setTimeout(() => s.on && next(run(c, q))); return () => { s.on = false; subs.delete(s); }; }
  });
  return { doc, collection: coll };
}

/* ---------- state ---------- */
const S = {
  db: null, room: null, user: null, local: false, canWrite: null, ready: false, err: '', owner: false,
  me: { pid: '', name: ls.get('tarot.name') || '' },
  tables: [], tid: null, table: null, docs: null, unsubR: null, view: null,
  peers: [], online: new Set(), pending: [], relayed: new Set(),
  ui: { sel: null, ecart: [], newN: 4, nick: ls.get('tarot.name') || '', tname: '', confirmDel: false, toast: '', open: {} },
  busy: false, fresh: false, p2p: null, p2pStatus: '', autoOpened: false, botTimer: null, botSig: '', lastWho: '', loadTimer: null, slow: false
};
const cache = new Map();

function toast(msg) {
  S.ui.toast = msg; render();
  clearTimeout(toast.t); toast.t = setTimeout(() => { S.ui.toast = ''; render(); }, 3200);
}

/* ---------- boot ---------- */
async function init() {
  render();
  let db = null, user = null, room = null;
  if (window.claude && typeof window.claude.use === 'function') {
    [db, user, room] = await Promise.all(['db', 'user', 'room'].map(n => Promise.resolve(window.claude.use(n)).catch(() => null)));
  }
  S.user = user;
  let pid = null;
  if (user) {
    try { const id = await user.id(); if (id) pid = 'u' + id; } catch (e) { /* no id */ }
    try { S.owner = !!(await user.isOwner()); } catch (e) { /* ignore */ }
  }
  if (!pid) { pid = ls.get('tarot.pid') || 'l' + rand(12); ls.set('tarot.pid', pid); }
  S.me.pid = pid;
  if (!db && typeof P2P !== 'undefined') {
    const p = await P2P.start(st => { S.p2pStatus = st; render(); });
    if (p) { S.p2p = p; db = p.db; room = p.room; S.canWrite = true; }
  }
  if (!db) { S.local = true; db = LocalDB(); S.canWrite = true; }
  else if (user && typeof user.can === 'function') {
    try { const c = await user.can('data.write'); S.canWrite = c == null ? null : !!c; } catch (e) { /* unknown */ }
  }
  S.db = db;
  if (room && !S.local) setupRoom(room);
  subscribeTables();
  window.addEventListener('hashchange', route);
  route();
}

function subscribeTables() {
  S.loadTimer = setTimeout(() => { S.slow = true; render(); }, 10000);
  S.db.collection('tables').orderBy('at', 'desc').limit(40).onSnapshot(snap => {
    clearTimeout(S.loadTimer); S.slow = false; S.ready = true;
    S.tables = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
    if (S.tid) { const t = S.tables.find(x => x.id === S.tid); if (t) S.table = t; recompute(); return; }
    if (S.p2p && !S.p2p.isHost && !S.autoOpened && S.tables.length) { S.autoOpened = true; go(S.tables[0].id); return; }
    render();
  }, e => { clearTimeout(S.loadTimer); S.ready = true; S.err = (e && e.code) || 'unavailable'; render(); });
}

function route() {
  const m = location.hash.match(/^#t-(t[a-z0-9]{4,16})$/);
  openTable(m ? m[1] : null);
}
function openTable(tid) {
  if (S.tid === tid) return;
  if (S.unsubR) { S.unsubR(); S.unsubR = null; }
  S.tid = tid; S.docs = null; S.view = null; S.ui.sel = null; S.ui.ecart = []; S.ui.confirmDel = false; S.botSig = '';
  clearTimeout(S.botTimer);
  if (tid) {
    S.table = S.tables.find(t => t.id === tid) || null;
    if (!S.table) S.db.doc('tables/' + tid).get().then(d => { if (S.tid !== tid || S.table) return; S.table = d.exists ? Object.assign({ id: tid }, d.data()) : false; recompute(); }).catch(() => {});
    S.unsubR = S.db.collection(`tables/${tid}/rounds`).onSnapshot(snap => { if (S.tid !== tid) return; S.docs = snap.docs; S.fresh = !(snap.metadata && snap.metadata.fromCache); recompute(); },
      e => { S.err = (e && e.code) || 'unavailable'; render(); });
  }
  presence();
  render();
  window.scrollTo(0, 0);
}
function go(tid) { location.hash = tid ? 't-' + tid : ''; if (!tid) openTable(null); }

/* ---------- derive the game from the move log ---------- */
function movesOf(byId, id) { const m = (byId[id] && byId[id].m) || {}; return Object.keys(m).sort().map(k => m[k]); }
function recompute() {
  const t = S.table;
  if (!t || !S.docs || !T.HAND[t.n]) { render(); return; }
  const byId = {};
  for (const d of S.docs) byId[d.id] = d.data();
  const lobby = T.replayLobby(t.n, movesOf(byId, 'r000'));
  const rounds = [];
  for (let k = 1; k < 1000; k++) {
    const id = rid(k), data = byId[id], key = S.tid + id;
    let c = cache.get(key);
    if (!c || c.data !== data) { c = { data, st: T.replayRound(t.n, String(t.seed), k, movesOf(byId, id)) }; cache.set(key, c); }
    rounds.push(c.st);
    if (c.st.phase !== 'done') break;
  }
  const cur = rounds[rounds.length - 1];
  const totals = Array(t.n).fill(0);
  rounds.forEach(r => r.result && r.result.scores.forEach((x, i) => { totals[i] += x; }));
  const mySeat = lobby.seats.findIndex(x => x && !x.bot && x.pid === S.me.pid);
  const prevKey = S.view ? S.view.cur.k + ':' + S.view.cur.phase : '';
  S.view = { n: t.n, lobby, rounds, cur, totals, mySeat, byId };
  if (prevKey !== cur.k + ':' + cur.phase) { S.ui.ecart = []; S.ui.sel = null; }
  if (S.ui.sel && (cur.phase !== 'play' || cur.turn !== mySeat)) S.ui.sel = null;
  const before = S.pending.length;
  S.pending = S.pending.filter(p => !(p.tid === S.tid && byId[p.rid] && byId[p.rid].m && byId[p.rid].m[p.key]) && Date.now() - p.at < 90000);
  if (before !== S.pending.length) presence();
  syncWho();
  render();
  botCheck();
  relayCheck();
}
function syncWho() {
  const v = S.view;
  if (!v || S.canWrite !== true || !S.table) return;
  const who = v.lobby.seats.filter(Boolean).map(x => x.name);
  const sig = S.tid + JSON.stringify(who) + v.lobby.started;
  const cur = JSON.stringify(S.table.who || []) + !!S.table.started;
  if (sig === S.lastWho || JSON.stringify(who) + v.lobby.started === cur) { S.lastWho = sig; return; }
  S.lastWho = sig;
  S.db.doc('tables/' + S.tid).update({ who, started: v.lobby.started }).catch(() => {});
}

/* ---------- writing moves ---------- */
function nextKey(id) {
  const m = (S.view && S.view.byId[id] && S.view.byId[id].m) || {};
  let mx = -1;
  for (const k of Object.keys(m)) mx = Math.max(mx, parseInt(k.slice(1, 5), 10) || 0);
  for (const p of S.pending) if (p.tid === S.tid && p.rid === id) mx = Math.max(mx, parseInt(p.key.slice(1, 5), 10));
  return 'k' + String(mx + 1).padStart(4, '0') + '_' + rand(4);
}
async function writeDoc(tid, id, key, mv) {
  const ref = S.db.doc(`tables/${tid}/rounds/${id}`), body = { m: { [key]: mv } };
  const attempt = async () => {
    try { await ref.update(body); }
    catch (e) {
      if (!e || e.code !== 'invalid_argument') throw e;
      const d = await ref.get();
      if (d.exists) throw e;
      await ref.set(body);
    }
  };
  try { await attempt(); }
  catch (e) {
    if (e && e.code === 'unavailable') { await new Promise(r => setTimeout(r, 400 + Math.random() * 600)); return attempt(); }
    throw e;
  }
}
async function send(id, mv) {
  if (!S.view || !S.tid) return;
  const key = nextKey(id);
  if (S.canWrite === false) return relay(id, key, mv);
  S.busy = true; render();
  try { await writeDoc(S.tid, id, key, mv); }
  catch (e) {
    if (e && e.code === 'invalid_argument' && S.canWrite !== true) { S.canWrite = false; relay(id, key, mv); }
    else if (e && e.code === 'quota_exceeded') toast('La base est pleine : supprime une vieille table.');
    else toast('Coup non envoyé, réessaie.');
    setTimeout(botCheck, 2000);
  } finally { S.busy = false; render(); }
}
function relay(id, key, mv) {
  if (!S.room) { toast('Lecture seule : demande une invitation par e-mail.'); render(); return; }
  S.pending.push({ tid: S.tid, rid: id, key, mv, at: Date.now() });
  presence(); render();
}
function presence() {
  if (!S.room) return;
  S.room.presence({
    pid: S.me.pid, tid: S.tid || '', w: S.canWrite === false ? 0 : 1,
    req: S.pending.slice(-8).map(p => ({ t: p.tid, r: p.rid, k: p.key, m: p.mv }))
  }).catch(() => {});
}
function cleanMove(m) {
  if (!m || typeof m !== 'object' || !['deal', 'bid', 'call', 'ecart', 'poignee', 'chelem', 'play', 'sit', 'leave', 'bot', 'unbot', 'start'].includes(m.t)) return null;
  const o = { t: m.t };
  if (Number.isInteger(m.s)) o.s = m.s;
  if (Number.isInteger(m.v)) o.v = m.v;
  if (typeof m.c === 'string' && m.c.length <= 3) o.c = m.c;
  if (Array.isArray(m.c) && m.c.length <= 6 && m.c.every(x => typeof x === 'string' && x.length <= 3)) o.c = m.c.slice();
  if (typeof m.pid === 'string' && m.pid.length <= 120) o.pid = m.pid;
  if (typeof m.name === 'string') o.name = T.cleanName(m.name);
  return o;
}
function relayCheck() {
  if (!S.room || S.canWrite === false) return;
  for (const p of S.peers) {
    if (p.isMe || !p.presence || !Array.isArray(p.presence.req)) continue;
    for (const r of p.presence.req.slice(0, 8)) {
      if (!r || !/^t[a-z0-9]{4,16}$/.test(r.t) || !/^r\d{3}$/.test(r.r) || !/^k\d{4}_[a-z0-9]{4}$/.test(r.k)) continue;
      const id = r.t + '/' + r.r + '/' + r.k;
      if (S.relayed.has(id)) continue;
      S.relayed.add(id);
      const have = r.t === S.tid && S.view && S.view.byId[r.r] && S.view.byId[r.r].m && S.view.byId[r.r].m[r.k];
      const mv = cleanMove(r.m);
      if (have || !mv) continue;
      writeDoc(r.t, r.r, r.k, mv).catch(() => S.relayed.delete(id));
    }
  }
}
function setupRoom(room) {
  S.room = room;
  try {
    room.onPeers(ch => {
      S.peers = ch.peers || [];
      S.online = new Set(S.peers.map(p => p.presence && p.presence.pid).filter(Boolean));
      relayCheck(); render();
    }, () => { S.room = null; render(); });
  } catch (e) { S.room = null; }
  presence();
}
const writerOnline = () => S.peers.some(p => !p.isMe && p.presence && p.presence.w);

/* ---------- bots (driven by any client that can write; duplicate moves are ignored on replay) ---------- */
function botCheck() {
  const v = S.view;
  if (S.canWrite === false || !v || !v.lobby.started || !S.fresh || (S.p2p && !S.p2p.isHost)) { S.botSig = ''; return; }
  const st = v.cur, seat = v.lobby.seats[st.turn];
  const active = ['bid', 'call', 'ecart', 'play'].includes(st.phase) && seat && seat.bot;
  const sig = active ? S.tid + rid(st.k) + ':' + st.log.length : '';
  if (sig === S.botSig) return;
  S.botSig = sig;
  clearTimeout(S.botTimer);
  if (!sig) return;
  const delay = st.phase === 'play' ? (st.trick.length === 0 && st.tricks.length ? 1500 : 650) : 750;
  S.botTimer = setTimeout(() => {
    if (S.botSig !== sig || !S.view) return;
    const st2 = S.view.cur, mv = T.botMove(st2, st2.turn);
    S.botSig = '';
    if (mv) send(rid(st2.k), mv);
  }, delay + Math.random() * 200);
}

/* ---------- actions ---------- */
const ACT = {
  nick() {
    const n = T.cleanName(S.ui.nick);
    if (!S.ui.nick.trim()) return toast('Choisis un pseudo.');
    S.me.name = n; S.ui.nick = n; ls.set('tarot.name', n); toast('Salut ' + n + ' !');
  },
  n(el) { S.ui.newN = +el.dataset.n; render(); },
  async create() {
    if (!S.me.name) return toast('Choisis d’abord ton pseudo.');
    const id = 't' + rand(8);
    const t = { name: cleanTitle(S.ui.tname) || 'Table de ' + S.me.name, n: S.ui.newN, seed: rand(12), at: Date.now(), by: S.me.pid, who: [S.me.name], started: false };
    S.busy = true; render();
    try {
      await S.db.doc('tables/' + id).set(t);
      await writeDoc(id, 'r000', 'k0000_' + rand(4), { t: 'sit', s: 0, pid: S.me.pid, name: S.me.name });
      S.ui.tname = '';
      go(id);
    } catch (e) {
      if (e && e.code === 'invalid_argument') { S.canWrite = false; toast('Seul un éditeur peut créer une table.'); }
      else toast('Création impossible pour l’instant.');
    } finally { S.busy = false; render(); }
  },
  open(el) { go(el.dataset.t); },
  back() { go(null); },
  sit(el) { if (!S.me.name && S.ui.nick.trim()) ACT.nick(); if (!S.me.name) { toast('Choisis d’abord ton pseudo.'); const i = document.getElementById('nick'); if (i) i.focus(); return; } lobbyMove({ t: 'sit', s: +el.dataset.s, pid: S.me.pid, name: S.me.name }); },
  leave(el) { lobbyMove({ t: 'leave', s: +el.dataset.s, pid: S.me.pid }); },
  bot(el) { lobbyMove({ t: 'bot', s: +el.dataset.s }); },
  unbot(el) { lobbyMove({ t: 'unbot', s: +el.dataset.s }); },
  start() { lobbyMove({ t: 'start' }); },
  deal() { send(rid(S.view.cur.k), { t: 'deal' }); },
  bid(el) { send(rid(S.view.cur.k), { t: 'bid', s: S.view.mySeat, v: +el.dataset.v }); },
  call(el) { send(rid(S.view.cur.k), { t: 'call', s: S.view.mySeat, c: el.dataset.c }); },
  poignee() { send(rid(S.view.cur.k), { t: 'poignee', s: S.view.mySeat }); },
  chelem() { send(rid(S.view.cur.k), { t: 'chelem', s: S.view.mySeat }); },
  ecartok() { send(rid(S.view.cur.k), { t: 'ecart', s: S.view.mySeat, c: S.ui.ecart.slice() }); },
  ecartclear() { S.ui.ecart = []; render(); },
  play() { const c = S.ui.sel; S.ui.sel = null; if (c) send(rid(S.view.cur.k), { t: 'play', s: S.view.mySeat, c }); },
  card(el) {
    const v = S.view, st = v && v.cur, c = el.dataset.c;
    if (!st || v.mySeat < 0 || S.busy || hasPending()) return;
    if (st.phase === 'ecart' && st.taker === v.mySeat) {
      const i = S.ui.ecart.indexOf(c), k = T.CHIEN[v.n];
      if (i >= 0) S.ui.ecart.splice(i, 1);
      else if (S.ui.ecart.length < k && ecartAllowed(st, c)) S.ui.ecart.push(c);
      render();
    } else if (st.phase === 'play' && st.turn === v.mySeat && T.legal(st.hands[v.mySeat], st.trick).includes(c)) {
      if (hover || S.ui.sel === c) { S.ui.sel = null; send(rid(st.k), { t: 'play', s: v.mySeat, c }); }
      else { S.ui.sel = c; render(); }
    }
  },
  async copylink(el) {
    const url = el.dataset.url;
    try { await navigator.clipboard.writeText(url); toast('Lien copié : envoie-le à tes amis.'); }
    catch (e) { const i = document.getElementById('invlink'); if (i) { i.focus(); i.select(); } toast('Copie impossible : sélectionne le lien à la main.'); }
  },
  async sharelink(el) {
    try { await navigator.share({ title: 'Tarot entre potes', text: 'Viens jouer au tarot avec moi !', url: el.dataset.url }); } catch (e) { /* cancelled */ }
  },
  join() {
    const url = P2P.joinUrl(S.ui.join);
    if (!url) return toast('Colle le code ou le lien reçu.');
    location.href = url;
  },
  del() { S.ui.confirmDel = true; render(); },
  delno() { S.ui.confirmDel = false; render(); },
  async delyes() {
    const tid = S.tid;
    S.ui.confirmDel = false;
    try {
      const snap = await S.db.collection(`tables/${tid}/rounds`).get();
      for (const d of snap.docs) await S.db.doc(`tables/${tid}/rounds/${d.id}`).delete();
      await S.db.doc('tables/' + tid).delete();
      go(null); toast('Table supprimée.');
    } catch (e) { toast('Suppression impossible.'); }
  }
};
function lobbyMove(mv) { send('r000', mv); }
const hasPending = () => S.pending.some(p => p.tid === S.tid);
function ecartAllowed(st, c) {
  if (T.isKing(c) || T.isOudler(c)) return false;
  if (!T.isTrump(c)) return true;
  const h = st.hands[st.taker], k = T.CHIEN[st.n];
  const plain = h.filter(x => !T.isTrump(x) && x !== 'EX' && !T.isKing(x)).length;
  return plain < k && S.ui.ecart.filter(T.isTrump).length < k - plain;
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const f = ACT[el.dataset.act];
  if (f) { e.preventDefault(); f(el); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'nick') S.ui.nick = e.target.value;
  if (e.target.id === 'tname') S.ui.tname = e.target.value;
  if (e.target.id === 'joincode') S.ui.join = e.target.value;
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'nick') { e.preventDefault(); ACT.nick(); }
  if (e.target.id === 'tname') { e.preventDefault(); ACT.create(); }
  if (e.target.id === 'joincode') { e.preventDefault(); ACT.join(); }
});
document.addEventListener('submit', e => e.preventDefault());
document.addEventListener('toggle', e => { const d = e.target && e.target.dataset && e.target.dataset.d; if (d) S.ui.open[d] = e.target.open; }, true);

/* ---------- rendering ---------- */
// Renders are batched (one per frame) and only the sections whose HTML changed touch the DOM.
let queued = 0, skel = '', secEl = {}, secHTML = {};
function render() {
  if (queued) return;
  queued = 1;
  const run = () => { queued = 0; const t0 = performance.now(); renderNow(); if (window.__tarotPerf) window.__tarotPerf.push(performance.now() - t0); };
  if (document.hidden) setTimeout(run, 30); else requestAnimationFrame(run);
}
const SKEL = {
  loading: '<div data-s="main"></div>',
  lobby: '<div data-s="banner"></div><header class="hero" data-s="hero"></header><div class="grid2"><section class="panel" style="display:grid;gap:12px;align-content:start" data-s="form"></section><section class="panel" data-s="list"></section></div>',
  plain: '<div data-s="banner"></div><div data-s="top"></div><div data-s="main"></div>',
  wait: '<div data-s="banner"></div><div data-s="top"></div><div class="layout"><div data-s="main"></div><aside class="side" data-s="side"></aside></div>',
  game: '<div data-s="banner"></div><div data-s="top"></div><div class="layout"><div><div data-s="opps"></div><div data-s="felt"></div><div data-s="actions"></div><div data-s="hand"></div></div><aside class="side"><div data-s="scores"></div><div data-s="journal"></div><div data-s="seats"></div><div data-s="rules"></div><div data-s="del"></div></aside></div>'
};
function view() {
  if (!S.ready) return ['loading', { main: loadingHTML() }];
  const banner = netBanner();
  if (!S.tid) return ['lobby', Object.assign({ banner }, lobbyParts())];
  const t = S.table, v = S.view;
  if (!t || !v) return ['plain', { banner, top: topHTML(), main: `<div class="felt"><p class="muted">${S.err || t === false ? 'Table introuvable : elle a peut-être été supprimée.' : 'Chargement de la table…'}</p></div>` }];
  if (!v.lobby.started) return ['wait', { banner, top: topHTML(), main: waitingMain(v), side: inviteHTML() + deleteHTML() }];
  return ['game', Object.assign({ banner, top: topHTML() }, gameParts(v))];
}
function renderNow() {
  const [k, parts] = view();
  parts.extras = extrasHTML();
  const a = document.activeElement, fid = a && a.id, pos = a && a.selectionStart;
  if (k !== skel) {
    app.innerHTML = SKEL[k] + '<div data-s="extras"></div>';
    skel = k; secHTML = {}; secEl = {};
    for (const el of app.querySelectorAll('[data-s]')) secEl[el.dataset.s] = el;
  }
  for (const name in parts) {
    if (secHTML[name] === parts[name] || !secEl[name]) continue;
    secHTML[name] = parts[name];
    secEl[name].innerHTML = parts[name];
  }
  if (fid && document.activeElement !== a) {
    const el = document.getElementById(fid);
    if (el) { el.focus(); if (pos != null && el.setSelectionRange) try { el.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }
  }
  const v = S.view, myTurn = v && v.mySeat >= 0 && v.lobby.started && v.cur.turn === v.mySeat && ['bid', 'call', 'ecart', 'play'].includes(v.cur.phase);
  const title = (myTurn ? '● À toi — ' : '') + 'Tarot entre potes';
  if (document.title !== title) document.title = title;
}
function topHTML() {
  const t = S.table, v = S.view;
  return `<div class="top"><button class="btn sm" data-act="back">← Tables</button><h2>${esc(t ? t.name : 'Table')}</h2>${v ? `<span class="small muted num">${v.lobby.started ? 'Donne ' + v.cur.k : v.n + ' joueurs'}</span>` : ''}</div>`;
}
const P2P_MSG = {
  connecting: 'Connexion à la partie de ton ami…',
  notfound: 'Partie introuvable pour l’instant : ton ami doit garder la page du tarot ouverte. Nouvel essai automatique…',
  lost: 'Connexion perdue avec l’hôte. On réessaie…',
  'relay-down': 'Connexion au relais perdue, on se reconnecte…',
  'relay-wait': 'Connexion au relais en cours : tes amis pourront te rejoindre dans un instant. Tu peux déjà jouer avec les robots.',
  'relay-fail': 'Impossible de joindre le relais en ligne. Vérifie ta connexion internet puis recharge la page.'
};
function netBanner() {
  if (!S.p2p || !S.ready) return '';
  const bad = S.p2p.isHost ? ['relay-down', 'relay-wait'].includes(S.p2pStatus) : ['lost', 'relay-down', 'notfound', 'connecting'].includes(S.p2pStatus);
  return bad ? `<div class="panel" role="status" style="margin-bottom:10px;border-color:var(--accent);font-size:14px">${esc(P2P_MSG[S.p2pStatus] || 'Reconnexion…')}</div>` : '';
}
function loadingHTML() {
  const msg = (S.p2pStatus && P2P_MSG[S.p2pStatus]) || (S.slow ? 'La table partagée ne répond pas encore. Vérifie ta connexion, la page continue d’essayer.' : 'On installe la table…');
  const own = S.p2p && !S.p2p.isHost ? `<a class="btn sm" href="${esc(location.pathname)}">Créer ma propre partie</a>` : '';
  return `<div class="hero">${fanHTML()}<h1>Tarot entre potes</h1><p class="muted">${esc(msg)}</p>${own}</div>`;
}
let FAN = '';
function fanHTML() { return FAN || (FAN = `<div class="fan" aria-hidden="true">${['T21', 'T1', 'EX', 'H14'].map(c => cardHTML(c)).join('')}</div>`); }
function extrasHTML() {
  let h = '';
  if (S.ui.toast) h += `<div class="toast" role="status">${esc(S.ui.toast)}</div>`;
  if (S.ui.confirmDel) h += `<div class="modal"><div class="panel"><h3>Supprimer cette table ?</h3><p class="muted">Les scores et l’historique disparaissent pour tout le monde.</p><div class="row"><button class="btn" data-act="delno">Annuler</button><button class="btn primary" data-act="delyes">Supprimer</button></div></div></div>`;
  return h;
}
function modeHTML() {
  if (S.p2p) {
    if (!S.p2p.isHost) return S.p2pStatus === 'joined' ? `<span class="dot on"></span><span>Connecté à la partie ${esc(S.p2p.code.toUpperCase())}</span>` : `<span class="dot"></span><span>${esc(P2P_MSG[S.p2pStatus] || 'Connexion…')}</span>`;
    const n = S.p2p.count();
    return `<span class="dot on"></span><span>Tu héberges la partie${n ? ' · ' + n + ' ami' + (n > 1 ? 's' : '') + ' connecté' + (n > 1 ? 's' : '') : ''}. Garde cette page ouverte.</span>`;
  }
  if (S.local) return `<span class="dot"></span><span>Mode solo : ${S.p2pStatus === 'failed' ? 'serveur de mise en relation injoignable, ' : 'pas de table partagée ici, '}tu joues contre les robots.</span>`;
  if (S.err) return '<span class="dot"></span><span>Table partagée indisponible pour l’instant.</span>';
  if (S.canWrite === false) {
    if (!S.room) return '<span class="dot"></span><span>Lecture seule : demande une invitation par e-mail.</span>';
    return `<span class="dot ${writerOnline() ? 'on' : ''}"></span><span>Invité : tes coups passent par un éditeur connecté${writerOnline() ? ' (il y en a un).' : ' — aucun pour l’instant.'}</span>`;
  }
  const n = new Set(S.peers.map(p => p.presence && p.presence.pid).filter(Boolean)).size;
  return `<span class="dot on"></span><span>En ligne${n > 1 ? ' · ' + n + ' personnes sur la page' : ''}</span>`;
}
function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'à l’instant';
  if (m < 60) return 'il y a ' + m + ' min';
  const h = Math.round(m / 60);
  if (h < 24) return 'il y a ' + h + ' h';
  return 'il y a ' + Math.round(h / 24) + ' j';
}
function lobbyParts() {
  const canCreate = S.canWrite !== false;
  const list = S.tables.length ? S.tables.map(t => {
    const who = Array.isArray(t.who) ? t.who.map(x => String(x)).join(', ') : '';
    return `<div class="titem"><strong>${esc(t.name || 'Table')}</strong><button class="btn sm cream" data-act="open" data-t="${esc(t.id)}">Ouvrir</button>
      <span class="small muted">${esc(t.n)} joueurs · ${t.started ? 'en cours' : 'en attente'} · ${esc(ago(+t.at || 0))}</span><span></span>
      ${who ? `<span class="small" style="grid-column:1/-1">${esc(who)}</span>` : ''}</div>`;
  }).join('') : '<div class="empty">Aucune table pour l’instant. Crée la première !</div>';
  return {
    hero: `${fanHTML()}<h1>Tarot entre potes</h1>
    <p class="muted">Crée une table, invite tes amis, jouez à 3, 4 ou 5. Des robots prennent les places vides.</p>
    <div class="status">${modeHTML()}</div>`,
    form: `<div style="display:grid;gap:6px"><label for="nick"><h3>Ton pseudo</h3></label>
        <div class="row" style="flex-wrap:nowrap"><input id="nick" type="text" maxlength="16" autocomplete="nickname" placeholder="ex. Dodo" value="${esc(S.ui.nick)}"><button class="btn cream" data-act="nick">OK</button></div>
        ${S.me.name ? `<span class="small muted">Tu joues sous le nom <b>${esc(S.me.name)}</b>.</span>` : ''}</div>
      <div style="display:grid;gap:8px"><label for="tname"><h3>Nouvelle table</h3></label>
        <input id="tname" type="text" maxlength="40" placeholder="Le tarot du jeudi" value="${esc(S.ui.tname)}">
        <div class="row"><div class="seg" role="group" aria-label="Nombre de joueurs">${[3, 4, 5].map(n => `<button type="button" data-act="n" data-n="${n}" aria-pressed="${S.ui.newN === n}">${n}</button>`).join('')}</div>
        <span class="small muted">joueurs</span>
        <button class="btn primary" data-act="create" ${canCreate && !S.busy ? '' : 'disabled'} style="margin-left:auto">Créer la table</button></div>
        ${canCreate ? '' : '<span class="small muted">Seuls les éditeurs créent des tables. Rejoins-en une ci-contre.</span>'}</div>
      ${S.p2p ? joinHTML() : '<p class="note">Inviter des amis : bouton Partager de cette page, puis invitation par e-mail, en Éditeur si possible. Il leur faut un compte Claude. Les invités sans droit d’écriture jouent aussi, tant qu’un éditeur a la page ouverte.</p>'}`,
    list: `<h3>Tables</h3>${S.p2p && S.p2p.isHost ? linkHTML(null) : ''}<div class="tlist">${list}</div>`
  };
}

function names(v) { return v.lobby.seats.map((x, i) => (x ? x.name : 'Place ' + (i + 1))); }
function isOnline(v, s) { const x = v.lobby.seats[s]; return !!x && (x.bot || x.pid === S.me.pid || S.online.has(x.pid)); }

function waitingMain(v) {
  const seats = v.lobby.seats.map((x, s) => {
    const mine = x && x.pid === S.me.pid;
    let body;
    if (!x) body = `<span class="muted">Place libre</span><div class="row" style="justify-content:center"><button class="btn sm cream" data-act="sit" data-s="${s}">S’asseoir</button><button class="btn sm" data-act="bot" data-s="${s}">+ Robot</button></div>`;
    else if (x.bot) body = `<strong>${esc(x.name)}</strong><button class="btn sm" data-act="unbot" data-s="${s}">Retirer</button>`;
    else body = `<strong style="display:flex;gap:6px;align-items:center"><span class="dot ${isOnline(v, s) ? 'on' : ''}"></span>${esc(x.name)}</strong>${mine ? `<button class="btn sm" data-act="leave" data-s="${s}">Me lever</button>` : '<span class="small muted">prêt</span>'}`;
    return `<div class="seat ${x ? 'full' : ''} ${mine ? 'mine' : ''}">${body}</div>`;
  }).join('');
  const full = v.lobby.seats.every(Boolean);
  return `<div class="felt"><p class="say">En attente des joueurs</p>${S.me.name ? '' : nickHTML()}<div class="seats">${seats}</div>
    <p class="small muted">${full ? 'Tout le monde est là.' : 'Complète les places vides avec des robots si vous êtes moins de ' + v.n + '.'}</p></div>
    <div class="actions">${pendingNote()}<button class="btn primary" data-act="start" ${full && v.mySeat >= 0 && !busy() ? '' : 'disabled'}>Lancer la partie</button></div>`;
}
function linkHTML(hash) {
  const url = P2P.link(S.p2p.code, hash, S.p2p.b);
  return `<div style="display:grid;gap:8px;margin:8px 0 4px"><p class="note">${S.p2p.isHost ? 'Envoie ce lien à tes amis : ils jouent sans compte, sur téléphone ou ordi. Ta page fait tourner la partie, garde-la ouverte (écran allumé sur téléphone).' : 'Ce lien permet à d’autres amis de rejoindre la même partie.'}</p>
    <p class="small muted">Code de la partie <b class="num" style="font-size:18px;color:var(--ink);letter-spacing:.08em">${esc(S.p2p.code.toUpperCase())}</b></p>
    <input id="invlink" type="text" readonly value="${esc(url)}" aria-label="Lien d’invitation">
    <div class="row"><button class="btn cream" data-act="copylink" data-url="${esc(url)}">Copier le lien</button>${navigator.share ? `<button class="btn" data-act="sharelink" data-url="${esc(url)}">Partager…</button>` : ''}</div></div>`;
}
function joinHTML() {
  if (!S.p2p.isHost) return `<p class="note">Tu es à la table de ton ami (code ${esc(S.p2p.code.toUpperCase())}). Si sa page se ferme, la partie se met en pause puis reprend à son retour.</p>`;
  return `<div style="display:grid;gap:8px"><label for="joincode"><h3>Rejoindre un ami</h3></label>
    <div class="row" style="flex-wrap:nowrap"><input id="joincode" type="text" placeholder="Code ou lien reçu" value="${esc(S.ui.join || '')}"><button class="btn cream" data-act="join">Rejoindre</button></div></div>`;
}
function nickHTML() {
  return `<div style="display:grid;gap:6px;width:100%;max-width:420px;text-align:left"><label for="nick" class="small">Ton pseudo pour la partie</label>
    <div class="row" style="flex-wrap:nowrap"><input id="nick" type="text" maxlength="16" autocomplete="nickname" placeholder="ex. Dodo" value="${esc(S.ui.nick)}"><button class="btn cream" data-act="nick">OK</button></div></div>`;
}
function inviteHTML() {
  if (S.p2p) return `<section class="panel" style="display:grid;gap:8px"><h3>Inviter</h3>${linkHTML('t-' + S.tid)}<div class="status">${modeHTML()}</div></section>`;
  return `<section class="panel" style="display:grid;gap:8px"><h3>Inviter</h3><p class="note">Partage cette page (bouton Partager) par e-mail, en Éditeur si possible. Tes amis ouvrent le lien, choisissent un pseudo puis la table « ${esc(S.table.name)} ».</p><div class="status">${modeHTML()}</div></section>`;
}
function deleteHTML() {
  if (S.p2p ? !S.p2p.isHost : S.canWrite === false || !(S.table.by === S.me.pid || S.owner || S.local)) return '';
  return `<button class="btn sm ghost" data-act="del">Supprimer la table</button>`;
}
const busy = () => S.busy || hasPending();
function pendingNote() { return hasPending() ? '<span class="small muted">Envoi via l’hôte…</span>' : ''; }

function gameParts(v) {
  const st = v.cur, n = v.n, nm = names(v), me = v.mySeat;
  const order = me >= 0 ? [...Array(n - 1)].map((_, i) => (me + 1 + i) % n) : [...Array(n)].map((_, i) => i);
  const opps = `<div class="opps" style="--o:${order.length}">${order.map(s => oppHTML(v, s, nm)).join('')}</div>`;
  const myTurn = me >= 0 && st.turn === me && ['bid', 'call', 'ecart', 'play'].includes(st.phase);
  return {
    opps,
    felt: `<div class="felt${myTurn ? ' myturn' : ''}">${feltHTML(v, nm)}</div>`,
    actions: `<div class="actions">${actionsHTML(v)}</div>`,
    hand: me >= 0 ? handHTML(v) + meBarHTML(v, nm) : `<div style="display:grid;gap:10px;justify-items:center;margin-top:10px"><p class="small muted" style="text-align:center">Tu regardes la partie. Une place tenue par un robot ? Prends-la depuis « Places ».</p>${S.me.name ? '' : nickHTML()}</div>`,
    scores: scoresHTML(v, nm), journal: journalHTML(v, nm), seats: seatsHTML(v), rules: rulesHTML(v), del: deleteHTML()
  };
}
function badgesFor(v, s) {
  const st = v.cur, b = [];
  if (st.dealer === s) b.push('<span class="bdg">Donneur</span>');
  if (st.phase === 'bid' && st.bids[s] >= 0) b.push(`<span class="bdg ${st.bids[s] && st.taker === s ? 'hi' : ''}">${T.BIDS[st.bids[s]]}</span>`);
  if (st.phase !== 'bid' && st.phase !== 'wait' && st.taker === s) b.push(`<span class="bdg hi">${T.BIDS[st.contract]}</span>`);
  if (st.partnerKnown && st.partner === s && st.phase !== 'bid') b.push('<span class="bdg cr">Appelé</span>');
  const p = st.poignees.find(x => x.s === s);
  if (p) b.push(`<span class="bdg">${T.POIGNEE_NAMES[p.level]}</span>`);
  return b.join('');
}
function oppHTML(v, s, nm) {
  const st = v.cur, x = v.lobby.seats[s], turn = st.turn === s && ['bid', 'call', 'ecart', 'play'].includes(st.phase);
  const cnt = st.phase === 'wait' ? '' : `<span class="cnt"><span class="card back"></span>${st.hands[s].length}</span>`;
  return `<div class="opp ${turn ? 'turn' : ''}"><span class="nm"><span class="dot ${isOnline(v, s) ? 'on' : ''}"></span>${esc(nm[s])}</span>
    <div class="badges">${badgesFor(v, s)}</div><div class="row" style="justify-content:center;gap:10px">${cnt}<span class="small num ${v.totals[s] > 0 ? 'pos' : v.totals[s] < 0 ? 'neg' : ''}">${signed(v.totals[s]) || 0}</span></div></div>`;
}
function contractLine(v, nm) {
  const st = v.cur;
  if (st.taker < 0) return '';
  let s = `${esc(nm[st.taker])} · ${T.BIDS[st.contract]}`;
  if (st.called) s += ` · appelle ${shortCard(st.called)}`;
  if (st.called && st.partnerKnown) s += st.partner >= 0 ? ` (avec ${esc(nm[st.partner])})` : ' (seul)';
  if (st.contract >= 3) s += st.contract === 3 ? ' · chien pour le preneur' : ' · chien pour la défense';
  if (st.chelem) s += ' · chelem annoncé';
  return `<p class="contract">${s}</p>`;
}
function trickHTML(cards, nm, cls, winner, anim) {
  const lead = winner != null ? winner : (() => { const i = T.winnerIdx(cards); return i >= 0 ? cards[i].s : -1; })();
  return `<div class="trick ${cls}">${cards.map((p, i) => `<figure class="${p.s === lead ? 'lead' : ''}">${cardHTML(p.c, 'big' + (anim && i === cards.length - 1 ? ' anim' : ''))}<figcaption>${esc(nm[p.s])}</figcaption></figure>`).join('')}</div>`;
}
function feltHTML(v, nm) {
  const st = v.cur, me = v.mySeat, who = s => (s === me ? 'toi' : esc(nm[s]));
  switch (st.phase) {
    case 'wait': {
      const prev = v.rounds.length > 1 ? v.rounds[v.rounds.length - 2] : null;
      return `${prev ? resultHTML(prev, nm) : '<p class="say">Première donne</p>'}
        <p class="small muted">Donne n°${st.k} · ${st.dealer === me ? 'tu distribues' : esc(nm[st.dealer]) + ' distribue'}</p>`;
    }
    case 'bid': {
      const say = st.turn === me ? '<p class="say me">À toi de parler</p>' : `<p class="say">${esc(nm[st.turn])} réfléchit…</p>`;
      const high = st.high ? `<p class="contract">Plus haute enchère : ${T.BIDS[st.high]} (${esc(nm[st.taker])})</p>` : '<p class="contract">Personne n’a encore pris</p>';
      return say + high;
    }
    case 'call':
      return contractLine(v, nm) + (st.taker === me
        ? `<p class="say me">Appelle un roi</p><div class="trick">${T.callOptions(st.hands[me]).map(c => cardHTML(c, 'big', true, `data-act="call" data-c="${c}"`)).join('')}</div><p class="small muted">Le joueur qui l’a devient ton partenaire secret.</p>`
        : `<p class="say">${esc(nm[st.taker])} appelle un roi…</p>`);
    case 'ecart': {
      const k = T.CHIEN[v.n];
      return contractLine(v, nm) + `<p class="small muted">Le chien</p><div class="trick">${st.chien.map(c => cardHTML(c, 'big')).join('')}</div>` +
        (st.taker === me ? `<p class="say me">Choisis ${k} cartes à écarter · ${S.ui.ecart.length}/${k}</p><p class="small muted">Point jaune : carte venue du chien. Ni roi ni bout à l’écart.</p>` : `<p class="say">${esc(nm[st.taker])} fait son écart…</p>`);
    }
    case 'play': {
      let trick;
      if (st.trick.length) trick = trickHTML(st.trick, nm, '', null, true);
      else if (st.tricks.length) { const lt = st.tricks[st.tricks.length - 1]; trick = trickHTML(lt.cards, nm, 'past', lt.w, true) + `<p class="small muted">Pli pour ${who(lt.w)}</p>`; }
      else trick = '<p class="small muted">Premier pli</p>';
      const say = st.turn === me ? '<p class="say me">À toi de jouer</p>' : `<p class="say">À ${esc(nm[st.turn])} de jouer</p>`;
      const pg = st.poignees.length ? `<p class="small muted">${st.poignees.map(p => `${esc(nm[p.s])} : ${T.POIGNEE_NAMES[p.level].toLowerCase()} (${p.show.map(shortCard).join(' ')})`).join('<br>')}</p>` : '';
      return contractLine(v, nm) + trick + say + pg;
    }
  }
  return '';
}
function resultHTML(st, nm) {
  const r = st.result;
  if (r.passe) return `<div class="result"><p class="big">Tout le monde passe</p><p class="muted">Donne n°${st.k} annulée. On redistribue.</p></div>`;
  const lines = [];
  lines.push(`${esc(nm[st.taker])} en ${T.BIDS[st.contract]}${st.partner >= 0 ? ' avec ' + esc(nm[st.partner]) : st.called ? ' (seul)' : ''}`);
  lines.push(`${fmtPts(r.ptsA / 2)} points pour ${r.need} demandés · ${r.oudlers} bout${r.oudlers > 1 ? 's' : ''}`);
  if (r.pab) lines.push(`Petit au bout pour ${r.pab > 0 ? 'l’attaque' : 'la défense'} : ${signed(r.pab * r.mult)}`);
  if (r.poig) lines.push(`Poignée : ${signed(r.poig)}`);
  if (r.chel) lines.push(`Chelem : ${signed(r.chel)}`);
  const deltas = r.scores.map((x, i) => `<span class="num"><b>${esc(nm[i])}</b> <span class="${x > 0 ? 'pos' : x < 0 ? 'neg' : ''}">${signed(x) || 0}</span></span>`).join('');
  return `<div class="result"><p class="small muted">Donne n°${st.k}</p><p class="big ${r.won ? 'good' : 'bad'}">${r.won ? 'Réussi' : 'Chuté'} de ${r.ecartP}</p>
    <p class="small">${lines.join('<br>')}</p><div class="deltas">${deltas}</div></div>`;
}
function actionsHTML(v) {
  const st = v.cur, me = v.mySeat, B = busy() ? 'disabled' : '';
  const out = [pendingNote()];
  if (S.busy) out.push('<span class="small muted">Envoi…</span>');
  if (st.phase === 'wait') {
    if (me >= 0) out.push(`<button class="btn primary" data-act="deal" ${B}>Distribuer la donne n°${st.k}</button>`);
    return out.join('');
  }
  if (me < 0) return out.join('');
  if (st.phase === 'bid' && st.turn === me) {
    for (let b = 0; b <= 4; b++) if (b === 0 || b > st.high) out.push(`<button class="btn ${b ? 'cream' : ''}" data-act="bid" data-v="${b}" ${B}>${T.BIDS[b]}</button>`);
  }
  if (st.phase === 'ecart' && st.taker === me) {
    const k = T.CHIEN[v.n], err = S.ui.ecart.length === k ? T.ecartError(st.hands[me], S.ui.ecart, k) : null;
    out.push(`<button class="btn" data-act="ecartclear" ${S.ui.ecart.length ? '' : 'disabled'}>Effacer</button><button class="btn primary" data-act="ecartok" ${S.ui.ecart.length === k && !err && !busy() ? '' : 'disabled'}>Valider l’écart</button>`);
    if (err) out.push(`<span class="small" style="flex-basis:100%;text-align:center;color:var(--bad)">${esc(err)}</span>`);
  }
  if (st.phase === 'play') {
    if (!st.played[me] && !st.poignees.some(p => p.s === me)) {
      const p = T.poigneeOf(st.hands[me], v.n);
      if (p) out.push(`<button class="btn" data-act="poignee" ${B}>Déclarer une ${T.POIGNEE_NAMES[p.level].toLowerCase()}</button>`);
    }
    if (st.taker === me && !st.chelem && !st.tricks.length && !st.trick.length) out.push(`<button class="btn" data-act="chelem" ${B}>Annoncer un chelem</button>`);
    if (S.ui.sel && st.turn === me) out.push(`<button class="btn primary" data-act="play" ${B}>Jouer ${esc(cardName(S.ui.sel))}</button>`);
    else if (st.turn === me && !hover) out.push('<span class="small muted">Touche une carte, puis touche-la encore pour la jouer.</span>');
  }
  return out.join('');
}
function handHTML(v) {
  const st = v.cur, me = v.mySeat;
  if (st.phase === 'wait') return '';
  const hand = T.sortHand(st.hands[me]);
  const playing = st.phase === 'play' && st.turn === me, ecart = st.phase === 'ecart' && st.taker === me;
  const L = playing ? T.legal(st.hands[me], st.trick) : null;
  return `<div class="hand">${hand.map(c => {
    let cls = '', act = false;
    if (playing) { act = L.includes(c); cls = act ? 'ok' : 'off'; if (S.ui.sel === c) cls += ' sel'; }
    if (ecart) {
      const on = S.ui.ecart.includes(c);
      act = on || ecartAllowed(st, c); cls = (on ? 'sel ' : '') + (act ? 'ok' : 'off');
      if (st.chien.includes(c)) cls += ' new';
    }
    return cardHTML(c, cls, act, act ? `data-act="card" data-c="${c}"` : '');
  }).join('')}</div>`;
}
function meBarHTML(v, nm) {
  const me = v.mySeat, x = v.totals[me];
  return `<div class="me-bar"><span class="dot on"></span><b>${esc(nm[me])}</b><div class="badges">${badgesFor(v, me)}</div><span class="num ${x > 0 ? 'pos' : x < 0 ? 'neg' : ''}">${signed(x) || 0}</span></div>`;
}
function scoresHTML(v, nm) {
  const done = v.rounds.filter(r => r.phase === 'done');
  const head = `<tr><th>N°</th>${nm.map(x => `<th title="${esc(x)}">${esc(x.replace(/^Robot /, ''))}</th>`).join('')}</tr>`;
  const tot = `<tr class="tot"><td>Total</td>${v.totals.map(x => `<td class="num ${x > 0 ? 'pos' : x < 0 ? 'neg' : ''}">${signed(x) || 0}</td>`).join('')}</tr>`;
  const rows = done.slice().reverse().map(r => `<tr><td class="num">${r.k} ${r.result.passe ? '–' : ['', 'P', 'G', 'GS', 'GC'][r.contract]}</td>${r.result.scores.map(x => `<td class="num ${x > 0 ? 'pos' : x < 0 ? 'neg' : ''}">${signed(x) || 0}</td>`).join('')}</tr>`).join('');
  return `<section class="panel"><h3>Scores</h3><div class="scroll"><table class="sc"><thead>${head}</thead><tbody>${tot}${rows}</tbody></table></div>${done.length ? '' : '<p class="small muted" style="margin-top:8px">Les points s’afficheront après la première donne.</p>'}</section>`;
}
function journalHTML(v, nm) {
  const st = v.cur.phase === 'wait' && v.rounds.length > 1 ? v.rounds[v.rounds.length - 2] : v.cur, out = [];
  let plays = 0, tr = 0;
  for (const m of st.log) {
    const who = esc(nm[m.s]);
    if (m.t === 'deal') out.push(`${esc(nm[st.dealer])} distribue la donne n°${st.k}`);
    else if (m.t === 'bid') out.push(`${who} : ${T.BIDS[m.v]}`);
    else if (m.t === 'call') out.push(`${who} appelle ${esc(cardName(m.c))}`);
    else if (m.t === 'ecart') out.push(`${who} a fait son écart${st.ecartTrumps.length ? ' (atouts écartés : ' + st.ecartTrumps.map(shortCard).join(', ') + ')' : ''}`);
    else if (m.t === 'chelem') out.push(`${who} annonce un chelem !`);
    else if (m.t === 'poignee') { const p = st.poignees.find(x => x.s === m.s); out.push(`${who} montre une ${T.POIGNEE_NAMES[p.level].toLowerCase()}`); }
    else if (m.t === 'play') {
      if (m.c === st.called) out.push(`${who} joue ${esc(cardName(m.c))} : c’est le partenaire`);
      if (++plays % v.n === 0) { const t = st.tricks[tr++]; if (t) out.push(`Pli ${tr} pour ${esc(nm[t.w])} (${t.cards.map(p => shortCard(p.c)).join(' ')})`); }
    }
  }
  const items = out.slice(-10).reverse().map(x => `<li>${x}</li>`).join('');
  return `<section class="panel"><h3>Journal</h3>${items ? `<ul class="log">${items}</ul>` : '<p class="small muted">Rien pour l’instant.</p>'}</section>`;
}
function seatsHTML(v) {
  const rows = v.lobby.seats.map((x, s) => {
    let act = '';
    if (x.bot && v.mySeat < 0) act = `<button class="btn sm cream" data-act="sit" data-s="${s}">Prendre la place</button>`;
    else if (!x.bot && x.pid === S.me.pid) act = `<button class="btn sm" data-act="bot" data-s="${s}">Laisser à un robot</button>`;
    else if (!x.bot) act = `<button class="btn sm" data-act="bot" data-s="${s}">Remplacer par un robot</button>`;
    return `<div class="row" style="justify-content:space-between"><span style="display:flex;gap:6px;align-items:center"><span class="dot ${isOnline(v, s) ? 'on' : ''}"></span>${esc(x.name)}</span>${act}</div>`;
  }).join('');
  return `<details class="panel" data-d="seats" ${S.ui.open.seats ? 'open' : ''}><summary>Places</summary><div style="display:grid;gap:8px;margin-top:8px">${rows}<p class="note">Un ami part ? Un robot finit sa place. Il revient ? Il la reprend.</p></div></details>`;
}
function rulesHTML(v) {
  const p = T.POIGNEE[v.n];
  return `<details class="panel" data-d="rules" ${S.ui.open.rules ? 'open' : ''}><summary>Rappel des règles</summary><div class="note" style="display:grid;gap:6px;margin-top:8px">
    <p>Points à faire : 56 sans bout, 51 avec 1, 41 avec 2, 36 avec 3.</p>
    <p>Donne : (25 + écart + petit au bout) × contrat. Prise ×1, Garde ×2, Garde sans ×4, Garde contre ×6.</p>
    <p>Poignées à ${v.n} : ${p[0]} / ${p[1]} / ${p[2]} atouts, 20 / 30 / 40 points pour le camp gagnant.</p>
    <p>Chelem : +400 annoncé et réussi, +200 non annoncé, −200 annoncé et chuté.</p>
    ${v.n === 5 ? '<p>À 5 : le preneur appelle un roi ; celui qui l’a joue avec lui (gains ×2 preneur, ×1 partenaire).</p>' : ''}
    <p>On fournit la couleur demandée, sinon on coupe, en montant à l’atout si possible. L’Excuse se joue à tout moment et revient à son camp.</p></div></details>`;
}

init();
}
