/* 打完復盤（2026-12-30）：把整局的輸入紀錄重放到你的每一步，和其他走法比「把這局打完的勝率」，挑出最可惜的幾步。
   只讀紀錄、不改規則；勝率是快速規則互打的估計，而且看得到雙方的牌（事後檢討用）。 */
(function () {
  const SWU = window.SWU;
  const H = SWU.AI.heur;
  const R = (SWU.Review = {});
  const STOP = { stop: true };
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  // 重放到第 i 筆輸入之前，停在「輪到你決定」的那一刻
  async function stateAt(g, i, p) {
    const rt = SWU.engineRT.get();
    const got = {};
    const stop = (k) => async (g2, who, x) => { if (!got.k) { got.k = k; got.who = who; got.x = x; got.rec = g2.rec.length; } throw STOP; };
    const io = (q) => H.simIO(g, q, { chooseAction: stop('a'), choose: stop('c'), distribute: g.io[q] && g.io[q].distribute ? stop('d') : undefined, resolveManual: async () => { throw STOP; } });
    const g2 = new SWU.Game(g.decks, [io(0), io(1)], { ...g.opts, seed: g.seed, uid0: g.uid0, onReplayEnd: undefined, replay: g.rec.slice(0, i) });
    const ce = console.error; console.error = () => {};
    let rt2 = null;
    try { await g2.run(); } catch (e) {} finally { console.error = ce; rt2 = SWU.engineRT.get(); SWU.engineRT.set(rt); }
    if (!got.k || got.who !== p || got.rec !== i) return null;
    return { g: g2, rt: rt2, k: got.k, x: got.x };
  }
  const bare = (a) => { const { label, ...r } = a || {}; return JSON.stringify(r); };
  const nm = (g, uid) => { const x = g.findUnit(uid) || g.findAny(uid); return x ? SWU.cardName(x.card) : '?'; };
  function tgt(g, p, id) {
    const m = /^base(\d)$/.exec(id);
    if (m) return +m[1] === p ? (SWU.lang === 'en' ? 'your base' : '你的基地') : SWU.lang === 'en' ? "the opponent's base" : '對方基地';
    return nm(g, id);
  }
  R.describe = function (g, p, v) {
    const en = SWU.lang === 'en', a = v.a;
    if (a.type === 'pass') return 'Pass';
    if (a.type === 'initiative') return en ? 'Take the initiative' : '搶先攻';
    if (a.type === 'attack') return en ? `Attack ${v.force != null ? tgt(g, p, v.force) : ''} with ${nm(g, a.uid)}` : `用「${nm(g, a.uid)}」打${v.force != null ? (/^base/.test(v.force) ? tgt(g, p, v.force) : `「${tgt(g, p, v.force)}」`) : ''}`;
    if (a.type === 'play') return en ? `Play ${nm(g, a.uid)}` : `打出「${nm(g, a.uid)}」`;
    if (a.type === 'deploy') return en ? 'Deploy your leader' : '部署領袖';
    if (a.type === 'leaderAbility') return en ? 'Use your leader ability' : '用領袖能力';
    return a.label || a.type;
  };
  const best3 = (scored, mine, n) => {
    const out = [], seen = new Set([mine]);
    for (const x of scored.slice().sort((x, y) => (y.d == null ? -99 : y.d) - (x.d == null ? -99 : x.d) || y.sc - x.sc)) {
      const k = bare(x.c.a) + '|' + x.c.force;
      if (seen.has(k)) continue;
      seen.add(k); out.push({ a: x.c.a, force: x.c.force });
      if (out.length >= n) break;
    }
    return out;
  };
  // 你的每一步：{i, round, v}
  R.steps = (g, p) => g.rec.map((r, i) => ({ r, i })).filter((x) => x.r.p === p && x.r.k === 'a' && x.r.v && !x.r.v.manual && !/^manual/.test(x.r.v.type));
  /* opt：{p, tick(done,total), stop()→true 就中斷, fast}；回傳 {steps:[{i,round,win,...}], bad:[...]} */
  R.run = async function (g, opt = {}) {
    const p = opt.p || 0, steps = R.steps(g, p), out = { steps: [], bad: [], n: steps.length, done: false };
    const cfg0 = H.cfg, K1 = opt.K1 || 8, K2 = opt.K2 || 20;
    const cfg = { ...H.BASECFG, cheat: true };
    const val = (r) => r.w + 0.004 * r.m;
    try {
      for (let n = 0; n < steps.length; n++) {
        if (opt.stop && opt.stop()) return out;
        opt.tick && opt.tick(n, steps.length, out);
        const { i, r } = steps[n];
        H.cfg = cfg;
        const st = await stateAt(g, i, p);
        if (!st || st.k !== 'a') continue;
        const act = st.x.find((a) => bare(a) === bare(r.v)) || st.x.find((a) => a.type === r.v.type && a.uid === r.v.uid && a.pilot === r.v.pilot);
        if (!act) continue;
        const nx = g.rec[i + 1];
        const mine = { a: act, force: act.type === 'attack' && nx && nx.p === p && nx.k === 'c' && nx.v && nx.v.length === 1 ? nx.v[0] : undefined };
        const real = st.x.filter((a) => !a.manual && !/^manual/.test(a.type));
        const g2 = st.g;
        g2.replaying = false;
        const row = { i, round: g2.G.round, bases: g2.G.players.map((P) => Math.max(0, (P.base.card.h || 30) - P.base.damage)), mine };
        row.text = R.describe(g2, p, mine);
        // 找其他走法：快速推演選出最好的 3 個
        let alts = [];
        if (real.length > 1) {
          const rt = SWU.engineRT.get(); SWU.engineRT.set(st.rt);
          let s = null;
          try { s = await H.search(g2, p, real, { rollout: 1, top: 8, h2: true, cheat: true, simPass: true, tA: 1500, tB: 3000 }); } catch (e) {} finally { SWU.engineRT.set(rt); }
          H.cfg = cfg;
          if (s && s.scored) alts = best3(s.scored, bare(mine.a) + '|' + mine.force, 3);
        }
        const vs = [mine, ...alts];
        const r1 = await H.mcEval(g2, p, vs, { kind: 'a', K: K1, ms: 4000 });
        if (!r1) continue;
        row.win = r1[0].w;
        let b = -1;
        for (let k = 1; k < vs.length; k++) if (b < 0 || val(r1[k]) > val(r1[b])) b = k;
        // 差很多才再驗一次：用全新的亂數、更多局，只採用第二次的數字（避免剛好運氣好）
        if (b > 0 && r1[b].w - r1[0].w >= 0.12) {
          const r2 = await H.mcEval(g2, p, [mine, vs[b]], { kind: 'a', K: K2, k0: 500, ms: 7000 });
          if (r2) {
            row.win = r2[0].w;
            row.better = { v: vs[b], text: R.describe(g2, p, vs[b]), win: r2[1].w };
            row.loss = r2[1].w - r2[0].w;
            if (row.loss >= 0.12) out.bad.push(row);
          }
        }
        out.steps.push(row);
      }
      out.done = true;
      out.bad.sort((x, y) => y.loss - x.loss);
      opt.tick && opt.tick(steps.length, steps.length, out);
      return out;
    } finally { H.cfg = cfg0; }
  };
})();
