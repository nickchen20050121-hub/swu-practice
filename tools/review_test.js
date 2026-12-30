// 復盤測試：你＝規則層電腦（會犯錯），對手＝推演電腦；跑完一局再復盤。用法 node tools/review_test.js 牌組A 牌組B 種子
const fs = require('fs'), vm = require('vm'), path = require('path');
const dir = path.join(__dirname, '..');
global.window = global; global.localStorage = { getItem: () => null, setItem: () => {} };
for (const f of ['cards.js', 'engine.js', 'zh_cards.js', 'i18n.js', 'effects.js', 'pilots.js', 'effects2.js', 'gfx.js', 'effects3.js', 'programs.js', 'effects4.js', 'meta_decks.js', 'deck.js', 'ai.js', 'review.js']) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f });
SWU.initDB(window.SWU_CARDS); SWU.markVanillaKeywordCards();
const H = SWU.AI.heur, D = window.SWU_META_DECKS, mk = (d, n) => ({ name: n, leader: SWU.Deck.card(d.leader), base: SWU.Deck.card(d.base), cards: SWU.Deck.expand(d) });
const io = (O) => ({ isHuman: !!O.human, distribute: async (g, p, r) => (O.human ? g.autoDistribute(p, r) : H.distribute(g, p, r)), showCards: async () => {}, chooseAction: async (g, p, a) => { H.cfg = { ...H.BASECFG }; return O.human ? (Math.random() < 0.25 ? H.randomAct(g, p, a) : H.chooseAction(g, p, a)) : (await H.chooseActionSmart(g, p, a, { rollout: 1, top: 6, cheat: true })).act; }, choose: async (g, p, r) => { H.cfg = { ...H.BASECFG }; return H.choose(g, p, r); }, resolveManual: async () => {} });
(async () => {
  const [A, B, seed] = process.argv.slice(2);
  const g = new SWU.Game([mk(D[+A], 'me'), mk(D[+B], 'AI')], [io({ human: 1 }), io({})], { seed: +seed });
  const cw = console.warn, ce = console.error; console.warn = console.error = () => {}; await g.run(); console.warn = cw; console.error = ce;
  console.log('winner', g.G.winner, 'round', g.G.round, 'rec', g.rec.length);
  const t = Date.now(), r = await SWU.Review.run(g);
  console.log('steps', r.n, 'evaluated', r.steps.length, 'done', r.done, 'sec', ((Date.now() - t) / 1000).toFixed(1));
  console.log(r.steps.map((s) => s.round + ':' + Math.round(s.win * 100)).join(' '));
  for (const b of r.bad.slice(0, 5)) console.log(`R${b.round} ${b.text} ${Math.round(b.win * 100)}% → ${b.better.text} ${Math.round(b.better.win * 100)}%`);
})();
