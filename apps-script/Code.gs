/**
 * Nueve – strežniški del aplikacije (Google Apps Script).
 * Namesti se v tabelo »Nueve – nov sistem (prototip)« (Razširitve → Apps Script).
 *
 * Nastavitve (Project Settings → Script properties):
 *   PIN          – skrivna koda, ki jo vpišeš v aplikacijo
 *   FOLDER_ID    – ID mape »Nueve« v Google Drivu
 *   FIXED_MATEJ  – fiksni mesečni znesek za Mateja (privzeto 200)
 *
 * Enkrat zaženi funkcijo setup() – nastavi samodejno preimenovanje slik.
 */

var SHEET_VNOSI = 'Vnosi';
var COL = { // 1-based stolpci v zavihku Vnosi
  DATUM: 1, KUPEC: 2, POSTAVKA: 3, KOLICINA: 4, CENA: 5, ZNESEK: 6,
  NALOG: 10, ZOBJE: 11, ZAPIS: 12, MESSENGER: 13, OPOMBA: 14,
  APP_ID: 15, SLIKA: 16, NUEVE: 17, PACIENT: 18, IME_OK: 19
};
var NCOL = 19;
var TZ = 'Europe/Ljubljana';

// ---------- Slovar: Rokovi izrazi → postavke iz Cenika ----------
var RULES = [
  { test: function (t) { return /obdel/.test(t) && /glaz/.test(t) && !/ogrod/.test(t); },
    items: ['Cirkonska prevleka – obdelovanje', 'Cirkonska prevleka – glazura'] },
  { test: function (t) { return /(rezk|resk|cam)/.test(t) || (/cirkon/.test(t) && /sint/.test(t)); },
    items: ['Cirkonska prevleka – rezkanje', 'Cirkonska prevleka – sintranje'] },
  { test: function (t) { return /separ/.test(t); }, items: ['Cirkonska prevleka – separiranje'] },
  { test: function (t) { return /premaz/.test(t); }, items: ['Cirkonska prevleka – premaz'] },
  { test: function (t) { return /print/.test(t); }, items: ['Printanje modela'] },
  { test: function (t) { return /(kovinsk|kkp|kerami)/.test(t) && /komplet/.test(t); },
    items: ['Keramična prevleka – komplet'] },
  { test: function (t) { return /ogrod/.test(t) || (/(kovinsk|kkp)/.test(t) && /obdel/.test(t)); },
    items: ['Keramična prevleka – obdelovanje'] },
  { test: function (t) { return /pek/.test(t); }, items: ['Keramična prevleka – peka'] },
  { test: function (t) { return /(sulter|shulter)/.test(t); }, items: ['Keramična prevleka – šulter'] },
  { test: function (t) { return /fasetir/.test(t) && /bel/.test(t); },
    items: ['Fasetirana prevleka – bela okl. – komplet'] },
  { test: function (t) { return /fasetir/.test(t); }, items: ['Fasetirana prevleka – komplet'] },
  { test: function (t) { return /gumic/.test(t); }, items: ['Menjava gumic'] },
  { test: function (t) { return /(navos|na vosek)/.test(t); }, items: ['Navosek'] },
  { test: function (t) { return /reparat/.test(t); }, items: ['Reparatura'] },
  { test: function (t) { return /pmma/.test(t); }, items: ['PMMA'] },
  { test: function (t) { return /mar+yland/.test(t); }, items: ['Maryland'] },
  { test: function (t) { return /podloz/.test(t); }, items: ['Podložitev'] },
  { test: function (t) { return /posta/.test(t); }, items: ['Pošta (strošek)'] }
];

var WORD_NUM = {
  enkrat: 1, dvakrat: 2, trikrat: 3, stirikrat: 4, petkrat: 5, sestkrat: 6, sedemkrat: 7,
  osemkrat: 8, devetkrat: 9, desetkrat: 10, enajstkrat: 11, dvanajstkrat: 12, trinajstkrat: 13,
  stirinajstkrat: 14, petnajstkrat: 15, sestnajstkrat: 16, sedemnajstkrat: 17,
  osemnajstkrat: 18, devetnajstkrat: 19, dvajsetkrat: 20
};

function norm_(s) {
  return String(s || '').toLowerCase()
    .replace(/č/g, 'c').replace(/š/g, 's').replace(/ž/g, 'z').replace(/ć/g, 'c').replace(/đ/g, 'd')
    .replace(/\bplus\b/g, '+').replace(/\s+/g, ' ').trim();
}

