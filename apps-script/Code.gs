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

// ---------- Maja: osebno delo, ne gre v Messenger ----------
var MSG_MAJA = 'ne pošilja (Maja)';

function isMaja_(text) { return /\bmaja\b/.test(norm_(text)); }

/** Majino delo = ena postavka KKP – Maja (28 €/kos), količina = prvo število v zapisu. */
function majaItems_(text) {
  var t = norm_(text), qty = 1;
  var m = t.match(/(\d+)/);
  if (m) qty = parseInt(m[1], 10);
  else t.split(' ').some(function (w) { if (WORD_NUM[w]) { qty = WORD_NUM[w]; return true; } return false; });
  var faza = /mostic/.test(t) ? 'mostička' : (/most/.test(t) ? 'most' : 'namenske');
  return [{ postavka: 'KKP – Maja – ' + faza, kolicina: qty, del: text }];
}

function itemsFor_(text, kupec) {
  var items = kupec === 'Maja' ? majaItems_(text) : parse_(text);
  return items.length ? items : [{ postavka: 'NEUVRŠČENO (preveri)', kolicina: 1, del: text || '' }];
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
    if (req.action === 'tasks') return json_(tasks_(req));
    if (req.action === 'stats') return json_(stats_());
    if (req.action === 'scan') return json_(scan_(req));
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

var MESECI_MAPE = ['01 Januar', '02 Februar', '03 Marec', '04 April', '05 Maj', '06 Junij', '07 Julij', '08 Avgust', '09 September', '10 Oktober', '11 November', '12 December'];

function subFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/** Nueve / Matej|Maja / 2026 / 12 December */
function folderFor_(date, kupec) {
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  var who = subFolder_(root, kupec === 'Maja' ? 'Maja' : 'Matej');
  var year = subFolder_(who, Utilities.formatDate(date, TZ, 'yyyy'));
  return subFolder_(year, MESECI_MAPE[Number(Utilities.formatDate(date, TZ, 'M')) - 1]);
}

function fileIdOf_(url) { var m = String(url || '').match(/[-\w]{25,}/); return m ? m[0] : null; }

function moveFile_(url, date, kupec) {
  var id = fileIdOf_(url);
  if (!id) return;
  try { DriveApp.getFileById(id).moveTo(folderFor_(date instanceof Date ? date : new Date(date), kupec)); } catch (e) {}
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
  var kupec = req.kupec === 'Maja' || isMaja_(req.text) ? 'Maja' : 'Matej';
  var slika = '';
  if (req.photo) {
    var blob = Utilities.newBlob(Utilities.base64Decode(req.photo), 'image/jpeg', fileName_(date, req.text));
    var file = folderFor_(date, kupec).createFile(blob);
    slika = file.getUrl();
  }
  var items = itemsFor_(req.text, kupec);
  var messenger = kupec === 'Maja' ? MSG_MAJA : (slika ? 'čaka' : 'ni slike');
  var res = writeRows_({ id: req.id, date: day, kupec: kupec, text: req.text, slika: slika, messenger: messenger }, items);
  return { ok: true, id: req.id, kupec: kupec, rows: res.rows, total: res.total, slika: !!slika };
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
  var oldKupec = first[COL.KUPEC - 1] === 'Maja' ? 'Maja' : 'Matej';
  var kupec = req.kupec === 'Maja' || req.kupec === 'Matej' ? req.kupec : (isMaja_(req.text) ? 'Maja' : oldKupec);
  var msg = first[COL.MESSENGER - 1];
  if (kupec === 'Maja' && msg !== 'poslano') msg = MSG_MAJA;
  if (kupec === 'Matej' && msg === MSG_MAJA) msg = first[COL.SLIKA - 1] ? 'čaka' : 'ni slike';
  var meta = {
    id: req.id, date: first[COL.DATUM - 1], kupec: kupec, text: req.text,
    slika: first[COL.SLIKA - 1], messenger: msg, pacient: first[COL.PACIENT - 1],
    nueve: first[COL.NUEVE - 1] === '✓' ? 'popravljeno – preveri' : (first[COL.NUEVE - 1] || 'čaka'),
    opomba: 'Popravljeno v aplikaciji ' + Utilities.formatDate(new Date(), TZ, 'd. M. yyyy HH:mm') + '; prej: ' + first[COL.ZAPIS - 1] + (kupec !== oldKupec ? ' (' + oldKupec + ')' : '')
  };
  for (var i = rows.length - 1; i >= 0; i--) sh.deleteRow(rows[i]);
  var res = writeRows_(meta, itemsFor_(req.text, kupec));
  if (meta.slika) {
    renameFile_(meta.slika, fileName_(meta.date, req.text, meta.pacient));
    if (kupec !== oldKupec) moveFile_(meta.slika, meta.date, kupec);
  }
  return { ok: true, id: req.id, kupec: kupec, rows: res.rows, total: res.total };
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

// ---------- Opravila ----------
function dstr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return String(v || '').replace(/^'/, '');
}

var SCAN_WAIT = 'slika – čaka Claude';

/** Nalog slikan v zavihku Opravila: slika gre začasno v Drive, Claude jo razbere in naredi opravilo, nato se slika izbriše. */
function scan_(req) {
  var sh = SpreadsheetApp.getActive().getSheetByName('Opravila');
  var ids = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues() : [];
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(req.id)) return tasks_({ op: 'list' });
  if (!req.photo) return { ok: false, error: 'Ni slike' };
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  var tmp = subFolder_(root, '_Nalogi za opravila (začasno)');
  var when = req.takenAt ? new Date(req.takenAt) : new Date();
  var file = tmp.createFile(Utilities.newBlob(Utilities.base64Decode(req.photo), 'image/jpeg', Utilities.formatDate(when, TZ, 'yyyy-MM-dd HH-mm') + ' nalog.jpg'));
  var today = ymd_(new Date());
  sh.appendRow([req.id, 'Nov nalog – Claude ga bo prebral', req.note || '', "'" + today, '', 'delo', 'odprto', "'" + today, SCAN_WAIT, '', '', file.getUrl()]);
  return tasks_({ op: 'list' });
}

/** Ko Claude opravilo izpolni (Vir ni več »čaka«), slika naloga gre v koš – nikamor se ne shranjuje. */
function cleanupScans_() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Opravila');
  var n = sh.getLastRow();
  if (n < 2) return;
  var v = sh.getRange(2, 1, n - 1, 12).getValues();
  v.forEach(function (r, i) {
    if (!r[11] || r[8] === SCAN_WAIT) return;
    var id = fileIdOf_(r[11]);
    try { if (id) DriveApp.getFileById(id).setTrashed(true); } catch (e) {}
    sh.getRange(i + 2, 12).setValue('');
  });
}

