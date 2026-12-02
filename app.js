/* Nueve – aplikacija za vnos dela (Rok Prijatelj s.p.) */
(function () {
  'use strict';

  // ---------- Pomožno ----------
  var $ = function (id) { return document.getElementById(id); };
  var LS_CFG = 'nueve.cfg', LS_PHR = 'nueve.phrases';
  var DEFAULT_PHRASES = [
    'cirkon obdelava + glazura', 'cirkon rezkanje + sintranje', 'separiranje', 'obdelava ogrodja',
    'kovinska keramika peka', 'kovinska keramika komplet', 'print modela', 'premaz',
    'fasetirana prevleka', 'menjava gumic', 'navosek', 'šulter'
  ];
  var DAYS = ['nedelja', 'ponedeljek', 'torek', 'sreda', 'četrtek', 'petek', 'sobota'];
  var MONTHS = ['januar', 'februar', 'marec', 'april', 'maj', 'junij', 'julij', 'avgust', 'september', 'oktober', 'november', 'december'];

  function cfg() { try { return JSON.parse(localStorage.getItem(LS_CFG)) || {}; } catch (e) { return {}; } }
  function eur(n) { return (Number(n) || 0).toLocaleString('sl-SI', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'; }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function uuid() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2600); }
  function niceDate(d) { return DAYS[d.getDay()].charAt(0).toUpperCase() + DAYS[d.getDay()].slice(1) + ', ' + d.getDate() + '. ' + (d.getMonth() + 1) + '.'; }

  function api(body) {
    var c = cfg();
    if (!c.url || !c.pin) return Promise.reject(new Error('Ni nastavitev'));
    body.pin = c.pin;
    return fetch(c.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.ok) { var e = new Error(j.error || 'Napaka'); e.server = true; throw e; } return j; });
  }

  // ---------- Hitri predpomnilnik (cenik, dnevi) ----------
  function cacheGet(k) { try { return JSON.parse(localStorage.getItem('nueve.c.' + k)); } catch (e) { return null; } }
  function cacheSet(k, v) { try { localStorage.setItem('nueve.c.' + k, JSON.stringify(v)); } catch (e) {} }
  function loadCenik() {
    var c = cacheGet('cenik');
    if (c && Date.now() - c.t < 6 * 3600000) return;
    api({ action: 'cenik' }).then(function (r) { cacheSet('cenik', { t: Date.now(), map: r.cenik }); }).catch(function () {});
  }
  function localCalc(text) {
    var c = cacheGet('cenik'), map = (c && c.map) || {};
    var items = window.NueveParser ? window.NueveParser.parse(text) : [];
    var total = 0;
    var rows = items.map(function (it) {
      var cena = map[it.postavka];
      var z = typeof cena === 'number' ? cena * it.kolicina : 0;
      total += z;
      return { postavka: it.postavka, kolicina: it.kolicina, cena: cena, znesek: z };
    });
    return { rows: rows, total: total, local: true };
  }

  // ---------- Čakalna vrsta (IndexedDB) ----------
  var dbp = new Promise(function (res, rej) {
    var r = indexedDB.open('nueve', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('queue', { keyPath: 'id' }); };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
  function store(mode) { return dbp.then(function (db) { return db.transaction('queue', mode).objectStore('queue'); }); }
  function qPut(item) { return store('readwrite').then(function (s) { return new Promise(function (res, rej) { var r = s.put(item); r.onsuccess = res; r.onerror = function () { rej(r.error); }; }); }); }
  function qDel(id) { return store('readwrite').then(function (s) { return new Promise(function (res) { var r = s.delete(id); r.onsuccess = res; r.onerror = res; }); }); }
  function qAll() { return store('readonly').then(function (s) { return new Promise(function (res) { var r = s.getAll(); r.onsuccess = function () { res(r.result || []); }; r.onerror = function () { res([]); }; }); }); }

  function updatePill() {
    qAll().then(function (items) {
      var p = $('queue-pill');
      if (items.length) { p.hidden = false; p.className = 'pill'; p.textContent = 'Čaka na pošiljanje: ' + items.length; }
      else { p.hidden = true; }
    });
  }

  var flushing = false;
  function flush(showFor) {
    if (flushing) return Promise.resolve();
    flushing = true;
    return qAll().then(function (items) {
      items.sort(function (a, b) { return a.created - b.created; });
      var chain = Promise.resolve();
      items.forEach(function (it) {
        chain = chain.then(function () {
          return api({ action: 'add', id: it.id, takenAt: it.takenAt, text: it.text, photo: it.photo })
            .then(function (res) {
              return qDel(it.id).then(function () {
                if (it.id === showFor || it.id === sheetId) { if ($('sheet').open && sheetId === it.id) openSheet(res, it.text, it.id, false, 'saved'); }
                else toast('Poslano: ' + it.text);
              });
            })
            .catch(function (e) {
              if (e.server) { toast('Napaka: ' + e.message); }
              throw e; // ustavi vrsto, poskusi pozneje
            });
        });
      });
      return chain;
    }).catch(function () { /* brez interneta – ostane v vrsti */ })
      .then(function () { flushing = false; updatePill(); refreshToday(); });
  }

  // ---------- Slika ----------
  var photoB64 = null, photoBlob = null;
  function resize(file) {
    return new Promise(function (res, rej) {
      var img = new Image();
      img.onload = function () {
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight;
        var s = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas');
        c.width = Math.round(w * s); c.height = Math.round(h * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (b) {
          var fr = new FileReader();
          fr.onload = function () { res({ blob: b, b64: String(fr.result).split(',')[1], url: URL.createObjectURL(b) }); };
          fr.readAsDataURL(b);
        }, 'image/jpeg', 0.78);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = rej;
      img.src = URL.createObjectURL(file);
    });
  }
  $('photo-input').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    resize(f).then(function (r) {
      photoB64 = r.b64; photoBlob = r.blob;
      $('preview').src = r.url; $('preview').hidden = false;
      $('shutter-big').hidden = true; $('retake').hidden = false;
      $('save-phone').hidden = !(navigator.canShare && navigator.canShare({ files: [new File([r.blob], 'nalog.jpg', { type: 'image/jpeg' })] }));
      $('opis').focus();
    }).catch(function () { toast('Slike ni bilo mogoče prebrati'); });
    e.target.value = '';
  });
  $('retake').addEventListener('click', function () { $('photo-input').click(); });
  $('save-phone').addEventListener('click', function () {
    if (!photoBlob) return;
    var f = new File([photoBlob], 'nalog-' + ymd(new Date()) + '.jpg', { type: 'image/jpeg' });
    navigator.share({ files: [f] }).catch(function () {});
  });
  function clearPhoto() {
    photoB64 = null; photoBlob = null;
    $('preview').hidden = true; $('preview').removeAttribute('src');
    $('shutter-big').hidden = false; $('retake').hidden = true; $('save-phone').hidden = true;
  }

  // ---------- Predlogi in količina ----------
  var sel = null, qty = 1;
  function phrases() {
    var used = {};
    try { used = JSON.parse(localStorage.getItem(LS_PHR)) || {}; } catch (e) {}
    var all = DEFAULT_PHRASES.slice();
    Object.keys(used).forEach(function (p) { if (all.indexOf(p) < 0) all.push(p); });
    return all.sort(function (a, b) { return (used[b] || 0) - (used[a] || 0); }).slice(0, 14);
  }
  function learn(text) {
    var used = {};
    try { used = JSON.parse(localStorage.getItem(LS_PHR)) || {}; } catch (e) {}
    text.split(/[,;\n]+/).forEach(function (seg) {
      var p = seg.trim().toLowerCase().replace(/^(\d+\s*(x|×|-?\s?krat)?|\w+krat)\s+/, '').trim();
      if (p.length > 2 && p.length < 50) used[p] = (used[p] || 0) + 1;
    });
    localStorage.setItem(LS_PHR, JSON.stringify(used));
  }
  function renderChips() {
    var box = $('chips');
    box.innerHTML = '';
    phrases().forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip' + (p === sel ? ' sel' : ''); b.textContent = p;
      b.addEventListener('click', function () { sel = p; qty = 1; writeOpis(); renderChips(); });
      box.appendChild(b);
    });
  }
  function writeOpis() { $('opis').value = qty + 'x ' + sel; $('stepper').hidden = false; }
  $('plus').addEventListener('click', function () { if (sel) { qty++; writeOpis(); } });
  $('minus').addEventListener('click', function () { if (sel && qty > 1) { qty--; writeOpis(); } });
  $('opis').addEventListener('input', function () {
    if (sel && $('opis').value !== qty + 'x ' + sel) { sel = null; $('stepper').hidden = true; renderChips(); }
  });

  // ---------- Pošlji ----------
  $('send').addEventListener('click', function () {
    var text = $('opis').value.trim();
    if (!text) { toast('Napiši, kaj je bilo narejeno'); $('opis').focus(); return; }
    var item = { id: uuid(), takenAt: new Date().toISOString(), text: text, photo: photoB64, created: Date.now() };
    learn(text);
    qPut(item).then(function () {
      $('opis').value = ''; sel = null; qty = 1; $('stepper').hidden = true; clearPhoto(); renderChips();
      updatePill();
      openSheet(localCalc(text), text, item.id, false, navigator.onLine ? 'saving' : 'offline');
      if (navigator.onLine) flush(item.id);
    }).catch(function () { toast('Shranjevanje ni uspelo'); });
  });

  // ---------- Potrdilo / popravek ----------
  var sheetId = null;
  function openSheet(res, text, id, editMode, state) {
    sheetId = id;
    var titles = { saving: 'Shranjujem …', saved: 'Vpisano ✓', offline: 'Shranjeno v telefon' };
    $('sheet-title').textContent = editMode ? 'Vnos' : (titles[state] || 'Vpisano ✓');
    $('sheet-edit').disabled = state === 'saving' || state === 'offline';
    $('sheet-lines').innerHTML = (res.rows || []).map(function (r) {
      var bad = /NEUVRŠČENO/.test(r.postavka);
      return '<div class="line' + (bad ? ' bad' : '') + '"><span>' + esc(bad ? 'Ne prepoznam – preveri Claude' : r.postavka) +
        ' × ' + esc(r.kolicina) + '</span><b>' + (bad ? '–' : eur(r.znesek)) + '</b></div>';
    }).join('') || '<div class="line"><span>' + esc(text) + '</span></div>';
    $('sheet-total').textContent = eur(res.total) + (state === 'offline' ? ' · pošljem, ko bo internet' : '');
    $('edit-text').value = text;
    $('edit-box').hidden = !editMode;
    $('sheet-delete').hidden = !editMode;
    $('sheet-edit').textContent = editMode ? 'Shrani popravek' : 'Popravi';
    $('sheet-edit').dataset.mode = editMode ? 'save' : 'open';
    if (!$('sheet').open) $('sheet').showModal();
  }
  $('sheet-ok').addEventListener('click', function () { $('sheet').close(); });
  $('sheet-edit').addEventListener('click', function () {
    if ($('sheet-edit').dataset.mode === 'open') {
      $('edit-box').hidden = false; $('sheet-delete').hidden = false;
      $('sheet-edit').textContent = 'Shrani popravek'; $('sheet-edit').dataset.mode = 'save';
      $('edit-text').focus();
      return;
    }
    var text = $('edit-text').value.trim();
    if (!text) return;
    $('sheet-edit').disabled = true;
    api({ action: 'edit', id: sheetId, text: text }).then(function (res) {
      openSheet(res, text, sheetId, false, 'saved');
      $('sheet-title').textContent = 'Popravljeno ✓';
      refreshToday(); if (curTab === 'danes') loadDay();
    }).catch(function (e) { toast(e.server ? e.message : 'Ni povezave – poskusi znova'); })
      .then(function () { $('sheet-edit').disabled = false; });
  });
  $('sheet-delete').addEventListener('click', function () {
    if (!confirm('Izbrišem ta vnos iz tabele? Slika ostane v Drivu.')) return;
    api({ action: 'delete', id: sheetId }).then(function () {
      $('sheet').close(); toast('Izbrisano'); refreshToday(); if (curTab === 'danes') loadDay();
    }).catch(function (e) { toast(e.server ? e.message : 'Ni povezave – poskusi znova'); });
  });

  // ---------- Danes ----------
  var viewDate = new Date();
  function loadDay() {
    var d = viewDate;
    $('day-label').textContent = niceDate(d);
    $('danes-month').textContent = MONTHS[d.getMonth()].charAt(0).toUpperCase() + MONTHS[d.getMonth()].slice(1) + ' ' + d.getFullYear();
    var key = 'day.' + ymd(d);
    var cached = cacheGet(key);
    if (cached) renderDay(cached); else $('entries').innerHTML = '<div class="empty">Nalagam …</div>';
    api({ action: 'day', date: ymd(d) }).then(function (r) {
      cacheSet(key, r);
      if (ymd(viewDate) === r.date) renderDay(r);
    }).catch(function (e) {
      if (!cached) $('entries').innerHTML = '<div class="empty">' + esc(e.server ? e.message : 'Ni povezave.') + '</div>';
    });
  }
  function renderDay(r) {
    {
      $('t-day').textContent = eur(r.totals.day);
      $('t-week').textContent = eur(r.totals.week);
      $('t-month').textContent = eur(r.totals.month);
      $('t-split').textContent = 'Mesec: Matej ' + eur(r.totals.matej) + ' · Maja ' + eur(r.totals.maja);
      if (!r.entries.length) { $('entries').innerHTML = '<div class="empty">Ta dan ni vnosov.</div>'; return; }
      $('entries').innerHTML = '';
      r.entries.forEach(function (e) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'entry' + (e.preveri ? ' warn' : '');
        var badge = function (label, st) { return '<span class="b ' + st + '">' + (st === 'ok' ? '✓ ' : st === 'no' ? '✗ ' : '– ') + label + '</span>'; };
        b.innerHTML = '<div class="main"><div class="head"><span class="title">' + esc(e.text) + '</span><span class="amt">' + eur(e.znesek) + '</span></div>' +
          (e.nalog ? '<span class="muted small">' + esc(e.nalog) + '</span>' : '') +
          '<div class="badges">' + badge('Slika', e.slika) + (e.slika === 'ok' ? badge('Messenger', e.messenger) : '') + badge('Nueve', e.nueve) +
          (e.kupec === 'Maja' ? '<span class="b maja">Maja</span>' : '') + (e.preveri ? '<span class="b warn">preveri</span>' : '') + '</div></div>';
        b.addEventListener('click', function () {
          if (!e.id) { toast('Starejši vnos – popravek naredi Claude v klepetu'); return; }
          openSheet({ rows: [], total: e.znesek }, e.text, e.id, true);
        });
        $('entries').appendChild(b);
      });
    }
  }
  $('prev-day').addEventListener('click', function () { viewDate = new Date(viewDate.getTime() - 86400000); loadDay(); });
  $('next-day').addEventListener('click', function () { viewDate = new Date(viewDate.getTime() + 86400000); loadDay(); });

  function refreshToday() {
    var key = 'day.' + ymd(new Date());
    var c = cacheGet(key);
    if (c) $('vnos-today').textContent = 'Danes: ' + eur(c.totals.day);
    api({ action: 'day', date: ymd(new Date()) }).then(function (r) {
      cacheSet(key, r);
      $('vnos-today').textContent = 'Danes: ' + eur(r.totals.day);
    }).catch(function () {});
  }

  // ---------- Zavihki ----------
  var curTab = 'vnos';
  $('tabbar').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tab]');
    if (!b) return;
    curTab = b.dataset.tab;
    document.querySelectorAll('.tab').forEach(function (s) { s.classList.toggle('active', s.id === 'tab-' + curTab); });
    document.querySelectorAll('.tabbar button').forEach(function (x) { x.classList.toggle('on', x === b); });
    document.body.classList.toggle('vnos', curTab === 'vnos');
    if (curTab === 'danes') { viewDate = new Date(); loadDay(); }
  });

  // ---------- Nastavitve ----------
  function openSettings() {
    var c = cfg();
    $('s-url').value = c.url || ''; $('s-pin').value = c.pin || ''; $('s-status').textContent = '';
    $('settings').showModal();
  }
  $('open-settings').addEventListener('click', openSettings);
  $('s-save').addEventListener('click', function () {
    var c = { url: $('s-url').value.trim(), pin: $('s-pin').value.trim() };
    localStorage.setItem(LS_CFG, JSON.stringify(c));
    $('s-status').textContent = 'Preverjam …';
    api({ action: 'ping' }).then(function () {
      $('s-status').textContent = 'Povezava deluje ✓';
      setTimeout(function () { $('settings').close(); }, 700);
      flush(); refreshToday(); loadCenik();
    }).catch(function (e) { $('s-status').textContent = e.server ? e.message : 'Ni povezave – preveri naslov.'; });
  });

  // ---------- Zagon ----------
  document.body.classList.add('vnos');
  $('vnos-date').textContent = niceDate(new Date());
  renderChips();
  updatePill();
  if (!cfg().url) openSettings(); else { refreshToday(); loadCenik(); flush(); }
  window.addEventListener('online', function () { flush(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { flush(); $('vnos-date').textContent = niceDate(new Date()); } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
