(function () {
  const BROKERS = ['wss://mqtt.eclipseprojects.io/mqtt', 'wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const qb = new URLSearchParams(location.search).get('b');
  if (qb) BROKERS.splice(0, BROKERS.length, ...qb.split(','));
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    getItem: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    setItem: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} },
    removeItem: (k) => { try { localStorage.removeItem(k); } catch (e) {} },
  };
  // la libreria di rete si carica a parte, così i pulsanti funzionano subito
  (function () {
    const sc = document.createElement('script');
    sc.src = 'mqtt.min.js?7';
    sc.onerror = () => window.__err('Libreria di rete bloccata o non scaricata (prova a disattivare Brave Shields per questo sito)');
    document.head.appendChild(sc);
  })();
  // iOS vecchi senza <dialog>
  document.querySelectorAll('dialog').forEach((d) => {
    if (typeof d.showModal !== 'function') {
      d.classList.add('fb');
      d.showModal = () => d.setAttribute('open', '');
      d.close = () => d.removeAttribute('open');
    }
  });
  let room = null;
  let t0 = 0;
  let sel = new Set();
  let wasMine = false;

  let who = {};
  try { who = JSON.parse(store.getItem('poker:me') || '{}') || {}; } catch (e) {}
  if (!who.id) who.id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  $('name').value = who.name || '';
  $('name').oninput = () => { $('name').classList.remove('bad'); $('nameErr').style.display = 'none'; };

  function toast(m) {
    const t = $('toast');
    t.textContent = m;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 1800);
  }
  function buzz() { if (navigator.vibrate) navigator.vibrate(12); }

  const hashCode = () => (location.hash || '').replace(/[^a-z]/gi, '').toUpperCase().slice(0, 4);
  if (hashCode().length === 4) {
    $('code').value = hashCode();
    $('or').style.display = $('newBox').style.display = 'none';
  }

  function newCode() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let s = '';
    for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)];
    return s;
  }

  function enter(code, start) {
    const name = $('name').value.trim().slice(0, 14);
    if (!name) { $('name').classList.add('bad'); $('nameErr').style.display = 'block'; $('name').focus(); return; }
    t0 = Date.now(); setTimeout(schedule, 9000);
    if (!window.PokerRoom) { window.__err('core.js non caricato'); return; }
    if (!window.mqtt) { toast('Carico… riprova tra un attimo'); return; }
    who.name = name;
    store.setItem('poker:me', JSON.stringify(who));
    store.setItem('poker:last', code);
    history.replaceState(null, '', '#' + code);
    $('home').style.display = 'none';
    $('table').style.display = 'block';
    $('tcode').textContent = code;
    room = new PokerRoom({
      mqtt: window.mqtt, brokers: BROKERS, code: code, me: { id: who.id, name: name },
      start: start, storage: store, onChange: schedule,
      onKicked: () => { alert('Sei stato tolto dal tavolo.'); exit(); },
    });
    room.connect();
    render();
  }
  function exit() {
    store.removeItem('poker:last');
    history.replaceState(null, '', location.pathname);
    location.reload();
  }

  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }

  function render() {
    if (!room) return;
    $('dot').classList.toggle('on', room.online > 0);
    $('handn').textContent = 'Mano ' + room.hand.n;
    const pot = room.pot();
    $('pot').textContent = pot;
    const list = room.order();
    const hostId = room.meta && room.meta.host;
    const cur = room.turn.cur;
    const host = room.isHost();
    const mine = room.myTurn();
    const curP = cur && list.find((p) => p.id === cur);
    $('turn').textContent = mine ? 'Tocca a te' : curP ? 'Tocca a ' + curP.name : pot > 0 ? (host ? 'Mano finita: assegna il piatto' : 'Mano finita: ' + (room.hostName() || 'il capotavolo') + ' assegna il piatto') : 'In attesa dei giocatori';
    $('turn').classList.toggle('mine', mine);
    if (mine && !wasMine) { toast('Tocca a te'); if (navigator.vibrate) navigator.vibrate([60, 40, 60]); }
    wasMine = mine;
    $('players').innerHTML = list.map((p, i) => {
      const b = room.inHand(p);
      const fold = p.hand === room.hand.n && p.folded;
      return '<li class="' + (p.id === room.meId ? 'me ' : '') + (p.id === cur ? 'turn ' : '') + (fold ? 'fold' : '') + '">' +
        '<span class="o">' + (i + 1) + '</span>' +
        '<span class="n">' + esc(p.name) + (p.id === hostId ? '<small>★</small>' : '') + (p.id === room.meId ? '<small>tu</small>' : '') + (fold ? '<small>passa</small>' : '') + '</span>' +
        (b ? '<span class="b">' + b + '</span>' : '') +
        '<span class="c">' + p.chips + '</span></li>';
    }).join('') || '<li><span class="n" style="opacity:.6;white-space:normal">' + (Date.now() - t0 > 8500 ? 'Non riesco a collegarmi. Controlla internet, poi ricarica la pagina (prova anche senza Wi‑Fi).' : 'Connessione…') + esc(room.clients.map((c) => c._err || '').filter(Boolean).join(' · ')) + '</span></li>';
    $('log').innerHTML = room.log.slice(-3).map((l) => '<div>' + esc(l.m) + '</div>').join('');

    const j = room.joined;
    const me = room.me;
    $('mine').textContent = j ? me.chips : '–';
    $('mineInfo').textContent = j && me.in ? 'Le tue fiches · puntato ' + me.in : 'Le tue fiches';
    const tc = room.toCall();
    $('call').textContent = tc > 0 ? 'Chiama ' + Math.min(tc, j ? me.chips : tc) : 'Check';
    const base = (room.meta && room.meta.start) || 1000;
    const steps = [200, 100, 40, 20, 10].map((d) => Math.max(1, Math.round(base / d)));
    const vals = [...new Set(steps)];
    const key = vals.join(',');
    if ($('chips').dataset.k !== key) {
      $('chips').dataset.k = key;
      $('chips').innerHTML = vals.map((v) => '<button data-v="' + v + '">' + v + '</button>').join('');
    }
    const broke = !mine || me.chips <= 0;
    document.querySelectorAll('#chips button,#bet,#allin,#amt').forEach((b) => (b.disabled = broke));
    $('call').disabled = !mine;
    $('fold').disabled = !mine || me.folded;
    $('undo').disabled = !j || !room.canUndo();
    $('award').style.display = host ? '' : 'none';
    $('award').textContent = pot > 0 ? 'Assegna il piatto' : 'Nuova mano';
  }

  // ---- home ----
  const safe = (fn) => function () { try { return fn.apply(this, arguments); } catch (e) { window.__err('Errore: ' + (e && e.message)); } };
  $('join').onclick = safe(() => {
    const c = $('code').value.replace(/[^a-z]/gi, '').toUpperCase();
    if (c.length !== 4) { toast('Il codice ha 4 lettere'); return; }
    enter(c, +$('start').value || 1000);
  });
  $('create').onclick = safe(() => enter(newCode(), Math.max(1, Math.floor(+$('start').value || 1000))));

  ['join', 'create'].forEach((id) => $(id).addEventListener('touchend', (e) => { e.preventDefault(); $(id).onclick(); }));

  // ---- azioni ----
  // le fiches si sommano nell'importo; il turno passa solo quando premi Punta
  $('chips').onclick = (e) => {
    const v = e.target && e.target.dataset && +e.target.dataset.v;
    if (v) { $('amt').value = Math.min((Math.floor(+$('amt').value) || 0) + v, room.me.chips); buzz(); }
  };
  $('bet').onclick = () => {
    const v = Math.floor(+$('amt').value);
    if (!(v > 0)) { toast('Scegli le fiches o scrivi un importo'); return; }
    const r = room.bet(v);
    if (r < 0) { toast('Devi mettere almeno ' + -r + ' per chiamare'); return; }
    $('amt').value = ''; $('amt').blur(); buzz();
  };
  $('call').onclick = () => { room.call(); $('amt').value = ''; buzz(); };
  $('fold').onclick = () => { room.fold(); $('amt').value = ''; buzz(); };
  $('undo').onclick = () => { room.undoBet(); buzz(); };
  $('allin').onclick = () => { if (confirm('All-in con ' + room.me.chips + ' fiches?')) { room.allIn(); $('amt').value = ''; buzz(); } };

  // ---- piatto ----
  function drawPick() {
    $('pick').innerHTML = room.list().map((p) =>
      '<button data-id="' + esc(p.id) + '" class="' + (sel.has(p.id) ? 'sel' : '') + '"><span>' + esc(p.name) + '</span><span>' + p.chips + '</span></button>').join('');
  }
  $('award').onclick = () => {
    const pot = room.pot();
    if (pot === 0) { if (confirm('Passare alla mano successiva?')) room.award([]); return; }
    sel = new Set();
    $('dAwardP').textContent = 'Piatto da ' + pot + '. Scegli più giocatori per dividerlo.';
    drawPick();
    $('dAward').showModal();
  };
  $('pick').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.id;
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    drawPick();
  };
  $('dCancel').onclick = () => $('dAward').close();
  $('dOk').onclick = () => {
    if (!sel.size) { toast('Scegli chi vince'); return; }
    room.award([...sel]);
    $('dAward').close();
    buzz();
  };

  // ---- menu ----
  function drawOrder() {
    const host = room.isHost();
    $('hostBox').style.display = host ? '' : 'none';
    $('menuP').textContent = host
      ? 'Sei il capotavolo: decidi tu l\'ordine dei turni e a chi tocca.'
      : 'Ricarica o correggi le tue fiches, oppure esci. Turni e piatto li gestisce ' + (room.hostName() || 'il capotavolo') + '.';
    if (!host) return;
    const ord = room.order();
    $('order').innerHTML = ord.map((p, i) =>
      '<div class="ord' + (p.id === room.turn.cur ? ' cur' : '') + '" data-id="' + esc(p.id) + '"><span class="n">' + (i + 1) + '. ' + esc(p.name) + '</span>' +
      '<button data-a="up"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
      '<button data-a="down"' + (i === ord.length - 1 ? ' disabled' : '') + '>↓</button>' +
      '<button data-a="turn" class="gold">Turno</button>' +
      '<button data-a="kick" class="red"' + (p.id === room.meId ? ' disabled' : '') + '>✕</button></div>').join('');
  }
  $('menu').onclick = () => {
    $('setChips').value = '';
    drawOrder();
    $('dMenu').showModal();
  };
  $('mClose').onclick = () => $('dMenu').close();
  $('setOk').onclick = () => {
    const v = $('setChips').value;
    if (v === '' || !(+v >= 0)) { toast('Scrivi un numero'); return; }
    room.setChips(+v);
    $('dMenu').close();
  };
  $('order').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const p = room.players.get(b.parentNode.dataset.id);
    if (!p) return;
    const a = b.dataset.a;
    if (a === 'up') room.move(p.id, -1);
    else if (a === 'down') room.move(p.id, 1);
    else if (a === 'turn') room.giveTurn(p.id);
    else if (a === 'kick' && confirm('Togliere ' + p.name + ' dal tavolo?')) room.remove(p.id);
    drawOrder();
    buzz();
  };
  $('leave').onclick = () => {
    if (!confirm('Uscire dal tavolo? Le tue fiches spariscono.')) return;
    room.leave();
    setTimeout(exit, 500);
  };

  $('dot').onclick = () => alert(room.clients.map((c, i) => BROKERS[i].split('/')[2] + ': ' + (c._up ? 'ok' : 'no ' + (c._err || ''))).join('\n'));
  $('share').onclick = async () => {
    const url = location.origin + location.pathname + '#' + room.code;
    try {
      if (navigator.share) await navigator.share({ title: 'Poker Fiches', text: 'Entra al tavolo ' + room.code, url: url });
      else { await navigator.clipboard.writeText(url); toast('Link copiato'); }
    } catch (e) {}
  };

  $('ver').textContent = 'v7 · ok';

  // rientro automatico se la pagina viene ricaricata a partita in corso
  const last = store.getItem('poker:last');
  if (last && who.name && (!hashCode() || hashCode() === last) && store.getItem('poker:' + last)) enter(last, 1000);
})();