function dmy_(ds) { var p = ds.split('-'); return Number(p[2]) + '. ' + Number(p[1]) + '.'; }

/** Samodejna opravila iz tabele Vnosi (ne zapisujejo se nikamor, izginejo, ko je stvar urejena). */
function autoTasks_(today) {
  var sh = sheet_();
  var n = lastRow_(sh);
  var data = n > 1 ? sh.getRange(2, 1, n - 1, NCOL).getValues() : [];
  var msg = {}, msgCount = 0, msgFirst = null, wait = {}, waitFirst = null, prev = {}, out = [];
  data.forEach(function (v) {
    var d = v[COL.DATUM - 1];
    if (!(d instanceof Date)) return;
    var ds = ymd_(d);
    if (ds < '2026-12-01') return;
    var key = v[COL.APP_ID - 1] || (ds + '|' + v[COL.ZAPIS - 1]);
    var m = String(v[COL.MESSENGER - 1] || ''), q = String(v[COL.NUEVE - 1] || '');
    if (m === 'čaka' && v[COL.KUPEC - 1] !== 'Maja' && ds < today && !msg[key]) {
      msg[key] = 1; msgCount++; if (!msgFirst || ds < msgFirst) msgFirst = ds;
    }
    if ((q === 'čaka' || q === 'popravljeno – preveri') && ds < today && !wait[key]) {
      wait[key] = 1; if (!waitFirst || ds < waitFirst) waitFirst = ds;
    }
    if ((/preveri/.test(q) && q !== 'popravljeno – preveri') || /NEUVRŠČENO/.test(v[COL.POSTAVKA - 1])) {
      if (prev[key]) return;
      prev[key] = 1;
      out.push({ id: 'auto-prev-' + key, auto: 'preveri', entryId: v[COL.APP_ID - 1] || null, text: v[COL.ZAPIS - 1], kupec: v[COL.KUPEC - 1],
        naslov: 'Preglej: ' + v[COL.ZAPIS - 1] + ' (' + dmy_(ds) + ')',
        podrobnosti: String(v[COL.OPOMBA - 1] || '').replace(/^Vnos iz aplikacije\s*·?\s*/, '') || 'Claude ni bil prepričan – preveri zapis.',
        rok: ds, ura: '', vrsta: 'admin', status: 'odprto' });
    }
  });
  if (msgCount) out.unshift({ id: 'auto-msg', auto: 'messenger', naslov: 'Slike čakajo za Messenger: ' + msgCount,
    podrobnosti: 'Od ' + dmy_(msgFirst) + '. Prižgi računalnik (Chrome) ali Claudu napiši »o« – pošlje jih sam.',
    rok: msgFirst, ura: '', vrsta: 'admin', status: 'odprto' });
  var wc = Object.keys(wait).length;
  if (wc) out.unshift({ id: 'auto-wait', auto: 'claude', naslov: 'Vnosi še niso vpisani v Nueve: ' + wc,
    podrobnosti: 'Od ' + dmy_(waitFirst) + '. Claude jih bo obdelal ob naslednjem zagonu; če ostane, mu napiši v klepet.',
    rok: waitFirst, ura: '', vrsta: 'admin', status: 'odprto' });
  return out;
}

