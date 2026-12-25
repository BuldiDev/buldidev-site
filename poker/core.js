// Poker Fiches — logica del tavolo (senza DOM).
// Ogni giocatore scrive solo il proprio record (retained su MQTT), quindi le
// puntate fatte nello stesso istante non si pestano i piedi. Il piatto è la
// somma delle puntate della mano; chi assegna il piatto pubblica la "mano"
// successiva con i pagamenti, e ogni telefono si accredita la sua parte.
// Turni: il primo che entra è il "capotavolo" (meta.host): decide l'ordine,
// assegna il piatto e toglie i giocatori. Gli altri possono solo giocare,
// e solo quando tocca a loro. Il turno ("turn", retained) lo fa avanzare chi
// ha appena giocato.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PokerRoom = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 24 * 3600 * 1000;
  const rid = () => Math.random().toString(36).slice(2, 10);

  class PokerRoom {
    constructor(o) {
      this.mqtt = o.mqtt;
      this.brokers = o.brokers;
      this.code = o.code;
      this.base = 'buldipoker/v1/' + o.code + '/';
      this.meId = o.me.id;
      this.meName = o.me.name;
      this.start = o.start || 1000;
      this.storage = o.storage;
      this.onChange = o.onChange || (() => {});
      this.onKicked = o.onKicked || (() => {});
      this.settleMs = o.settleMs == null ? 1500 : o.settleMs;
      this.players = new Map();
      this.hand = { n: 1, hist: [], v: 0 };
      this.meta = null;
      this.log = [];
      this.seenLog = new Set();
      this.me = null;
      this.joined = false;
      this.undo = null;
      this.turn = { order: [], cur: null, first: null, acted: [], v: 0 };
      this.clients = [];
      this.online = 0;
      this.closed = false;
    }

    connect() {
      this.brokers.forEach((url) => {
        const c = this.mqtt.connect(url, {
          clientId: 'bp_' + rid() + rid(),
          clean: true,
          reconnectPeriod: 2000,
          connectTimeout: 8000,
          keepalive: 30,
        });
        c._up = false;
        c.on('connect', () => {
          c._up = true;
          this._count();
          c.subscribe(this.base + '#', { qos: 1 }, () => {
            if (this.joined) setTimeout(() => this._pubMine(c), 1200);
            else if (!this._settling) {
              this._settling = true;
              setTimeout(() => this._join(), this.settleMs);
            }
          });
        });
        const down = () => { c._up = false; this._count(); };
        c.on('close', down);
        c.on('offline', down);
        c.on('error', (e) => { c._err = String((e && e.message) || e); this.onChange(); });
        c.on('message', (t, p) => this._msg(t, p));
        this.clients.push(c);
      });
    }

    _count() {
      this.online = this.clients.filter((c) => c._up).length;
      this.onChange();
    }

    _msg(topic, payload) {
      if (this.closed) return;
      let d;
      try { d = JSON.parse(payload.toString()); } catch (e) { return; }
      if (!d || typeof d !== 'object') return;
      const k = topic.slice(this.base.length);
      if (k.startsWith('p/')) {
        const id = k.slice(2);
        if (id !== d.id) return;
        if (id === this.meId) {
          if (this.joined) {
            if (d.gone && d.v > this.me.v) { this._kicked(); return; }
          } else {
            const cur = this.players.get(id);
            if (!cur || d.v > cur.v) this.players.set(id, d);
          }
          return;
        }
        const cur = this.players.get(id);
        if (!cur || d.v > cur.v) { this.players.set(id, d); this._hostFix(); this.onChange(); }
      } else if (k === 'hand') {
        if (d.v > this.hand.v && Array.isArray(d.hist)) {
          this.hand = d;
          this._payouts();
          this.onChange();
        }
      } else if (k === 'meta') {
        const m = this.meta;
        const dv = d.v || 0, mv = m ? m.v || 0 : -1;
        if (!m || dv > mv || (dv === mv && (d.t || 0) < (m.t || 0))) { this.meta = d; this.onChange(); }
      } else if (k === 'turn') {
        if (!Array.isArray(d.order) || !Array.isArray(d.acted)) return;
        const t = this.turn;
        const host = this.meta && this.meta.host;
        if (d.v > t.v || (d.v === t.v && d.by === host && t.by !== host)) { this.turn = d; this.onChange(); }
      } else if (k === 'log') {
        if (d.i && !this.seenLog.has(d.i)) {
          this.seenLog.add(d.i);
          this.log.push(d);
          if (this.log.length > 30) this.log.shift();
          this.onChange();
        }
      }
    }

    _join() {
      if (this.closed || this.joined) return;
      let rec = null;
      try { rec = JSON.parse(this.storage.getItem('poker:' + this.code) || 'null'); } catch (e) {}
      const remote = this.players.get(this.meId);
      if (remote && (!rec || remote.v > rec.v)) rec = remote;
      if (rec && rec.gone) rec = null;
      if (!this.meta || !this.meta.host) {
        // primo ad entrare: diventa il capotavolo
        this.meta = { start: (this.meta && this.meta.start) || this.start, host: this.meId, v: 1, t: Date.now() };
        this._pub('meta', this.meta, true);
      }
      if (!rec) {
        rec = { id: this.meId, chips: this.meta.start, in: 0, folded: false, hand: this.hand.n, v: 0, j: Date.now() };
      }
      rec.name = this.meName;
      this.me = rec;
      this.joined = true;
      this.players.set(this.meId, rec);
      this._payouts(true);
      this._save();
      this._say(this.meName + ' è al tavolo');
      if (this.isHost() && !this.turn.v) {
        const ids = this.order().map((p) => p.id);
        this._pubTurn({ order: ids, first: ids[0], cur: ids[0], acted: [] });
      }
    }

    // Accredita i piatti delle mani concluse e porta il mio record alla mano corrente.
    _payouts(quiet) {
      if (!this.joined) return;
      const me = this.me;
      if (me.hand >= this.hand.n) return;
      const hist = this.hand.hist.slice().sort((a, b) => a.n - b.n);
      for (const e of hist) {
        if (e.n >= me.hand) me.chips += (e.pay && e.pay[me.id]) || 0;
      }
      me.hand = this.hand.n;
      me.in = 0;
      me.folded = false;
      this.undo = null;
      if (!quiet) this._save();
    }

    _save() {
      const me = this.me;
      me.v++;
      me.t = Date.now();
      this.players.set(me.id, me);
      try { this.storage.setItem('poker:' + this.code, JSON.stringify(me)); } catch (e) {}
      this._pub('p/' + me.id, me, true);
      this.onChange();
    }

    _pubMine(c) {
      if (this.joined && c._up) c.publish(this.base + 'p/' + this.meId, JSON.stringify(this.me), { qos: 1, retain: true });
    }

    _pub(k, obj, retain) {
      const s = JSON.stringify(obj);
      this.clients.forEach((c) => c.publish(this.base + k, s, { qos: 1, retain: !!retain }));
    }

    _say(m) {
      const d = { i: rid(), m: m, t: Date.now() };
      this.seenLog.add(d.i);
      this.log.push(d);
      if (this.log.length > 30) this.log.shift();
      this._pub('log', d, false);
      this.onChange();
    }

    _kicked() {
      try { this.storage.removeItem('poker:' + this.code); } catch (e) {}
      this.close();
      this.onKicked();
    }

    // ---- vista ----
    list() {
      const now = Date.now();
      return [...this.players.values()]
        .filter((p) => !p.gone && (p.id === this.meId || now - (p.t || 0) < DAY))
        .sort((a, b) => (a.name || '').localeCompare(b.name || '') || a.id.localeCompare(b.id));
    }
    inHand(p) { return p.hand === this.hand.n ? p.in || 0 : 0; }
    isHost() { return !!this.meta && this.meta.host === this.meId; }
    hostName() { const p = this.meta && this.players.get(this.meta.host); return p ? p.name : ''; }
    myTurn() { return this.joined && this.turn.cur === this.meId; }
    canUndo() { return !!this.undo && this.undo.v === this.turn.v; }
    // giocatori nell'ordine dei turni; chi non è ancora in lista va in fondo, per ordine di arrivo
    order() {
      const by = new Map(this.list().map((p) => [p.id, p]));
      const out = [];
      this.turn.order.forEach((id) => { if (by.has(id)) { out.push(by.get(id)); by.delete(id); } });
      return out.concat([...by.values()].sort((a, b) => (a.j || 0) - (b.j || 0)));
    }
    _folded(p) { return p.hand === this.hand.n && !!p.folded; }
    _live(p) { return !this._folded(p) && (p.chips > 0 || this.inHand(p) > 0); }
    _canAct(p) { return !this._folded(p) && p.chips > 0; }

    _pubTurn(patch) {
      this.turn = Object.assign({}, this.turn, patch, { v: this.turn.v + 1, by: this.meId });
      this._pub('turn', this.turn, true);
      this.onChange();
    }
    _firstFrom(ord, startId, ok) {
      let i = ord.findIndex((p) => p.id === startId);
      if (i < 0) i = 0;
      for (let k = 0; k < ord.length; k++) { const p = ord[(i + k) % ord.length]; if (ok(p)) return p.id; }
      return null;
    }
    // Passa il turno dopo la mossa di `fromId`. `acted` = chi ha già parlato
    // dall'ultimo rilancio. `ord` e `out` servono quando chi era di turno se ne va.
    _advance(fromId, acted, ord, out) {
      ord = ord || this.order();
      const inGame = (p) => p.id !== out;
      const live = ord.filter((p) => inGame(p) && this._live(p));
      const can = ord.filter((p) => inGame(p) && this._canAct(p));
      const max = this.maxIn();
      let cur = null;
      if (live.length > 1 && can.length) {
        const pend = can.filter((p) => !acted.includes(p.id) || this.inHand(p) < max);
        if (pend.length) {
          const i = Math.max(0, ord.findIndex((p) => p.id === fromId));
          for (let k = 1; k <= ord.length; k++) { const p = ord[(i + k) % ord.length]; if (pend.includes(p)) { cur = p.id; break; } }
        } else if (can.length > 1) {
          // giro di puntate chiuso: si riparte dal primo della mano
          acted = [];
          cur = this._firstFrom(ord, this.turn.first, (p) => can.includes(p));
        }
      }
      this._pubTurn({ cur: cur, acted: acted });
    }
    // Solo sul telefono del capotavolo: rimette a posto il turno se chi era
    // di turno non c'è più, o se si era fermi ad aspettare altri giocatori.
    _hostFix() {
      if (!this.joined || !this.isHost() || !this.turn.v) return;
      const ord = this.order();
      const t = this.turn;
      if (t.cur && !ord.some((p) => p.id === t.cur)) {
        const i = t.order.indexOf(t.cur);
        const prev = i > 0 ? t.order[i - 1] : t.order[t.order.length - 1];
        this._advance(prev, t.acted.filter((id) => id !== t.cur), ord);
      } else if (!t.cur && this.pot() === 0 && ord.filter((p) => this._canAct(p)).length > 1) {
        const first = this._firstFrom(ord, t.first, (p) => this._canAct(p));
        this._pubTurn({ cur: first, first: first, acted: [] });
      }
    }
    pot() { return this.list().reduce((s, p) => s + this.inHand(p), 0); }
    maxIn() { return this.list().reduce((m, p) => Math.max(m, this.inHand(p)), 0); }
    toCall() { return this.joined ? Math.max(0, this.maxIn() - this.me.in) : 0; }

    // ---- azioni ----
    // Ritorna le fiches puntate, 0 se non si può, un numero negativo (-quanto serve) se è meno della chiamata.
    bet(amount, label) {
      if (!this.myTurn()) return 0;
      const me = this.me;
      const a = Math.min(Math.floor(amount), me.chips);
      if (!(a > 0)) return 0;
      const tc = this.toCall();
      if (a < tc && a < me.chips) return -tc;
      const max = this.maxIn();
      const prev = this.turn.acted;
      me.chips -= a;
      me.in += a;
      me.folded = false;
      this._save();
      const raise = me.in > max;
      this._say(me.name + ' ' + (label || (raise && max > 0 ? 'rilancia' : 'punta')) + ' ' + a + (me.chips === 0 ? ' (all-in)' : ''));
      this._advance(me.id, raise ? [me.id] : prev.filter((id) => id !== me.id).concat([me.id]));
      this.undo = { a: a, acted: prev, v: this.turn.v };
      return a;
    }
    call() {
      if (!this.myTurn()) return 0;
      const c = this.toCall();
      if (c > 0) return this.bet(c, 'chiama');
      this._say(this.me.name + ' fa check');
      this.undo = null;
      this._advance(this.meId, this.turn.acted.filter((id) => id !== this.meId).concat([this.meId]));
      return 0;
    }
    allIn() { return this.bet(this.me.chips); }
    fold() {
      if (!this.myTurn() || this.me.folded) return;
      this.me.folded = true;
      this.undo = null;
      this._save();
      this._say(this.me.name + ' passa');
      this._advance(this.meId, this.turn.acted.filter((id) => id !== this.meId));
    }
    // Si può annullare solo finché non ha giocato nessun altro: il turno torna a me.
    undoBet() {
      if (!this.joined || !this.canUndo()) return;
      const u = this.undo;
      this.undo = null;
      this.me.chips += u.a;
      this.me.in -= u.a;
      this._save();
      this._say(this.me.name + ' annulla ' + u.a);
      this._pubTurn({ cur: this.meId, acted: u.acted });
    }
    setChips(n) {
      if (!this.joined || !(n >= 0)) return;
      this.me.chips = Math.floor(n);
      this._save();
      this._say(this.me.name + ' ora ha ' + this.me.chips + ' fiches');
    }
    award(ids) {
      if (!this.joined || !this.isHost()) return;
      const pot = this.pot();
      const pay = {};
      const names = [];
      if (pot > 0 && ids.length) {
        const share = Math.floor(pot / ids.length);
        ids.forEach((id, i) => {
          pay[id] = share + (i === 0 ? pot - share * ids.length : 0);
          const p = this.players.get(id);
          names.push(p ? p.name : '?');
        });
      }
      const hist = this.hand.hist.concat([{ n: this.hand.n, pay: pay }]).slice(-30);
      this.hand = { n: this.hand.n + 1, hist: hist, v: this.hand.v + 1 };
      // la mano dopo parte dal giocatore successivo nell'ordine
      const ord = this.order();
      const has = (p) => p.chips + (pay[p.id] || 0) > 0;
      let first = null;
      if (ord.length) {
        const i = ord.findIndex((p) => p.id === this.turn.first);
        const nxt = ord[(i + 1) % ord.length];
        first = this._firstFrom(ord, nxt.id, has);
      }
      this._pub('hand', this.hand, true);
      this._payouts();
      this._pubTurn({ order: ord.map((p) => p.id), first: first, cur: first, acted: [] });
      this._say(names.length ? names.join(' e ') + (names.length > 1 ? ' si dividono ' : ' vince ') + pot : 'Nuova mano');
    }
    remove(id) {
      const p = this.players.get(id);
      if (!p || id === this.meId || !this.isHost()) return;
      const ord = this.order();
      const g = Object.assign({}, p, { gone: true, v: p.v + 1, t: Date.now() });
      this.players.set(id, g);
      this._pub('p/' + id, g, true);
      this._say(p.name + ' è stato tolto dal tavolo');
      const t = this.turn;
      if (t.cur === id) this._advance(id, t.acted.filter((x) => x !== id), ord, id);
    }
    // ---- capotavolo ----
    setOrder(ids) {
      if (!this.joined || !this.isHost()) return;
      const known = this.order().map((p) => p.id);
      const out = ids.filter((id) => known.includes(id));
      known.forEach((id) => { if (!out.includes(id)) out.push(id); });
      this._pubTurn({ order: out, first: out.includes(this.turn.first) ? this.turn.first : out[0] || null });
    }
    move(id, dir) {
      const ids = this.order().map((p) => p.id);
      const i = ids.indexOf(id), j = i + dir;
      if (i < 0 || j < 0 || j >= ids.length) return;
      ids[i] = ids[j]; ids[j] = id;
      this.setOrder(ids);
    }
    giveTurn(id) {
      if (!this.joined || !this.isHost()) return;
      const p = this.players.get(id);
      if (!p || p.gone) return;
      const patch = { order: this.order().map((x) => x.id), cur: id };
      if (this.pot() === 0) { patch.first = id; patch.acted = []; }
      this._pubTurn(patch);
      this._say('Tocca a ' + p.name);
    }
    leave() {
      if (this.joined) {
        const ord = this.order();
        if (this.myTurn()) this._advance(this.meId, this.turn.acted.filter((x) => x !== this.meId), ord, this.meId);
        if (this.isHost()) {
          // il capotavolo che esce passa il ruolo al prossimo nell'ordine
          const i = ord.findIndex((p) => p.id === this.meId);
          const nx = ord.length > 1 ? ord[(i + 1) % ord.length] : null;
          if (nx) {
            this.meta = Object.assign({}, this.meta, { host: nx.id, v: (this.meta.v || 0) + 1, t: Date.now() });
            this._pub('meta', this.meta, true);
            this._say(nx.name + ' ora è il capotavolo');
          }
        }
        this.me.gone = true;
        this.me.v++;
        this.me.t = Date.now();
        this._pub('p/' + this.meId, this.me, true);
      }
      try { this.storage.removeItem('poker:' + this.code); } catch (e) {}
      setTimeout(() => this.close(), 400);
    }
    close() {
      this.closed = true;
      this.clients.forEach((c) => { try { c.end(); } catch (e) {} });
    }
  }
  return PokerRoom;
});
