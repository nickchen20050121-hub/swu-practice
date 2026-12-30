// 用 swumetastats.com 的比賽牌表產生 meta_decks.js（柏偉 2026-12-30 的規則；不收玩家名字）
// 1. /api/tournaments?take=100&skip=N 抓全部比賽，存成 { 比賽 id: 比賽 } 的 JSON
// 2. 每場 /api/decklists?tournamentId=ID&take=20 存成一個檔
// 用法：DATE=2026-12-30 node tools/build_meta_api.js tournaments.json decks/*.json
const fs = require('fs'), vm = require('vm'), path = require('path');
const dir = path.join(__dirname, '..');
global.window = global; global.localStorage = { getItem: () => null, setItem: () => {} };
for (const f of ['cards.js', 'engine.js', 'i18n.js', 'deck.js']) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f });
SWU.initDB(window.SWU_CARDS);
const SINCE = process.env.SINCE || '2026-11-20', MIN = +(process.env.MIN || 50);
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").replace(/…/g, '').replace(/\s+/g, ' ').trim();
const byFull = new Map(), byName = new Map();
for (const c of SWU.DB.list) {
  for (const [m, k] of [[byFull, norm(c.key)], [byName, norm(c.n)]]) {
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(c);
  }
}
const asp = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean).sort().join(',');
let problems = 0;
// swumetastats 的名稱和卡片資料不同的卡
const ALIAS = { 'k-2so | locking the vault': 'LAW-079', 'captain rex | staunch advocate': 'IC27-041', 'jod na nawood | keeping secrets': 'ASH-219', 'poe | one hell of a pilot': 'JTL-100' };
const find = (card, type) => {
  const al = ALIAS[norm(card.name)];
  if (al) { const c = SWU.DB.list.find((x) => (x.ids || []).includes(al)); if (c) return c; }
  let l = byFull.get(norm(card.name)) || [];
  if (!l.length && type === 'Base') l = (byName.get(norm(card.name)) || []).filter((c) => c.t === 'Base');
  if (type) l = l.filter((c) => (type === 'Other' ? !['Leader', 'Base'].includes(c.t) && !/Token/.test(c.t) : c.t === type));
  if (l.length > 1 && card.aspect != null) {
    const a = l.filter((c) => asp((c.a || []).join(',')) === asp(card.aspect));
    if (a.length) l = a;
  }
  if (l.length > 1 && card.set) {
    const s = l.filter((c) => (c.ids || []).some((i) => i.startsWith(card.set.toUpperCase() + '-')));
    if (s.length) l = s;
  }
  l.sort((a, b) => (b.pl === 'Yes') - (a.pl === 'Yes'));
  return l[0];
};
// 名次 → 顯示文字
const place = (n) => (n === 1 ? '冠軍' : n === 2 ? '亞軍' : n <= 4 ? '四強' : n <= 8 ? '八強' : '十六強');
const info = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), all = [];
for (const f of process.argv.slice(3)) for (const d of JSON.parse(fs.readFileSync(f, 'utf8')).decklists || []) all.push(d);
const picked = [];
for (const d of all) {
  const t = info[d.tournamentId], date = ((t && t.startDate) || '').slice(0, 10), n = (t && t.playerCount) || 0;
  if (!t || date < SINCE || n < MIN || !/^Premier$/.test(t.format || '') || !d.cards || d.standing > (n >= 100 ? 16 : 2)) continue;
  const leader = find(d.leaderCard || { name: d.leaderName }, 'Leader'), base = find({ ...(d.baseCard || {}), name: d.baseName }, 'Base');
  if (!leader || !base) { console.log('skip (leader/base?)', d.leaderName, d.baseName); problems++; continue; }
  const main = {}, side = {};
  let bad = 0;
  for (const c of d.cards) {
    if (['Leader', 'Base'].includes(c.section)) continue;
    const card = find({ ...(c.card || {}), name: c.cardName }, 'Other');
    if (!card) { bad++; console.log('  unknown', c.cardName); continue; }
    const z = /side/i.test(c.section) ? side : main;
    z[card.key] = (z[card.key] || 0) + c.count;
  }
  const cnt = Object.values(main).reduce((a, b) => a + b, 0);
  if (bad || cnt < 50) { console.log('skip', d.leaderName, d.baseName, 'bad', bad, 'main', cnt); problems++; continue; }
  picked.push({ n, date, standing: d.standing, deck: { preset: true, meta: true, name: `${leader.key}｜${base.n}｜${date.slice(5)} ${place(d.standing)}`, event: `${t.name.replace(/\s+/g, ' ').trim()}（${n}人）${date} ${place(d.standing)}`, leader: leader.key, base: base.key, main, side } });
}
// 100 人以上的 16 副全部放；其他比賽：領袖＋基地一樣的只留名次最好的（同名次取人多的、再取較新的），已經在大比賽裡的不重複放
picked.sort((a, b) => (b.n >= 100) - (a.n >= 100) || a.standing - b.standing || b.n - a.n || b.date.localeCompare(a.date));
const have = new Set(), out = [];
for (const p of picked) {
  const k = p.deck.leader + '/' + p.deck.base;
  if (p.n < 100 && have.has(k)) continue;
  have.add(k);
  out.push({ ...p.deck, id: 'meta' + (out.length + 1) });
}
for (const d of out) console.log(d.id, d.name, '|', d.event);
const upd = process.env.DATE || new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(dir, 'meta_decks.js'), `/* 比賽得名牌表（${upd} 更新，資料來自 swumetastats.com／Melee.gg）：只收 IC27 上市（2026-11-20）以後的 Premier 比賽；100 人以上取前 16，${MIN}～99 人取冠亞軍，${MIN} 人以下不放；領袖＋基地相同的只留名次最好的（100 人以上的比賽全放） */\nwindow.SWU_META_DECKS=` + JSON.stringify(out) + ';\n');
console.log(picked.length, 'qualifying,', out.length, 'kept,', problems, 'problems');