function tasks_(req) {
  var sh = SpreadsheetApp.getActive().getSheetByName('Opravila');
  var n = sh.getLastRow();
  var data = n > 1 ? sh.getRange(2, 1, n - 1, 12).getValues() : [];
  var rowOf = function (id) { for (var i = 0; i < data.length; i++) if (String(data[i][0]) === String(id)) return i + 2; return 0; };
  var today = ymd_(new Date());
  var op = req.op || 'list';
  if (op === 'add') {
    var t = req.task || {};
    var id = 't' + Date.now();
    sh.appendRow([id, t.naslov || '', t.podrobnosti || '', "'" + (t.rok || today), t.ura ? "'" + t.ura : '', t.vrsta || 'delo', 'odprto', "'" + today, 'aplikacija', '']);
  } else if (op === 'update') {
    var r = rowOf(req.id); if (!r) return { ok: false, error: 'Opravilo ni najdeno' };
    var u = req.task || {};
    sh.getRange(r, 2, 1, 4).setValues([[u.naslov || '', u.podrobnosti || '', "'" + (u.rok || today), u.ura ? "'" + u.ura : '']]);
  } else if (op === 'toggle') {
    var r2 = rowOf(req.id); if (!r2) return { ok: false, error: 'Opravilo ni najdeno' };
    var done = String(sh.getRange(r2, 7).getValue()) === 'opravljeno';
    sh.getRange(r2, 7).setValue(done ? 'odprto' : 'opravljeno');
    sh.getRange(r2, 10).setValue(done ? '' : "'" + today);
  } else if (op === 'delete') {
    var r3 = rowOf(req.id); if (!r3) return { ok: false, error: 'Opravilo ni najdeno' };
    sh.deleteRow(r3);
  }
  SpreadsheetApp.flush();
  n = sh.getLastRow();
  data = n > 1 ? sh.getRange(2, 1, n - 1, 12).getValues() : [];
  var weekAgo = ymd_(new Date(Date.now() - 7 * 86400000));
  var list = [];
  data.forEach(function (v) {
    if (!v[0]) return;
    var status = String(v[6] || 'odprto');
    var doneOn = dstr_(v[9]);
    if (status === 'opravljeno' && doneOn && doneOn < weekAgo) return;
    var racun = null;
    try { racun = v[10] ? JSON.parse(v[10]) : null; } catch (e) {}
    list.push({ id: String(v[0]), naslov: v[1], podrobnosti: v[2], rok: dstr_(v[3]), ura: dstr_(v[4]), vrsta: v[5] || 'delo', status: status, vir: v[8], racun: racun, bere: v[8] === SCAN_WAIT });
  });
  list = autoTasks_(today).concat(list);
  list.sort(function (a, b) { return (a.rok + (a.ura || '99')).localeCompare(b.rok + (b.ura || '99')); });
  return { ok: true, tasks: list, today: today };
}

