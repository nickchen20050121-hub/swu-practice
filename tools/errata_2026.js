// 卡片「顯示文字」換成 2026/1 官方改字後的寫法，存在 dtx／dbt（只給畫面看；引擎照舊讀 tx／bt，避免文字解析器 gfx.js 讀不懂新句型）
// 可重複執行：node tools/errata_2026.js
// 對照來源：back.starwarsunlimited.com/api/cards（2026-12-16 抓）
const fs = require('fs'), path = require('path');
const f = path.join(__dirname, '..', 'cards.js');
const src = fs.readFileSync(f, 'utf8');
const pre = 'window.SWU_CARDS=';
const cards = JSON.parse(src.slice(pre.length).replace(/;\s*$/, ''));
const low = (s) => s.replace(/^\s*([A-Z])(?![A-Z-])/, (m, c) => m.replace(c, c.toLowerCase()));
const rules = [
  [/When this unit is attacked(?: \(before damage is dealt\))?:/g, 'On Defense:'],
  [/(^|\n)When this unit completes an attack(?: \(and survives\))?:\s*If ([^.]*?),/g, '$1When Attack Ends: If this unit survived and $2,'],
  [/(^|\n)When this unit completes an attack(?: \(and survives\))?:\s*([^\n]*)/g, (m, b, r) => b + 'When Attack Ends: If this unit survived, ' + low(r)],
  [/When this unit attacks and defeats a unit:\s*([^\n]*)/g, (m, r) => 'When Attack Ends: If the defending unit was defeated, ' + low(r)],
  [/When this unit deals combat damage to a base:\s*([^\n]*)/g, (m, r) => 'When Attack Ends: If this unit dealt combat damage to a base, ' + low(r)],
  [/\(Units in this arena can't attack your non-Sentinel units or your base\.\)/g, '(Enemy units in this arena must attack a Sentinel when they attack you.)'],
];
let n = 0;
for (const c of cards) {
  for (const k of ['tx', 'bt']) {
    if (!c[k]) continue;
    let s = c[k];
    for (const [re, to] of rules) s = s.replace(re, to);
    const d = 'd' + k;
    if (s !== c[k]) { if (c[d] !== s) { c[d] = s; n++; } } else if (c[d]) { delete c[d]; n++; }
  }
  if (c.n === 'Captain Rex' && c.s === 'Into the Firefight' && /^When Played\/When this unit completes an attack/.test(c.tx || '') && !/^When Played:/.test(c.dtx || '')) { c.dtx = 'When Played: Give this unit and an enemy unit Sentinel for this phase.\nWhen Attack Ends: If this unit survived, give it and an enemy unit Sentinel for this phase.'; n++; }
  // 官方數值改動
  if (c.n === 'Frontier Trader' && c.h === 3) { c.h = 2; n++; }
  if (c.n === 'Mind Trick' && /and can't gain abilities /.test(c.tx || '') && !c.dtx) { c.dtx = c.tx.replace("and can't gain abilities ", ''); n++; }
  if (c.n === "Kylo's TIE Silencer" && c.s === 'Follow My Lead' && !/When Attack Ends/.test(c.dtx || '')) { c.dtx = (c.dtx || c.tx) + "\nWhen Attack Ends: You may attack with another friendly unit that entered play this phase, even if it's exhausted. It can't attack bases for this attack."; n++; }
}
fs.writeFileSync(f, pre + JSON.stringify(cards) + ';');
console.log('updated', n);
