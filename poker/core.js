// Poker Fiches — logica del tavolo (senza DOM).
// Ogni giocatore scrive solo il proprio record (retained su MQTT), quindi le
// puntate fatte nello stesso istante non si pestano i piedi. Il piatto è la
// somma delle puntate della mano; chi assegna il piatto pubblica la "mano"
// successiva con i pagamenti, e ogni telefono si accredita la sua parte.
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
      this.undo = [];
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
        if (!cur || d.v > cur.v) { this.players.set(id, d); this.onChange(); }
      } else if (k === 'hand') {
        if (d.v > this.hand.v && Array.isArray(d.hist)) {
          this.hand = d;
          this._payouts();
          this.onChange();
        }
      } else if (k === 'meta') {
        if (!this.meta) { this.meta = d; this.onChange(); }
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
      if (!this.meta) {
        this.meta = { start: this.start };
        this._pub('meta', this.meta, true);
      }
      if (!rec) {
        rec = { id: this.meId, chips: this.meta.start, in: 0, folded: false, hand: this.hand.n, v: 0 };
      }
      rec.name = this.meName;
      this.me = rec;
      this.joined = true;
      this.players.set(this.meId, rec);
      this._payouts(true);
      this._save();
      this._say(this.meName + ' è al tavolo');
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
      this.undo = [];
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
    pot() { return this.list().reduce((s, p) => s + this.inHand(p), 0); }
    maxIn() { return this.list().reduce((m, p) => Math.max(m, this.inHand(p)), 0); }
    toCall() { return this.joined ? Math.max(0, this.maxIn() - this.me.in) : 0; }

    // ---- azioni ----
    bet(amount, label) {
      if (!this.joined) return 0;
      const me = this.me;
      const a = Math.min(Math.floor(amount), me.chips);
      if (!(a > 0)) return 0;
      me.chips -= a;
      me.in += a;
      me.folded = false;
      this.undo.push(a);
      this._save();
      this._say(me.name + ' ' + (label || 'punta') + ' ' + a + (me.chips === 0 ? ' (all-in)' : ''));
      return a;
    }
    call() {
      const c = this.toCall();
      if (c > 0) return this.bet(c, 'chiama');
      this._say(this.me.name + ' fa check');
      return 0;
    }
    allIn() { return this.bet(this.me.chips, 'punta'); }
    fold() {
      if (!this.joined || this.me.folded) return;
      this.me.folded = true;
      this._save();
      this._say(this.me.name + ' passa');
    }
    undoBet() {
      if (!this.joined || !this.undo.length) return;
      const a = this.undo.pop();
      this.me.chips += a;
      this.me.in -= a;
      this._save();
      this._say(this.me.name + ' annulla ' + a);
    }
    setChips(n) {
      if (!this.joined || !(n >= 0)) return;
      this.me.chips = Math.floor(n);
      this._save();
      this._say(this.me.name + ' ora ha ' + this.me.chips + ' fiches');
    }
    award(ids) {
      if (!this.joined) return;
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
      this._pub('hand', this.hand, true);
      this._payouts();
      this._say(names.length ? names.join(' e ') + (names.length > 1 ? ' si dividono ' : ' vince ') + pot : 'Nuova mano');
    }
    remove(id) {
      const p = this.players.get(id);
      if (!p || id === this.meId) return;
      const g = Object.assign({}, p, { gone: true, v: p.v + 1, t: Date.now() });
      this.players.set(id, g);
      this._pub('p/' + id, g, true);
      this._say(p.name + ' è stato tolto dal tavolo');
    }
    leave() {
      if (this.joined) {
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