// ---------- Statistika ----------
function stats_() {
  var ss = SpreadsheetApp.getActive();
  var st = ss.getSheetByName('Statistika');
  var n = st.getLastRow();
  var rows = n > 1 ? st.getRange(2, 1, n - 1, 10).getValues() : [];
  var num = function (x) { return typeof x === 'number' ? x : (x === '' || x === null ? null : Number(x)); };
  var months = rows.filter(function (r) { return r[0]; }).map(function (r) {
    return { mesec: dstr_(r[0]), skupaj: num(r[1]), matej: num(r[2]), maja: num(r[3]), cz: num(r[4]), rez: num(r[5]), sep: num(r[6]), kkp: num(r[7]), kkpDone: num(r[8]), majaKos: num(r[9]) };
  });
  // Tekoči mesec iz zavihka Vnosi
  var now = new Date();
  var cur = Utilities.formatDate(now, TZ, 'yyyy-MM');
  var fixed = Number(PropertiesService.getScriptProperties().getProperty('FIXED_MATEJ') || 200);
  var sh = sheet_();
  var last = lastRow_(sh);
  var data = last > 1 ? sh.getRange(2, 1, last - 1, 6).getValues() : [];
  var c = { mesec: cur, matejDelo: 0, maja: 0, cz: 0, rez: 0, sep: 0, kkp: 0, kkpDone: 0, majaKos: 0 };
  data.forEach(function (v) {
    if (!(v[0] instanceof Date) || Utilities.formatDate(v[0], TZ, 'yyyy-MM') !== cur) return;
    var p = String(v[2]), q = Number(v[3]) || 0, z = typeof v[5] === 'number' ? v[5] : 0;
    if (v[1] === 'Maja') { c.maja += z; c.majaKos += q; return; }
    c.matejDelo += z;
    if (p === 'Cirkonska prevleka – obdelovanje') c.cz += q;
    if (p === 'Cirkonska prevleka – rezkanje') c.rez += q;
    if (p === 'Cirkonska prevleka – separiranje') c.sep += q;
    if (p === 'Keramična prevleka – obdelovanje') c.kkp += q;
    if (p === 'Keramična prevleka – peka' || p === 'Keramična prevleka – komplet') c.kkpDone += q;
  });
  c.matej = c.matejDelo + fixed;
  c.skupaj = c.matej + c.maja;
  // Napoved po delovnih dneh (pon–pet)
  var y = now.getFullYear(), m = now.getMonth(), total = 0, elapsed = 0;
  var todayStr = ymd_(now);
  for (var d = 1; d <= 31; d++) {
    var dt = new Date(y, m, d, 12);
    if (dt.getMonth() !== m) break;
    var wd = dt.getDay();
    if (wd === 0 || wd === 6) continue;
    total++;
    if (ymd_(dt) <= todayStr) elapsed++;
  }
  var f = elapsed ? (c.matejDelo + c.maja) / elapsed * total + fixed : null;
  var ly = (y - 1) + '-' + String(m + 1).padStart(2, '0');
  var lastYear = months.filter(function (x) { return x.mesec === ly; })[0] || null;
  months = months.filter(function (x) { return x.mesec !== cur; });
  return { ok: true, months: months, current: c, forecast: { skupaj: f, delovnihDni: total, minilo: elapsed }, lastYear: lastYear, fixed: fixed };
}

// ---------- Računi ob koncu meseca ----------
var KUPCI = {
  Matej: { naziv: 'Proizvodnja medicinskih pripomočkov, Matej Brate s.p.', naslov: 'Prečna ulica 5, 1230 Domžale', davcna: 'Davčna št. kupca: 48401625' },
  Maja: { naziv: 'DENTALLAB zobni laboratorij d.o.o.', naslov: 'Cesta v Kleče 9, 1000 Ljubljana', davcna: 'ID za DDV kupca: 22007270' }
};
var MESECI = ['januar', 'februar', 'marec', 'april', 'maj', 'junij', 'julij', 'avgust', 'september', 'oktober', 'november', 'december'];

/** Osnutka računov za mesec ym ('yyyy-MM'): postavka »Modeliranje polnokeramičnih prevlek« 30 €/kos + ostanek kot »Administrativna dela« (> 2 €). */
function buildInvoices_(ym) {
  var sh = sheet_();
  var last = lastRow_(sh);
  var data = last > 1 ? sh.getRange(2, 1, last - 1, 6).getValues() : [];
  var sums = { Matej: 0, Maja: 0 };
  data.forEach(function (v) {
    if (!(v[0] instanceof Date) || Utilities.formatDate(v[0], TZ, 'yyyy-MM') !== ym) return;
    var z = typeof v[5] === 'number' ? v[5] : 0;
    if (v[1] === 'Maja') sums.Maja += z; else sums.Matej += z;
  });
  sums.Matej += Number(PropertiesService.getScriptProperties().getProperty('FIXED_MATEJ') || 200);
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  var lastDay = new Date(y, m, 0).getDate();
  var nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y;
  var izdaja = '02.' + String(nm).padStart(2, '0') + '.' + ny;
  var storitev = '01.' + String(m).padStart(2, '0') + '.' + y + ' - ' + lastDay + '.' + String(m).padStart(2, '0') + '.' + y;
  var out = [];
  ['Maja', 'Matej'].forEach(function (k) {
    var Z = Math.round(sums[k] * 100) / 100;
    if (Z <= 0) return;
    var kos = Math.floor(Z / 30), R = Math.round((Z - kos * 30) * 100) / 100;
    var lines = [{ opis: 'Modeliranje polnokeramičnih prevlek', cena: 30, kolicina: kos, enota: 'kos', znesek: kos * 30 }];
    if (R > 2) lines.push({ opis: 'Administrativna dela', cena: R, kolicina: 1, enota: 'kos', znesek: R });
    var total = lines.reduce(function (s, l) { return s + l.znesek; }, 0);
    out.push({ kupec: k, naziv: KUPCI[k].naziv, naslov: KUPCI[k].naslov, davcna: KUPCI[k].davcna,
      izdaja: 'Ljubljana, ' + izdaja, rokPlacila: izdaja, storitev: storitev, vrstice: lines, zaPlacilo: total,
      opomba: R > 0 && R <= 2 ? 'Ostanek ' + R.toFixed(2).replace('.', ',') + ' € je izpuščen (≤ 2 €).' : '' });
  });
  return { mesec: ym, racuni: out };
}

