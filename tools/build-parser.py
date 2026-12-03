# Prepiše razčlenjevalnik iz apps-script/Code.gs v parser.js (za takojšnje potrdilo v aplikaciji).
src = open('apps-script/Code.gs').read()
start = src.index('var RULES = [')
end = src.index('// ---------- HTTP ----------')
open('parser.js', 'w').write('/* Samodejno prepisano iz apps-script/Code.gs – ne urejaj tu, uredi Code.gs in zaženi tools/build-parser.py */\n' + src[start:end] + 'window.NueveParser = { parse: parse_, items: itemsFor_, isMaja: isMaja_ };\n')
