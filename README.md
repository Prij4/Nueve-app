# Amident (prej Nueve) – aplikacija za vnos dela

Spletna aplikacija za telefon (dodaš jo na začetni zaslon iPhona). Rok slika delovni nalog, napiše ali nareče, kaj je bilo narejeno, in vnos gre takoj v Google Drive in tabelo »Nueve – nov sistem (prototip)«. Claude vnose nato prevzame: preveri cenik, vpiše v Nueve 2026, pošlje slike v Messenger.

## Zavihki
1. **Vnos** – kamera, predlogi pogostih del (+ / − za količino), pisanje ali narekovanje, potrdilo z zneskom in gumb *Popravi*. Brez interneta se vnos shrani in pošlje pozneje.
2. **Danes** – zaslužek za dan, teden in mesec ter seznam vnosov z oznakami (slika, Messenger, Nueve: zeleno urejeno, rdeče čaka, rumeno preveri).
3. **Opravila** – v pripravi.
4. **Statistika** – v pripravi.

## Kako deluje
```
iPhone (ta aplikacija) ──► Google Apps Script (tvoj Google račun)
                              ├─ slika → Drive / Nueve / LLLL-MM / »datum delo – pacient.jpg«
                              └─ vrstice → tabela, zavihek Vnosi (stolpci O–S: App ID, Slika, Nueve, Pacient, Ime ✓)
Claude ──► bere tabelo, vpiše v Nueve 2026, pošlje v Messenger, doda pacienta (slika se sama preimenuje)
```
V tem repozitoriju je samo koda. Slike, imena pacientov in zneski so v tvojem Google Drivu in tabeli. PIN je shranjen samo v telefonu.

## Namestitev (enkrat)
1. **GitHub Pages:** Settings → Pages → Deploy from a branch → `main` / `(root)`. Naslov: `https://prij4.github.io/nueve-app/`.
2. **Google Apps Script:** v tabeli *Razširitve → Apps Script*, prilepi `apps-script/Code.gs`, v *Project Settings → Script properties* dodaj `PIN`. Zaženi `setup()`, nato *Uvedi → Nova uvedba → Spletna aplikacija* (izvajaj kot: jaz, dostop: kdorkoli). Skopiraj naslov `…/exec`.
3. **iPhone:** v Safariju odpri naslov aplikacije → *Deli → Dodaj na začetni zaslon*. Ob prvem zagonu vpiši naslov `…/exec` in PIN.