/** Na 1. v mesecu: v Opravila doda »Izdaj račune za <prejšnji mesec>« z osnutkoma računov. */
function monthlyInvoiceTask() {
  var now = new Date();
  var prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  var ym = Utilities.formatDate(prev, TZ, 'yyyy-MM');
  upsertInvoiceTask_(ym);
}

function upsertInvoiceTask_(ym) {
  var sh = SpreadsheetApp.getActive().getSheetByName('Opravila');
  var inv = buildInvoices_(ym);
  var m = Number(ym.slice(5, 7)), y = Number(ym.slice(0, 4));
  var nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y;
  var rok = ny + '-' + String(nm).padStart(2, '0') + '-02';
  var podr = inv.racuni.map(function (r) { return r.kupec + ' ' + r.zaPlacilo.toFixed(2).replace('.', ',') + ' €'; }).join(' · ') + ' · Čebelica';
  var id = 'racun-' + ym;
  var n = sh.getLastRow();
  var ids = n > 1 ? sh.getRange(2, 1, n - 1, 1).getValues() : [];
  var row = 0;
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) row = i + 2;
  var vals = [id, 'Izdaj račune za ' + MESECI[m - 1], podr, "'" + rok, '', 'admin', 'odprto', "'" + ymd_(new Date()), 'Claude (samodejno)', '', JSON.stringify(inv)];
  if (row) { sh.getRange(row, 2, 1, 3).setValues([[vals[1], vals[2], vals[3]]]); sh.getRange(row, 11).setValue(vals[10]); }
  else sh.appendRow(vals);
  return inv;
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
  try { cleanupScans_(); } catch (e) {}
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

/** Enkratna preureditev: obstoječe slike v Nueve / Matej|Maja / leto / mesec, prazne stare mape v koš. */
function reorganize() {
  var sh = sheet_();
  var n = lastRow_(sh);
  var data = n > 1 ? sh.getRange(2, 1, n - 1, NCOL).getValues() : [];
  var done = {}, moved = 0;
  data.forEach(function (v) {
    var url = v[COL.SLIKA - 1], d = v[COL.DATUM - 1];
    if (!url || done[url] || !(d instanceof Date)) return;
    done[url] = true;
    moveFile_(url, d, v[COL.KUPEC - 1]);
    moved++;
  });
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  var it = root.getFolders(), trashed = [];
  while (it.hasNext()) {
    var f = it.next();
    if (/^\d{4}-\d{2}$/.test(f.getName()) && !f.getFiles().hasNext() && !f.getFolders().hasNext()) { f.setTrashed(true); trashed.push(f.getName()); }
  }
  Logger.log('Premaknjenih slik: ' + moved + '; stare prazne mape v koš: ' + trashed.join(', '));
}

function setup() {
  ensureHeaders_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'renamePhotos') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('renamePhotos').timeBased().everyMinutes(15).create();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'monthlyInvoiceTask') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('monthlyInvoiceTask').timeBased().onMonthDay(1).atHour(6).inTimezone(TZ).create();
  var op = SpreadsheetApp.getActive().getSheetByName('Opravila');
  if (op && op.getRange(1, 11).getValue() !== 'Račun (podatki)') op.getRange(1, 11).setValue('Račun (podatki)');
  if (op && op.getRange(1, 12).getValue() !== 'Slika naloga (začasno)') op.getRange(1, 12).setValue('Slika naloga (začasno)');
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
