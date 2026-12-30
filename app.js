/* Amident (prej Nueve) – aplikacija za vnos dela (Rok Prijatelj s.p.) */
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
  function localCalc(text, kupec) {
    var c = cacheGet('cenik'), map = (c && c.map) || {};
    var P = window.NueveParser;
    var items = P ? (P.items ? P.items(text, kupec === 'Maja' || P.isMaja(text) ? 'Maja' : 'Matej') : P.parse(text)) : [];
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
          if (it.type === 'scan') {
            return api({ action: 'scan', id: it.id, takenAt: it.takenAt, photo: it.photo })
              .then(function (r) {
                return qDel(it.id).then(function () { tasks = r.tasks; cacheSet('tasks', { tasks: tasks }); if (curTab === 'opravila') renderTasks(); });
              })
              .catch(function (e) { if (e.server) toast('Napaka: ' + e.message); throw e; });
          }
          return api({ action: 'add', id: it.id, takenAt: it.takenAt, text: it.text, photo: it.photo, kupec: it.kupec || 'Matej' })
            .then(function (res) {
              return qDel(it.id).then(function () {
                if (it.id === showFor || it.id === sheetId) { if ($('sheet').open && sheetId === it.id) openSheet(res, it.text, it.id, false, 'saved', res.kupec); }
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
    suggest();
  });

  // ---------- Predlogi med tipkanjem ----------
  var EXTRA_PHRASES = ['printanje modela', 'reparatura', 'pmma', 'maryland', 'podložitev', 'pošta', 'kkp komplet', 'kovinska keramika obdelava', 'fasetirana prevleka bela', 'začasna proteza', 'funkcijska žlica', 'kkp most', 'kkp namenske'];
  var WORDQ = { enkrat: 1, dvakrat: 2, trikrat: 3, stirikrat: 4, stiri: 4, petkrat: 5, sestkrat: 6, sedemkrat: 7, osemkrat: 8, devetkrat: 9, desetkrat: 10 };
  function fold(x) { return String(x).toLowerCase().replace(/č/g, 'c').replace(/š/g, 's').replace(/ž/g, 'z').replace(/z/g, 's').replace(/\s+/g, ' ').trim(); }
  function allPhrases() {
    var used = {};
    try { used = JSON.parse(localStorage.getItem(LS_PHR)) || {}; } catch (e) {}
    var all = DEFAULT_PHRASES.concat(EXTRA_PHRASES);
    Object.keys(used).forEach(function (p) { if (all.indexOf(p) < 0) all.push(p); });
    return all.map(function (p) { return { p: p, n: used[p] || 0 }; });
  }
  function suggest() {
    var box = $('sugg'), val = $('opis').value;
    var cut = Math.max(val.lastIndexOf(','), val.lastIndexOf(';'));
    var head = cut >= 0 ? val.slice(0, cut + 1) + ' ' : '';
    var seg = val.slice(cut + 1).replace(/^\s+/, '');
    var m = seg.match(/^(\d+)\s*(x|×|-?\s?krat)?\s*/i), q = '', rest = seg;
    if (m) { q = m[1]; rest = seg.slice(m[0].length); }
    else { var w = fold(seg.split(' ')[0]); if (WORDQ[w] && seg.indexOf(' ') > 0) { q = String(WORDQ[w]); rest = seg.slice(seg.indexOf(' ') + 1); } }
    var f = fold(rest);
    if (f.length < 2 || sel) { box.hidden = true; box.innerHTML = ''; return; }
    var toks = f.split(' ');
    var hits = allPhrases().filter(function (o) {
      var pf = fold(o.p), pw = pf.split(' ');
      if (pf === f) return false;
      return toks.every(function (t, i) {
        if (t === '+') return true;
        var last = i === toks.length - 1;
        return pw.some(function (x) { return last ? x.indexOf(t) === 0 : (x.indexOf(t) === 0 || t.indexOf(x) === 0 || x.slice(0, 4) === t.slice(0, 4)); });
      });
    }).sort(function (a, b) { return b.n - a.n; }).slice(0, 4);
    if (!hits.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.innerHTML = '';
    hits.forEach(function (o) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip sugg-chip'; b.textContent = (q ? q + 'x ' : '') + o.p;
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () {
        $('opis').value = head + (q || '1') + 'x ' + o.p;
        box.hidden = true; box.innerHTML = '';
        $('opis').focus();
      });
      box.appendChild(b);
    });
    box.hidden = false;
  }

  // ---------- Matej / Maja ----------
  var kupec = 'Matej';
  function setWho(box, k) {
    Array.prototype.forEach.call(box.querySelectorAll('.who-btn'), function (b) {
      var on = b.dataset.k === k; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  function setKupec(k) {
    kupec = k; setWho($('who'), k);
    document.body.classList.toggle('maja-mode', k === 'Maja');
    $('send').textContent = k === 'Maja' ? 'Shrani za Majo (ne gre v Messenger)' : 'Pošlji';
    $('opis').placeholder = k === 'Maja' ? 'npr. 6x kkp most' : 'npr. 3x cirkon obdelava + glazura';
  }
  $('who').addEventListener('click', function (e) { var b = e.target.closest('.who-btn'); if (b) setKupec(b.dataset.k); });
  var editKupec = 'Matej';
  $('edit-who').addEventListener('click', function (e) { var b = e.target.closest('.who-btn'); if (b) { editKupec = b.dataset.k; setWho($('edit-who'), editKupec); } });

  // ---------- Pošlji ----------
  $('send').addEventListener('click', function () {
    var text = $('opis').value.trim();
    if (!text) { toast('Napiši, kaj je bilo narejeno'); $('opis').focus(); return; }
    var k = kupec === 'Maja' || (window.NueveParser && window.NueveParser.isMaja && window.NueveParser.isMaja(text)) ? 'Maja' : 'Matej';
    var item = { id: uuid(), takenAt: new Date().toISOString(), text: text, photo: photoB64, created: Date.now(), kupec: k };
    learn(text);
    qPut(item).then(function () {
      $('opis').value = ''; sel = null; qty = 1; $('stepper').hidden = true; clearPhoto(); renderChips(); setKupec('Matej'); $('sugg').hidden = true;
      updatePill();
      openSheet(localCalc(text, k), text, item.id, false, navigator.onLine ? 'saving' : 'offline', k);
      if (navigator.onLine) flush(item.id);
    }).catch(function () { toast('Shranjevanje ni uspelo'); });
  });

  // ---------- Potrdilo / popravek ----------
  var sheetId = null;
  function openSheet(res, text, id, editMode, state, k) {
    sheetId = id;
    editKupec = k === 'Maja' ? 'Maja' : 'Matej'; setWho($('edit-who'), editKupec);
    var titles = { saving: 'Shranjujem …', saved: 'Vpisano ✓', offline: 'Shranjeno v telefon' };
    $('sheet-title').textContent = editMode ? 'Vnos' : (titles[state] || 'Vpisano ✓');
    $('sheet-edit').disabled = state === 'saving' || state === 'offline';
    $('sheet-lines').innerHTML = (res.rows || []).map(function (r) {
      var bad = /NEUVRŠČENO/.test(r.postavka);
      return '<div class="line' + (bad ? ' bad' : '') + '"><span>' + esc(bad ? 'Ne prepoznam – preveri Claude' : r.postavka) +
        ' × ' + esc(r.kolicina) + '</span><b>' + (bad ? '–' : eur(r.znesek)) + '</b></div>';
    }).join('') || '<div class="line"><span>' + esc(text) + '</span></div>';
    $('sheet-total').textContent = eur(res.total) + (editKupec === 'Maja' ? ' · Maja – ne gre v Messenger' : '') + (state === 'offline' ? ' · pošljem, ko bo internet' : '');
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
    api({ action: 'edit', id: sheetId, text: text, kupec: editKupec }).then(function (res) {
      openSheet(res, text, sheetId, false, 'saved', res.kupec);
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
          '<div class="badges">' + badge('Slika', e.slika) + (e.slika === 'ok' && e.kupec !== 'Maja' ? badge('Messenger', e.messenger) : '') + badge('Nueve', e.nueve) +
          (e.kupec === 'Maja' ? '<span class="b maja">Maja</span>' : '') + (e.preveri ? '<span class="b warn">preveri</span>' : '') + '</div></div>';
        b.addEventListener('click', function () {
          if (!e.id) { toast('Starejši vnos – popravek naredi Claude v klepetu'); return; }
          openSheet({ rows: [], total: e.znesek }, e.text, e.id, true, null, e.kupec);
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

  // ---------- Opravila ----------
  var tasks = (cacheGet('tasks') || {}).tasks || [], taskFilter = 'odprto', editTask = null;
  function addDays(n) { return ymd(new Date(Date.now() + n * 86400000)); }
  function dueLabel(t) {
    var today = ymd(new Date());
    var d = t.rok || today;
    var cls = d < today ? 'late' : d === today ? 'today' : '';
    var txt;
    if (d === today) txt = t.ura || 'danes';
    else if (d === addDays(1)) txt = 'jutri' + (t.ura ? ' ' + t.ura : '');
    else if (d < today) txt = 'zamuda';
    else { var p = d.split('-'); txt = +p[2] + '. ' + +p[1] + '.' + (t.ura ? ' ' + t.ura : ''); }
    return '<span class="due ' + cls + '">' + esc(txt) + '</span>';
  }
  function dayHead(d, today) {
    var dt = new Date(d + 'T12:00:00');
    var nice = DAYS[dt.getDay()] + ', ' + dt.getDate() + '. ' + (dt.getMonth() + 1) + '.';
    if (d === today) return 'Danes · ' + nice;
    if (d === addDays(1)) return 'Jutri · ' + nice;
    return nice.charAt(0).toUpperCase() + nice.slice(1);
  }
  function taskEl(t) {
    var done = t.status === 'opravljeno';
    var el = document.createElement('div');
    el.className = 'task' + (done ? ' done' : '') + (t.auto ? ' auto' : '') + (t.bere ? ' bere' : '');
    var mark = t.auto ? '<span class="auto-ico" aria-hidden="true">!</span>' : t.bere ?
      '<span class="auto-ico cam" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></span>' :
      '<button type="button" class="check' + (done ? ' on' : '') + '" aria-label="' + (done ? 'Označi kot neopravljeno' : 'Označi kot opravljeno') + '">' +
      (done ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>' : '') + '</button>';
    el.innerHTML = mark +
      '<button type="button" class="t-body"><span class="t-title">' + esc(t.naslov) + '</span>' + (t.podrobnosti ? '<span class="muted small">' + esc(t.podrobnosti) + '</span>' : '') +
      (t.bere ? '<span class="muted small">Claude prebere nalog in izpolni opravilo (v eni uri).</span>' : '') + '</button>' +
      (done || t.auto || t.bere ? '' : dueLabel(t));
    if (el.querySelector('.check')) el.querySelector('.check').addEventListener('click', function () { toggleTask(t); });
    el.querySelector('.t-body').addEventListener('click', function () {
      if (t.auto === 'preveri' && t.entryId) { openSheet({ rows: [], total: 0 }, t.text, t.entryId, true, null, t.kupec); return; }
      if (t.auto) { toast(t.podrobnosti); return; }
      if (t.bere) { toast('Claude še bere nalog – opravilo se izpolni samo.'); return; }
      openTask(t);
    });
    return el;
  }
  function renderTasks() {
    var today = ymd(new Date());
    var box = $('tasks');
    box.innerHTML = '';
    var add = function (label, list, cls) {
      if (!list.length) return;
      var lab = document.createElement('div'); lab.className = 'day-label' + (cls ? ' ' + cls : ''); lab.textContent = label; box.appendChild(lab);
      list.forEach(function (t) { box.appendChild(taskEl(t)); });
    };
    var byTime = function (a, b) { return ((a.rok || '') + (a.ura || '99')).localeCompare((b.rok || '') + (b.ura || '99')); };
    if (taskFilter === 'opravljeno') {
      var done = tasks.filter(function (t) { return t.status === 'opravljeno'; }).sort(byTime).reverse();
      if (!done.length) { box.innerHTML = '<div class="empty">Ni opravljenih opravil v zadnjem tednu.</div>'; return; }
      add('Opravljeno v zadnjem tednu', done);
      return;
    }
    var open = tasks.filter(function (t) { return t.status !== 'opravljeno'; });
    add('Za pregled', open.filter(function (t) { return t.auto; }), 'warn');
    var work = open.filter(function (t) { return !t.auto; });
    var days = {};
    work.forEach(function (t) { var d = (t.rok || today) < today ? today : (t.rok || today); (days[d] = days[d] || []).push(t); });
    if (!days[today]) days[today] = [];
    if (!days[addDays(1)]) days[addDays(1)] = [];
    Object.keys(days).sort().forEach(function (d) {
      var list = days[d].sort(byTime);
      var lab = document.createElement('div'); lab.className = 'day-label' + (d === today ? ' today' : ''); lab.textContent = dayHead(d, today); box.appendChild(lab);
      if (!list.length) { var e = document.createElement('div'); e.className = 'day-empty'; e.textContent = 'Nič za ta dan.'; box.appendChild(e); }
      list.forEach(function (t) { box.appendChild(taskEl(t)); });
    });
  }
  $('scan-input').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    resize(f).then(function (r) {
      var item = { type: 'scan', id: 's' + Date.now(), takenAt: new Date().toISOString(), photo: r.b64, created: Date.now() };
      return qPut(item).then(function () {
        tasks.push({ id: item.id, naslov: 'Nov nalog – Claude ga bo prebral', podrobnosti: '', rok: ymd(new Date()), ura: '', vrsta: 'delo', status: 'odprto', bere: true });
        renderTasks(); updatePill();
        toast(navigator.onLine ? 'Nalog poslan – Claude naredi opravilo' : 'Shranjeno – pošljem, ko bo internet');
        if (navigator.onLine) flush();
      });
    }).catch(function () { toast('Slike ni bilo mogoče prebrati'); });
  });
  function taskApi(body) {
    body.action = 'tasks';
    return api(body).then(function (r) { tasks = r.tasks; cacheSet('tasks', { tasks: tasks }); renderTasks(); return r; });
  }
  function loadTasks() {
    $('op-date').textContent = niceDate(new Date());
    renderTasks();
    taskApi({ op: 'list' }).catch(function (e) { if (!tasks.length) $('tasks').innerHTML = '<div class="empty">' + esc(e.server ? e.message : 'Ni povezave.') + '</div>'; });
  }
  function toggleTask(t) {
    t.status = t.status === 'opravljeno' ? 'odprto' : 'opravljeno'; renderTasks();
    taskApi({ op: 'toggle', id: t.id }).catch(function () { toast('Ni povezave – poskusi znova'); t.status = t.status === 'opravljeno' ? 'odprto' : 'opravljeno'; renderTasks(); });
  }

  function money(n) { return (Number(n) || 0).toLocaleString('sl-SI', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function renderInvoice(r) {
    var box = $('t-racun');
    if (!r || !r.racuni || !r.racuni.length) { box.innerHTML = ''; return; }
    var cp = function (txt) { return '<button type="button" class="cp" data-cp="' + esc(txt) + '">Kopiraj</button>'; };
    var kv = function (k, v, copy) { return '<div class="kv"><span>' + k + '</span><b>' + esc(v) + '</b>' + (copy ? cp(v) : '') + '</div>'; };
    box.innerHTML = '<div class="section-label">OSNUTKA RAČUNOV ZA ČEBELICO</div>' + r.racuni.map(function (x) {
      return '<div class="inv"><h3>' + esc(x.kupec) + ' · ' + money(x.zaPlacilo) + ' €</h3>' +
        kv('Kupec', x.naziv, true) + kv('Naslov', x.naslov, true) + kv('', x.davcna, false) +
        kv('Datum izdaje', x.izdaja, false) + kv('Opravljena storitev', x.storitev, true) + kv('Rok plačila', x.rokPlacila, false) +
        x.vrstice.map(function (l) {
          return '<div class="ln"><span>' + esc(l.opis) + ' ' + cp(l.opis) + '</span><b>' + money(l.znesek) + ' €</b>' +
            '<small>' + money(l.cena) + ' € × ' + l.kolicina + ' ' + esc(l.enota) + '</small></div>';
        }).join('') +
        '<div class="sum"><span>Za plačilo</span><span>' + money(x.zaPlacilo) + ' €</span></div>' +
        (x.opomba ? '<div class="inv-note">' + esc(x.opomba) + '</div>' : '') + '</div>';
    }).join('') + '<div class="inv-note">Številko računa in sklic določi Čebelica. DDV ni obračunan (94. člen ZDDV).</div>';
    box.querySelectorAll('[data-cp]').forEach(function (b) {
      b.addEventListener('click', function () {
        (navigator.clipboard ? navigator.clipboard.writeText(b.dataset.cp) : Promise.reject()).then(function () { toast('Kopirano'); }, function () { toast('Kopiranje ni uspelo'); });
      });
    });
  }
  function openTask(t) {
    editTask = t || null;
    $('task-title').textContent = t ? 'Opravilo' : 'Novo opravilo';
    $('t-naslov').value = t ? t.naslov : '';
    $('t-podr').value = t ? (t.podrobnosti || '') : '';
    $('t-rok').value = t ? t.rok : ymd(new Date());
    $('t-ura').value = t ? (t.ura || '') : '';
    $('t-del').hidden = !t;
    renderInvoice(t && t.racun);
    $('taskdlg').showModal();
    if (!t) setTimeout(function () { $('t-naslov').focus(); }, 50);
  }
  $('op-filters').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    taskFilter = b.dataset.f;
    document.querySelectorAll('#op-filters button').forEach(function (x) { x.classList.toggle('sel', x === b); });
    renderTasks();
  });
  $('task-add').addEventListener('click', function () { openTask(null); });
  $('t-cancel').addEventListener('click', function () { $('taskdlg').close(); });
  $('t-save').addEventListener('click', function () {
    var task = { naslov: $('t-naslov').value.trim(), podrobnosti: $('t-podr').value.trim(), rok: $('t-rok').value || ymd(new Date()), ura: $('t-ura').value };
    if (!task.naslov) { $('t-naslov').focus(); return; }
    $('t-save').disabled = true;
    taskApi(editTask ? { op: 'update', id: editTask.id, task: task } : { op: 'add', task: task })
      .then(function () { $('taskdlg').close(); toast('Shranjeno'); })
      .catch(function (e) { toast(e.server ? e.message : 'Ni povezave – poskusi znova'); })
      .then(function () { $('t-save').disabled = false; });
  });
  $('t-del').addEventListener('click', function () {
    if (!editTask || !confirm('Izbrišem to opravilo?')) return;
    taskApi({ op: 'delete', id: editTask.id }).then(function () { $('taskdlg').close(); toast('Izbrisano'); })
      .catch(function (e) { toast(e.server ? e.message : 'Ni povezave – poskusi znova'); });
  });

  // ---------- Statistika ----------
  var MS = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'avg', 'sep', 'okt', 'nov', 'dec'];
  function pct(a, b) { if (!b) return ''; var p = Math.round((a - b) / b * 100); return (p > 0 ? '+' : '') + p + ' %'; }
  function eur0(n) { return Math.round(Number(n) || 0).toLocaleString('sl-SI') + ' €'; }
  function renderStats(r) {
    var c = r.current;
    var hist = r.months.slice(-11);
    var all = hist.concat([{ mesec: c.mesec, skupaj: c.skupaj, cur: true }]);
    var max = Math.max.apply(null, all.map(function (x) { return x.skupaj || 0; }).concat([r.forecast.skupaj || 0, 1]));
    $('st-bars').innerHTML = all.map(function (x) {
      var h = Math.round((x.skupaj || 0) / max * 116);
      return '<div class="' + (x.cur ? 'cur partial' : '') + '" style="height:' + h + 'px" title="' + esc(x.mesec) + ': ' + eur0(x.skupaj) + '"></div>';
    }).join('');
    $('st-labels').innerHTML = all.map(function (x) { var m = +x.mesec.split('-')[1]; return '<span class="' + (x.cur ? 'cur' : '') + '">' + MS[m - 1] + '</span>'; }).join('');
    var m = +c.mesec.split('-')[1];
    $('st-sub').textContent = MONTHS[m - 1].charAt(0).toUpperCase() + MONTHS[m - 1].slice(1) + ' ' + c.mesec.split('-')[0] + ' · zadnjih 12 mesecev';
    $('st-now').textContent = eur(c.skupaj);
    $('st-now-sub').textContent = 'Matej ' + eur0(c.matej) + ' · Maja ' + eur0(c.maja);
    var f = r.forecast;
    $('st-fc').textContent = f.skupaj ? '≈ ' + eur0(f.skupaj) : '–';
    $('st-fc-sub').textContent = 'delovnih dni ' + f.minilo + '/' + f.delovnihDni + (f.minilo < 5 ? ' · še groba ocena' : '');
    $('st-ly-label').textContent = 'Lani ' + MONTHS[m - 1];
    if (r.lastYear) { $('st-ly').textContent = eur0(r.lastYear.skupaj); $('st-ly-sub').textContent = f.skupaj ? 'napoved ' + pct(f.skupaj, r.lastYear.skupaj) : ''; }
    else { $('st-ly').textContent = '–'; $('st-ly-sub').textContent = 'ni podatka'; }
    var full = r.months.slice(-12);
    var avg = function (k) { var v = full.map(function (x) { return x[k]; }).filter(function (x) { return x !== null && x !== undefined && !isNaN(x); }); return v.length ? v.reduce(function (s, x) { return s + x; }, 0) / v.length : null; };
    var aTot = avg('skupaj');
    $('st-avg').textContent = aTot ? eur0(aTot) : '–';
    $('st-avg-sub').textContent = f.skupaj && aTot ? 'napoved ' + pct(f.skupaj, aTot) : '';
    var yr = c.mesec.split('-')[0], prevYr = String(+yr - 1), curM = c.mesec.split('-')[1];
    var sumY = function (y, upto) { return r.months.filter(function (x) { return x.mesec.slice(0, 4) === y && x.mesec !== c.mesec && (!upto || x.mesec.slice(5, 7) <= upto); }).reduce(function (s, x) { return s + (x.skupaj || 0); }, 0); };
    var thisYear = sumY(yr) + (c.skupaj || 0);
    var lastSame = sumY(prevYr, curM), lastAll = sumY(prevYr);
    $('st-year-label').textContent = 'Letos skupaj (' + yr + ')';
    $('st-year').textContent = eur0(thisYear);
    $('st-year-sub').textContent = !lastAll ? '' : lastSame === lastAll ? 'cel ' + prevYr + ': ' + eur0(lastAll) + ' (' + pct(thisYear, lastAll) + ')' :
      'lani v istem obdobju: ' + eur0(lastSame) + (lastSame ? ' (' + pct(thisYear, lastSame) + ')' : '') + ' · cel ' + prevYr + ': ' + eur0(lastAll);
    var ly = r.lastYear || {};
    var rows = [['Cirkon obdelava + glazura', 'cz'], ['Cirkon rezkanje', 'rez'], ['Separiranje', 'sep'], ['Obdelava ogrodja', 'kkp'], ['KKP dokončane', 'kkpDone'], ['Maja (kosov)', 'majaKos']];
    $('st-table').innerHTML = '<tr><th>Delo</th><th>zdaj</th><th>povpr.</th><th>lani</th></tr>' + rows.map(function (row) {
      var a = avg(row[1]);
      return '<tr><td>' + row[0] + '</td><td><b>' + (c[row[1]] || 0) + '</b></td><td>' + (a === null ? '–' : Math.round(a)) + '</td><td>' + (ly[row[1]] == null ? '–' : ly[row[1]]) + '</td></tr>';
    }).join('');
  }
  function loadStats() {
    var c = cacheGet('stats'); if (c) renderStats(c);
    api({ action: 'stats' }).then(function (r) { cacheSet('stats', r); renderStats(r); })
      .catch(function (e) { if (!c) toast(e.server ? e.message : 'Ni povezave.'); });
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
    if (curTab === 'opravila') loadTasks();
    if (curTab === 'statistika') loadStats();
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