/** Razbije Rokov zapis na postavke: [{postavka, kolicina, del}] */
function parse_(text) {
  var out = [];
  var parts = String(text || '').split(/[,;\n]+/);
  parts.forEach(function (raw) {
    var seg = raw.trim();
    if (!seg) return;
    var t = norm_(seg);
    var qty = 1, explicit = false;
    var m = t.match(/^(\d+)\s*(x|×|-?\s?krat)?\b/);
    if (m) { qty = parseInt(m[1], 10); explicit = true; }
    else {
      var w = t.split(' ')[0];
      if (WORD_NUM[w]) { qty = WORD_NUM[w]; explicit = true; }
    }
    if (/posta/.test(t)) { // pošta: količina = znesek v €
      var e = t.match(/(\d+(?:[.,]\d+)?)\s*(€|eur)/);
      if (e) qty = parseFloat(e[1].replace(',', '.'));
    }
    var rule = null;
    for (var i = 0; i < RULES.length; i++) { if (RULES[i].test(t)) { rule = RULES[i]; break; } }
    if (rule) rule.items.forEach(function (p) { out.push({ postavka: p, kolicina: qty, del: seg }); });
    else if (!explicit && out.length) return; // dopolnilo prejšnjega dela (npr. »…, kovinska keramika«)
    else out.push({ postavka: 'NEUVRŠČENO (preveri)', kolicina: qty, del: seg });
  });
  return out;
}

