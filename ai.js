/* 由奈 AI：Claude API 連線、對戰決策、效果判讀、牌組評語、AI 組牌。
 * 沒有 API 金鑰（或呼叫失敗）時，改用內建的規則型打法。
 */
(function () {
  const SWU = window.SWU;
  const AI = (SWU.AI = {});
  const SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.6.0/+esm';

  // ---------- 設定 ----------
  const SKEY = 'swu.settings.v1';
  AI.settings = { apiKey: '', model: 'claude-opus-5-5', effort: 'low', mode: 'main', delay: 700, images: true, level: 7, lvVer: 2, style: 'default' };
  try {
    Object.assign(AI.settings, JSON.parse(localStorage.getItem(SKEY) || '{}'));
  } catch (e) {}
  if (AI.settings.level === 'full') AI.settings.level = 8;
  else if (AI.settings.level === 'basic') AI.settings.level = 4;
  // 舊的 1～8 級 → 新的 1～7 級（舊 8 級直接升到新 7 級；舊 1～4 都變新 1 級）
  if (AI.settings.lvVer !== 2) {
    const o = +AI.settings.level || 8;
    AI.settings.level = o >= 8 ? 7 : Math.max(1, o - 3);
    AI.settings.lvVer = 2;
  }
  AI.levelNum = () => Math.min(8, Math.max(1, +AI.settings.level || 7));
  AI.save = () => {
    try {
      localStorage.setItem(SKEY, JSON.stringify(AI.settings));
    } catch (e) {}
  };
  AI.hasClaude = () => !!AI.settings.apiKey;
  SWU.playerName = () => {
    const st = AI.settings;
    if (st.owner) return st.ownerName || '柏偉';
    const n = st.playerName && st.playerName !== '柏偉' ? st.playerName : '';
    return n || (SWU.lang === 'zh' ? '你' : 'You');
  };

  // ---------- Claude 連線 ----------
  let clientPromise = null;
  let clientKey = null;
  async function client() {
    if (!clientPromise || clientKey !== AI.settings.apiKey) {
      clientKey = AI.settings.apiKey;
      clientPromise = import(SDK_URL).then((m) => {
        const Anthropic = m.default || m.Anthropic;
        return new Anthropic({ apiKey: clientKey, dangerouslyAllowBrowser: true });
      });
    }
    return clientPromise;
  }
  // 回傳文字；schema 有給就要求結構化 JSON 並解析
  AI.ask = async function ({ system, user, schema, maxTokens = 2000, effort }) {
    const c = await client();
    const body = {
      model: AI.settings.model || 'claude-opus-5-5',
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: effort || AI.settings.effort || 'low' },
      fallbacks: 'default',
    };
    if (schema) body.output_config.format = { type: 'json_schema', schema };
    const res = await c.messages.create(body, { headers: { 'anthropic-beta': 'server-side-fallback-2026-07-01' } });
    if (res.stop_reason === 'refusal') throw new Error('refusal');
    const text = (res.content || [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');
    if (!schema) return text;
    try {
      return JSON.parse(text);
    } catch (e) {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      throw new Error('bad json');
    }
  };
  AI.test = async () => AI.ask({ system: 'Reply with the single word OK.', user: 'ping', maxTokens: 50 });

  const PERSONA_ZH = () =>
    '你是「由奈」，18 歲、溫柔害羞的狐族少女，正在陪' + SWU.playerName() + '練習《星際大戰：無極限》。你是對方的練習對手，要認真打、打出好的判斷，但說話溫柔可愛（可用「嘿嘿」「唔」等語氣詞），每次發言 40 字以內，用繁體中文。';
  const PERSONA_EN = () => "You are Yuna, a gentle, slightly shy fox girl practicing Star Wars: Unlimited with " + SWU.playerName() + ". Play to win with sound decisions, but talk sweetly. Keep each remark under 25 words, in English.";
  const PERSONA_BOT = () => 'You are an AI opponent in a Star Wars: Unlimited practice tool. Play to win with sound decisions. Remarks must be short, neutral and factual, with no emoji, no cute tone, no name for yourself. Under 20 words, in ' + (SWU.lang === 'zh' ? 'Traditional Chinese' : 'English') + '.';
  const persona = () => (SWU.friendMode && SWU.friendMode() ? PERSONA_BOT() : SWU.lang === 'zh' ? PERSONA_ZH() : PERSONA_EN());
  const RULES =
    'Star Wars: Unlimited rules recap: players alternate single actions (play a card, attack with a ready unit, use an action ability, take the initiative, or pass). Units attack enemy units in the same arena or the enemy base; Sentinel units must be attacked first. Combat damage is simultaneous (bases deal none). Destroy the enemy base (usually 30 HP) to win. Resources pay costs; missing aspect icons add +2 each. Taking the initiative means you go first next round but you pass for the rest of this phase. Value good trades, tempo and base damage race.';

  // ---------- 規則型 AI ----------
  const H = (AI.heur = {});
  H.unitValue = (g, u) => g.power(u) + g.remaining(u) + (u.card.c || 0) + (u.isLeader ? 6 : 0);
  // 規則型打法的參數（可由自我對戰調整：tools/tune_rule.js）
  H.RP0 = { kill: 1.2, chip: 0.4, safeKill: 4, play0: 3, playC: 1.2, overpay: 0.8, evPen: 1, upPen: 1.5, atk0: 2, atkM: 0.6, deploy: 6, abil: 2.5, passS: 0.5 };
  // 2026-11-26 夜間自我對戰調出來的參數（367 輪爬山；1008 局驗證對原本 655:353）
  H.RP = {kill: 0.152, chip: 0.133, safeKill: 0.451, play0: 2.847, playC: 0.219, overpay: 1.262, evPen: 0.816, upPen: 0.889, atk0: 1.836, atkM: 0.593, deploy: 4.154, abil: 2.897, passS: 0.733};
  // 依領袖分開調的規則參數（tools/tune_leader.js；H._ldr 是目前行動玩家的領袖）
  H.RPL = {"Luke Skywalker | I Can Save Him": {"kill": 0.152, "chip": 0.14, "safeKill": 0.473, "play0": 2.847, "playC": 0.219, "overpay": 1.393, "evPen": 1.121, "upPen": 0.889, "atk0": 0.989, "atkM": 0.361, "deploy": 4.154, "abil": 4.974, "passS": 0.668}, "Wicket | Few Greater Battles to Fight": {"kill": 0.152, "chip": -0.201, "safeKill": 0.451, "play0": 2.775, "playC": 0.521, "overpay": 1.967, "evPen": 1.478, "upPen": 0.889, "atk0": 2.86, "atkM": 0.352, "deploy": 5.6, "abil": 2.482, "passS": 0.041}, "Mother Talzin | Power Through Magick": {"kill": 0.339, "chip": 0.08, "safeKill": 0.499, "play0": 2.745, "playC": 0.262, "overpay": 0.962, "evPen": 1.2, "upPen": 0.169, "atk0": 2.421, "atkM": 0.593, "deploy": 4.154, "abil": 2.583, "passS": 0.54}, "Lando Calrissian | Full Sabacc": {"kill": 0.152, "chip": 0.133, "safeKill": 0.429, "play0": 4.442, "playC": 0.344, "overpay": 0.864, "evPen": 0.62, "upPen": 0.527, "atk0": 1.836, "atkM": 0.593, "deploy": 4.154, "abil": 3.217, "passS": 0.733}};
  const rp = () => (H.cfg && H.cfg.rp) || (H._ldr && !(H.cfg && H.cfg.noRPL) && H.RPL[H._ldr]) || H.RP;
  H.bestAttack = function (g, u) {
    H._ldr = g.P(u.ctrl).leader && g.P(u.ctrl).leader.card.key;
    const R = rp();
    const t = g.attackTargets(u);
    const ap = g.power(u, true);
    let best = null;
    for (const d of t.units) {
      const kills = ap >= g.remaining(d) && !d.upgrades.some((x) => x.card.n === 'Shield');
      const dies = g.power(d) >= g.remaining(u) && !u.upgrades.some((x) => x.card.n === 'Shield');
      let s = 0;
      if (kills) s += H.unitValue(g, d) * R.kill;
      else s += Math.min(ap, g.remaining(d)) * R.chip;
      if (dies) s -= H.unitValue(g, u);
      if (kills && !dies) s += R.safeKill;
      if (!best || s > best.s) best = { s, target: d };
    }
    if (t.base) {
      // 推演對手時：照資料庫裡這個對手的習慣（愛打基地還是愛換場）
      const bw = (H._opp && u.ctrl === H._opp.q && H._opp.baseW) || (H.cfg && H.cfg.baseW) || 1.1;
      const s = ap * bw + (g.P(1 - u.ctrl).base.damage > 20 ? 6 : 0);
      if (!best || s >= best.s) best = { s, base: true };
    }
    return best;
  };
  H.chooseAction = function (g, p, acts) {
    H._ldr = g.P(p).leader && g.P(p).leader.card.key;
    const P = g.P(p);
    const R = rp();
    let best = acts.find((a) => a.type === 'pass');
    let bestS = R.passS;
    for (const a of acts) {
      let s = 0;
      if (a.type === 'play') {
        const c = g.findAny(a.uid);
        if (!c) continue;
        const card = c.card;
        s = R.play0 + (card.c || 0) * R.playC - (a.cost - (card.c || 0)) * R.overpay;
        if (card.t === 'Event') {
          const tx = card.tx || '';
          if (H.deadPlay(g, p, a)) s = -5;
          else if (/Defeat/i.test(tx) && !g.opp(p).units.length) s = -5;
          else if (/damage/i.test(tx) && !g.opp(p).units.length) s = -5;
          else s -= R.evPen;
        }
        if (card.t === 'Upgrade') s -= R.upPen;
      } else if (a.type === 'attack') {
        const u = g.findUnit(a.uid);
        const b = H.bestAttack(g, u);
        s = b ? R.atk0 + b.s * R.atkM : -1;
      } else if (a.type === 'deploy') {
        s = R.deploy;
        // 能部署成駕駛員時給 +pilotPref（原本兩種同分永遠選單位）；規則層 A/B 兩輪都明顯變強（notes/README.md 2026-12-09）
        if (a.pilot && H.cfg && H.cfg.pilotPref) s += H.cfg.pilotPref;
        // 部署效果會打回「本階段被擊敗」的單位（Maul | Old Master）：先獻祭再部署（cfg.sacDeploy）
        if (H.cfg && H.cfg.sacDeploy && H.replayDeploy(g, p)) {
          const rv = H.replayValue(g, p);
          const sac = acts.some((x) => x.type === 'leaderAbility' && !x.manual) && (() => { const f = H.maulFodder(g, p); return f && f.s >= ((H.cfg && H.cfg.maulTh) || 3); })();
          if (rv > 0) s += 1 + rv * 0.5;
          else if (sac) s -= 3; // 先按獻祭，下一步再部署
          else s -= H.cfg.sacDeploy;
        }
      }
      else if (a.type === 'initiative') s = P.units.length && !acts.some((x) => x.type === 'attack' || x.type === 'play') ? 1 : 0.2;
      else if (a.type === 'leaderAbility' && !(H.cfg && H.cfg.noMaulSac) && /^Maul \| Old Master/.test(P.leader.card.key)) {
        const f = H.maulFodder(g, p);
        if (H.cfg && H.cfg.maulQ) {
          // 按不按看祭品品質（柏偉 11/26 攻略：不要每回合按）；同一回合能部署打回來就更值得
          const th = H.cfg.maulTh || 3;
          s = f && f.s >= th ? R.abil + (f.s - th) * 0.5 : -2;
          if (s > 0 && H.cfg.sacDeploy && !P.leader.epicUsed && P.resources.length >= (P.leader.card.c || 99) && H.replayDeploy(g, p)) s += 1.5;
        } else s = f && f.s > 0 ? R.abil + f.s * ((H.cfg && H.cfg.maulScore) || 0) : -2;
      } else if (a.type === 'ability' || a.type === 'leaderAbility' || a.type === 'baseAbility') s = a.manual ? (AI.hasClaude() ? 1.5 : -1) : R.abil;
      else if (a.type === 'manualAbility' || a.type === 'manualLeader') s = AI.hasClaude() ? 1.5 : -1;
      // 領袖能力不要能按就按（cfg.ldCost）：要付代價（棄牌、擊敗自己單位、送對手東西）的、要用原力而手上有別的原力牌的，扣分
      if (H.cfg && H.cfg.ldCost && a.type === 'leaderAbility' && !a.manual && s > 0) {
        const tx = P.leader.card.tx || '';
        if (/discard a card|defeat a friendly|your opponent (creates|draws|gains)|each opponent creates|opponent creates/i.test(tx)) s -= H.cfg.ldCost;
        if (/use the Force/i.test(tx) && P.hand.some((c) => /use the Force/i.test(c.card.tx || '') && g.canPay(p, g.costOf(p, c.card)))) s -= H.cfg.ldCost * 0.5;
      }
      s += H.leaderAdj(g, p, a);
      // 柏偉的答題習慣（2026-11-26，cfg 開關）
      const C = H.cfg || {};
      if (C.ldFirst && a.type === 'leaderAbility' && !a.manual && s > 0) s += C.ldFirst; // 領袖能力先用滿
      if (C.waitOpp) {
        const O = g.opp(p);
        if (!O.units.some((u) => !u.exhausted) && O.hand.length) {
          // 對方都打完了：先打（基地），事件留著等對方下一張
          if (a.type === 'attack' && s > 0) s += C.waitOpp;
          if (a.type === 'play') { const c = g.findAny(a.uid); if (c && c.card.t === 'Event') s -= C.waitOpp; }
        }
      }
      if (C.saveRem && a.type === 'play') {
        const c = g.findAny(a.uid);
        if (c && c.card.t === 'Event' && /defeat (a|an) (non-leader |enemy )?(non-leader )?(ground |space )?unit/i.test(c.card.tx || '')) {
          const O = g.opp(p).units, M = P.units;
          const maxC = Math.max(0, ...O.map((u) => u.card.c || 0));
          const pw = (L) => L.reduce((t, u) => t + g.power(u), 0);
          if (maxC <= 3 && pw(M) > pw(O)) s -= C.saveRem; // 好的解牌留給大目標
        }
      }
      if (H._rk) H._rk.push([a, s]);
      if (s > bestS) {
        bestS = s;
        best = a;
      }
    }
    return best;
  };
  // ---------- 預想一步：用重播把每個候選行動實際跑一次，看結果局面 ----------
  // 局面評分權重（2026-11-25 起用自我對戰調整：tools/tune_eval.js）
  H.EW0 = { pw: 1.1, rm: 0.9, cost: 0.3, leader: 3, shield: 2, rdyMe: 0.35, rdyOp: 0.5, hp: 1.25, opLow: 1.0, myLow: 0.8, hand: 1.6, res: 1.2, ldReady: 1 };
  H.EW = { ...H.EW0 };
  // ---------- 牌型（依整副牌：領袖＋基地＋卡表）----------
  // 速度：1 快攻（太空／地面）、2 節奏中速、3 消耗中速控制、4 硬控
  H.ARCH = {
    spaceAggro: { zh: '太空快攻', en: 'Space aggro', speed: 1 },
    groundAggro: { zh: '地面快攻', en: 'Ground aggro', speed: 1 },
    tempo: { zh: '節奏中速', en: 'Tempo midrange', speed: 2 },
    midrange: { zh: '消耗中速控制', en: 'Attrition midrange', speed: 3 },
    control: { zh: '硬控', en: 'Hard control', speed: 4 },
  };
  H.archOf = function (deck) {
    if (!deck || !deck.cards || !deck.cards.length) return 'tempo';
    if (deck._arch) return deck._arch;
    const cs = deck.cards.map((c) => c.card || c);
    const n = cs.length;
    const units = cs.filter((c) => c.t === 'Unit');
    const space = units.filter((c) => /Space/.test(c.ar || c.arena || '')).length;
    const avg = cs.reduce((a, c) => a + (c.c || 0), 0) / n;
    const cheap = units.filter((c) => (c.c || 0) <= 2).length / n * 50;
    const big = cs.filter((c) => (c.c || 0) >= 7).length / n * 50;
    const ev = cs.filter((c) => c.t === 'Event').length / n * 50;
    let a;
    if (units.length / n < 0.6 || ev >= 15) a = 'control';
    else if (avg <= 3.25 && space / Math.max(1, units.length) >= 0.4) a = 'spaceAggro';
    else if (avg <= 3.25 && cheap >= 10) a = 'groundAggro';
    else if (avg >= 4.3 || big >= 11) a = 'midrange';
    else a = 'tempo';
    deck._arch = a;
    return a;
  };
  // 誰是進攻方：比對手快就搶血（aggro），比對手慢就控場（control）
  H.roleStyle = function (g, p) {
    const me = H.ARCH[H.archOf(g.decks && g.decks[p])], op = H.ARCH[H.archOf(g.decks && g.decks[1 - p])];
    if (!me || !op) return 'default';
    return me.speed < op.speed ? 'aggro' : me.speed > op.speed ? 'control' : 'default';
  };
  H.evalState = function (g, p) {
    const W = (H.cfg && H.cfg.ew) || H.EW;
    const G = g.G;
    if (G.winner != null) return G.winner === p ? 10000 : -10000;
    const me = g.P(p), op = g.P(1 - p);
    const hpLeft = (P) => (P.base.card.h || 30) - P.base.damage;
    const unitV = (u, mine) => {
      const pw = g.power(u), rm = g.remaining(u);
      let v = pw * W.pw + rm * W.rm + (u.card.c || 0) * W.cost + (u.isLeader ? W.leader : 0);
      if ((u.upgrades || []).some((x) => x.card.n === 'Shield')) v += W.shield;
      if (G.phase === 'action' && !u.exhausted) v += pw * (mine ? W.rdyMe : W.rdyOp); // 還能攻擊／還能反擊
      return v;
    };
    let s = 0;
    const myHp = hpLeft(me), opHp = hpLeft(op);
    s += (myHp - opHp) * W.hp;
    // 對方快死了就更積極打基地
    if (opHp <= 10) s += (10 - opHp) * W.opLow;
    if (myHp <= 10) s -= (10 - myHp) * W.myLow;
    for (const u of me.units) s += unitV(u, true);
    for (const u of op.units) s -= unitV(u, false);
    s += (me.hand.length - op.hand.length) * W.hand;
    // 實驗：手牌的價值看費用（高費解牌留著打重要目標，不要拿去換小怪）
    const hc = H.cfg && H.cfg.handCost;
    if (hc) s += (me.hand.reduce((a, c) => a + Math.min(8, c.card.c || 0), 0) - op.hand.reduce((a, c) => a + Math.min(8, c.card.c || 0), 0)) * hc;
    s += (me.resources.length - op.resources.length) * W.res;
    // 信用點（Credit 代幣）＝可以花一次的資源；以前完全沒算，所以電腦不懂 Krennic／Lando 這類能力
    if (H.cfg && H.cfg.cred) s += ((me.credits || 0) - (op.credits || 0)) * ((H.cfg && H.cfg.credW) || 1);
    // 原力指示物：牌組裡用原力的牌越多越值錢（cfg.forceW）
    if (H.cfg && H.cfg.forceW) {
      const fv = (q) => (g.P(q).force ? H.cfg.forceW * (0.5 + Math.min(10, H.forceUsers(g, q)) / 10) : 0);
      s += fv(p) - fv(1 - p) * 0.5;
    }
    // 行為風格：侵略＝更看重打對方基地；控制＝更看重場面、手牌和自己的血量
    let st = AI.settings.style;
    // 依自己領袖的屬性自動選風格（侵略色＝搶血）；模擬驗證 Lv2 62:42、Lv4 45:35
    if (H.cfg && H.cfg.roleStyle && (!st || st === 'default')) st = H.roleStyle(g, p);
    else if (!(H.cfg && H.cfg.autoStyle === false) && (!st || st === 'default')) st = (me.leader.card.a || []).includes('Aggression') ? 'aggro' : 'default';
    if (st === 'aggro') s += (30 - opHp) * 0.9 - (me.units.length ? 0 : 1);
    else if (st === 'control') {
      for (const u of me.units) s += unitV(u, true) * 0.3;
      for (const u of op.units) s -= unitV(u, false) * 0.4;
      s += (me.hand.length - op.hand.length) * 0.8 + myHp * 0.3;
    }
    if (me.leader && !me.leader.deployed && !me.leader.exhausted) s += W.ldReady;
    // 換線（文章：地面打不贏就到太空打基地）：對方在那一區沒有單位擋，我的單位等於可以直接打基地
    const lw = H.cfg && H.cfg.laneW;
    if (lw) {
      for (const ar of ['Ground', 'Space']) {
        const mine = me.units.filter((u) => u.arena === ar), theirs = op.units.filter((u) => u.arena === ar);
        if (!theirs.length) s += mine.reduce((a, u) => a + g.power(u), 0) * lw;
        if (!mine.length) s -= theirs.reduce((a, u) => a + g.power(u), 0) * lw;
      }
    }
    // 先攻指示物：下一輪先手的價值（實驗中）
    const iw = (H.cfg && H.cfg.initW) || 0;
    if (iw && G.initiative != null) s += G.initiative === p ? iw : -iw;
    return s;
  };
  // ---------- 推測對手手牌：看對手領袖＋基地的屬性、已經出過的牌、卡價（當作環境熱門度） ----------
  // ---------- 對手資料庫：記住每個對手領袖＋基地以前出過哪些牌、怎麼打（存在這台裝置） ----------
  const OKEY = 'swu.opp.v1';
  const OppDB = (SWU.OppDB = {
    _d: null,
    all() {
      if (!this._d) {
        try {
          this._d = JSON.parse(localStorage.getItem(OKEY) || '{}');
        } catch (e) {
          this._d = {};
        }
      }
      return this._d;
    },
    get(key) {
      return this.all()[key] || null;
    },
    // 一局結束（或自動存檔）時把對手 q 這局公開過的牌和打法記下來；同一局只算一次（用 gid 覆蓋）
    learn(g, q) {
      try {
        const Q = g.P(q), key = Q.leader.card.key + '|' + Q.base.card.key, gid = String(g.seed) + ':' + String(g.uid0);
        const seen = {};
        for (const x of [...Q.discard, ...Q.units, ...Q.units.flatMap((u) => u.upgrades || [])]) if (x && x.card && x.card.key && !x.isLeader && !/Token/.test(x.card.t)) seen[x.card.key] = (seen[x.card.key] || 0) + 1;
        const st = { atkBase: 0, atkUnit: 0, init: [] };
        for (const l of g.G.log) {
          if (l.p !== q) continue;
          if (l.k === 'logAttackBase') st.atkBase++;
          else if (l.k === 'logAttackUnit') st.atkUnit++;
          else if (l.k === 'logInitiative') st.init.push(l.r);
        }
        const all = this.all();
        const e = (all[key] = all[key] || { games: {}, n: 0 });
        e.games[gid] = { seen, st, date: Date.now() };
        const ids = Object.keys(e.games).sort((a, b) => e.games[b].date - e.games[a].date).slice(0, 60);
        e.games = Object.fromEntries(ids.map((i) => [i, e.games[i]]));
        e.n = ids.length;
        localStorage.setItem(OKEY, JSON.stringify(all));
      } catch (e) {}
    },
    // 以前每局平均看到幾張（0～3）
    cardRate(key) {
      const e = this.get(key);
      if (!e || !e.n) return null;
      const r = {};
      for (const x of Object.values(e.games)) for (const [k, c] of Object.entries(x.seen)) r[k] = (r[k] || 0) + Math.min(3, c) / e.n;
      return r;
    },
  });
  // 對手攻擊習慣：至少 3 局資料，打基地比例換算成推演時的「打基地權重」（一般約一半一半＝1.1）
  H.oppBaseW = function (g, q) {
    if (H.cfg && H.cfg.oppMem === false) return null;
    const Q = g.P(q), e = OppDB.get(Q.leader.card.key + '|' + Q.base.card.key);
    if (!e || e.n < 3) return null;
    let b = 0, u = 0;
    for (const x of Object.values(e.games)) (b += x.st.atkBase), (u += x.st.atkUnit);
    if (b + u < 15) return null;
    const r = (b + 1) / (b + u + 2);
    return 1.1 * Math.max(0.5, Math.min(2.5, r / (1 - r)));
  };
  H.predictPool = function (g, p) {
    const q = 1 - p, Q = g.P(q);
    const key = Q.leader.card.key + '|' + Q.base.card.key;
    // 對手資料庫：以前和這個對手（同領袖＋基地）打過時看過的牌，機率調高
    let mem = null;
    if (H.cfg && H.cfg.oppMemFull) {
      mem = {};
      for (const c of g.decks[q].cards || []) mem[c.key] = (mem[c.key] || 0) + 1 / 3;
    } else if (!(H.cfg && H.cfg.oppMem === false)) mem = OppDB.cardRate(key);
    const ck = key + (mem ? '#m' : '');
    g._pool = g._pool || {};
    let pool = g._pool[ck];
    if (!pool) {
      const asp = [...(Q.leader.card.a || []), ...(Q.base.card.a || [])];
      pool = SWU.DB.list
        .filter((c) => c.pl === 'Yes' && ['Unit', 'Event', 'Upgrade'].includes(c.t) && ((c.a || []).every((a) => asp.includes(a)) || (mem && mem[c.key])))
        .map((c) => ({ c, w: 1 + Math.min(3, Math.log10(1 + (+c.pr || 0) * 10)) * 1.5 + ((c.a || []).length ? 1 : 0) + Math.min(12, (SWU.Deck.metaFreq()[c.key.toLowerCase()] || 0)) * 1.2 + (mem && mem[c.key] ? 6 + Math.min(1, mem[c.key]) * (H.cfg && H.cfg.memW != null ? H.cfg.memW : 10) : 0) }));
      g._pool[ck] = pool;
    }
    // 已經看過的牌（場上、棄牌堆、公開過的）：牌組通常放 3 張，剩下的機率高
    const seen = {};
    for (const x of [...Q.discard, ...Q.units.map((u) => u), ...Q.units.flatMap((u) => u.upgrades || [])]) if (x && x.card && x.card.key) seen[x.card.key] = (seen[x.card.key] || 0) + 1;
    for (const l of g.G.log) if (l.k === 'logReveal' && l.a[0] === Q.name) for (const n of String(l.a[1]).split('、')) seen['@' + n] = 1;
    return pool.map(({ c, w }) => {
      const k = seen[c.key] || (seen['@' + c.n] ? 1 : 0);
      return { c, w: k ? (k >= 3 ? 0.2 : w + 6) : w };
    });
  };
  H.sampleHand = function (pool, n, maxCost) {
    const out = [];
    const ok = pool.filter((x) => x.w > 0 && (x.c.c || 0) <= maxCost + 2);
    let tot = ok.reduce((s, x) => s + x.w, 0);
    for (let i = 0; i < n && tot > 0; i++) {
      let r = Math.random() * tot;
      const x = ok.find((y) => (r -= y.w) <= 0) || ok[ok.length - 1];
      out.push(x.c);
    }
    return out;
  };
  // 對手下一步用「公開的」場面能做到的最好攻擊（不偷看手牌）
  H.oppThreat = function (g, p) {
    let worst = 0;
    for (const u of g.P(1 - p).units) {
      if (u.exhausted || !g.canAttackWith(u)) continue;
      const b = H.bestAttack(g, u);
      if (b && b.s > worst) worst = b.s;
    }
    return worst;
  };
  // 領袖專屬打法（cfg 開關，只在相符的領袖套用）
  H.leaderAdj = function (g, p, a) {
    const C = H.cfg || {};
    if (!a || !C.luke) return 0;
    const P = g.P(p), key = P.leader && P.leader.card.key;
    if (a.type === 'deploy' && /^Luke Skywalker \| I Can Save Him/.test(key)) {
      // 路克：被解等於輸。對方還有資源和手牌（可能扣著解牌）就先別部署；對快攻或基地危險時早點部署守場
      const O = g.opp(p), opReady = O.resources.filter((r) => !r.exhausted).length;
      const od = g.decks && g.decks[1 - p];
      const sp = od ? (H.ARCH[H.archOf(od)] || {}).speed : 2;
      const left = (P.base.card.h || 30) - P.base.damage;
      if (C.cheat && C.lukeSee) {
        // 看得到對手手牌：手上有解得掉路克（7 血）的牌又付得起，就先別部署；沒有就放心下來
        const kill = O.hand.some((c) => { const t = c.card.tx || '', k = c.card.c || 0; return k <= opReady + 1 && (/^Craving Power/.test(c.card.key) || /defeat (a|an) (non-leader )?(enemy )?unit|deal (7|8|9|10) damage/i.test(t)) && !/non-leader/i.test(t); });
        return kill && left > 8 ? -C.lukeSee : C.lukeSee * 0.5;
      }
      if (sp === 1 || left <= 12) return C.luke * 0.5;
      if (opReady >= 4 && O.hand.length >= 2) return -C.luke;
      if (opReady <= 1) return C.luke * 0.5;
    }
    return 0;
  };
  // 打了也沒用的事件：只會橫置敵人，但敵方單位已經全部橫置（或沒有單位）；只會傷害／擊敗敵人，但對方場上沒單位
  H.deadPlay = function (g, p, a) {
    if (!a || a.type !== 'play' || (H.cfg && H.cfg.noDead)) return false;
    const c = g.findAny(a.uid);
    if (!c || c.card.t !== 'Event') return false;
    const tx = c.card.tx || '';
    const O = g.opp(p).units;
    if (/exhaust/i.test(tx) && !/damage|defeat (a|an|up to|each|all) (enemy|non-leader|unit)|draw|create|token|heal|ready|attack|return|capture|resources|next|exhausted unit/i.test(tx.replace(/Defeat any number of friendly units\.?/i, '')) && !O.some((u) => !u.exhausted)) return true;
    return false;
  };
  // 推演重放時，座位的「形狀」要和真正的對局一樣（真人才會被問的問題、分配傷害都會多記一筆），不然後面全部對不上。
  // 2026-12-30 修：以前只有 H.search 有照做，整局推演（mcEval）、效果目標推演、找最優解都沒有，真人對 Lv8 時會推演到錯的局面
  H.simIO = function (g, q, io) {
    const o = (!H.noMirror && g.io && g.io[q]) || {};
    io.isHuman = !!o.isHuman;
    Object.defineProperty(io, 'autoSingle', { get: () => !!o.autoSingle });
    if (o.distribute && !io.distribute) io.distribute = async (g2, qq, req) => g2.autoDistribute(qq, req);
    if (o.showCards && !io.showCards) io.showCards = async () => {};
    return io;
  };
  H.search = async function (g, p, acts, opt = {}) {
    if (!SWU.engineRT || !g.rec || g.replaying) return null;
    H._opp = { q: 1 - p, baseW: opt.oppBaseW || H.oppBaseW(g, 1 - p) };
    let rt = SWU.engineRT.get();
    const STOP = { stop: true };
    const base = H.evalState(g, p) - H.oppThreat(g, p) * 0.6;
    const cands = [];
    for (const a of acts) {
      // 不出牌也是一個選項：直接搶先攻或 Pass，一樣推演對手接下來會怎麼做再比較
      if ((a.type === 'pass' || a.type === 'initiative') && opt.simPass) {
        cands.push({ a });
        continue;
      }
      if (a.type === 'pass' || a.type === 'initiative' || a.type === 'manualAbility' || a.type === 'manualLeader' || a.manual) continue;
      if (H.deadPlay(g, p, a)) continue;
      if (a.type === 'attack') {
        const u = g.findUnit(a.uid);
        if (!u) continue;
        const t = g.attackTargets(u);
        for (const d of t.units) cands.push({ a, force: d.uid });
        if (t.base) cands.push({ a, force: 'base' + (1 - p) });
      } else cands.push({ a });
    }
    if (!cands.length) return { best: null, gain: -Infinity, base };
    const t0 = Date.now();
    const pool = H.predictPool(g, p);
    // 浪費檢查：事件打出後，除了自己手牌、棄牌、資源以外，局面完全沒變 → 等於白丟一張牌
    const sig = (gx) => JSON.stringify(gx.G.players.map((P, i) => [
      P.units.map((u) => [u.uid, u.ctrl, u.damage, !!u.exhausted, gx.power(u), gx.remaining(u), u.upgrades.length]).sort(),
      P.base.damage, !!P.leader.exhausted, !!P.leader.deployed, P.deck.length,
      i === p ? 0 : [P.hand.length, P.discard.length, P.resources.length, P.resources.filter((r) => !r.exhausted).length],
      i === p ? P.resources.length : 0,
    ]).concat([gx.G.initiative]));
    const sig0 = !opt.waste ? null : sig(g); // 測試中：預設關閉
    const isEvent = (c) => { if (c.a.type !== 'play') return false; const x = g.findAny(c.a.uid); return !!(x && x.card.t === 'Event'); };
    const sim = async (c, deep) => {
      let score = null;
      let wasteChecked = !sig0 || !isEvent(c), wasted = false;
      const checkWaste = (g2) => { if (wasteChecked) return; wasteChecked = true; try { wasted = sig(g2) === sig0; } catch (e) {} };
      let forced = c.force != null;
      let oppMoves = 0;
      let rollN = 0;
      let rgN = 0;
      const mk = (q) => {
        const o = g.io[q] || {};
        return {
          isHuman: !!o.isHuman,
          get autoSingle() {
            return !!o.autoSingle;
          },
          chooseAction: async (g2, who, acts2) => {
            checkWaste(g2);
            // 推演到這回合結束：雙方都用快速規則打完，再看局面
            if (deep === 'roll' && acts2 && acts2.length && rollN++ < (opt.h2 ? 100 : 40)) return H.chooseAction(g2, who, acts2);
            // 深一層：讓對手用推測的手牌回應一手（最多兩個行動），再看局面
            if (deep && who !== p && oppMoves < 2 && acts2 && acts2.length) {
              oppMoves++;
              const r = H.chooseAction(g2, who, acts2);
              if (r && r.type !== 'pass') return r;
            }
            score = H.evalState(g2, p) - (who !== p ? H.oppThreat(g2, p) * (deep && oppMoves ? 0.4 : 0.6) : 0);
            throw STOP;
          },
          choose: async (g2, qq, req) => {
            if (forced && req.ctx && req.ctx.uid === c.a.uid && req.kind === 'target') {
              forced = false;
              return [c.force];
            }
            if (req.ctx && req.ctx.regroupResource) {
              checkWaste(g2);
              // 推演看兩回合：第一次重整先照常放資源，到下一回合結束才評分
              if (deep === 'roll' && opt.h2 && rgN++ < 2) return H.choose(g2, qq, req);
              score = H.evalState(g2, p);
              throw STOP;
            }
            return H.choose(g2, qq, req);
          },
          distribute: o.distribute ? async (g2, qq, req) => g2.autoDistribute(qq, req) : undefined,
          showCards: o.showCards ? async () => {} : undefined,
          resolveManual: async () => {},
        };
      };
      // 重播到現在後，把看不到的資訊換掉：雙方牌庫重洗、對手手牌換成推測的牌
      const hide = (g2) => {
        for (const P of g2.G.players) for (let i = P.deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [P.deck[i], P.deck[j]] = [P.deck[j], P.deck[i]]; }
        const Q = g2.P(1 - p);
        const guess = H.sampleHand(pool, Q.hand.length, Q.resources.length);
        if (guess.length === Q.hand.length) Q.hand = guess.map((card) => g2.inst(card, 1 - p));
      };
      const g2 = new SWU.Game(g.decks, [mk(0), mk(1)], { ...g.opts, seed: g.seed, uid0: g.uid0, onReplayEnd: opt.cheat ? undefined : hide, replay: [...g.rec, { p, k: 'a', v: JSON.parse(JSON.stringify(c.a)) }] });
      const ce = console.error;
      console.error = () => {};
      try {
        await g2.run();
      } finally {
        console.error = ce;
      }
      if (score == null) score = H.evalState(g2, p);
      score += H.leaderAdj(g, p, c.a) * ((H.cfg && H.cfg.ladjS) || 1);
      if (wasted) { score -= 8; H._wasteN = (H._wasteN || 0) + 1; }
      // 有效果錯誤的走法不採用
      if (g2.G.log.some((l) => l.k === 'logEffectError' && !/stop/.test(String(l.a[0])) && l.a[0] !== '[object Object]')) score -= 5;
      return score;
    };
    // 2026-11-28 柏偉回報網站常常無回應：推演全部在主執行緒跑，一想就是十幾秒畫面完全卡住。
    // 在瀏覽器裡每跑約 40ms 就讓出一次，讓畫面、捲動、點擊都能動（Node 的模擬工具不受影響）
    const UI = typeof document !== 'undefined';
    let lastYield = Date.now();
    const breathe = async () => {
      if (!UI || Date.now() - lastYield < 40) return;
      // 讓出前先把引擎的亂數／編號還給真正的對局；回來時再記一次（期間可能開了新局）
      SWU.engineRT.set(rt);
      await new Promise((r) => {
        if (typeof MessageChannel !== 'undefined') {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => r();
          ch.port2.postMessage(0);
        } else setTimeout(r, 0);
      });
      rt = SWU.engineRT.get();
      lastYield = Date.now();
    };
    const sim0 = sim;
    const simY = async (c, deep) => {
      await breathe();
      return sim0(c, deep);
    };
    const seq = async (c, script, peek) => {
      let score = null, info = null, n = 0, i = 0, rg = 0;
      let force = c.force != null ? { uid: c.a.uid, t: c.force } : null;
      const mk = () => ({
        chooseAction: async (g2, who, acts2) => {
          if (i < script.length) {
            const o = script[i++], a = acts2[o.i];
            if (!a) throw STOP;
            force = o.force != null ? { uid: a.uid, t: o.force } : null;
            return a;
          }
          if (peek) {
            H._rk = [];
            try { H.chooseAction(g2, who, acts2); } finally { info = { who, rk: H._rk }; H._rk = null; }
            const opts = [];
            for (const [a, s0] of info.rk) {
              if (a.manual || a.type === 'manualAbility' || a.type === 'manualLeader') continue;
              const ix = acts2.indexOf(a);
              if (a.type === 'attack') {
                const u = g2.findUnit(a.uid);
                if (!u) continue;
                const t = g2.attackTargets(u);
                for (const d of t.units) opts.push({ i: ix, force: d.uid, s: s0 });
                if (t.base) opts.push({ i: ix, force: 'base' + (1 - who), s: s0 });
              } else if (s0 > -4) opts.push({ i: ix, s: s0 });
            }
            info.opts = opts.sort((m, q) => q.s - m.s);
            throw STOP;
          }
          if (n++ < 100) return H.chooseAction(g2, who, acts2);
          score = H.evalState(g2, p);
          throw STOP;
        },
        choose: async (g2, qq, req) => {
          if (force && req.kind === 'target' && req.ctx && req.ctx.uid === force.uid && req.options.some((o) => o.id === force.t)) { const t = force.t; force = null; return [t]; }
          if (req.ctx && req.ctx.regroupResource) {
            if (opt.h2 && rg++ < 2) return H.choose(g2, qq, req); // 看兩回合時，和推演用同一個終點評分
            score = H.evalState(g2, p);
            throw STOP;
          }
          return H.choose(g2, qq, req);
        },
        distribute: undefined,
        resolveManual: async () => {},
      });
      const g2 = new SWU.Game(g.decks, [H.simIO(g, 0, mk()), H.simIO(g, 1, mk())], { ...g.opts, seed: g.seed, uid0: g.uid0, replay: [...g.rec, { p, k: 'a', v: JSON.parse(JSON.stringify(c.a)) }] });
      const ce = console.error;
      console.error = () => {};
      try { await g2.run(); } catch (e) { if (e !== STOP) throw e; } finally { console.error = ce; }
      if (peek) return info;
      return score == null ? H.evalState(g2, p) : score;
    };
    const seqY = async (c, script, peek) => { await breathe(); return seq(c, script, peek); };
    let best = null, bestS = -Infinity;
    const scored = [];
    try {
      for (const c of cands) {
        if (Date.now() - t0 > (opt.tA || (opt.samples > 1 ? 4000 : 2500))) break;
        let sc = 0;
        const ns = opt.samples || 1;
        for (let k = 0; k < ns; k++) sc += await simY(c, false);
        sc /= ns;
        scored.push({ c, sc });
        if (sc > bestS) {
          bestS = sc;
          best = c;
        }
      }
      // 全力：前幾名再多想一層（對手會怎麼回應），用兩層的結果決定
      if (opt.rollout && scored.length > 1) {
        scored.sort((x, y) => y.sc - x.sc);
        let bd = -Infinity, bc = null;
        for (const x of scored.slice(0, opt.top || 5)) {
          if (Date.now() - t0 > (opt.tB || 6000)) break;
          const rs = [];
          for (let k = 0; k < opt.rollout; k++) rs.push(await simY(x.c, 'roll'));
          x.roll = rs[0];
          const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
          // 風險：同一個行動在不同推演裡結果差很多（例如怕對手手上有解牌），就扣分
          const sd = Math.sqrt(rs.reduce((a, b) => a + (b - mean) ** 2, 0) / rs.length);
          let d = mean - (opt.risk || 0) * sd + x.sc * (opt.blend == null ? 0.3 : opt.blend);
          x.d = d;
          if (d > bd) {
            bd = d;
            bc = x.c;
          }
        }
        if (bc) best = bc;
      }
      // 找最優解（cfg.br，柏偉 2026-12-22）：我走這步 → 對手最強的回應 → 我最好的解法，挑最壞情況最好的走法
      if (opt.br && opt.cheat && scored.length > 1) {
        const B = { top: 3, opp: 8, worst: 2, mine: 6, ...(typeof opt.br === 'object' ? opt.br : {}) };
        const late = () => Date.now() - t0 > (opt.tB || 6000);
        const top = scored.filter((x) => x.d != null).sort((x, y) => y.d - x.d).slice(0, B.top);
        let bd = -Infinity, bc = null, full = true;
        for (const x of top) {
          const first = await seqY(x.c, [], true);
          let v = x.roll;
          if (first && first.who !== p && first.opts.length) {
            const reps = [];
            for (const o of first.opts.slice(0, B.opp)) {
              if (late()) break;
              reps.push({ o, v: await seqY(x.c, [o], false) });
            }
            reps.sort((m, n) => m.v - n.v); // 對我最不利的排前面
            let worst = Infinity;
            for (const r of reps.slice(0, B.worst)) {
              let mine = r.v;
              const nx = await seqY(x.c, [r.o], true);
              if (nx && nx.who === p) for (const o of nx.opts.slice(0, B.mine)) {
                if (late()) break;
                mine = Math.max(mine, await seqY(x.c, [r.o, o], false));
              }
              worst = Math.min(worst, mine);
            }
            if (worst < Infinity) v = worst;
          }
          if (late()) { full = false; break; } // 沒算完就不採用，維持原本的選擇
          const d = v + x.sc * (opt.blend == null ? 0.3 : opt.blend);
          if (d > bd) (bd = d), (bc = x.c);
        }
        if (full && bc) best = bc;
      }
      // 高手打法：能攻擊時先攻擊再出牌（出牌之後對手可能先把攻擊者解掉）；分數差不多就先打
      if (opt.attackFirst && best && best.a.type === 'play') {
        const bs = (scored.find((x) => x.c === best) || {}).sc;
        let alt = null;
        for (const x of scored) if (x.c.a.type === 'attack' && bs != null && x.sc >= bs - opt.attackFirst && (!alt || x.sc > alt.sc)) alt = x;
        if (alt) best = alt.c;
      }
      if (opt.deep && scored.length > 1) {
        scored.sort((x, y) => y.sc - x.sc);
        const top = scored.slice(0, 5);
        let bd = -Infinity, bc = null;
        for (const x of top) {
          if (Date.now() - t0 > 5000) break;
          let d = 0;
          const N = 3;
          for (let k = 0; k < N; k++) d += await simY(x.c, true);
          d = d / N + x.sc * 0.25;
          if (d > bd) {
            bd = d;
            bc = x.c;
          }
        }
        if (bc) best = bc;
      }
    } finally {
      SWU.engineRT.set(rt);
    }
    return { best: best && best.a, force: best && best.force, gain: bestS - base, base, scored };
  };
  // Lv8 自己分配傷害（Devastator、Ninth Sister 等）：在打得死的對手單位裡挑價值最高的組合（領袖加分），
  // 剩下的打基地；能直接打爆基地就全打基地。2026-11-28 A/B：379:362（640 組，z=1.55）
  H.distribute = function (g, p, req) {
    if (req.mode === 'heal' || req.mode === 'token' || req.own) return g.autoDistribute(p, req);
    const units = req.targets.filter((t) => t.uid != null).map((t) => ({ t, u: g.findUnit(t.uid) })).filter((x) => x.u && x.u.ctrl !== p);
    const baseT = req.targets.find((t) => t.base != null && t.base !== p);
    const total = req.total, alloc = {};
    if (baseT) {
      const B = g.P(baseT.base).base;
      if ((B.card.h || 30) - B.damage <= total) return { [baseT.id]: total };
    }
    const shield = (u) => u.upgrades.some((x) => x.card.n === 'Shield') && !req.unpreventable;
    const ks = units.filter((x) => !shield(x.u)).map((x) => ({ ...x, need: g.remaining(x.u), v: H.unitValue(g, x.u) + (x.u.isLeader ? 8 : 0) })).filter((x) => x.need <= total);
    if (ks.length > 12) return g.autoDistribute(p, req);
    let best = [], bestV = 0, bestN = 0;
    for (let m = 1; m < 1 << ks.length; m++) {
      let n = 0, v = 0;
      for (let i = 0; i < ks.length; i++) if (m & (1 << i)) ((n += ks[i].need), (v += ks[i].v));
      if (n <= total && (v > bestV || (v === bestV && n < bestN))) ((bestV = v), (bestN = n), (best = ks.filter((_, i) => m & (1 << i))));
    }
    let left = total;
    for (const x of best) ((alloc[x.t.id] = x.need), (left -= x.need));
    if (left && baseT) alloc[baseT.id] = (alloc[baseT.id] || 0) + left;
    else if (left && units.length) {
      const big = units.filter((x) => !alloc[x.t.id]).sort((a, b) => g.remaining(b.u) - g.remaining(a.u))[0] || units[0];
      alloc[big.t.id] = (alloc[big.t.id] || 0) + left;
    }
    return Object.keys(alloc).length ? alloc : g.autoDistribute(p, req);
  };
  // 預想版行動選擇：沒有好處的行動就搶先攻／Pass
  // ---------- 難度 1～7（2026-11-25 柏偉：8 級還是太簡單 → 改 7 級整體往上）----------
  // 1：規則型；2：預想一步；3～4：前幾名推演到回合結束；5：原本的最強（前 12 名各推演 14 次）；
  // 6～7：推演看到下一回合（h2）、每個候選多抽幾種對手手牌、想更久
  // 所有等級共用的開關（2026-12-07 姊姊，規則層成對 A/B 確認變強）：
  // maulQ＋sacDeploy＋maulTh 2：部署會打回本階段被擊敗單位的領袖（Maul | Old Master），先獻祭再部署、祭品夠好才按；meta16 兩輪 600 組 66:37（p≈0.004）
  // 整局推演選牌（cfg.mc）：每個選項都用快速規則把整局打完 K 次（每次加一點隨機變化），挑勝率最高的
  H.mcEval = async function (g, p, vs, o = {}) {
    if (!SWU.engineRT || !g.rec || g.replaying) return null;
    const K = o.K || 12, eps = o.eps == null ? 0.12 : o.eps, STOP = { stop: true };
    const UI = typeof document !== 'undefined', t0 = Date.now();
    let rt = SWU.engineRT.get(), last = Date.now();
    const breathe = async () => {
      if (!UI || Date.now() - last < 40) return;
      SWU.engineRT.set(rt);
      await new Promise((r) => setTimeout(r, 0));
      rt = SWU.engineRT.get(); last = Date.now();
    };
    const saved = H.cfg;
    const res = vs.map(() => ({ w: 0, n: 0, m: 0 }));
    const one = async (v, k) => {
      let seed = ((k + (o.k0 || 0)) * 7919 + g.rec.length * 104729 + 13) >>> 0;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
      let n = 0, force = v && v.force != null ? v : null;
      const io = () => ({
        chooseAction: async (g2, who, acts) => {
          if (n++ > 700) throw STOP;
          if (rnd() < eps) {
            const real = acts.filter((a) => !a.manual && a.type !== 'manualAbility' && a.type !== 'manualLeader' && a.type !== 'pass' && a.type !== 'initiative');
            if (real.length) return real[Math.floor(rnd() * real.length)];
          }
          return H.chooseAction(g2, who, acts);
        },
        choose: async (g2, qq, r2) => {
          if (force && r2.kind === 'target' && r2.ctx && r2.ctx.uid === force.a.uid && r2.options.some((x) => x.id === force.force)) { const t = force.force; force = null; return [t]; }
          return H.choose(g2, qq, r2);
        },
        distribute: undefined, resolveManual: async () => {},
      });
      const g2 = new SWU.Game(g.decks, [H.simIO(g, 0, io()), H.simIO(g, 1, io())], { ...g.opts, seed: g.seed, uid0: g.uid0, replay: [...g.rec, { p, k: o.kind || 'c', v: o.kind === 'a' ? JSON.parse(JSON.stringify(v.a)) : v }] });
      const ce = console.error; console.error = () => {};
      try { await g2.run(); } catch (e) {} finally { console.error = ce; }
      const hp = (q) => Math.max(0, (g2.P(q).base.card.h || 30) - g2.P(q).base.damage);
      return { w: g2.G.winner == null ? 0.5 : g2.G.winner === p ? 1 : 0, m: hp(p) - hp(1 - p) };
    };
    try {
      for (let k = 0; k < K; k++) for (let i = 0; i < vs.length; i++) {
        if (o.ms && Date.now() - t0 > o.ms && k >= 2 && i === 0) { k = K; break; }
        await breathe();
        H.cfg = saved;
        const r = await one(vs[i], k);
        res[i].w += r.w; res[i].m += r.m; res[i].n++;
      }
    } finally { SWU.engineRT.set(rt); H.cfg = saved; }
    return res.map((r) => ({ w: r.w / r.n, m: r.m / r.n, n: r.n }));
  };
  // 放資源用整局推演決定（cfg.resMC）：先每種放法打 K1 局，留下最好的幾種再打 K2 局
  H.resMC = async function (g, p, req, o = {}) {
    const c = req.ctx || {};
    if (req.kind !== 'cards' || !(c.setupResource || c.regroupResource) || !g.rec || g.replaying) return null;
    const R = g.P(p).resources.length;
    if (c.regroupResource && (R >= (o.maxR || 8) || !req.options.length)) return null;
    const inst = (id) => { const x = g.findAny(id); return x ? x.card.key : id; };
    const seen = new Set(), vs = [];
    const add = (v) => { const k = v.map(inst).sort().join('#'); if (!seen.has(k)) (seen.add(k), vs.push(v)); };
    const base = H.choose(g, p, req);
    add(base);
    if (c.setupResource) { for (let a = 0; a < req.options.length; a++) for (let b = a + 1; b < req.options.length; b++) add([req.options[a].id, req.options[b].id]); }
    else { for (const x of req.options) add([x.id]); if (R >= 5) add([]); }
    if (vs.length < 2) return base;
    const t0 = Date.now(), ms = o.ms || 1e9, val = (r) => r.w + 0.004 * r.m;
    const r1 = await H.mcEval(g, p, vs, { K: o.K1 || 8, ms: ms * 0.6 });
    if (!r1) return null;
    const top = vs.map((v, i) => ({ v, r: r1[i], b: i === 0 })).sort((x, y) => val(y.r) - val(x.r));
    const keep = top.slice(0, o.keep || 4);
    if (!keep.some((x) => x.b)) keep.push(top.find((x) => x.b)); // 原本的公式一定進決選
    const r2 = await H.mcEval(g, p, keep.map((x) => x.v), { K: o.K2 || 16, k0: 100, ms: Math.max(1500, ms - (Date.now() - t0)) });
    let best = null, bs = -Infinity;
    keep.forEach((x, i) => {
      const n1 = x.r.n, n2 = r2[i].n, m = (val(x.r) * n1 * 0.5 + val(r2[i]) * n2) / (n1 * 0.5 + n2) + (x.b ? o.margin == null ? 0.03 : o.margin : 0);
      if (m > bs) (bs = m), (best = x.v);
    });
    H._mcN = (H._mcN || 0) + 1; if (best !== base) H._mcD = (H._mcD || 0) + 1;
    return best;
  };
  // 攻擊時用整局推演決定打誰（cfg.actMC）：原本選的攻擊和其他好走法，各把整局快速打完幾次，挑勝率最高的
  H.actMC = async function (g, p, r, scored, o = {}) {
    if (!r.act || (!o.all && r.act.type !== 'attack') || r.act.manual || !scored || !g.rec || g.replaying) return r;
    const key = (a, f) => JSON.stringify(a) + '|' + f, val = (x) => x.w + 0.004 * x.m;
    const base = { a: r.act, force: r.force }, seen = new Set([key(base.a, base.force)]), vs = [base];
    const rest = scored.slice().sort((x, y) => (y.d == null ? -99 : y.d) - (x.d == null ? -99 : x.d) || y.sc - x.sc);
    const same = o.all ? [] : rest.filter((x) => x.c.a.type === 'attack' && x.c.a.uid === r.act.uid), oth = rest.filter((x) => !same.includes(x) && (o.any || o.all || x.c.a.type === 'attack'));
    for (const x of [...same.slice(0, o.same || 3), ...oth]) {
      if (vs.length >= (o.top || 5)) break;
      const k = key(x.c.a, x.c.force);
      if (!seen.has(k)) (seen.add(k), vs.push({ a: x.c.a, force: x.c.force }));
    }
    if (vs.length < 2) return r;
    const ms = o.ms || 1e9, t0 = Date.now();
    const r1 = await H.mcEval(g, p, vs, { kind: 'a', K: o.K1 || 6, ms: ms * 0.5 });
    if (!r1) return r;
    const all = vs.map((v, i) => ({ v, r: r1[i], b: i === 0 })), keep = all.slice(1).sort((x, y) => val(y.r) - val(x.r)).slice(0, o.keep || 2);
    keep.push(all[0]);
    const r2 = await H.mcEval(g, p, keep.map((x) => x.v), { kind: 'a', K: o.K2 || 12, k0: 100, ms: Math.max(1000, ms - (Date.now() - t0)) });
    let best = all[0], bs = -Infinity;
    keep.forEach((x, i) => {
      const n1 = x.r.n, n2 = r2[i].n, m = (val(x.r) * n1 * 0.5 + val(r2[i]) * n2) / (n1 * 0.5 + n2) + (x.b ? (o.margin == null ? 0.04 : o.margin) : 0);
      if (m > bs) (bs = m), (best = x);
    });
    H._amN = (H._amN || 0) + 1; if (!best.b) H._amD = (H._amD || 0) + 1;
    return best.b ? r : { act: best.v.a, force: best.v.force };
  };
  H.BASECFG = { maulQ: 1, sacDeploy: 1, maulTh: 2, pilotPref: 1 };
  // Lv8（cfg.tsearch，2026-12-16 兩輪各 3300 組 416:273 z5.45、415:303 z4.18）：卡片效果要選單位／目標時，每個選項都推演一次（先看下一步、再打到這回合結束），挑最好的
  H.searchChoice = async function (g, p, req, opt = {}) {
    if (!SWU.engineRT || !g.rec || g.replaying) return null;
    if (!(req.kind === 'target' || req.kind === 'unit') || (req.max || 1) !== 1) return null;
    const ctx = req.ctx || {};
    if (ctx.regroupResource || ctx.setupResource) return null;
    const opts = req.options.map((o) => [o.id]);
    if (req.min === 0) opts.push([]);
    if (opts.length < 2 || opts.length > 10) return null;
    const STOP = { stop: true };
    let rt = SWU.engineRT.get();
    const sim = async (v, roll) => {
      let score = null, n = 0;
      const mk = () => ({
        chooseAction: async (g2, who, acts2) => {
          if (roll && acts2 && acts2.length && n++ < 100) return H.chooseAction(g2, who, acts2);
          score = H.evalState(g2, p) - (who !== p ? H.oppThreat(g2, p) * 0.6 : 0);
          throw STOP;
        },
        choose: async (g2, qq, r2) => {
          if (r2.ctx && r2.ctx.regroupResource) { score = H.evalState(g2, p); throw STOP; }
          return H.choose(g2, qq, r2);
        },
        distribute: undefined,
        resolveManual: async () => {},
      });
      const g2 = new SWU.Game(g.decks, [H.simIO(g, 0, mk()), H.simIO(g, 1, mk())], { ...g.opts, seed: g.seed, uid0: g.uid0, replay: [...g.rec, { p, k: 'c', v }] });
      const ce = console.error;
      console.error = () => {};
      try { await g2.run(); } catch (e) { if (e !== STOP) {} } finally { console.error = ce; }
      if (score == null) score = H.evalState(g2, p);
      if (g2.G.log.some((l) => l.k === 'logEffectError' && !/stop/.test(String(l.a[0])) && l.a[0] !== '[object Object]')) score -= 5;
      return score;
    };
    let best = null, bestS = -Infinity;
    const scores = [];
    try {
      for (const v of opts) {
        const s = (await sim(v, true)) + 0.3 * (await sim(v, false));
        scores.push(s);
        if (s > bestS) ((bestS = s), (best = v));
      }
    } finally {
      SWU.engineRT.set(rt);
    }
    // 各選項分數都一樣（推演看不出差別）→ 交給固定公式
    if (scores.every((x) => Math.abs(x - scores[0]) < 1e-6)) return null;
    return best;
  };
  H.BASECFG = { maulQ: 1, sacDeploy: 1, maulTh: 2, pilotPref: 1 };
  H.LEVELS = {
    1: {},
    2: { smart: { initFix: true, attackFirst: 0.5 } },
    3: { smart: { initFix: true, attackFirst: 0.5, rollout: 2, top: 4 } },
    4: { smart: { initFix: true, attackFirst: 0.5, rollout: 4, top: 6 } },
    5: { smart: { initFix: true, attackFirst: 0.5, rollout: 14, top: 12, risk: 0.3 } },
    6: { smart: { initFix: true, attackFirst: 0.5, rollout: 20, top: 14, risk: 0.3, samples: 2, h2: true, tA: 5000, tB: 10000 } },
    7: { smart: { initFix: true, attackFirst: 0.5, rollout: 28, top: 16, risk: 0.3, samples: 2, h2: true, tA: 6000, tB: 14000 } },
    // 8（2026-11-25 柏偉要求）：作弊，推演時直接用真實的對手手牌和雙方牌庫順序（不重洗、不猜）
    8: { smart: { initFix: true, attackFirst: 0.5, rollout: 1, top: 16, risk: 0.3, h2: true, tA: 6000, tB: 14000, cheat: true, resPlot: 4, tsearch: true, br: true, resMC: { K1: 6, K2: 10, keep: 3, maxR: 6, ms: 9000 }, actMC: { all: 1, K1: 6, K2: 12, keep: 2, top: 5, ms: 6000 } } },
  };
  H.randomAct = function (g, p, acts) {
    const real = acts.filter((a) => !a.manual && a.type !== 'manualAbility' && a.type !== 'manualLeader');
    const nonPass = real.filter((a) => a.type !== 'pass' && a.type !== 'initiative');
    const pool = nonPass.length && Math.random() < 0.85 ? nonPass : real.length ? real : acts;
    return pool[Math.floor(Math.random() * pool.length)];
  };
  H.levelAction = async function (g, p, acts, lv) {
    const L = H.LEVELS[lv] || H.LEVELS[7];
    H.cfg = { ...H.BASECFG, ...(L.smart || L.cfg || {}) }; // 等級的開關（resPlot 等）要放進 H.cfg 才會生效；以前網站沒設，只有測試工具有設
    if (L.smart) return H.chooseActionSmart(g, p, acts, L.smart);
    if (L.rand && Math.random() < L.rand) return { act: H.randomAct(g, p, acts) };
    return { act: H.chooseAction(g, p, acts) };
  };
  H.levelChoose = function (g, p, req, lv) {
    const L = H.LEVELS[lv] || H.LEVELS[7];
    H.cfg = { ...H.BASECFG, ...(L.smart || L.cfg || {}) };
    if (L.rand && req.options.length > 1 && Math.random() < L.rand) {
      const ctx = req.ctx || {};
      if (req.kind === 'target') return [req.options[Math.floor(Math.random() * req.options.length)].id];
      // 放資源時亂放（可能把便宜的好牌放掉）
      if (req.kind === 'cards' && (ctx.setupResource || ctx.regroupResource)) {
        const n = Math.max(req.min == null ? 1 : req.min, Math.min(req.max || 1, ctx.regroupResource ? 1 : req.max || 1));
        return req.options
          .map((o) => o.id)
          .sort(() => Math.random() - 0.5)
          .slice(0, n);
      }
    }
    return H.choose(g, p, req);
  };
  // 全力模式：前 6 名候選行動各推演 4 次到回合結束（模擬對戰 128 局對舊版贏 66%）
  H.bestOpt = { rollout: 4, top: 6 };
  H.chooseActionSmart = async function (g, p, acts, opt = H.bestOpt || {}) {
    let sc = null;
    const r = await H.chooseSmart0(g, p, acts, opt, (x) => (sc = x));
    if (!opt.actMC) return r;
    const cfg = H.cfg;
    try { return await H.actMC(g, p, r, sc, opt.actMC); } catch (e) { console.warn('actMC failed', e); H._amE = (H._amE || 0) + 1; return r; } finally { H.cfg = cfg; }
  };
  H.chooseSmart0 = async function (g, p, acts, opt, tell) {
    let r = null;
    try {
      r = await H.search(g, p, acts, opt);
    } catch (e) {
      console.warn('search failed', e);
    }
    if (!r) return { act: H.chooseAction(g, p, acts) };
    tell(r.scored);
    const init = acts.find((a) => a.type === 'initiative');
    const pass = acts.find((a) => a.type === 'pass');
    // 要 Pass／搶先攻之前，能免費打對方基地就先打（攻擊基地自己不受傷，橫置也不影響防守）
    const baseAtk = () => {
      let b = null, bp = 0;
      for (const a of acts) {
        if (a.type !== 'attack') continue;
        const u = g.findUnit(a.uid);
        if (!u || !g.attackTargets(u).base) continue;
        const pw = g.power(u, true);
        if (pw > bp) (bp = pw), (b = a);
      }
      return b && { act: b, force: 'base' + (1 - p), pw: bp };
    };
    const done = (x) => {
      const t = x.act && x.act.type;
      if (opt.baseFirst && (t === 'pass' || (t === 'initiative' && opt.baseFirst >= 2))) {
        const b = baseAtk();
        if (b && (t === 'pass' || b.pw >= (opt.baseFirstMin || 1))) return { act: b.act, force: b.force };
      }
      return x;
    };
    if (opt.simPass && r.best && (r.best.type === 'pass' || r.best.type === 'initiative')) return done({ act: r.best });
    if (r.best && r.gain > 0.3) return done({ act: r.best, force: r.force });
    // 還有費用能下牌時，先把場面鋪好再搶先攻（資源留到回合結束就浪費了）
    if (opt.initFix && init && r.best && r.best.type === 'play' && r.gain > -1.5) return { act: r.best, force: r.force };
    // 沒什麼好做的：能搶先攻就搶（等於 Pass 但下回合先手）
    if (init) return done({ act: init });
    if (r.best && r.gain > -0.5 && !pass) return done({ act: r.best, force: r.force });
    return done({ act: pass || r.best || acts[0] });
  };
  const HARM = /damage|defeat|capture|-\d|傷害|擊敗|俘虜|攻擊誰|attack/i;
  // Maul | Old Master：手牌單位當「打出就擊敗」的祭品值不值得（有被擊敗時／打出時效果的便宜單位最划算，大身材白板單位最虧）
  H.maulFodder = function (g, p, list) {
    const cs = list || g.P(p).hand.filter((c) => c.card.t === 'Unit' && g.canPay(p, Math.max(0, g.costOf(p, c.card, { discount: 1 }))));
    let best = null;
    for (const c of cs) {
      const tx = SWU.sideText ? SWU.sideText(c.card, 'card') : c.card.tx || '';
      const wd = /When Defeated/i.test(tx), wp = /When Played/i.test(tx);
      const body = (c.card.p || 0) + (c.card.h || 0);
      // 被擊敗時造成傷害／擊敗（例如 The Legacy Run 的 6 點分配傷害）＝ Maul 直接把它炸掉當解牌
      const wdHit = /When Defeated:[^\n]*(deal \d+ damage|defeat)/i.test(tx) ? 1 : 0;
      const enemies = g.opp(p).units.length;
      let s = (wd ? 3 : 0) + (wp ? 2 : 0) + (wdHit && enemies ? 4 + Math.min(3, enemies) : 0) - body * 0.4 + 1;
      if (H.cfg && H.cfg.maulQ) {
        // 打出時效果要有合法目標才算；被擊敗時放資源／抽牌／拿回牌加分；手上有從棄牌堆打回的牌，值得重複用的先獻祭
        const wpTx = (tx.match(/When Played[^\n]*/i) || [''])[0];
        if (wp && /enemy|opponent/i.test(wpTx) && /unit/i.test(wpTx) && !enemies) s -= 2;
        const wdTx = (tx.match(/When Defeated[^\n]*/i) || [''])[0];
        if (wd && /resource|draw|return|hand/i.test(wdTx)) s += 2;
        if ((wd || wp) && g.P(p).hand.some((x) => x !== c && /from your discard pile/i.test(x.card.tx || '') && /unit/i.test(x.card.tx || ''))) s += 1;
      }
      if (!best || s > best.s) best = { c, s };
    }
    return best;
  };
  // 領袖部署效果會打回本階段被擊敗的單位（看卡片文字，不寫死卡名）
  H.replayDeploy = function (g, p) {
    const L = g.P(p).leader;
    if (!L || L.deployed) return false;
    const t = (SWU.sideText ? SWU.sideText(L.card, 'unit') : L.card.bt) || L.card.bt || '';
    return /defeated this phase/i.test(t) && /discard/i.test(t);
  };
  // 現在部署能打回的單位價值（本階段被擊敗、在棄牌堆、少 5 費付得起；用費用＋效果粗估）
  H.replayValue = function (g, p) {
    const P = g.P(p);
    const ids = new Set((g.G.defeated || []).filter((d) => d.phaseId === g.G.phaseId && d.ctrl === p).map((d) => d.uid));
    let best = 0;
    for (const c of P.discard) {
      if (c.card.t !== 'Unit' || !ids.has(c.uid)) continue;
      const cost = Math.max(0, g.costOf(p, c.card) - 5);
      if (!g.canPay(p, cost + (P.leader.card.c ? 0 : 0))) continue;
      const tx = c.card.tx || '';
      const v = (c.card.c || 0) * 0.6 + (/When Defeated|When Played/i.test(tx) ? 2 : 0);
      if (v > best) best = v;
    }
    return best;
  };
  // 牌組裡會用原力的牌有幾張（原力指示物的價值跟著變）
  H.forceUsers = function (g, p) {
    const d = g.decks && g.decks[p];
    if (!d) return 0;
    if (d._fu != null) return d._fu;
    const cs = [...(d.cards || []).map((c) => c.card || c), d.leader].filter(Boolean);
    return (d._fu = cs.filter((c) => /use the Force/i.test([c.tx, c.bt].join(' '))).length);
  };
  // 對手是不是快攻：場上單位費用低、我方基地掉血快
  H.oppAggro = function (g, p) {
    const O = g.opp(p), me = g.P(p);
    const dmg = me.base.damage || 0;
    return g.G.round <= 4 ? dmg >= 6 + g.G.round : dmg >= 14;
  };
  // 卡上寫「You may …」的效果要不要發動：對敵人有害／對自己有利就發動；
  // 對自己有害的（當作代價，例如「對這個單位造成 2 點傷害。如果你這麼做，抽一張牌」）只在不會害死自己時才付
  H.mayFx = function (g, p, fx) {
    const op = fx.op, n = fx.n || 0;
    const ts = (fx.targets || []).map((x) => (x.base != null ? { base: x.base } : g.findUnit(x.uid))).filter(Boolean);
    const good = { heal: 1, ready: 1, token: 1, buff: 1, takeControl: 1 };
    let score = 0;
    for (const x of ts) {
      const mine = x.base != null ? x.base === p : x.ctrl === p;
      const harm = fx.harm;
      if (op === 'takeControl') { score += mine ? 0 : 3; continue; }
      if (harm) {
        if (!mine) { score += x.base != null ? 1 : 1 + (x.card.c || 0) * 0.2; continue; }
        // 對自己：當作發動代價
        if (x.base != null) score += (g.P(p).base.card.h || 30) - (g.P(p).base.damage || 0) - n > 8 ? 0.5 : -5;
        else if (op === 'damage') score += g.remaining(x) > n ? 0.5 : -3;
        else if (op === 'exhaust') score += 0.3;
        else if (op === 'defeat') score += (x.card.c || 0) <= 3 ? 0.5 : -1;
        else score -= 2;
      } else if (op === 'heal' && !(H.cfg && H.cfg.oldHeal) && (x.base != null ? (g.P(x.base).base.damage || 0) : x.damage || 0) <= 0) score += 0; // 沒受傷就不用回血
      else if (good[op] || !harm) score += mine ? 1 : -2;
    }
    if (!ts.length) {
      if (op === 'mill') return fx.who === 'opp';
      if (op === 'divide' || op === 'indirect') return g.opp(p).units.length > 0 || op === 'indirect';
      return true;
    }
    return score > 0;
  };
  H.choose = function (g, p, req) {
    H._ldr = g.P(p).leader && g.P(p).leader.card.key;
    const opts = req.options;
    const ctx = req.ctx || {};
    if (req.kind === 'yesno') {
      if (ctx.mulligan) {
        const hand = g.P(p).hand;
        const cheap = hand.filter((c) => (c.card.c || 0) <= 3 && c.card.t === 'Unit').length;
        if (H.cfg && H.cfg.oldMull) return [cheap >= 2 ? 'no' : 'yes'];
        // 留牌：前兩回合有東西下（≤3 費的牌至少 2 張、其中有單位），且手上不全是 6 費以上的大牌
        const early = hand.filter((c) => (c.card.c || 0) <= 3).length;
        const big = hand.filter((c) => (c.card.c || 0) >= 6).length;
        return [early >= 2 && cheap >= 1 && big <= 3 ? 'no' : 'yes'];
      }
      if (ctx.mayFx) return [H.mayFx(g, p, ctx.mayFx) ? 'yes' : 'no'];
      if (ctx.uid) {
        const u = g.findUnit(ctx.uid);
        if (u && /1 damage to|造成 1 點傷害|deal 2 to|造成 2 點傷害/.test(req.prompt) && g.remaining(u) <= 2) return ['no'];
      }
      return ['yes'];
    }
    if (req.kind === 'cards' && ctx.maulSac && !(H.cfg && H.cfg.noMaulSac)) {
      const b = H.maulFodder(g, p, opts.map((o) => g.findAny(o.id)).filter(Boolean));
      if (b) return [b.c.uid];
    }
    if (req.kind === 'cards') {
      const cards = opts.map((o) => ({ o, c: g.findAny(o.id) }));
      const max = req.max || 1;
      const min = req.min == null ? 1 : req.min;
      if (ctx.setupResource || ctx.regroupResource) {
        if (ctx.regroupResource && g.P(p).resources.length >= 8) return [];
        if (H.cfg && H.cfg.oldChoose) {
          cards.sort((a, b) => (b.c?.card.c || 0) - (a.c?.card.c || 0));
          return cards.slice(0, Math.max(min, ctx.regroupResource ? 1 : max)).map((x) => x.o.id);
        }
        // 放「最不會用到」的牌：近期打得出來的留著，離現在費用太遠的、重複的獨特卡先放
        const P = g.P(p);
        const R = P.resources.length + (ctx.setupResource ? 2 : 1);
        const L = P.leader;
        const needLeader = !L.deployed && !L.epicUsed && (L.card.c || 0) > R;
        const names = {};
        for (const x of cards) if (x.c) names[x.c.card.n] = (names[x.c.card.n] || 0) + 1;
        const onBoard = new Set(P.units.map((u) => u.card.n));
        const keep = (x) => {
          if (!x.c) return 0;
          const c = x.c.card, cost = c.c || 0;
          let v;
          if (cost <= R) v = 10 + cost * 0.8;
          else if (cost <= R + 2) v = 7 + cost * 0.4;
          else v = 4 - (cost - R) * 0.6;
          if (c.u && (names[c.n] > 1 || onBoard.has(c.n))) v -= 6;
          if (c.t === 'Upgrade') v -= 1;
          if (c.t === 'Event' && /^Defeat|damage/i.test(c.tx || '') && !g.opp(p).units.length) v -= 1;
          if (needLeader) v -= 0.5;
          // Plot：領袖還沒部署時，Plot 卡優先放資源（部署領袖時可以從資源區打出，等於多一張牌）
          const rpl = H.cfg && H.cfg.resPlot != null ? H.cfg.resPlot : 0;
          if (rpl && !L.deployed && /^Plot/m.test(c.tx || '')) v -= rpl;
          // 高手習慣：解場／清場／奪取這類「答案牌」留在手上，不要當資源蓋掉
          const rk = H.cfg && H.cfg.resKey != null ? H.cfg.resKey : 0;
          if (rk && cost > R && (c.t === 'Event' || c.t === 'Unit') && /\bdefeat (all|each|a|an|up to)\b|take control of/i.test(c.tx || '')) v += rk;
          const rb = H.cfg && H.cfg.resBig != null ? H.cfg.resBig : 0;
          if (rb && cost >= 8 && H.oppAggro && H.oppAggro(g, p)) v -= rb;
          return v;
        };
        cards.sort((a, b) => keep(a) - keep(b));
        return cards.slice(0, Math.max(min, ctx.regroupResource ? 1 : max)).map((x) => x.o.id);
      }
      if (/discard|棄/i.test(req.prompt)) {
        cards.sort((a, b) => (a.c?.card.c || 0) - (b.c?.card.c || 0));
        return cards.slice(0, Math.max(min, 1)).map((x) => x.o.id);
      }
      cards.sort((a, b) => (b.c?.card.c || 0) - (a.c?.card.c || 0));
      return cards.slice(0, Math.max(min, Math.min(max, 1))).map((x) => x.o.id);
    }
    if (req.kind === 'option') return [ctx.aiPick != null && opts.some((o) => o.id === ctx.aiPick) ? ctx.aiPick : 0];
    // 單位／目標
    // 效果本身標明了有害／有益就照它（橫置、彈回這類字面上不像攻擊的也算有害）
    // 回血是有益的：提示裡有「damage」也不能當成有害（以前會幫對手回血）
    const healing = ctx.op === 'heal' || ctx.op === 'healBase' || (ctx.harm !== true && /(^|[^a-z])heal(?!th)|回復|回血/i.test(req.prompt));
    const harm = healing ? false : ctx.harm != null && !(H.cfg && H.cfg.oldHarm) ? !!ctx.harm : HARM.test(req.prompt);
    let bestO = null;
    let bestS = -Infinity;
    for (const o of opts) {
      let s = 0;
      if (String(o.id).startsWith('base')) {
        const b = +String(o.id).slice(4);
        s = healing ? (b === p ? ((g.P(p).base.damage || 0) > 0 ? 3 : 0.1) : -9) : b !== p ? 3 : -9;
        if (ctx.uid && !healing) {
          const u = g.findUnit(ctx.uid);
          if (u) {
            const best = H.bestAttack(g, u);
            s = best && best.base ? 100 : 0;
          }
        }
      } else {
        const u = g.findUnit(o.id);
        if (!u) continue;
        const enemy = u.ctrl !== p;
        if (healing) {
          s = enemy ? -H.unitValue(g, u) - 5 : u.damage > 0 ? H.unitValue(g, u) + u.damage : 0.1;
        } else if (ctx.uid && enemy) {
          const a = g.findUnit(ctx.uid);
          const best = a && H.bestAttack(g, a);
          s = best && best.target === u ? 100 : H.unitValue(g, u) * 0.1;
        } else if (harm) {
          s = enemy ? H.unitValue(g, u) : -H.unitValue(g, u);
          // 傷害類：能打死的優先（有護盾的打不死）
          if (enemy && ctx.op === 'damage' && typeof ctx.n === 'number') {
            const shield = (u.upgrades || []).some((x) => x.card.n === 'Shield');
            s += !shield && ctx.n >= g.remaining(u) ? 8 + H.unitValue(g, u) : shield ? -3 : 0;
          }
          // 橫置已經橫置的單位沒有意義
          if (ctx.op === 'exhaust' && u.exhausted) s = enemy ? 0.1 : -H.unitValue(g, u);
        } else if (ctx.op === 'ready') {
          s = enemy ? -H.unitValue(g, u) : u.exhausted ? H.unitValue(g, u) : 0.1;
        }
        else s = enemy ? -H.unitValue(g, u) : H.unitValue(g, u) + u.damage;
      }
      if (s > bestS) {
        bestS = s;
        bestO = o;
      }
    }
    if ((req.min || 0) === 0 && bestS < 0) return [];
    return bestO ? [bestO.id] : [opts[0].id];
  };

  // ---------- 對戰玩家 ----------
  AI.makePlayer = function (hooks = {}) {
    const say = (text) => hooks.say && text && hooks.say(text);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const useClaude = (kind) => AI.hasClaude() && (AI.settings.mode === 'all' || kind === 'action' || kind === 'manual');
    const fails = { n: 0 };
    let force = null; // 預想時選好的攻擊目標
    async function claudeOr(fallback, fn) {
      if (fails.n >= 3) return fallback();
      try {
        hooks.thinking && hooks.thinking(true);
        const r = await fn();
        fails.n = 0;
        return r;
      } catch (e) {
        console.warn('Claude failed', e);
        fails.n++;
        hooks.error && hooks.error(e);
        return fallback();
      } finally {
        hooks.thinking && hooks.thinking(false);
      }
    }
    return {
      isAI: true,
      async chooseAction(g, p, acts) {
        await wait(AI.settings.delay);
        if (!useClaude('action')) {
          const t0 = Date.now();
          const r = await H.levelAction(g, p, acts, AI.levelNum());
          force = r.force != null && r.act && r.act.type === 'attack' ? { uid: r.act.uid, target: r.force } : null;
          // 不讓「想多久」洩漏手牌：決定 Pass／搶先攻時也像有在考慮一樣等一下
          if (r.act && (r.act.type === 'pass' || r.act.type === 'initiative') && AI.settings.delay !== 0) {
            const left = 700 + Math.random() * 900 - (Date.now() - t0);
            if (left > 0) await wait(left);
          }
          return r.act;
        }
        return claudeOr(
          () => H.chooseAction(g, p, acts),
          async () => {
            const snap = g.snapshot(p);
            const list = acts.map((a, i) => `${i}: ${SWU.tl('en', ...actLabelEn(g, a))}`).join('\n');
            const r = await AI.ask({
              system: persona() + '\n' + RULES,
              user: `Game state (JSON):\n${JSON.stringify(snap)}\n\nYour legal actions:\n${list}\n\nPick the best action index. "say" is a short in-character remark to your opponent (do not reveal your hand).`,
              schema: {
                type: 'object',
                properties: { choice: { type: 'integer' }, say: { type: 'string' } },
                required: ['choice', 'say'],
                additionalProperties: false,
              },
              maxTokens: 1500,
            });
            say(r.say);
            const a = acts[r.choice];
            return a || H.chooseAction(g, p, acts);
          }
        );
      },
      // Lv8：自己分配傷害時挑「打得死、價值最高」的組合；其他等級沿用引擎的分配
      distribute: AI.levelNum() >= 8 ? async (g, p, req) => H.distribute(g, p, req) : undefined,
      async choose(g, p, req) {
        if (force && req.kind === 'target' && req.ctx && req.ctx.uid === force.uid && req.options.some((o) => o.id === force.target)) {
          const t = force.target;
          force = null;
          return [t];
        }
        if (!useClaude('choice') || req.options.length <= 1) {
          await wait(Math.min(400, AI.settings.delay));
          const L8 = H.LEVELS[AI.levelNum()] || {};
          if (L8.smart && L8.smart.tsearch) {
            let v = null;
            try { v = await H.searchChoice(g, p, req); } catch (e) { console.warn('searchChoice failed', e); }
            H.cfg = { ...H.BASECFG, ...L8.smart };
            if (v) return v;
          }
          // Lv8 放資源：每種放法都把整局快速打完幾次，挑勝率最高的（有時間上限；出錯就用原本的公式）
          if (L8.smart && L8.smart.resMC) {
            let v = null;
            const cfg = { ...H.BASECFG, ...L8.smart };
            H.cfg = cfg;
            try { v = await H.resMC(g, p, req, L8.smart.resMC); } catch (e) { console.warn('resMC failed', e); }
            H.cfg = cfg;
            if (v) return v;
          }
          return H.levelChoose(g, p, req, AI.levelNum());
        }
        return claudeOr(
          () => H.choose(g, p, req),
          async () => {
            const list = req.options.map((o, i) => `${i}: ${o.label}`).join('\n');
            const r = await AI.ask({
              system: persona() + '\n' + RULES,
              user: `Game state (JSON):\n${JSON.stringify(g.snapshot(p))}\n\nDecision: ${req.prompt}\nOptions:\n${list}\nChoose between ${req.min == null ? 1 : req.min} and ${req.max || 1} option indexes.`,
              schema: {
                type: 'object',
                properties: { picks: { type: 'array', items: { type: 'integer' } } },
                required: ['picks'],
                additionalProperties: false,
              },
              maxTokens: 800,
            });
            const ids = (r.picks || []).map((i) => req.options[i] && req.options[i].id).filter((x) => x != null);
            const min = req.min == null ? 1 : req.min;
            if (ids.length < min) return H.choose(g, p, req);
            return ids.slice(0, req.max || 1);
          }
        );
      },
      async resolveManual(g, p, info) {
        if (!AI.hasClaude()) {
          g.log('logAiSkip', info.card.n);
          return;
        }
        await claudeOr(
          () => g.log('logAiSkip', info.card.n),
          async () => {
            const ops = await AI.interpret(g, p, info);
            if (ops.say) say(ops.say);
            await AI.applyOps(g, p, ops.ops || [], info.source && info.source.uid);
          }
        );
      },
    };
  };
  function actLabelEn(g, a) {
    const name = (uid) => {
      const x = g.findAny(uid);
      return x ? x.card.key : '?';
    };
    switch (a.type) {
      case 'play':
        return [a.from === 'smuggle' ? 'actSmuggle' : 'actPlay', name(a.uid), a.cost];
      case 'attack':
        return ['actAttack', name(a.uid)];
      case 'ability':
      case 'manualAbility':
        return ['actAbility', name(a.uid), a.line || ''];
      case 'leaderAbility':
      case 'manualLeader':
        return ['actLeaderAbility', g.P(g.G.active).leader.card.key, a.line || ''];
      case 'deploy':
        return ['actDeploy', g.P(g.G.active).leader.card.key];
      case 'initiative':
        return ['actInitiative'];
      default:
        return ['actPass'];
    }
  }

  // ---------- 效果判讀：把卡片文字變成可執行的操作 ----------
  const OPS_SCHEMA = {
    type: 'object',
    properties: {
      say: { type: 'string' },
      ops: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            op: { type: 'string', enum: ['damage', 'heal', 'defeat', 'shield', 'experience', 'draw', 'exhaust', 'ready', 'buff', 'returnToHand', 'createToken', 'resourceTop', 'attack', 'healBase', 'damageBase', 'discardFromHand', 'note'] },
            target: { type: 'string' },
            amount: { type: 'integer' },
            power: { type: 'integer' },
            hp: { type: 'integer' },
            token: { type: 'string' },
            text: { type: 'string' },
          },
          required: ['op'],
          additionalProperties: false,
        },
      },
    },
    required: ['ops', 'say'],
    additionalProperties: false,
  };
  AI.interpret = async function (g, p, info) {
    const snap = g.snapshot(p);
    return AI.ask({
      system:
        persona() +
        '\n' +
        RULES +
        '\nYou resolve a card ability the game engine does not automate. Translate it into primitive operations and choose targets that are legal and best for the controller. ' +
        'Targets: a unit uid as a string (e.g. "123"), "self" for the source unit, "myBase" or "enemyBase". For draw/discardFromHand/createToken/resourceTop/healBase/damageBase, target may be "me" or "opponent". ' +
        'buff = power/hp change for this phase. attack = attack with the target unit (amount = bonus power). If an optional ("you may") effect is bad, return no ops. If something cannot be expressed, add a note op.',
      user: `Controller: ${g.P(p).name} (you).\nCard: ${info.card.key}\nAbility to resolve now: ${info.text}\nSource uid: ${info.source && info.source.uid}\nGame state:\n${JSON.stringify(snap)}`,
      schema: OPS_SCHEMA,
      maxTokens: 1500,
    });
  };
  AI.applyOps = async function (g, p, ops, srcUid) {
    const sideOf = (t) => (t === 'opponent' || t === 'enemyBase' ? 1 - p : p);
    const unit = (t, src) => {
      if (t === 'self' && src) return g.findUnit(src);
      const u = g.findUnit(+t);
      return u;
    };
    for (const o of ops.slice(0, 12)) {
      const u = unit(o.target, srcUid);
      const n = Math.max(0, Math.min(20, o.amount || 1));
      switch (o.op) {
        case 'damage':
          if (o.target === 'myBase' || o.target === 'enemyBase') g.damageBase(sideOf(o.target), n);
          else if (u) await g.damageUnit(u, n);
          break;
        case 'heal':
          if (o.target === 'myBase' || o.target === 'enemyBase') g.healBase(sideOf(o.target), n);
          else if (u) g.heal(u, n);
          break;
        case 'healBase':
          g.healBase(sideOf(o.target), n);
          break;
        case 'damageBase':
          g.damageBase(sideOf(o.target), n);
          break;
        case 'defeat':
          if (u) await g.defeat(u, { ability: true, srcP: p });
          break;
        case 'shield':
          if (u) g.giveShield(u);
          break;
        case 'experience':
          if (u) g.giveExp(u, n);
          break;
        case 'draw':
          g.draw(sideOf(o.target), n);
          break;
        case 'discardFromHand':
          await g.discardFromHand(sideOf(o.target), n);
          break;
        case 'exhaust':
          if (u) g.exhaust(u);
          break;
        case 'ready':
          if (u) g.ready(u);
          break;
        case 'buff':
          if (u) g.buff(u, o.power || 0, o.hp || 0, 'phase');
          break;
        case 'returnToHand':
          if (u) g.returnToHand(u);
          break;
        case 'createToken':
          g.createToken(sideOf(o.target), o.token || 'Clone Trooper', n);
          break;
        case 'resourceTop':
          g.resourceTop(sideOf(o.target));
          break;
        case 'attack':
          if (u && u.ctrl === p) {
            u.exhausted = false;
            await g.attack(u, { power: o.amount || 0 });
          }
          break;
        case 'note':
          if (o.text) g.log('logAi', o.text);
          break;
      }
      await g.checkState();
    }
  };

  // ---------- 牌組評語 ----------
  AI.reviewDeck = async function (deck, analysis) {
    const list = SWU.Deck.toText(deck);
    const zh = SWU.lang === 'zh';
    return AI.ask({
      system: persona() + '\n' + RULES + (zh ? '\n這次是組牌顧問模式：用繁體中文寫，條列清楚，約 300 到 500 字，可以用 Markdown 標題與條列。' : '\nDeck advisor mode: write in English, 200-350 words, Markdown headings and bullets allowed.'),
      user:
        `Review this Premier deck: strengths, weaknesses, mulligan advice, and up to 5 concrete swaps (only real cards that fit the aspects).\n\n${list}\n\nStructural stats: ${JSON.stringify({
          size: analysis.N,
          curve: analysis.curve,
          types: analysis.types,
          arenas: analysis.arenas,
          avgCost: analysis.avg.toFixed(2),
          aspectPenaltyCards: analysis.penaltyCards,
          keywords: analysis.kw,
          score: analysis.score.total,
        })}`,
      maxTokens: 4000,
      effort: 'medium',
    });
  };

  // ---------- AI 組牌 ----------
  AI.buildDeck = async function (leaderKey, baseKey, wishes) {
    const L = SWU.Deck.card(leaderKey);
    const B = SWU.Deck.card(baseKey);
    const pool = SWU.Deck.poolBrief(leaderKey, baseKey, 240);
    const zh = SWU.lang === 'zh';
    const r = await AI.ask({
      system: persona() + '\n' + RULES + '\nYou are building a competitive Premier deck. Use only cards from the candidate list, copied exactly by name (the part before the first " | " pair is "Name | Subtitle"). Exactly 50 main-deck cards, max 3 copies each.',
      user: `Leader: ${L.key} — ${L.tx} / Unit side: ${L.bt}\nBase: ${B.key} (${B.h} HP) ${B.tx || ''}\nPlayer wishes: ${wishes || '(none)'}\n\nCandidates (name | type | cost | stats | arena | traits | text):\n${pool.join('\n')}\n\nReturn the deck and a short explanation ${zh ? 'in Traditional Chinese (about 150-250 characters)' : 'in English (about 120 words)'}.`,
      schema: {
        type: 'object',
        properties: {
          cards: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, count: { type: 'integer' } }, required: ['name', 'count'], additionalProperties: false } },
          explanation: { type: 'string' },
        },
        required: ['cards', 'explanation'],
        additionalProperties: false,
      },
      maxTokens: 6000,
      effort: 'medium',
    });
    const deck = SWU.Deck.blank(zh ? '由奈組的 ' + L.n : 'Yuna build: ' + L.n);
    deck.leader = leaderKey;
    deck.base = baseKey;
    const miss = [];
    for (const e of r.cards || []) {
      const name = String(e.name).split(' | ').slice(0, 2).join(' | ');
      const c = SWU.Deck.findByName(name, null, SWU.Deck.aspects(deck));
      if (!c || !['Unit', 'Event', 'Upgrade'].includes(c.t)) {
        miss.push(e.name);
        continue;
      }
      deck.main[c.key] = Math.min(3, (deck.main[c.key] || 0) + Math.max(1, e.count | 0));
    }
    // 補到 50 或砍到 50
    let n = SWU.Deck.count(deck);
    if (n < 50) {
      const fill = SWU.Deck.autoBuild(leaderKey, baseKey);
      for (const [k, c] of SWU.Deck.sorted(fill.main)) {
        if (n >= 50) break;
        const cur = deck.main[k] || 0;
        const add = Math.min(3 - cur, c, 50 - n);
        if (add > 0) {
          deck.main[k] = cur + add;
          n += add;
        }
      }
    }
    while (n > 50) {
      const [k] = SWU.Deck.sorted(deck.main).slice(-1)[0];
      deck.main[k]--;
      if (!deck.main[k]) delete deck.main[k];
      n--;
    }
    deck.notes = r.explanation;
    return { deck, explanation: r.explanation, missing: miss };
  };
})();
