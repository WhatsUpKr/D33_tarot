/* Tarot engine: French tarot rules (FFT), 3 to 5 players, deterministic replay + bots. */
const Tarot = (() => {
  'use strict';
  const SUITS = ['S', 'H', 'C', 'D'];
  const DECK = [];
  for (const s of SUITS) for (let r = 1; r <= 14; r++) DECK.push(s + r);
  for (let r = 1; r <= 21; r++) DECK.push('T' + r);
  DECK.push('EX');

  const suit = c => (c === 'EX' ? 'X' : c[0]);
  const rank = c => (c === 'EX' ? 0 : +c.slice(1));
  const isTrump = c => c[0] === 'T';
  const isOudler = c => c === 'EX' || c === 'T1' || c === 'T21';
  const isKing = c => c !== 'EX' && !isTrump(c) && rank(c) === 14;
  const pts = c => { // in half points
    if (isOudler(c)) return 9;
    if (isTrump(c)) return 1;
    const r = rank(c);
    return r === 14 ? 9 : r === 13 ? 7 : r === 12 ? 5 : r === 11 ? 3 : 1;
  };
  const sum = a => a.reduce((x, y) => x + y, 0);
  const HAND = { 3: 24, 4: 18, 5: 15 };
  const CHIEN = { 3: 6, 4: 6, 5: 3 };
  const POIGNEE = { 3: [13, 15, 18], 4: [10, 13, 15], 5: [8, 10, 13] };
  const POIGNEE_PTS = [20, 30, 40];
  const POIGNEE_NAMES = ['Poignée', 'Double poignée', 'Triple poignée'];
  const BIDS = ['Passe', 'Prise', 'Garde', 'Garde sans', 'Garde contre'];
  const MULT = [0, 1, 2, 4, 6];
  const NEED = [56, 51, 41, 36];
  const BOT_NAMES = ['Robot Gaston', 'Robot Lulu', 'Robot Mimi', 'Robot Paulo', 'Robot Josette'];

  function rng(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    let a = h >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const petitSec = h => h.includes('T1') && !h.includes('EX') && h.filter(isTrump).length === 1;
  function deal(seed, k, n) {
    const H = HAND[n];
    for (let a = 0; ; a++) {
      const r = rng(seed + '/' + k + '/' + a), d = DECK.slice();
      for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
      const hands = [];
      for (let i = 0; i < n; i++) hands.push(d.slice(i * H, (i + 1) * H));
      if (!hands.some(petitSec) || a > 40) return { hands, chien: d.slice(n * H), redeals: a };
    }
  }
  const ORDER = { S: 0, H: 1, C: 2, D: 3, T: 4, X: 5 };
  const sortHand = h => h.slice().sort((a, b) => ORDER[suit(a)] - ORDER[suit(b)] || rank(a) - rank(b));

  function ledSuit(trick) { for (const p of trick) if (p.c !== 'EX') return suit(p.c); return null; }
  function winnerIdx(trick) {
    const led = ledSuit(trick);
    let best = -1, bv = -1;
    trick.forEach((p, i) => {
      if (p.c === 'EX') return;
      const v = isTrump(p.c) ? 100 + rank(p.c) : suit(p.c) === led ? rank(p.c) : -1;
      if (v > bv) { bv = v; best = i; }
    });
    return best;
  }
  function legal(hand, trick) {
    const led = ledSuit(trick);
    if (!led) return hand.slice();
    const ex = a => (hand.includes('EX') ? a.concat('EX') : a);
    const trumps = hand.filter(isTrump);
    if (led !== 'T') {
      const follow = hand.filter(c => suit(c) === led);
      if (follow.length) return ex(follow);
    }
    if (trumps.length) {
      const high = Math.max(0, ...trick.filter(p => isTrump(p.c)).map(p => rank(p.c)));
      const over = trumps.filter(c => rank(c) > high);
      return ex(over.length ? over : trumps);
    }
    return hand.slice();
  }
  function callOptions(hand) {
    let r = 14;
    while (r > 11 && SUITS.every(s => hand.includes(s + r))) r--;
    return SUITS.map(s => s + r);
  }
  function ecartError(hand, sel, k) {
    if (!Array.isArray(sel) || sel.length !== k) return 'Choisis ' + k + ' cartes pour ton écart.';
    if (new Set(sel).size !== k || !sel.every(c => hand.includes(c))) return 'Sélection invalide.';
    if (sel.some(c => isKing(c) || isOudler(c))) return 'Ni roi ni bout dans l’écart.';
    const plain = hand.filter(c => !isTrump(c) && c !== 'EX' && !isKing(c)).length;
    const nT = sel.filter(isTrump).length;
    if (nT > 0 && nT > k - plain) return 'Atouts à l’écart seulement si tu n’as pas le choix.';
    return null;
  }
  function poigneeOf(hand, n) {
    const tr = hand.filter(isTrump).sort((a, b) => rank(b) - rank(a));
    const cnt = tr.length + (hand.includes('EX') ? 1 : 0);
    const th = POIGNEE[n];
    let level = -1;
    th.forEach((t, i) => { if (cnt >= t) level = i; });
    if (level < 0) return null;
    const show = tr.length >= th[level] ? tr.slice(0, th[level]) : tr.concat('EX');
    return { level, show };
  }

  /* ---------- lobby ---------- */
  const cleanName = x => String(x || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Joueur';
  function replayLobby(n, moves) {
    const seats = Array(n).fill(null);
    let started = false;
    const ok = s => Number.isInteger(s) && s >= 0 && s < n;
    for (const mv of moves) {
      if (!mv || typeof mv !== 'object') continue;
      const s = mv.s, cur = ok(s) ? seats[s] : undefined;
      switch (mv.t) {
        case 'sit': {
          if (!ok(s) || typeof mv.pid !== 'string') break;
          const mine = cur && cur.pid === mv.pid;
          if (!mine && cur && !(started && cur.bot)) break;
          const other = seats.findIndex((x, i) => i !== s && x && x.pid === mv.pid);
          if (other >= 0) { if (started) break; seats[other] = null; }
          seats[s] = { pid: mv.pid, name: cleanName(mv.name) };
          break;
        }
        case 'leave': if (!started && cur && cur.pid === mv.pid) seats[s] = null; break;
        case 'bot': if (ok(s) && (!cur || started)) seats[s] = { bot: true, name: BOT_NAMES[s] }; break;
        case 'unbot': if (!started && cur && cur.bot) seats[s] = null; break;
        case 'start': if (!started && seats.every(Boolean)) started = true; break;
      }
    }
    return { seats, started };
  }

  /* ---------- round ---------- */
  function newRound(n, seed, k) {
    const dealer = (k - 1) % n, d = deal(seed, k, n);
    return {
      n, k, dealer, phase: 'wait', redeals: d.redeals,
      hands: d.hands.map(h => h.slice()), init: d.hands, chien: d.chien,
      bids: Array(n).fill(-1), high: 0, taker: -1, contract: 0, turn: (dealer + 1) % n,
      called: null, partner: -1, partnerKnown: false, ecart: [], ecartTrumps: [],
      chelem: false, poignees: [], trick: [], tricks: [], played: Array(n).fill(0),
      result: null, log: []
    };
  }
  const attacker = (st, s) => s === st.taker || (s === st.partner && s >= 0);
  function startPlay(st) { st.phase = 'play'; st.turn = (st.dealer + 1) % st.n; }
  function afterCall(st) {
    if (st.contract <= 2) {
      st.phase = 'ecart'; st.turn = st.taker;
      st.hands[st.taker] = st.hands[st.taker].concat(st.chien);
      if (st.called && st.chien.includes(st.called)) st.partnerKnown = true;
    } else startPlay(st);
  }
  function apply(st, mv) {
    if (!mv || typeof mv !== 'object') return false;
    const n = st.n, s = mv.s;
    if (mv.t !== 'deal' && !(Number.isInteger(s) && s >= 0 && s < n)) return false;
    switch (mv.t) {
      case 'deal':
        if (st.phase !== 'wait') return false;
        st.phase = 'bid'; st.turn = (st.dealer + 1) % n;
        return true;
      case 'bid': {
        const v = mv.v;
        if (st.phase !== 'bid' || s !== st.turn || !Number.isInteger(v) || v < 0 || v > 4 || (v > 0 && v <= st.high)) return false;
        st.bids[s] = v;
        if (v > 0) { st.high = v; st.taker = s; }
        let next = (s + 1) % n;
        while (st.bids[next] < 0 && st.high === 4) { st.bids[next] = 0; next = (next + 1) % n; }
        if (st.bids.some(b => b < 0)) { st.turn = next; return true; }
        if (!st.high) { st.phase = 'done'; st.result = { passe: true, scores: Array(n).fill(0) }; return true; }
        st.contract = st.high;
        if (n === 5) { st.phase = 'call'; st.turn = st.taker; } else afterCall(st);
        return true;
      }
      case 'call': {
        if (st.phase !== 'call' || s !== st.taker || !callOptions(st.hands[s]).includes(mv.c)) return false;
        st.called = mv.c;
        const holder = st.init.findIndex(h => h.includes(mv.c));
        st.partner = holder === st.taker ? -1 : holder;
        afterCall(st);
        return true;
      }
      case 'ecart': {
        if (st.phase !== 'ecart' || s !== st.taker || ecartError(st.hands[s], mv.c, CHIEN[n])) return false;
        st.ecart = mv.c.slice();
        st.ecartTrumps = st.ecart.filter(isTrump);
        st.hands[s] = st.hands[s].filter(c => !st.ecart.includes(c));
        startPlay(st);
        return true;
      }
      case 'chelem':
        if (st.phase !== 'play' || s !== st.taker || st.chelem || st.tricks.length || st.trick.length) return false;
        st.chelem = true; st.turn = s;
        return true;
      case 'poignee': {
        if (st.phase !== 'play' || st.played[s] > 0 || st.poignees.some(p => p.s === s)) return false;
        const p = poigneeOf(st.hands[s], n);
        if (!p) return false;
        st.poignees.push({ s, level: p.level, show: p.show });
        return true;
      }
      case 'play': {
        if (st.phase !== 'play' || s !== st.turn) return false;
        const h = st.hands[s];
        if (!h.includes(mv.c) || !legal(h, st.trick).includes(mv.c)) return false;
        st.hands[s] = h.filter(c => c !== mv.c);
        st.trick.push({ s, c: mv.c });
        st.played[s]++;
        if (mv.c === st.called) st.partnerKnown = true;
        if (st.trick.length < n) { st.turn = (s + 1) % n; return true; }
        const last = st.tricks.length === HAND[n] - 1;
        let w = st.trick[winnerIdx(st.trick)].s;
        const ex = st.trick.find(p => p.c === 'EX');
        if (last && ex && st.tricks.length && st.tricks.every(t => attacker(st, t.w) === attacker(st, ex.s))) w = ex.s;
        st.tricks.push({ cards: st.trick, w, last });
        st.trick = [];
        st.turn = w;
        if (st.tricks.length === HAND[n]) finish(st);
        return true;
      }
    }
    return false;
  }
  function finish(st) {
    const n = st.n, A = s => attacker(st, s);
    const cardsA = [], cardsD = [];
    let adj = 0, tricksA = 0;
    for (const t of st.tricks) {
      const wa = A(t.w);
      if (wa) tricksA++;
      for (const p of t.cards) {
        if (p.c === 'EX' && !t.last) {
          const oa = A(p.s);
          (oa ? cardsA : cardsD).push('EX');
          if (oa !== wa) adj += oa ? -1 : 1; // half-point card handed over in exchange
          continue;
        }
        (wa ? cardsA : cardsD).push(p.c);
      }
    }
    (st.contract <= 3 ? cardsA : cardsD).push(...(st.contract <= 2 ? st.ecart : st.chien));
    const ptsA = sum(cardsA.map(pts)) + adj, ptsD = sum(cardsD.map(pts)) - adj;
    const oudlers = cardsA.filter(isOudler).length, need = NEED[oudlers];
    const diff = ptsA / 2 - need, won = diff >= 0, ecartP = Math.ceil(Math.abs(diff));
    const mult = MULT[st.contract], sign = won ? 1 : -1;
    const lastT = st.tricks[st.tricks.length - 1];
    const pab = lastT.cards.some(p => p.c === 'T1') ? (A(lastT.w) ? 10 : -10) : 0;
    const poig = sum(st.poignees.map(p => POIGNEE_PTS[p.level])) * sign;
    const tricksD = st.tricks.length - tricksA;
    let chel = 0;
    if (!tricksD) chel = st.chelem ? 400 : 200;
    else if (st.chelem) chel = -200;
    if (!tricksA) chel = -200;
    const S = (sign * (25 + ecartP) + pab) * mult + poig + chel;
    const scores = Array(n).fill(-S), alone = !(st.partner >= 0);
    if (n === 5 && !alone) { scores[st.taker] = 2 * S; scores[st.partner] = S; } else scores[st.taker] = (n - 1) * S;
    st.phase = 'done';
    st.partnerKnown = true;
    st.result = { ptsA, ptsD, oudlers, need, diff, won, ecartP, mult, pab, poig, chel, S, scores, tricksA, tricksD };
  }
  function replayRound(n, seed, k, moves) {
    const st = newRound(n, seed, k);
    for (const m of moves) if (apply(st, m)) st.log.push(m);
    return st;
  }

  /* ---------- bots ---------- */
  function handValue(h, n) {
    const tr = h.filter(isTrump);
    let v = tr.length * 2 + tr.filter(c => rank(c) >= 16 && c !== 'T21').length * 1.5;
    if (h.includes('T21')) v += 10;
    if (h.includes('EX')) v += 8;
    if (h.includes('T1')) v += tr.length >= 6 ? 9 : tr.length >= 4 ? 6 : 1;
    for (const su of SUITS) {
      const cs = h.filter(c => suit(c) === su), K = cs.includes(su + 14), Q = cs.includes(su + 13);
      if (K) v += 6;
      if (Q) v += K ? 4 : 2;
      if (cs.includes(su + 12)) v += 1;
      if (!cs.length) v += 6; else if (cs.length === 1) v += 3;
      if (cs.length >= 5) v += (cs.length - 4) * 2;
    }
    return v * ({ 3: 0.8, 4: 1, 5: 1.2 })[n];
  }
  function botBid(st, s) {
    const v = handValue(st.hands[s], st.n);
    const want = v >= 80 ? 4 : v >= 68 ? 3 : v >= 54 ? 2 : v >= 38 ? 1 : 0;
    return want > st.high ? want : 0;
  }
  function botCall(st, s) {
    const h = st.hands[s];
    const opts = callOptions(h).filter(c => !h.includes(c));
    const len = c => h.filter(x => suit(x) === suit(c)).length;
    return opts.sort((a, b) => len(b) - len(a))[0] || callOptions(h)[0];
  }
  function botEcart(st, s) {
    const h = st.hands[s], k = CHIEN[st.n];
    const len = c => h.filter(x => suit(x) === suit(c)).length;
    const plain = h.filter(c => !isTrump(c) && c !== 'EX' && !isKing(c))
      .sort((a, b) => len(a) - len(b) || pts(b) - pts(a) || rank(b) - rank(a) || (a < b ? -1 : 1));
    let sel = plain.slice(0, k);
    if (sel.length < k) {
      const tr = h.filter(c => isTrump(c) && !isOudler(c)).sort((a, b) => rank(a) - rank(b));
      sel = sel.concat(tr.slice(0, k - sel.length));
    }
    return sel;
  }
  function knows(st, viewer, x) { // viewer's belief that x is in the attack camp
    if (x === viewer || x === st.taker || viewer === st.partner || st.partnerKnown) return attacker(st, x);
    return false;
  }
  function botPlay(st, s) {
    const h = st.hands[s], L = legal(h, st.trick), n = st.n;
    if (L.length === 1) return L[0];
    if (h.includes('EX') && h.length === 2) return 'EX';
    const me = knows(st, s, s);
    const ally = x => x === s || (me ? knows(st, s, x) : st.taker !== x && !(st.partnerKnown && st.partner === x));
    const nonEx = L.filter(c => c !== 'EX');
    const byLow = (a, b) => pts(a) - pts(b) || rank(a) - rank(b) || (a < b ? -1 : 1);
    const lowest = arr => arr.slice().sort(byLow)[0];
    const lowSafe = arr => lowest(arr.filter(c => c !== 'T1' && c !== 'T21')) || lowest(arr.filter(c => c !== 'T1')) || lowest(arr);
    const seen = new Set([].concat(...st.tricks.map(t => t.cards.map(p => p.c))));
    const timesLed = su => st.tricks.filter(t => ledSuit(t.cards) === su).length;
    if (!st.trick.length) {
      const kings = nonEx.filter(c => isKing(c) && timesLed(suit(c)) === 0);
      if (kings.length) return kings[0];
      const tr = nonEx.filter(isTrump);
      if (me && tr.length >= 6) return lowSafe(tr);
      const plain = nonEx.filter(c => !isTrump(c));
      if (plain.length) {
        const len = c => h.filter(x => suit(x) === suit(c)).length;
        return plain.slice().sort((a, b) => len(b) - len(a) || byLow(a, b))[0];
      }
      return lowSafe(nonEx.length ? nonEx : L);
    }
    const wi = winnerIdx(st.trick);
    const wSeat = wi >= 0 ? st.trick[wi].s : -1;
    const isLast = st.trick.length === n - 1;
    const wins = c => winnerIdx(st.trick.concat({ s, c })) === st.trick.length;
    if (wSeat >= 0 && ally(wSeat)) {
      const wc = st.trick[wi].c;
      const strong = isLast || (isTrump(wc) && (rank(wc) >= 17 || [...Array(21 - rank(wc))].every((_, i) => seen.has('T' + (rank(wc) + 1 + i)) || h.includes('T' + (rank(wc) + 1 + i))))) ||
        (!isTrump(wc) && rank(wc) === 14 && timesLed(suit(wc)) === 0);
      if (strong) {
        if (isLast && L.includes('T1')) return 'T1';
        const plain = nonEx.filter(c => !isTrump(c));
        if (plain.length) return plain.slice().sort((a, b) => pts(b) - pts(a) || rank(b) - rank(a))[0];
      }
      return lowSafe(nonEx.length ? nonEx : L);
    }
    const W = nonEx.filter(wins);
    if (W.length) {
      if (isLast) {
        if (W.includes('T1')) return 'T1';
        return lowSafe(W);
      }
      const plainW = W.filter(c => !isTrump(c));
      if (plainW.length) return plainW.sort((a, b) => rank(b) - rank(a))[0];
      const trW = W.filter(c => c !== 'T1');
      if (trW.length) {
        const sorted = trW.sort((a, b) => rank(a) - rank(b));
        const trickPts = sum(st.trick.map(p => pts(p.c)));
        return trickPts >= 7 ? sorted[sorted.length - 1] : sorted[0];
      }
    }
    const pick = lowSafe(nonEx.length ? nonEx : L);
    if (L.includes('EX') && (!pick || pts(pick) >= 5)) return 'EX';
    return pick;
  }
  function botMove(st, s) {
    if (st.phase === 'bid') return { t: 'bid', s, v: botBid(st, s) };
    if (st.phase === 'call') return { t: 'call', s, c: botCall(st, s) };
    if (st.phase === 'ecart') return { t: 'ecart', s, c: botEcart(st, s) };
    if (st.phase === 'play') {
      if (!st.played[s] && attacker(st, s) && !st.poignees.some(p => p.s === s) && poigneeOf(st.hands[s], st.n)) return { t: 'poignee', s };
      return { t: 'play', s, c: botPlay(st, s) };
    }
    return null;
  }

  return {
    SUITS, DECK, HAND, CHIEN, BIDS, MULT, NEED, POIGNEE, POIGNEE_NAMES, POIGNEE_PTS, BOT_NAMES,
    suit, rank, isTrump, isOudler, isKing, pts, sortHand, legal, ledSuit, winnerIdx, callOptions,
    ecartError, poigneeOf, replayLobby, replayRound, newRound, apply, botMove, attacker, cleanName, deal
  };
})();
if (typeof module !== 'undefined') module.exports = Tarot;