// ---------- HTTP ----------
function doGet() {
  return json_({ ok: true, app: 'nueve', time: new Date().toISOString() });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Napačna zahteva' }); }
  var props = PropertiesService.getScriptProperties();
  if (!req.pin || String(req.pin) !== String(props.getProperty('PIN'))) return json_({ ok: false, error: 'Napačen PIN' });
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (req.action === 'add') return json_(add_(req));
    if (req.action === 'edit') return json_(edit_(req));
    if (req.action === 'delete') return json_(del_(req));
    if (req.action === 'day') return json_(day_(req));
    if (req.action === 'ping') return json_({ ok: true });
    if (req.action === 'cenik') return json_(cenik_());
    return json_({ ok: false, error: 'Neznano dejanje' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_() { return SpreadsheetApp.getActive().getSheetByName(SHEET_VNOSI); }

function ensureHeaders_() {
  var sh = sheet_();
  var h = sh.getRange(1, COL.APP_ID, 1, 5).getValues()[0];
  if (h[0] !== 'App ID') sh.getRange(1, COL.APP_ID, 1, 5).setValues([['App ID', 'Slika (Drive)', 'Nueve', 'Pacient', 'Ime slike ✓']]);
}

function lastRow_(sh) {
  var vals = sh.getRange(1, 1, sh.getMaxRows(), 1).getValues();
  for (var i = vals.length - 1; i >= 0; i--) if (vals[i][0] !== '' && vals[i][0] !== null) return i + 1;
  return 1;
}

function findRows_(id) {
  var sh = sheet_();
  var n = lastRow_(sh);
  if (n < 2) return [];
  var ids = sh.getRange(2, COL.APP_ID, n - 1, 1).getValues();
  var rows = [];
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) rows.push(i + 2);
  return rows;
}

function folderFor_(date) {
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  var name = Utilities.formatDate(date, TZ, 'yyyy-MM');
  var it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

function fileName_(date, text, pacient) {
  var clean = String(text || '').replace(/[\\/:*?"<>|\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  var n = Utilities.formatDate(date, TZ, 'yyyy-MM-dd') + ' ' + clean;
  if (pacient) n += ' – ' + pacient;
  return n + '.jpg';
}

function writeRows_(meta, items) {
  var sh = sheet_();
  var start = lastRow_(sh) + 1;
  items.forEach(function (it, i) {
    var r = start + i;
    sh.getRange(r, COL.DATUM, 1, 4).setValues([[meta.date, meta.kupec || 'Matej', it.postavka, it.kolicina]]);
    sh.getRange(r, COL.ZAPIS, 1, 1).setValue(meta.text);
    sh.getRange(r, COL.MESSENGER, 1, 1).setValue(meta.messenger);
    sh.getRange(r, COL.OPOMBA, 1, 1).setValue(meta.opomba || 'Vnos iz aplikacije');
    sh.getRange(r, COL.APP_ID, 1, 4).setValues([[meta.id, meta.slika || '', meta.nueve || 'čaka', meta.pacient || '']]);
  });
  SpreadsheetApp.flush();
  var out = [];
  var total = 0;
  items.forEach(function (it, i) {
    var v = sh.getRange(start + i, COL.CENA, 1, 2).getValues()[0];
    var znesek = typeof v[1] === 'number' ? v[1] : 0;
    total += znesek;
    out.push({ postavka: it.postavka, kolicina: it.kolicina, cena: typeof v[0] === 'number' ? v[0] : null, znesek: znesek });
  });
  return { rows: out, total: total };
}

function add_(req) {
  ensureHeaders_();
  if (findRows_(req.id).length) return Object.assign({ ok: true, duplicate: true }, summary_(req.id));
  var date = req.takenAt ? new Date(req.takenAt) : new Date();
  var day = new Date(Utilities.formatDate(date, TZ, 'yyyy-MM-dd') + 'T12:00:00');
  var slika = '';
  if (req.photo) {
    var blob = Utilities.newBlob(Utilities.base64Decode(req.photo), 'image/jpeg', fileName_(date, req.text));
    var file = folderFor_(date).createFile(blob);
    slika = file.getUrl();
  }
  var items = parse_(req.text);
  if (!items.length) items = [{ postavka: 'NEUVRŠČENO (preveri)', kolicina: 1, del: req.text || '' }];
  var res = writeRows_({ id: req.id, date: day, text: req.text, slika: slika, messenger: slika ? 'čaka' : 'ni slike' }, items);
  return { ok: true, id: req.id, rows: res.rows, total: res.total, slika: !!slika };
}

function summary_(id) {
  var sh = sheet_();
  var rows = findRows_(id);
  var out = [], total = 0;
  rows.forEach(function (r) {
    var v = sh.getRange(r, 1, 1, NCOL).getValues()[0];
    total += typeof v[COL.ZNESEK - 1] === 'number' ? v[COL.ZNESEK - 1] : 0;
    out.push({ postavka: v[COL.POSTAVKA - 1], kolicina: v[COL.KOLICINA - 1], cena: v[COL.CENA - 1], znesek: v[COL.ZNESEK - 1] });
  });
  return { rows: out, total: total };
}

function edit_(req) {
  var sh = sheet_();
  var rows = findRows_(req.id);
  if (!rows.length) return { ok: false, error: 'Vnos ni najden' };
  var first = sh.getRange(rows[0], 1, 1, NCOL).getValues()[0];
  var meta = {
    id: req.id, date: first[COL.DATUM - 1], kupec: first[COL.KUPEC - 1], text: req.text,
    slika: first[COL.SLIKA - 1], messenger: first[COL.MESSENGER - 1], pacient: first[COL.PACIENT - 1],
    nueve: first[COL.NUEVE - 1] === '✓' ? 'popravljeno – preveri' : (first[COL.NUEVE - 1] || 'čaka'),
    opomba: 'Popravljeno v aplikaciji ' + Utilities.formatDate(new Date(), TZ, 'd. M. yyyy HH:mm') + '; prej: ' + first[COL.ZAPIS - 1]
  };
  for (var i = rows.length - 1; i >= 0; i--) sh.deleteRow(rows[i]);
  var items = parse_(req.text);
  if (!items.length) items = [{ postavka: 'NEUVRŠČENO (preveri)', kolicina: 1, del: req.text || '' }];
  var res = writeRows_(meta, items);
  if (meta.slika) renameFile_(meta.slika, fileName_(meta.date, req.text, meta.pacient));
  return { ok: true, id: req.id, rows: res.rows, total: res.total };
}

function del_(req) {
  var sh = sheet_();
  var rows = findRows_(req.id);
  if (!rows.length) return { ok: false, error: 'Vnos ni najden' };
  for (var i = rows.length - 1; i >= 0; i--) sh.deleteRow(rows[i]);
  // Slika ostane v Drivu (podatki se ne smejo izgubiti).
  return { ok: true };
}

function renameFile_(url, name) {
  var m = String(url).match(/[-\w]{25,}/);
  if (!m) return;
  try { DriveApp.getFileById(m[0]).setName(name); } catch (e) {}
}

// ---------- Cenik (za takojšnje potrdilo v aplikaciji) ----------
function cenik_() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Cenik');
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
  var today = new Date(), best = {};
  v.forEach(function (r) {
    var p = r[0], cena = r[3], od = r[4];
    if (!p || typeof cena !== 'number') return;
    if (od instanceof Date && od > today) return;
    var t = od instanceof Date ? od.getTime() : 0;
    if (!best[p] || t >= best[p].t) best[p] = { t: t, cena: cena };
  });
  var out = {};
  Object.keys(best).forEach(function (k) { out[k] = best[k].cena; });
  return { ok: true, cenik: out };
}

// ---------- Pregled dneva ----------
function ymd_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); }

function day_(req) {
  var sh = sheet_();
  var n = lastRow_(sh);
  var data = n > 1 ? sh.getRange(2, 1, n - 1, NCOL).getValues() : [];
  var target = req.date || ymd_(new Date());
  var t = new Date(target + 'T12:00:00');
  var dow = (t.getDay() + 6) % 7; // pon = 0
  var weekStart = ymd_(new Date(t.getTime() - dow * 86400000));
  var weekEnd = ymd_(new Date(t.getTime() + (6 - dow) * 86400000));
  var month = target.slice(0, 7);
  var fixed = Number(PropertiesService.getScriptProperties().getProperty('FIXED_MATEJ') || 200);
  var sums = { day: 0, week: 0, matej: 0, maja: 0 };
  var groups = {}, order = [];
  data.forEach(function (v) {
    var d = v[COL.DATUM - 1];
    if (!(d instanceof Date)) return;
    var ds = ymd_(d);
    var z = typeof v[COL.ZNESEK - 1] === 'number' ? v[COL.ZNESEK - 1] : 0;
    var kupec = v[COL.KUPEC - 1];
    if (ds.slice(0, 7) === month) { if (kupec === 'Maja') sums.maja += z; else sums.matej += z; }
    if (ds >= weekStart && ds <= weekEnd) sums.week += z;
    if (ds !== target) return;
    sums.day += z;
    var key = v[COL.APP_ID - 1] || (ds + '|' + v[COL.ZAPIS - 1] + '|' + v[COL.NALOG - 1]);
    if (!groups[key]) {
      var m = String(v[COL.MESSENGER - 1] || '');
      var op = String(v[COL.OPOMBA - 1] || '');
      var nv = String(v[COL.NUEVE - 1] || '');
      var nueve = nv === '✓' || /Nueve ✓/.test(op) || (!nv && !/Nueve/.test(op) && ds < '2026-12-01') ? 'ok' : 'no';
      var hasPhoto = !!v[COL.SLIKA - 1] || m === 'poslano' || m === 'čaka';
      groups[key] = {
        id: v[COL.APP_ID - 1] || null, text: v[COL.ZAPIS - 1], kupec: kupec,
        nalog: v[COL.NALOG - 1] || v[COL.PACIENT - 1] || '', znesek: 0,
        slika: hasPhoto ? 'ok' : 'na',
        messenger: hasPhoto ? (m === 'poslano' || m === 'ročno' ? 'ok' : 'no') : 'na',
        nueve: nueve,
        preveri: false
      };
      order.push(key);
    }
    var g = groups[key];
    g.znesek += z;
    if (/NEUVRŠČENO/.test(v[COL.POSTAVKA - 1]) || /preveri/.test(String(v[COL.NUEVE - 1]))) g.preveri = true;
  });
  return {
    ok: true, date: target,
    totals: { day: sums.day, week: sums.week, month: sums.matej + sums.maja + fixed, matej: sums.matej + fixed, maja: sums.maja },
    entries: order.map(function (k) { return groups[k]; })
  };
}

// ---------- Samodejno preimenovanje slik (ko Claude vpiše pacienta) ----------
function renamePhotos() {
  var sh = sheet_();
  var n = lastRow_(sh);
  if (n < 2) return;
  var data = sh.getRange(2, 1, n - 1, NCOL).getValues();
  var done = {};
  data.forEach(function (v, i) {
    var url = v[COL.SLIKA - 1], pac = v[COL.PACIENT - 1], ok = v[COL.IME_OK - 1];
    if (!url || !pac || ok === '✓') return;
    if (!done[url]) {
      renameFile_(url, fileName_(v[COL.DATUM - 1], v[COL.ZAPIS - 1], pac));
      done[url] = true;
    }
    sh.getRange(i + 2, COL.IME_OK).setValue('✓');
  });
}

function setup() {
  ensureHeaders_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'renamePhotos') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('renamePhotos').timeBased().everyMinutes(15).create();
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('FOLDER_ID')) p.setProperty('FOLDER_ID', '1IdgAQsEAuBtG3DhIcKrfcze2ql0m4U5s');
  if (!p.getProperty('FIXED_MATEJ')) p.setProperty('FIXED_MATEJ', '200');
  Logger.log('Pripravljeno. PIN nastavljen: ' + (p.getProperty('PIN') ? 'da' : 'NE – dodaj ga v Script properties'));
}

/** Hiter preizkus razčlenjevanja (zaženi v urejevalniku, rezultat v Logu). */
function testParse() {
  ['3x cirkon obdelava + glazura', '4-krat cirkon reskanje plus sintranje, 3x separiranje, 5x kovinska keramika obdelava',
   'Trikrat kovinska keramika komplet', '6x print modela', 'enkrat menjava gumic', 'pošta 6 €', 'nekaj čudnega']
    .forEach(function (s) { Logger.log(s + ' → ' + JSON.stringify(parse_(s))); });
}
