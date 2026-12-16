// 規則自動測試（三妹 12/16 除錯清單）：node tools/rules_test.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const dir = path.join(__dirname, '..');
global.window = global; global.localStorage = { getItem: () => null, setItem: () => {} };
for (const f of ['cards.js', 'engine.js', 'i18n.js', 'effects.js', 'pilots.js', 'effects2.js', 'gfx.js', 'effects3.js', 'programs.js', 'effects4.js', 'meta_decks.js', 'deck.js', 'ai.js']) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f });
SWU.initDB(window.SWU_CARDS); SWU.markVanillaKeywordCards();
const card = (k) => SWU.Deck.card(k) || SWU.DB.list.find((c) => c.key === k || c.n === k);
const meta = window.SWU_META_DECKS;
const mkDeck = (d) => ({ name: d.id, leader: SWU.Deck.card(d.leader), base: SWU.Deck.card(d.base), cards: SWU.Deck.expand(d) });
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else fail++; console.log((c ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };
// 腳本化輸入：actions[p] 依序回傳；choose 預設選第一個
const io = (script) => ({
  chooseAction: async (g, p, acts) => { const f = script.act && script.act[p] && script.act[p].shift(); return f ? f(acts, g) || acts.find((a) => a.type === 'pass') : acts.find((a) => a.type === 'pass'); },
  choose: async (g, p, r) => (script.choose ? script.choose(g, p, r) : null) || SWU.AI.heur.choose(g, p, r),
  resolveManual: async () => {},
});
const newGame = (script) => { const s = script || {}; const g = new SWU.Game([mkDeck(meta[0]), mkDeck(meta[1])], [io(s), io(s)], { seed: 1 }); return g; };
const put = (g, p, key, opts = {}) => { const c = card(key); if (!c) throw new Error('no card ' + key); const u = g.makeUnit(g.inst(c, p), p, { exhausted: !!opts.exhausted, hidden: false }); u.playedPhase = -1; g.P(p).units.push(u); return u; };
(async () => {
  // 第 9 條：對手剛 Pass，我接著搶先攻 → 行動階段立刻結束
  {
    let p0After = 0;
    const s = { act: [[(a) => a.find((x) => x.type === 'pass'), () => { p0After++; return null; }, () => { p0After++; return null; }], [(a) => a.find((x) => x.type === 'initiative')]] };
    const g = newGame(s); g.G.phase = 'action'; g.G.initiative = 0;
    put(g, 0, 'Battle Droid'); // 讓 p0 不是只有 Pass
    await g.actionPhase();
    ok(p0After === 0, '第9條 對手Pass後搶先攻→階段立刻結束', 'p0 之後又被問了 ' + p0After + ' 次');
  }
  // 第 9 條反例：沒人先 Pass 時搶先攻，對手還能繼續行動
  {
    let p1Asked = 0;
    const s = { act: [[(a) => a.find((x) => x.type === 'initiative')], [() => { p1Asked++; return null; }]] };
    const g = newGame(s); g.G.phase = 'action'; g.G.initiative = 0;
    put(g, 1, 'Battle Droid');
    await g.actionPhase();
    ok(p1Asked >= 1 && g.G.initiative === 0, '第8條 搶先攻後對手仍可行動、先攻歸搶的人');
  }
  // 第 28 條：Ambush 不會先重置單位（不觸發「重置時」）
  {
    const g = newGame({ choose: (g, p, r) => (r.kind === 'yesno' ? true : null) }); g.G.phase = 'action';
    const amb = SWU.DB.list.find((c) => c.t === 'Unit' && (c.kw || []).includes('Ambush') && /^Ambush/.test(c.tx || '') && !/When Played/.test(c.tx || '') && c.ar && c.ar.includes('Ground'));
    put(g, 1, 'Battle Droid');
    const u = put(g, 0, amb.key, { exhausted: true });
    g.pendingReadied = [];
    await g.ambush(u);
    ok(!(g.pendingReadied || []).includes(u) && u.exhausted, '第28條 Ambush 不重置單位、攻擊後仍橫置', amb.key);
  }
  // 第 36 條：間接傷害的目標帶有剩餘血量上限
  {
    const g = newGame(); const u = put(g, 1, 'Battle Droid');
    const ts = g.distTargets([u], 1);
    ok(ts[0].max === g.remaining(u), '第36條 間接傷害每個單位上限＝剩餘血量');
  }
  // 第 6 條：牌庫空時抽牌每張 3 傷
  {
    const g = newGame(); g.P(0).deck = []; g.G.phase = 'regroup';
    g.draw(0, 2);
    ok(g.P(0).base.damage === 6, '第6條 牌庫空抽 2 張 → 基地 6 傷');
  }
  // 第 20 條：橫置的 Sentinel 也擋
  {
    const g = newGame();
    const sen = SWU.DB.list.find((c) => c.t === 'Unit' && (c.kw || []).includes('Sentinel') && c.ar && c.ar.includes('Ground') && !/Sentinel only|gain Sentinel|While/.test(c.tx || ''));
    const s1 = put(g, 1, sen.key, { exhausted: true }); put(g, 1, 'Battle Droid');
    const a = put(g, 0, 'Battle Droid');
    const t = g.attackTargets(a);
    ok(!t.base && t.units.length === 1 && t.units[0] === s1, '第20條 橫置 Sentinel 仍強制被攻擊', sen.key);
  }
  // 第 33 條：一次傷害只用掉一個護盾
  {
    const g = newGame(); const u = put(g, 1, 'Battle Droid'); g.giveShield(u); g.giveShield(u);
    await g.damageUnit(u, 3, {});
    ok(u.upgrades.filter((x) => x.card.n === 'Shield').length === 1 && u.damage === 0, '第33條 兩個護盾被打一次 → 剩 1 盾、0 傷');
  }
  // 卡片現行文字：Kylo's TIE Silencer | Follow My Lead 攻擊結束後，可以用本階段進場的另一個友方單位攻擊（橫置也行、不能打基地）
  {
    const g = newGame({ choose: (g, p, r) => (r.kind === 'yesno' ? true : null) }); g.G.phase = 'action';
    put(g, 1, 'TIE/ln Fighter'); put(g, 1, 'Battle Droid');
    const k = put(g, 0, "Kylo's TIE Silencer | Follow My Lead");
    const fresh = put(g, 0, 'Battle Droid', { exhausted: true }); fresh.playedPhase = g.G.phaseId;
    await g.attack(k, {}); const b0 = g.P(1).base.damage;
    const attacked = (g.G.attackers || []).some((a) => a.uid === fresh.uid);
    ok(attacked && g.P(1).base.damage === b0, "卡片文字 Kylo's TIE Silencer 攻擊結束 → 本階段進場的單位再攻擊（不打基地）", 'attacked=' + attacked + ' base=' + g.P(1).base.damage);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
