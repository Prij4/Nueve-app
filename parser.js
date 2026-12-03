/* Samodejno prepisano iz apps-script/Code.gs – ne urejaj tu, uredi Code.gs in zaženi tools/build-parser.py */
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

window.NueveParser = { parse: parse_, items: itemsFor_, isMaja: isMaja_ };
