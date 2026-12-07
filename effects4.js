/* 2026-12-03 全面檢查：預先轉好的近似版（programs.js）和自動判讀漏掉條件的卡，照官方文字改正。
 * 在 programs.js 之後載入。手寫的 def 會整張取代自動判讀；FIX_PROG 用來改正預先轉好的效果程式。
 * 原則：照卡上文字與全規則（Comprehensive Rules v8.0）實作，盡量用通用小工具，不靠卡名特判別的卡。
 */
(function () {
  const SWU = window.SWU;
  const GFX = SWU.GFX;
  const def = SWU.EFFECTS.def;
  const L = (zh, en) => (SWU.lang === 'en' ? en : zh);
  const N = (c) => (SWU.cardName ? SWU.cardName(c.card || c) : (c.card || c).n);
  const isTok = (u) => /Token/.test(u.card.t);
  const ctrlOf = (src) => (src.ctrl != null ? src.ctrl : src.owner);

  // ---------- 共用小工具 ----------
  const may = (g, p, card, q) => g.yesno(p, `${N(card)}：${q}`, { card: (card.card || card).key });
  // AI 判斷好壞：橫置、彈回、奪取等字面上不像攻擊的也標成有害
  const HARM_OPS = new Set(['damage', 'defeat', 'exhaust', 'bounce', 'takeControl', 'debuff', 'sacrifice', 'capture']);
  const pick = (g, p, card, q, filter, opts = {}) => g.pickUnit(p, `${N(card)}：${q}`, filter, { optional: !!opts.optional, ctx: opts.ctx && opts.ctx.harm == null && opts.ctx.op ? { ...opts.ctx, harm: HARM_OPS.has(opts.ctx.op) } : opts.ctx });
  // 選區域（AI 用 score 挑分數高的那邊）
  async function pickArena(g, p, card, score) {
    const s = score ? [score('Ground'), score('Space')] : [0, 0];
    const i = await g.pickOption(p, `${N(card)}：${L('選擇一個區域', 'choose an arena')}`, [L('地面', 'Ground'), L('太空', 'Space')], { ctx: { aiPick: s[1] > s[0] ? 1 : 0 } });
    return i === 1 ? 'Space' : 'Ground';
  }
  // 選基地（AI：回復選自己、傷害選對手）
  async function pickBase(g, p, card, harm) {
    const i = await g.pickOption(p, `${N(card)}：${L('選擇一個基地', 'choose a base')}`, [L('自己的基地', 'Your base'), L('對手的基地', "Opponent's base")], { ctx: { aiPick: harm ? 1 : 0 } });
    return i === 1 ? 1 - p : p;
  }
  // 讓對手決定（例如「它的控制者可以…，如果不這麼做…」）
  async function oppChooses(g, q, card, prompt, yesLabel, noLabel, aiYes) {
    const i = await g.pickOption(q, `${N(card)}：${prompt}`, [yesLabel, noLabel], { ctx: { aiPick: aiYes ? 0 : 1 } });
    return i === 0;
  }
  // 用一個友方單位攻擊；bonus(u) 回傳 {power, hp, kw}
  async function attackWith(g, p, card, filter = () => true, bonus = () => ({}), opts = {}) {
    const ok = (u) => u.ctrl === p && g.canAttackWith(u) && filter(u) && g.attackTargets(u, { noBase: opts.noBase }).units.length + (opts.noBase ? 0 : 1) > 0;
    const a = await pick(g, p, card, L('選擇要攻擊的單位', 'choose a unit to attack with'), ok, { optional: !!opts.optional, ctx: { op: 'attack' } });
    if (!a) return null;
    const b = bonus(a) || {};
    let atkRef = null;
    await g.attack(a, { power: b.power || 0, hp: b.hp || 0, kw: b.kw, noBase: opts.noBase, strikeFirst: b.strikeFirst, onAttackExtra: (atk) => { atkRef = atk; if (opts.onAttack) return opts.onAttack(atk); } });
    return { a, atk: atkRef };
  }
  const shareTrait = (g, a, b) => (a.card.tr || []).some((t) => g.hasTrait(b, t));
  const removeShields = (u) => {
    const n = u.upgrades.length;
    u.upgrades = u.upgrades.filter((x) => x.card.n !== 'Shield');
    return n - u.upgrades.length;
  };
  SWU.FX4 = { may, pick, pickArena, pickBase, oppChooses, attackWith, shareTrait, removeShields };

  // 改正預先轉好的效果程式（programs.js）
  const FIX_PROG = {};
  const prog = (key, side, abilities) => (FIX_PROG[key.toLowerCase() + '#' + side] = { v: 1, src: 'prebuilt', abilities, failed: [] });

  // ===================== 第 1 批：比賽牌組用到的卡 =====================

  // 戴卓米羅（領袖面）：選一個敵方單位，它的控制者可以對它造成 2 點傷害；不這麼做的話你抽一張牌
  def('Dedra Meero | Not Wasting Time', 'leader', {
    actions: [
      {
        text: L('選一個敵方單位：對手選擇讓它受 2 點傷害，或讓你抽一張牌', 'Choose an enemy unit: its controller deals 2 damage to it or you draw'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.opp(ctrlOf(Ld)).units.length > 0,
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          g.pay(p, 1);
          const t = await pick(g, p, Ld, L('選擇一個敵方單位', 'choose an enemy unit'), (u) => u.ctrl !== p, { ctx: { op: 'damage', n: 2 } });
          if (!t) return;
          const q = t.ctrl;
          const dmg = await oppChooses(g, q, Ld, L(`要對 ${N(t)} 造成 2 點傷害嗎？（不要的話對手抽一張牌）`, `Deal 2 damage to ${t.card.n}? (If you don't, your opponent draws a card)`), L('造成 2 點傷害', 'Deal 2 damage'), L('讓對手抽牌', 'Let them draw'), g.remaining(t) > 2 || isTok(t));
          if (dmg) await g.damageUnit(t, 2, { p: q });
          else g.draw(p, 1);
        },
      },
    ],
  });

  // 赫拉（叛軍將軍）：攻擊結束時，如果這個單位對基地造成戰鬥傷害，回復自己基地等量傷害（含壓制溢出）
  def('Hera Syndulla | Renegade General', 'card', {
    onFriendlyAttackEnd(g, self, atk) {
      if (atk.attacker.uid !== self.uid || !(atk.baseDamage > 0)) return;
      g.healBase(self.ctrl, atk.baseDamage);
    },
  });

  // 杜庫（腐敗必須根除）：可以重置另一個單位；如果這麼做，回復一個基地等於那個單位費用的傷害
  def('Dooku | Corruption Must Be Eradicated', 'card', {
    async whenPlayed(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以重置另一個單位', 'you may ready another unit'), (x) => x !== u && x.exhausted, { optional: true, ctx: { op: 'ready' } });
      if (!t) return;
      g.ready(t);
      const n = t.card.c || 0;
      if (!n) return;
      const b = await pickBase(g, u.ctrl, u, false);
      g.healBase(b, n);
    },
  });

  // 光之造者：被擊敗時選一個區域，橫置那個區域的每個敵方單位
  def('Lightmaker | I Have An Idea', 'card', {
    async whenDefeated(g, u) {
      const p = u.ctrl;
      const cnt = (ar) => g.opp(p).units.filter((x) => x.arena === ar && !x.exhausted).length;
      const ar = await pickArena(g, p, u, cnt);
      for (const x of g.opp(p).units.filter((x) => x.arena === ar)) g.exhaust(x);
    },
  });

  // 妙招：攻擊；防守玩家在攻擊者區域每有一個單位，攻擊者 +1/+0
  def('Masterstroke', 'card', {
    async event(g, p, inst) {
      await attackWith(g, p, inst, () => true, (a) => ({ power: g.opp(p).units.filter((x) => x.arena === a.arena).length }));
    },
  });

  // 尤達（流亡的騙子）：被擊敗時可以把這張卡從棄牌堆放到牌庫頂；如果這麼做，回復一個基地 2 點
  def('Yoda | Trickster in Exile', 'card', {
    async whenDefeated(g, u) {
      const P = g.P(u.owner);
      const c = P.discard.find((x) => x.uid === u.uid);
      if (!c) return;
      if (!(await may(g, u.owner, u, L('要把尤達從棄牌堆放到牌庫頂嗎？（回復一個基地 2 點）', 'Put Yoda on top of your deck? (heal 2 damage from a base)')))) return;
      P.discard = P.discard.filter((x) => x !== c);
      P.deck.unshift(c);
      const b = await pickBase(g, u.owner, u, false);
      g.healBase(b, 2);
    },
  });

  // 芭莉絲（救贖自己）：回復一個單位最多 2 點；每回復 1 點給它一個優勢代幣
  def('Barriss Offee | Redeeming Herself', 'card', {
    async whenPlayed(g, u) {
      const t = await pick(g, u.ctrl, u, L('回復一個單位最多 2 點傷害（每回復 1 點給一個優勢代幣）', 'heal up to 2 damage from a unit (an Advantage token per damage healed)'), (x) => x.damage > 0, { ctx: { op: 'heal', n: 2 } });
      if (!t) return;
      const h = g.heal(t, 2);
      for (let i = 0; i < h; i++) g.giveToken(t, 'Advantage');
    },
  });

  // 緊急權力：選一個非領袖單位，支付任意資源；每支付 1 給它一個經驗代幣
  def('Emergency Powers', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個非領袖單位', 'choose a non-leader unit'), (x) => !g.isLeaderUnit(x), { ctx: { op: 'buff', p: 1, h: 1 } });
      if (!t) return;
      const max = g.readyResources(p) + (g.creditsUsable(p) ? g.P(p).credits || 0 : 0);
      const labels = [];
      for (let i = 0; i <= max; i++) labels.push(String(i));
      const i = await g.pickOption(p, `${N(inst)}：${L('要支付幾點資源？', 'pay how many resources?')}`, labels, { ctx: { aiPick: t.ctrl === p ? max : 0 } });
      const n = Math.max(0, i);
      if (!n || !g.canPay(p, n)) return;
      g.pay(p, n);
      g.giveExp(t, n);
    },
  });

  // 赫特人賈巴（塔圖因顯貴）：可以把一張升級收回擁有者手牌；如果回到你手上，可以免費打出它
  def('Jabba the Hutt | Eminence of Tatooine', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const ups = [];
      for (const h of g.allUnits()) for (const up of h.upgrades) if (!up.leaderPilot) ups.push({ uid: up.uid, card: up.card, host: h, up });
      if (!ups.length) return;
      const pk = await g.pickCards(p, `${N(u)}：${L('可以把一張升級收回擁有者手牌', 'you may return an upgrade to its owner\'s hand')}`, ups, 0, 1);
      if (!pk.length) return;
      const { host, up } = pk[0];
      host.upgrades = host.upgrades.filter((x) => x !== up);
      g.log('logBounce', up.card.n);
      if (/Token/.test(up.card.t)) return;
      const inst = { uid: up.uid, card: up.card, owner: up.owner };
      g.P(up.owner).hand.push(inst);
      if (up.owner !== p) return;
      if (!(await may(g, p, u, L(`要免費打出 ${N(up)} 嗎？`, `Play ${up.card.n} for free?`)))) return;
      await g.playCard(p, inst.uid, 'hand', { free: true });
    },
  });

  // 穿甲射擊：擊敗一個單位身上所有護盾，再對它造成 3 點傷害
  def('Piercing Shot', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個單位（擊敗它的護盾，再造成 3 點傷害）', 'choose a unit (defeat its Shields, then deal 3 damage)'), () => true, { ctx: { op: 'damage', n: 3 } });
      if (!t) return;
      if (removeShields(t)) g.log('logSaboteur', t.card.n);
      await g.damageUnit(t, 3, { p });
    },
  });

  // 席瑞爾卡恩：揭示後選一個單位，除非它的控制者棄一張手牌，否則對它造成 2 點傷害
  def('Syril Karn | Where is He?', 'card', {
    async onAttack(g, u) {
      const p = u.ctrl;
      if (!(await SWU.discloseFlow(g, p, ['Aggression', 'Aggression', 'Villainy'], u.card.n, true))) return;
      const t = await pick(g, p, u, L('選擇一個單位', 'choose a unit'), () => true, { ctx: { op: 'damage', n: 2 } });
      if (!t) return;
      const q = t.ctrl;
      if (g.P(q).hand.length && (await oppChooses(g, q, u, L(`要棄一張手牌來保護 ${N(t)} 嗎？（不棄的話它受 2 點傷害）`, `Discard a card to protect ${t.card.n}? (Otherwise it takes 2 damage)`), L('棄一張手牌', 'Discard a card'), L('受 2 點傷害', 'Take 2 damage'), g.remaining(t) <= 2 && !isTok(t) && (t.card.c || 0) >= 3))) {
        const d = await g.discardFromHand(q, 1);
        if (d.length) return;
      }
      await g.damageUnit(t, 2, { p });
    },
  });

  // 審訊機器人：橫置一個敵方單位；如果它費用 3 以下，它的控制者棄一張手牌
  def('Interrogation Droid', 'card', {
    async whenPlayed(g, u) {
      const t = await pick(g, u.ctrl, u, L('橫置一個敵方單位', 'exhaust an enemy unit'), (x) => x.ctrl !== u.ctrl, { ctx: { op: 'exhaust' } });
      if (!t) return;
      g.exhaust(t);
      if ((t.card.c || 0) <= 3) await g.discardFromHand(t.ctrl, 1);
    },
  });

  // 迫害者號：打出時／攻擊時選一個區域，可以對那個區域的每個單位造成 3 點傷害（敵我都會）
  async function persecutor(g, u) {
    const p = u.ctrl;
    const val = (ar) => g.allUnits().filter((x) => x.arena === ar).reduce((s, x) => s + (x.ctrl === p ? -1 : 1) * ((x.card.c || 1) + (g.remaining(x) <= 3 ? 2 : 0)), 0);
    const ar = await pickArena(g, p, u, val);
    if (!(await may(g, p, u, L(`要對${ar === 'Ground' ? '地面' : '太空'}的每個單位造成 3 點傷害嗎？`, `Deal 3 damage to each unit in the ${ar.toLowerCase()} arena?`)))) return;
    for (const x of g.allUnits().filter((x) => x.arena === ar)) await g.damageUnit(x, 3, { p });
  }
  def('Persecutor | Fire Over Scarif', 'card', { whenPlayed: persecutor, onAttack: persecutor });

  // 隱形之手號：打出時／完成攻擊（存活）時，可以搜尋牌庫頂 8 張找一個機器人單位抽到手上；費用 2 以下可以免費打出
  async function invisibleHand(g, u) {
    const p = u.ctrl;
    if (!(await may(g, p, u, L('要搜尋牌庫頂 8 張找機器人單位嗎？', 'Search the top 8 cards for a Droid unit?')))) return;
    const P = g.P(p);
    const top = P.deck.splice(0, g.searchN(p, 8));
    const ok = top.filter((c) => c.card.t === 'Unit' && (c.card.tr || []).includes('DROID'));
    const pk = ok.length ? await g.pickCards(p, `${N(u)}：${L('選一個機器人單位', 'choose a Droid unit')}`, ok, 0, 1) : [];
    P.deck.push(...SWU.shuffle(top.filter((c) => !pk.includes(c))));
    if (!pk.length) return;
    g.revealCards && g.revealCards(p, pk, 'search');
    P.hand.push(pk[0]);
    if ((pk[0].card.c || 0) <= 2 && (await may(g, p, u, L(`要免費打出 ${N(pk[0])} 嗎？`, `Play ${pk[0].card.n} for free?`)))) await g.playCard(p, pk[0].uid, 'hand', { free: true });
  }
  def('The Invisible Hand | Crawling With Vultures', 'card', {
    whenPlayed: invisibleHand,
    async onFriendlyAttackEnd(g, self, atk) {
      if (atk.attacker.uid === self.uid && g.findUnit(self.uid)) await invisibleHand(g, self);
    },
  });

  // 熟悉的策略：攻擊；如果攻擊者和另一個友方單位有共同特徵，+2/+0
  def('Familiar Strategem', 'card', {
    async event(g, p, inst) {
      await attackWith(g, p, inst, () => true, (a) => ({ power: g.P(p).units.some((o) => o !== a && shareTrait(g, a, o)) ? 2 : 0 }));
    },
  });

  // 鎖定目標：用載具單位攻擊，+2/+0，這次攻擊對基地造成傷害時抽一張牌
  def('Stay on Target', 'card', {
    async event(g, p, inst) {
      const r = await attackWith(g, p, inst, (u) => g.hasTrait(u, 'VEHICLE'), () => ({ power: 2 }));
      if (r && r.atk && r.atk.baseDamage > 0) g.draw(p, 1);
    },
  });

  // 登加（開火吧）：敵方費用最高的單位被擊敗時，建立一個信用代幣（每輪一次）
  def('Dengar | Take Your Shot', 'card', {
    onAnyDefeated(g, self, dead) {
      if (dead.ctrl === self.ctrl || dead.uid === self.uid) return;
      const c = dead.card.c || 0;
      if (g.P(dead.ctrl).units.some((x) => x.uid !== dead.uid && (x.card.c || 0) > c)) return;
      g.G.limits = g.G.limits || {};
      const k = 'dengar:' + self.uid;
      if (g.G.limits[k] === g.G.round) return;
      g.G.limits[k] = g.G.round;
      g.P(self.ctrl).credits += 1;
      g.log('logToken', g.P(self.ctrl).name, 'Credit', 1);
    },
  });

  // 亞蘇卡（相信原力）
  def('Ahsoka Tano | Trust in the Force', 'leader', {
    actions: [
      {
        text: L('選一個戰力比某個友方單位低的單位：+2/+0（本階段）', 'Give a unit with less power than a friendly unit +2/+0 for this phase'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.length > 0,
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          const maxF = Math.max(...g.P(p).units.map((x) => g.power(x)));
          const t = await pick(g, p, Ld, L('選擇一個戰力比某個友方單位低的單位', 'choose a unit with less power than a friendly unit'), (x) => g.power(x) < maxF, { ctx: { op: 'buff', p: 2 } });
          if (t) g.buff(t, 2, 0, 'phase');
        },
      },
    ],
  });
  def('Ahsoka Tano | Trust in the Force', 'unit', {
    async onAttack(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以讓一個戰力比她低的單位 +2/+0（本階段）', 'you may give a unit with less power than this unit +2/+0 for this phase'), (x) => g.power(x) < g.power(u), { optional: true, ctx: { op: 'buff', p: 2 } });
      if (t) g.buff(t, 2, 0, 'phase');
    },
  });

  // BD-1：選另一個友方單位；BD-1 在場期間，那個單位 +1/+0 並獲得破壞者
  def('BD-1 | Beep Boo Boo Bweep', 'card', {
    async whenPlayed(g, u) {
      const t = await pick(g, u.ctrl, u, L('選擇另一個友方單位', 'choose another friendly unit'), (x) => x !== u && x.ctrl === u.ctrl, { ctx: { op: 'buff', p: 1 } });
      if (t) u.bd1 = t.uid;
    },
    aura: (g, src, u) => (src.bd1 && u.uid === src.bd1 ? { p: 1, h: 0, kw: { Saboteur: true } } : null),
  });

  // 格里夫卡爾加（親切的行政官）：你打出或建立單位時（代幣也算）
  def('Greef Karga | Gracious Magistrate', 'leader', {
    async onEvent(g, Ld, ev) {
      const p = ctrlOf(Ld);
      if (ev.type !== 'enter' || !ev.u || ev.u.ctrl !== p || ev.deploy || !g.findUnit(ev.u.uid) || Ld.exhausted || Ld.deployed) return;
      if (!(await may(g, p, Ld, L(`要橫置領袖，給 ${N(ev.u)} 一個優勢代幣嗎？`, `Exhaust this leader to give ${ev.u.card.n} an Advantage token?`)))) return;
      Ld.exhausted = true;
      g.giveToken(ev.u, 'Advantage');
    },
  });
  def('Greef Karga | Gracious Magistrate', 'unit', {
    onEvent(g, self, ev) {
      if (ev.type !== 'enter' || !ev.u || ev.u.ctrl !== self.ctrl || ev.deploy || ev.u.uid === self.uid || !g.findUnit(ev.u.uid)) return;
      g.giveToken(ev.u, 'Advantage');
    },
  });

  // 迷惑：看對手手牌，然後讓對手一個費用 6 以下的非領袖單位回到手牌
  prog('Beguile', 'card', [{ trigger: 'event', steps: [{ op: 'lookHand' }, { op: 'bounce', target: { sel: 'choose', side: 'enemy', f: { nonLeader: true, maxCost: 6 } } }] }]);

  // ---------- 駕駛員領袖：「附著單位是領袖單位，獲得…」 ----------
  const pilotGrant = (key, kw, hooks, extra) =>
    def(key, 'unit', {
      attachedStatic: (g, up, u) => {
        const x = extra ? extra(g, up, u) : null;
        return kw || x ? { p: (x && x.p) || 0, h: (x && x.h) || 0, kw: kw || {} } : null;
      },
      grantFor: hooks ? (g, up, host) => hooks(g, up, host) : undefined,
    });
  // 亞莎凡崔斯（我獨自行動）：獲得堅毅，以及「攻擊時：可以對友方單位造成 1 點傷害；如果這麼做，對同區域的敵方單位造成 1 點傷害」
  pilotGrant('Asajj Ventress | I Work Alone', { Grit: true }, (g, up, host) => ({
    async onAttack(g, u) {
      const p = u.ctrl;
      const f = await pick(g, p, up, L('可以對一個友方單位造成 1 點傷害', 'you may deal 1 damage to a friendly unit'), (x) => x.ctrl === p, { optional: true, ctx: { op: 'damage', n: 1, self: true } });
      if (!f) return;
      await g.damageUnit(f, 1, { p });
      const e = await pick(g, p, up, L('對同區域的一個敵方單位造成 1 點傷害', 'deal 1 damage to an enemy unit in the same arena'), (x) => x.ctrl !== p && x.arena === u.arena, { ctx: { op: 'damage', n: 1 } });
      if (e) await g.damageUnit(e, 1, { p });
    },
  }));
  // 馮瑞格少校：獲得「攻擊時：可以讓這個區域另一個單位 +1/+0（本階段）」
  pilotGrant('Major Vonreg | Red Baron', null, (g, up, host) => ({
    async onAttack(g, u) {
      const t = await pick(g, u.ctrl, up, L('可以讓這個區域另一個單位 +1/+0', 'you may give another unit in this arena +1/+0'), (x) => x !== u && x.arena === u.arena, { optional: true, ctx: { op: 'buff', p: 1 } });
      if (t) g.buff(t, 1, 0, 'phase');
    },
  }));
  // 里歐杜蘭特：獲得破壞者；如果是運輸艦，再 +1/+0
  pilotGrant('Rio Durant | Wisecracking Wheelman', { Saboteur: true }, null, (g, up, u) => (g.hasTrait(u, 'TRANSPORT') ? { p: 1 } : null));
  // 韋奇安德列斯（紅色中隊隊長）：獲得「攻擊時：本階段你打出的下一張駕駛員卡少 1 費（含 Piloting 費用）」
  pilotGrant('Wedge Antilles | Leader of Red Squadron', null, (g, up, host) => ({
    onAttack(g, u) {
      g.addNext(u.ctrl, { f: (c, o) => (c.tr || []).includes('PILOT') || !!(o && o.asPilot), n: 1, phaseId: g.G.phaseId });
    },
  }));


  // ===================== 第 2 批：Premier 可用卡（A～D） =====================
  // ---------- 通用小工具（第 2 批） ----------
  // 「你控制 X（單位、升級或領袖）」
  const controlsNamed = (g, p, name) => {
    const m = (c) => c.n === name;
    if (m(g.P(p).leader.card)) return true;
    for (const u of g.allUnits()) {
      if (u.ctrl === p && m(u.card)) return true;
      for (const up of u.upgrades) if ((up.owner === p || (up.leaderPilot && up.owner === p)) && m(up.card)) return true;
    }
    return false;
  };
  const leftPlayThisPhase = (g, p, f = () => true) =>
    (g.G.defeated || []).some((d) => d.phaseId === g.G.phaseId && d.ctrl === p && f(d)) || (g.G.left || []).some((d) => d.phaseId === g.G.phaseId && d.ctrl === p);
  const otherAttacked = (g, u) => (g.G.attackers || []).some((a) => a.phaseId === g.G.phaseId && (!u || a.uid !== u.uid));
  const hasKeyword = (g, u) => Object.keys(g.kw(u)).some((k) => g.kw(u)[k]);
  const tokenUps = (u) => u.upgrades.filter((x) => /Token/.test(x.card.t));
  const aspectsAmong = (g, p) => new Set(g.P(p).units.flatMap((u) => u.card.a || []));
  // 擊敗一個友方資源（費用的一部分）
  async function defeatResource(g, p, card) {
    const P = g.P(p);
    if (!P.resources.length) return false;
    const pk = await g.pickCards(p, `${N(card)}：${L('選擇要擊敗的資源', 'choose a resource to defeat')}`, P.resources, 1, 1, { aiPick: 0 });
    const r = pk[0] || P.resources.find((x) => x.exhausted) || P.resources[0];
    P.resources = P.resources.filter((x) => x !== r);
    g.P(r.owner).discard.push({ uid: r.uid, card: r.card, owner: r.owner });
    g.log('logDefeat', r.card.n);
    return true;
  }
  // 把一個友方資源收回手牌（Bail Organa、Citadel Research Center）
  async function returnResource(g, p, card) {
    const P = g.P(p);
    if (!P.resources.length) return false;
    const pk = await g.pickCards(p, `${N(card)}：${L('選擇要收回手牌的資源', 'choose a resource to return to hand')}`, P.resources, 1, 1);
    const r = pk[0] || P.resources[0];
    P.resources = P.resources.filter((x) => x !== r);
    P.hand.push({ uid: r.uid, card: r.card, owner: r.owner });
    g.log('logBounce', r.card.n);
    return true;
  }
  // 抽牌紀錄（「這個階段你抽過的牌數」）
  {
    const G0 = SWU.Game.prototype;
    const draw0 = G0.draw;
    G0.draw = function (p, n = 1) {
      const before = this.P(p).hand.length;
      const r = draw0.call(this, p, n);
      const k = this.P(p).hand.length - before;
      if (k > 0) {
        const D = (this.G.drawLog = this.G.drawLog || []);
        D.push({ p, n: k, phaseId: this.G.phaseId });
      }
      return r;
    };
    // 「下一次對這個基地造成的傷害被防止」（Close the Shield Gate）
    const dmgBase0 = G0.damageBase;
    G0.damageBase = function (p, n, src) {
      const sg = this.G.shieldGate;
      if (n > 0 && sg && sg[p] === this.G.phaseId) {
        sg[p] = null;
        this.log('logNote', SWU.lang === 'en' ? 'Damage to the base was prevented' : '對基地的傷害被防止了');
        return 0;
      }
      return dmgBase0.call(this, p, n, src);
    };
  }
  const drawnThisPhase = (g, p) => (g.G.drawLog || []).filter((d) => d.p === p && d.phaseId === g.G.phaseId).reduce((s, d) => s + d.n, 0);
  const dealTo = async (g, p, card, n, filter, opts = {}) => {
    const t = await pick(g, p, card, opts.q || L(`對一個單位造成 ${n} 點傷害`, `deal ${n} damage to a unit`), filter || (() => true), { optional: opts.optional, ctx: { op: 'damage', n } });
    if (t) await g.damageUnit(t, n, { p });
    return t;
  };

  // 危險處境：除非控制者說「還可能更糟」，否則把敵方非領袖單位收回手牌；說了的話你可以免費打出 It's Worse
  def('A Precarious Predicament', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個敵方非領袖單位', 'choose an enemy non-leader unit'), (u) => u.ctrl !== p && !g.isLeaderUnit(u), { ctx: { op: 'bounce' } });
      if (!t) return;
      const say = await oppChooses(g, t.ctrl, inst, L('要說「還可能更糟」嗎？（不說的話這個單位回到手牌）', 'Say "It could be worse"? (Otherwise the unit returns to hand)'), L('還可能更糟', 'It could be worse'), L('讓它回手牌', 'Return it'), (t.card.c || 0) >= 3);
      if (!say) return g.returnToHand(t);
      const P = g.P(p);
      const cands = [...P.hand.map((c) => ({ c, from: 'hand' })), ...P.resources.map((c) => ({ c, from: 'resource' }))].filter((x) => x.c.card.n === "It's Worse");
      if (!cands.length || !(await may(g, p, inst, L('要免費打出 It\'s Worse 嗎？', "Play It's Worse for free?")))) return;
      await g.playCard(p, cands[0].c.uid, cands[0].from, { free: true });
    },
  });
  // AAT 焚化坦克：對最多 4 個其他地面單位各 1 點；沒有友方單位因此受傷的話，對自己基地 2 點
  def('AAT Incinerator', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const cands = g.allUnits().filter((x) => x !== u && x.arena === 'Ground');
      const pk = await g.pickCards(p, `${N(u)}：${L('選最多 4 個其他地面單位各造成 1 點傷害', 'choose up to 4 other ground units (1 damage each)')}`, cands.map((x) => ({ uid: x.uid, card: x.card })), 0, 4);
      let hitFriendly = false;
      for (const x of pk) {
        const t = g.findUnit(x.uid);
        if (!t) continue;
        const d = await g.damageUnit(t, 1, { p });
        if (d > 0 && t.ctrl === p) hitFriendly = true;
      }
      if (!hitFriendly) g.damageBase(p, 2, { p });
    },
  });
  // 霍爾多（我們不孤單）：抵抗組織單位，或身上有抵抗組織升級的單位
  const resistanceOK = (g, u) => g.hasTrait(u, 'RESISTANCE') || u.upgrades.some((x) => (x.card.tr || []).includes('RESISTANCE'));
  def("Admiral Holdo | We're Not Alone", 'leader', {
    actions: [
      {
        text: L('抵抗組織單位 +2/+2（本階段）', 'Give a Resistance unit +2/+2 for this phase'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.allUnits().some((u) => resistanceOK(g, u)),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          g.pay(p, 1);
          const t = await pick(g, p, Ld, L('選擇抵抗組織單位（或身上有抵抗組織升級）', 'choose a Resistance unit (or one with a Resistance upgrade)'), (u) => resistanceOK(g, u), { ctx: { op: 'buff', p: 2, h: 2 } });
          if (t) g.buff(t, 2, 2, 'phase');
        },
      },
    ],
  });
  def("Admiral Holdo | We're Not Alone", 'unit', {
    async onAttack(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以讓另一個抵抗組織單位 +2/+2', 'you may give another Resistance unit +2/+2'), (x) => x !== u && resistanceOK(g, x), { optional: true, ctx: { op: 'buff', p: 2, h: 2 } });
      if (t) g.buff(t, 2, 2, 'phase');
    },
  });
  // 川奇上將（領袖面）：棄一張費用 3 以上的手牌，抽一張
  def('Admiral Trench | chk-chk-chk-chk', 'leader', {
    actions: [
      {
        text: L('棄一張費用 3 以上的手牌，抽一張', 'Discard a card that costs 3 or more, then draw'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).hand.some((c) => (c.card.c || 0) >= 3),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          const P = g.P(p);
          const ok = P.hand.filter((c) => (c.card.c || 0) >= 3);
          const pk = await g.pickCards(p, `${N(Ld)}：${L('棄一張費用 3 以上的手牌', 'discard a card that costs 3 or more')}`, ok, 1, 1);
          if (!pk.length) return;
          P.hand = P.hand.filter((c) => c !== pk[0]);
          P.discard.push(pk[0]);
          g.log('logDiscard', P.name, pk[0].card.n);
          g.noteHandDiscard(p, pk[0]);
          g.draw(p, 1);
        },
      },
    ],
  });
  // 川奇上將（部署時）：展示牌庫頂 4 張，對手棄其中 2 張，你抽剩下的 1 張、棄另一張
  def('Admiral Trench | chk-chk-chk-chk', 'unit', {
    async whenDeployed(g, u) {
      const p = u.ctrl, P = g.P(p);
      const top = P.deck.splice(0, 4);
      if (!top.length) return;
      g.revealCards && g.revealCards(p, top, 'reveal');
      const opp = await g.pickCards(1 - p, `${N(u)}：${L('選 2 張讓對手棄掉', 'choose 2 of them to discard')}`, top, Math.min(2, top.length), 2);
      const rest = top.filter((c) => !opp.includes(c));
      const keep = rest.length ? await g.pickCards(p, `${N(u)}：${L('選 1 張抽到手上（另一張棄掉）', 'choose 1 to draw (discard the other)')}`, rest, 1, 1) : [];
      for (const c of top) {
        if (keep.includes(c)) P.hand.push(c);
        else {
          P.discard.push(c);
          g.noteDiscarded(c, 'deck');
        }
      }
    },
  });
  // 尤拉倫上將（艦隊協調官）：打出時選 堅毅／回復 1／哨兵／護盾；在場期間每個友方載具單位獲得那個關鍵字
  const YK = [['Grit', '堅毅'], ['Restore', '回復 1'], ['Sentinel', '哨兵'], ['Shielded', '護盾']];
  def('Admiral Yularen | Fleet Coordinator', 'card', {
    async whenPlayed(g, u) {
      const i = await g.pickOption(u.ctrl, `${N(u)}：${L('選擇一個關鍵字', 'choose a keyword')}`, YK.map((k) => L(k[1], k[0] === 'Restore' ? 'Restore 1' : k[0])), { ctx: { aiPick: 2 } });
      u.yularenKw = YK[Math.max(0, i)][0];
    },
    aura: (g, src, u) => {
      if (!src.yularenKw || u.ctrl !== src.ctrl || !g.hasTrait(u, 'VEHICLE')) return null;
      return { p: 0, h: 0, kw: { [src.yularenKw]: src.yularenKw === 'Restore' ? 1 : true } };
    },
  });
  // 冒險者狙擊步槍：附著單位獲得「行動［橫置］：選一個未受傷的非領袖地面單位，本階段它的印刷生命視為 1」
  def('Adventurer Sniper Rifle', 'card', {
    grantFor: (g, up, host) => ({
      actions: [
        {
          text: L('未受傷的非領袖地面單位：本階段印刷生命視為 1', 'An undamaged non-leader ground unit: printed HP is 1 this phase'),
          can: (g, u) => !u.exhausted && host.upgrades.includes(up),
          async run(g, u) {
            u.exhausted = true;
            const t = await pick(g, u.ctrl, up, L('選擇一個未受傷的非領袖地面單位', 'choose an undamaged non-leader ground unit'), (x) => !x.damage && !g.isLeaderUnit(x) && x.arena === 'Ground', { ctx: { op: 'buff', h: -9 } });
            if (t) g.buff(t, 0, 1 - (t.card.h || 0), 'phase');
          },
        },
      ],
    }),
  });
  // 全體報到：橫置最多 2 個友方太空單位，每橫置一個建立一個 X 翼代幣
  def('All Wings Report In', 'card', {
    async event(g, p, inst) {
      const cands = g.P(p).units.filter((u) => u.arena === 'Space' && !u.exhausted);
      const pk = await g.pickCards(p, `${N(inst)}：${L('橫置最多 2 個友方太空單位', 'exhaust up to 2 friendly space units')}`, cands.map((u) => ({ uid: u.uid, card: u.card })), 0, 2);
      let n = 0;
      for (const x of pk) {
        const u = g.findUnit(x.uid);
        if (u && !u.exhausted) {
          g.exhaust(u);
          n++;
        }
      }
      if (n) g.createToken(p, 'X-Wing', n);
    },
  });
  // 普萊德（無情效率）：被擊敗時給戰力最高的友方單位一個經驗代幣
  def('Allegiant General Pryde | Heartless Efficiency', 'card', {
    async whenDefeated(g, u) {
      const us = g.P(u.ctrl).units.filter((x) => x.uid !== u.uid);
      if (!us.length) return;
      const mx = Math.max(...us.map((x) => g.power(x)));
      const t = await pick(g, u.ctrl, u, L('選擇戰力最高的友方單位', 'choose the friendly unit with the most power'), (x) => us.includes(x) && g.power(x) === mx, { ctx: { op: 'buff', p: 1, h: 1 } });
      if (t) g.giveExp(t, 1);
    },
  });
  // 聯盟前哨站：史詩行動［擊敗一個友方代幣］：給一個單位經驗或護盾，或建立信用代幣
  def('Alliance Outpost | Lowick', 'card', {
    actions: [
      {
        text: L('擊敗友方代幣：經驗／護盾／信用代幣', 'Defeat a friendly token: Experience, Shield, or Credit'),
        can: (g, B) => !B.epicUsed && (g.P(ctrlOf(B)).units.some(isTok) || g.P(ctrlOf(B)).units.some((u) => tokenUps(u).length) || g.P(ctrlOf(B)).credits > 0),
        async run(g, B) {
          const p = ctrlOf(B);
          B.epicUsed = true;
          const P = g.P(p);
          const toks = [...P.units.filter(isTok).map((u) => ({ uid: u.uid, card: u.card, u })), ...P.units.flatMap((u) => tokenUps(u).map((x) => ({ uid: x.uid, card: x.card, host: u, up: x })))];
          const opts = toks.map((t) => t.card.n + (t.host ? ' (' + t.host.card.n + ')' : ''));
          if (P.credits > 0) opts.push(L('信用代幣', 'Credit token'));
          const i = await g.pickOption(p, `${N(B)}：${L('擊敗哪一個友方代幣？', 'defeat which friendly token?')}`, opts, { ctx: { aiPick: P.credits > 0 ? opts.length - 1 : 0 } });
          if (i < 0) return;
          if (i >= toks.length) P.credits--;
          else if (toks[i].host) g.removeUpgrade(toks[i].host, toks[i].up);
          else await g.defeat(toks[i].u);
          const j = await g.pickOption(p, `${N(B)}：${L('選擇一項', 'choose one')}`, [L('給一個單位經驗代幣', 'Experience token to a unit'), L('給一個單位護盾代幣', 'Shield token to a unit'), L('建立信用代幣', 'Create a Credit token')], { ctx: { aiPick: 0 } });
          if (j === 2) {
            P.credits++;
            return;
          }
          const t = await pick(g, p, B, L('選擇一個單位', 'choose a unit'), () => true, { ctx: { op: 'buff', p: 1, h: 1 } });
          if (t) j === 1 ? g.giveShield(t) : g.giveExp(t, 1);
        },
      },
    ],
  });
  // 永遠兩人：選 2 個友方獨特西斯單位，各給 2 護盾 2 經驗，擊敗其他所有友方單位
  def('Always Two', 'card', {
    async event(g, p, inst) {
      const ok = g.P(p).units.filter((u) => u.card.u && g.hasTrait(u, 'SITH'));
      if (ok.length < 2) return;
      const pk = await g.pickCards(p, `${N(inst)}：${L('選 2 個友方獨特西斯單位', 'choose 2 friendly unique Sith units')}`, ok.map((u) => ({ uid: u.uid, card: u.card })), 2, 2);
      if (pk.length < 2) return;
      const keep = new Set(pk.map((x) => x.uid));
      for (const x of pk) {
        const u = g.findUnit(x.uid);
        if (!u) continue;
        g.giveShield(u);
        g.giveShield(u);
        g.giveExp(u, 2);
      }
      for (const u of [...g.P(p).units]) if (!keep.has(u.uid)) await g.defeat(u);
    },
  });
  // 赦免官：可以橫置一個有一個以上關鍵字的單位
  def('Amnesty Officer', 'card', {
    async whenPlayed(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以橫置一個有關鍵字的單位', 'you may exhaust a unit with one or more Keywords'), (x) => hasKeyword(g, x), { optional: true, ctx: { op: 'exhaust' } });
      if (t) g.exhaust(t);
    },
  });
  // 安納金（受黑暗面誘惑）：打出一張邪惡非單位卡，無視阿斯佩克特懲罰
  const anakinTempted = async (g, p, src) => {
    const ok = g.P(p).hand.filter((c) => c.card.t !== 'Unit' && (c.card.a || []).includes('Villainy') && g.canPay(p, g.costOf(p, c.card, { ignoreAspect: true })));
    if (!ok.length) return;
    const pk = await g.pickCards(p, `${N(src)}：${L('打出一張邪惡非單位卡（無視阿斯佩克特懲罰）', 'play a Villainy non-unit card (ignore aspect penalties)')}`, ok, 0, 1);
    if (pk.length) await g.playCard(p, pk[0].uid, 'hand', { ignoreAspect: true });
  };
  def('Anakin Skywalker | Tempted by the Dark Side', 'leader', {
    actions: [{ text: L('打出邪惡非單位卡', 'Play a Villainy non-unit card'), can: (g, Ld) => !Ld.exhausted && !!g.P(ctrlOf(Ld)).force, async run(g, Ld) { Ld.exhausted = true; g.useForce(ctrlOf(Ld)); await anakinTempted(g, ctrlOf(Ld), Ld); } }],
  });
  def('Anakin Skywalker | Tempted by the Dark Side', 'unit', {
    actions: [{ text: L('打出邪惡非單位卡', 'Play a Villainy non-unit card'), can: (g, u) => !!g.P(u.ctrl).force, async run(g, u) { g.useForce(u.ctrl); await anakinTempted(g, u.ctrl, u); } }],
  });
  // 安納金（秘密丈夫）：你控制帕德梅（領袖或單位）時獲得突襲 2
  def('Anakin Skywalker | Secret Husband', 'card', { static: (g, u) => (controlsNamed(g, u.ctrl, 'Padmé Amidala') ? { p: 0, h: 0, kw: { Raid: 2 } } : null) });
  // 黑一號：被升級時 +1/+0；攻擊時，如果你控制波戴姆隆（單位、升級或領袖），可以造成 1 點傷害
  def('Black One | Straight At Them', 'card', {
    static: (g, u) => (u.upgrades.length ? { p: 1, h: 0 } : null),
    async onAttack(g, u) {
      if (controlsNamed(g, u.ctrl, 'Poe Dameron')) await dealTo(g, u.ctrl, u, 1, null, { optional: true });
    },
  });
  // 費特的火噴號：打出時／攻擊時對一位玩家造成 1 點間接傷害；你控制波巴費特（單位、升級或領袖）時改成 2
  async function firespray(g, u) {
    const q = 1 - u.ctrl;
    await g.dealIndirect(u.ctrl, q, controlsNamed(g, u.ctrl, 'Boba Fett') ? 2 : 1, { p: u.ctrl });
  }
  def("Fett's Firespray | Feared Silhouette", 'card', { whenPlayed: firespray, onAttack: firespray });
  // 亞莎凡崔斯（光頭也美麗）：攻擊；攻擊完成後如果攻擊者存活，可以重置一個資源
  def('Asajj Ventress | Bald and Beautiful', 'leader', {
    actions: [
      {
        text: L('攻擊；存活的話可以重置一個資源', 'Attack; if it survives, you may ready a resource'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((u) => g.canAttackWith(u)),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          const r = await attackWith(g, p, Ld);
          if (r && g.findUnit(r.a.uid)) {
            const ex = g.P(p).resources.find((x) => x.exhausted);
            if (ex && (await may(g, p, Ld, L('要重置一個資源嗎？', 'Ready a resource?')))) ex.exhausted = false;
          }
        },
      },
    ],
  });
  // 亞莎凡崔斯（沒時間後悔）：攻擊；這次攻擊把突襲換成回復、回復換成突襲
  const swapRaidRestore = (g, a) => {
    const k = g.kw(a);
    const r = typeof k.Raid === 'number' ? k.Raid : 0, s = typeof k.Restore === 'number' ? k.Restore : 0;
    return r || s ? { kw: { Raid: s - r, Restore: r - s } } : {};
  };
  def('Asajj Ventress | No Time for Regret', 'leader', {
    actions: [{ text: L('攻擊（突襲與回復互換）', 'Attack (swap Raid and Restore)'), can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((u) => g.canAttackWith(u)), async run(g, Ld) { Ld.exhausted = true; await attackWith(g, ctrlOf(Ld), Ld, () => true, (a) => swapRaidRestore(g, a)); } }],
  });
  def('Asajj Ventress | No Time for Regret', 'unit', {
    actions: [{ text: L('攻擊（突襲與回復互換）', 'Attack (swap Raid and Restore)'), can: (g, u) => g.P(u.ctrl).units.some((x) => g.canAttackWith(x)), async run(g, u) { await attackWith(g, u.ctrl, u, () => true, (a) => swapRaidRestore(g, a)); } }],
  });
  // 全面進攻：3 點；友方單位有 4 種以上阿斯佩克特時可以改成 5 點
  def('Attack From All Sides', 'card', {
    async event(g, p, inst) {
      const big = aspectsAmong(g, p).size >= 4;
      await dealTo(g, p, inst, big ? 5 : 3, null);
    },
  });
  // 阿克斯沃夫斯（無畏）：你抽一張以上的牌時（含重整階段），給這個單位一個優勢代幣
  def('Axe Woves | Undaunted', 'card', {
    onEvent(g, self, ev) {
      if (ev.type === 'draw' && ev.p === self.ctrl && g.findUnit(self.uid)) g.giveToken(self, 'Advantage');
    },
  });
  // 巴布弗里克：可以用友方機器人攻擊，這次攻擊造成等於剩餘生命的傷害（取代戰力）
  def('Babu Frik | Heyyy!', 'card', {
    actions: [
      {
        text: L('用機器人攻擊（傷害等於剩餘生命）', 'Attack with a Droid (damage equal to remaining HP)'),
        can: (g, u) => !u.exhausted && g.P(u.ctrl).units.some((x) => g.hasTrait(x, 'DROID') && g.canAttackWith(x)),
        async run(g, u) {
          u.exhausted = true;
          await attackWith(g, u.ctrl, u, (x) => g.hasTrait(x, 'DROID'), (a) => ({ power: g.remaining(a) - g.power(a) }), { optional: true });
        },
      },
    ],
  });
  // 赫特人撐腰：建立信用代幣；可以對一個單位造成等於友方信用代幣數量的傷害
  prog('Backed by the Hutts', 'card', [{ trigger: 'event', steps: [{ op: 'credit', n: 1 }, { op: 'damage', n: { x: 'credits' }, target: { sel: 'choose', side: 'any', f: {} }, optional: true }] }]);
  // 貝爾歐加納（領袖面）：本階段有友方單位被擊敗時，把一個友方資源收回手牌，再把牌庫頂放成資源
  def('Bail Organa | Doing Everything He Can', 'leader', {
    actions: [
      {
        text: L('資源收回手牌、牌庫頂放成資源', 'Return a resource to hand, resource the top card'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && (g.G.defeated || []).some((d) => d.phaseId === g.G.phaseId && d.ctrl === ctrlOf(Ld)),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          g.pay(p, 1);
          if (await returnResource(g, p, Ld)) g.resourceTop(p);
        },
      },
    ],
  });
  // 貝蘭史考（神秘大師）：可以使用原力；如果這麼做，把費用 4 以下的非領袖單位收回擁有者手牌，然後擁有者可以免費打出它
  def('Baylan Skoll | Enigmatic Master', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      if (!g.P(p).force || !(await may(g, p, u, L('要使用原力嗎？', 'Use the Force?')))) return;
      g.useForce(p);
      const t = await pick(g, p, u, L('選一個費用 4 以下的非領袖單位收回手牌', 'choose a non-leader unit that costs 4 or less to return to hand'), (x) => !g.isLeaderUnit(x) && (x.card.c || 0) <= 4, { ctx: { op: 'bounce' } });
      if (!t) return;
      const owner = t.owner, uid = t.uid;
      g.returnToHand(t);
      const inst = g.P(owner).hand.find((c) => c.uid === uid);
      if (inst && (await may(g, owner, inst, L(`要免費打出 ${N(inst)} 嗎？`, `Play ${inst.card.n} for free?`)))) await g.playCard(owner, uid, 'hand', { free: true });
    },
  });
  // 貝蘭史考（墮落的絕地）：打出時／攻擊結束時：本階段敵方基地受過傷害 → 給一個單位優勢代幣；本階段友方升級被擊敗過 → 可以橫置一個單位
  async function baylanFallen(g, u) {
    const p = u.ctrl;
    if ((g.G.baseHits || []).some((h) => h.p === 1 - p && h.phaseId === g.G.phaseId)) {
      const t = await pick(g, p, u, L('給一個單位優勢代幣', 'give an Advantage token to a unit'), () => true, { ctx: { op: 'buff', p: 1 } });
      if (t) g.giveToken(t, 'Advantage');
    }
    if ((g.G.upDefeated || []).some((d) => d.phaseId === g.G.phaseId && d.owner === p)) {
      const t = await pick(g, p, u, L('可以橫置一個單位', 'you may exhaust a unit'), () => true, { optional: true, ctx: { op: 'exhaust' } });
      if (t) g.exhaust(t);
    }
  }
  def('Baylan Skoll | Fallen Jedi', 'card', {
    whenPlayed: baylanFallen,
    async onFriendlyAttackEnd(g, self, atk) {
      if (atk.attacker.uid === self.uid) await baylanFallen(g, self);
    },
  });
  {
    const G0 = SWU.Game.prototype;
    const db0 = G0.damageBase;
    G0.damageBase = function (p, n, src) {
      const r = db0.call(this, p, n, src);
      if (r > 0) (this.G.baseHits = this.G.baseHits || []).push({ p, phaseId: this.G.phaseId, by: src && ((src.attacker && src.attacker.uid) || (src.unit && src.unit.uid)) });
      return r;
    };
    const du0 = G0.dropUpgrade;
    G0.dropUpgrade = function (up, host) {
      if (host && !/Token/.test(up.card.t)) (this.G.upDefeated = this.G.upDefeated || []).push({ owner: up.owner, phaseId: this.G.phaseId });
      return du0.call(this, up, host);
    };
  }
  // 貝蘭史考（超越夢想的力量）
  const aloneInArena = (g, u, nonLeader) => !g.P(u.ctrl).units.some((x) => x !== u && x.arena === u.arena && (!nonLeader || !g.isLeaderUnit(x)));
  def('Baylan Skoll | Power Beyond Dream', 'leader', {
    actions: [
      {
        text: L('區域裡唯一的友方單位 +2/+2', 'Only friendly unit in its arena gets +2/+2'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          g.pay(p, 1);
          const t = await pick(g, p, Ld, L('選擇一個友方單位', 'choose a friendly unit'), (x) => x.ctrl === p, { ctx: { op: 'buff', p: 2, h: 2 } });
          if (t && aloneInArena(g, t, false)) g.buff(t, 2, 2, 'phase');
        },
      },
    ],
  });
  def('Baylan Skoll | Power Beyond Dream', 'unit', {
    async onAttack(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以讓區域裡唯一的友方非領袖單位 +2/+2 並獲得哨兵', 'you may give the only friendly non-leader unit in its arena +2/+2 and Sentinel'), (x) => x.ctrl === u.ctrl && !g.isLeaderUnit(x) && aloneInArena(g, x, true), { optional: true, ctx: { op: 'buff', p: 2, h: 2 } });
      if (t) g.buff(t, 2, 2, 'phase', { Sentinel: true });
    },
  });
  // 貝勒特瓦蘭斯：攻擊時抽一張；可以對地面單位造成等於本階段抽牌數的傷害
  def('Beilert Valance | Target: Vader', 'card', {
    async onAttack(g, u) {
      g.draw(u.ctrl, 1);
      const n = drawnThisPhase(g, u.ctrl);
      if (n) await dealTo(g, u.ctrl, u, n, (x) => x.arena === 'Ground', { optional: true });
    },
  });
  // 班索羅（面對光明）：重置另一個友方單位，本階段它不能被攻擊
  const benSolo = async (g, u) => {
    const t = await pick(g, u.ctrl, u, L('重置另一個友方單位（本階段不能被攻擊）', "ready another friendly unit (it can't be attacked this phase)"), (x) => x !== u && x.ctrl === u.ctrl, { ctx: { op: 'ready' } });
    if (!t) return;
    g.ready(t);
    t.cantBeAttacked = g.G.phaseId;
  };
  def('Ben Solo | Facing the Light', 'card', { whenPlayed: benSolo, whenDefeated: benSolo });
  // 背叛的信任：本階段那個敵方單位不能造成戰鬥傷害
  def('Betrayed Trust', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個敵方單位（本階段不能造成戰鬥傷害）', "choose an enemy unit (it can't deal combat damage this phase)"), (u) => u.ctrl !== p, { ctx: { op: 'exhaust' } });
      if (t) t.noCombatDmg = g.G.phaseId;
    },
  });
  {
    const G0 = SWU.Game.prototype;
    const du = G0.damageUnit;
    G0.damageUnit = async function (u, n, src = {}) {
      if (src && src.combat) {
        const from = src.attacker || src.defender;
        if (from && from.noCombatDmg === this.G.phaseId) return 0;
      }
      return du.call(this, u, n, src);
    };
    const db = G0.damageBase;
    G0.damageBase = function (p, n, src) {
      if (src && src.combat && src.attacker && src.attacker.noCombatDmg === this.G.phaseId) return 0;
      return db.call(this, p, n, src);
    };
  }
  // 大膽抵抗：最多 3 個有共同特徵的單位各 +2/+0
  def('Bold Resistance', 'card', {
    async event(g, p, inst) {
      const all = g.allUnits();
      const pk = await g.pickCards(p, `${N(inst)}：${L('選最多 3 個有共同特徵的單位', 'choose up to 3 units that share a Trait')}`, all.map((u) => ({ uid: u.uid, card: u.card })), 0, 3);
      const us = pk.map((x) => g.findUnit(x.uid)).filter(Boolean);
      if (!us.length) return;
      const common = (us[0].card.tr || []).filter((t) => us.every((u) => g.hasTrait(u, t)));
      if (us.length > 1 && !common.length) return g.log('logNote', L('選的單位沒有共同特徵', 'The chosen units share no Trait'));
      for (const u of us) g.buff(u, 2, 0, 'phase');
    },
  });
  // 波塔夏夜旗手：友方單位攻擊時，如果本階段還沒有其他單位攻擊過（含敵方），回復自己基地 2 點
  def('Boonta Eve Flagbearer', 'card', {
    onFriendlyAttack(g, self, atk) {
      if (atk.attacker.ctrl === self.ctrl && !otherAttacked(g, atk.attacker)) g.healBase(self.ctrl, 2);
    },
  });
  // 博斯萊昂妮：選另一個單位身上的一種代幣升級，再給那個單位一個同樣的代幣
  async function lyonie(g, u) {
    const cands = g.allUnits().filter((x) => x !== u && tokenUps(x).length);
    const t = await pick(g, u.ctrl, u, L('可以選一個身上有代幣升級的其他單位', 'you may choose another unit with a token upgrade'), (x) => cands.includes(x), { optional: true, ctx: { op: 'buff', p: 1 } });
    if (!t) return;
    const kinds = [...new Set(tokenUps(t).map((x) => x.card.n))];
    const i = kinds.length > 1 ? await g.pickOption(u.ctrl, `${N(u)}：${L('選擇代幣種類', 'choose a token')}`, kinds, { ctx: { aiPick: Math.max(0, kinds.indexOf(t.ctrl === u.ctrl ? 'Shield' : 'Weakness')) } }) : 0;
    const k = kinds[Math.max(0, i)];
    if (k === 'Shield') g.giveShield(t);
    else if (k === 'Experience') g.giveExp(t, 1);
    else g.giveToken(t, k);
  }
  def('Boss Lyonie | Hypnotized', 'card', { whenPlayed: lyonie, onAttack: lyonie });
  // 納斯老大：可以擊敗友方甘根單位身上的護盾；如果這麼做，建立野獸代幣並給它護盾
  async function bossNass(g, u) {
    const p = u.ctrl;
    const t = await pick(g, p, u, L('可以擊敗一個友方甘根單位身上的護盾', 'you may defeat a Shield token on a friendly Gungan unit'), (x) => x.ctrl === p && g.hasTrait(x, 'GUNGAN') && x.upgrades.some((y) => y.card.n === 'Shield'), { optional: true, ctx: { op: 'buff', p: 1 } });
    if (!t) return;
    const sh = t.upgrades.find((y) => y.card.n === 'Shield');
    t.upgrades = t.upgrades.filter((y) => y !== sh);
    const [b] = g.createToken(p, 'Beast', 1);
    if (b) g.giveShield(b);
  }
  def('Boss Nass | Otoh Gunga Boss', 'card', { whenPlayed: bossNass, onAttack: bossNass });
  // 博斯克（領袖單位面）：可以對身上有代幣升級的單位造成 2 點傷害
  def('Bossk | Cruel Hunter', 'unit', {
    async onAttack(g, u) {
      await dealTo(g, u.ctrl, u, 2, (x) => tokenUps(x).length > 0, { optional: true });
    },
  });
  // 突破：友方單位對它區域的敵方單位造成等於戰力的傷害；有壓制的話溢出傷害打敵方基地
  def('Breach', 'card', {
    async event(g, p, inst) {
      const s = await pick(g, p, inst, L('選擇一個友方單位', 'choose a friendly unit'), (u) => u.ctrl === p && g.opp(p).units.some((e) => e.arena === u.arena), { ctx: { op: 'buff', p: 1 } });
      if (!s) return;
      const t = await pick(g, p, inst, L('選擇它區域的一個敵方單位', 'choose an enemy unit in its arena'), (u) => u.ctrl !== p && u.arena === s.arena, { ctx: { op: 'damage', n: g.power(s) } });
      if (!t) return;
      const pw = g.power(s), rem = g.remaining(t);
      const dealt = await g.damageUnit(t, pw, { p });
      if (g.has(s, 'Overwhelm') && dealt > 0 && pw > rem) g.damageBase(1 - p, pw - Math.max(0, rem), { p });
    },
  });
  // C-3PO（我還能做什麼？）：行動［橫置，把這個單位收回手牌］：給一個單位 +2/+2
  def('C-3P0 | Anything I Might Do?', 'card', {
    actions: [
      {
        text: L('收回手牌：一個單位 +2/+2', 'Return to hand: give a unit +2/+2'),
        can: (g, u) => !u.exhausted,
        async run(g, u) {
          const p = u.ctrl;
          u.exhausted = true;
          g.returnToHand(u);
          const t = await pick(g, p, u, L('選擇一個單位 +2/+2', 'choose a unit to get +2/+2'), () => true, { ctx: { op: 'buff', p: 2, h: 2 } });
          if (t) g.buff(t, 2, 2, 'phase');
        },
      },
    ],
  });
  // C-3PO（禮賓機器人）：選一個數字，看牌庫頂；費用等於那個數字就可以展示並抽到手上
  async function c3poGuess(g, u) {
    const p = u.ctrl, P = g.P(p);
    if (!P.deck.length) return;
    const top = P.deck[0];
    const labels = [];
    for (let i = 0; i <= 10; i++) labels.push(String(i));
    // AI（作弊等級才知道答案）：猜牌庫最常見的費用
    const cnt = {};
    for (const c of P.deck) cnt[c.card.c || 0] = (cnt[c.card.c || 0] || 0) + 1;
    const guessAI = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || 2;
    const i = await g.pickOption(p, `${N(u)}：${L('選擇一個數字', 'choose a number')}`, labels, { ctx: { aiPick: guessAI } });
    await g.showCards(p, [top], `${N(u)}：${L('牌庫頂', 'top of your deck')}`);
    if ((top.card.c || 0) === i && (await may(g, p, u, L(`猜中了！要展示並抽 ${N(top)} 嗎？`, `Correct! Reveal and draw ${top.card.n}?`)))) {
      P.deck.shift();
      g.revealCards && g.revealCards(p, [top], 'reveal');
      P.hand.push(top);
    }
  }
  def('C-3P0 | Protocol Droid', 'card', { whenPlayed: c3poGuess, onAttack: c3poGuess });
  // C-3PO（翻譯協定）：可以給另一個和友方領袖有共同特徵的非領袖單位一個經驗代幣
  def('C-3P0 | Translation Protocol', 'card', {
    async onAttack(g, u) {
      const Ld = g.P(u.ctrl).leader.card;
      const t = await pick(g, u.ctrl, u, L('可以給和友方領袖有共同特徵的非領袖單位經驗代幣', 'you may give an Experience token to a non-leader unit that shares a Trait with a friendly leader'), (x) => x !== u && !g.isLeaderUnit(x) && (Ld.tr || []).some((t) => g.hasTrait(x, t)), { optional: true, ctx: { op: 'buff', p: 1, h: 1 } });
      if (t) g.giveExp(t, 1);
    },
  });
  // C-3PO（衝動購物）：給另一個單位經驗代幣；它戰力 6 以上的話抽一張
  def('C-3PO | Impulse Buy', 'card', {
    actions: [
      {
        text: L('給另一個單位經驗代幣（戰力 6 以上就抽一張）', 'Give another unit an Experience token (draw if it has 6+ power)'),
        can: (g, u) => !u.exhausted && g.allUnits().some((x) => x !== u),
        async run(g, u) {
          u.exhausted = true;
          const t = await pick(g, u.ctrl, u, L('選擇另一個單位', 'choose another unit'), (x) => x !== u, { ctx: { op: 'buff', p: 1, h: 1 } });
          if (!t) return;
          g.giveExp(t, 1);
          if (g.power(t) >= 6) g.draw(u.ctrl, 1);
        },
      },
    ],
  });
  // 卡爾凱斯提斯：對手選一個自己控制的已就緒單位，橫置它
  const calKestis = async (g, p, src) => {
    const q = 1 - p;
    const ok = g.P(q).units.filter((u) => !u.exhausted);
    if (!ok.length) return;
    const worst = ok.slice().sort((a, b) => (a.card.c || 0) - (b.card.c || 0))[0];
    const t = await g.pickUnit(q, `${N(src)}：${L('選擇一個你的已就緒單位橫置', 'choose a ready unit you control to exhaust')}`, (u) => ok.includes(u), { ctx: { aiUid: worst.uid } });
    g.exhaust(t || worst);
  };
  def("Cal Kestis | I Can't Keep Hiding", 'leader', {
    actions: [{ text: L('對手橫置一個自己的就緒單位', 'Opponent exhausts a ready unit they control'), can: (g, Ld) => !Ld.exhausted && !!g.P(ctrlOf(Ld)).force, async run(g, Ld) { Ld.exhausted = true; g.useForce(ctrlOf(Ld)); await calKestis(g, ctrlOf(Ld), Ld); } }],
  });
  def("Cal Kestis | I Can't Keep Hiding", 'unit', { onAttack: (g, u) => calKestis(g, u.ctrl, u) });
  // 峽谷先鋒：攻擊時，如果本階段還沒有其他單位攻擊過，可以讓一個單位 -2/-0
  def('Canyon Frontrunner', 'card', {
    async onAttack(g, u) {
      if (otherAttacked(g, u)) return;
      const t = await pick(g, u.ctrl, u, L('可以讓一個單位 -2/-0（本階段）', 'you may give a unit -2/-0 for this phase'), () => true, { optional: true, ctx: { op: 'buff', p: -2 } });
      if (t) g.buff(t, -2, 0, 'phase');
    },
  });
  // 貓捉老鼠：橫置一個敵方單位；如果這麼做，重置同區域一個戰力不高於它的友方單位
  def('Cat and Mouse', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('橫置一個敵方單位', 'exhaust an enemy unit'), (u) => u.ctrl !== p && !u.exhausted, { ctx: { op: 'exhaust' } });
      if (!t) return;
      g.exhaust(t);
      const pw = g.power(t);
      const f = await pick(g, p, inst, L('重置同區域一個戰力不高於它的友方單位', 'ready a friendly unit in the same arena with equal or less power'), (u) => u.ctrl === p && u.arena === t.arena && g.power(u) <= pw, { ctx: { op: 'ready' } });
      if (f) g.ready(f);
    },
  });
  // 白卜庭議長（領袖面）：搜尋牌庫頂 5 張找有密謀（Plot）的卡
  def('Chancellor Palpatine | How Liberty Dies', 'leader', {
    actions: [
      {
        text: L('搜尋牌庫頂 5 張找有密謀的卡', 'Search the top 5 cards for a card with Plot'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1),
        async run(g, Ld) {
          const p = ctrlOf(Ld), P = g.P(p);
          Ld.exhausted = true;
          g.pay(p, 1);
          const top = P.deck.splice(0, g.searchN(p, 5));
          const ok = top.filter((c) => /^Plot\b/m.test(c.card.tx || ''));
          const pk = ok.length ? await g.pickCards(p, `${N(Ld)}：${L('選一張有密謀的卡', 'choose a card with Plot')}`, ok, 0, 1) : [];
          P.deck.push(...SWU.shuffle(top.filter((c) => !pk.includes(c))));
          if (pk.length) {
            g.revealCards && g.revealCards(p, pk, 'search');
            P.hand.push(pk[0]);
          }
        },
      },
    ],
  });
  // 丘巴卡（凱塞爾英雄）：［1 費、橫置、擊敗一個友方資源］對一個單位造成 2 點並建立信用代幣
  def('Chewbacca | Hero of Kessel', 'leader', {
    actions: [
      {
        text: L('擊敗資源：2 點傷害＋信用代幣', 'Defeat a resource: 2 damage + Credit token'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).resources.length > 1,
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          g.pay(p, 1);
          if (!(await defeatResource(g, p, Ld))) return;
          await dealTo(g, p, Ld, 2, null);
          g.P(p).credits++;
        },
      },
    ],
  });
  def('Chewbacca | Hero of Kessel', 'unit', {
    async onAttack(g, u) {
      const p = u.ctrl;
      if (!g.P(p).resources.length || !(await may(g, p, u, L('要擊敗一個友方資源（2 點傷害＋信用代幣）嗎？', 'Defeat a friendly resource (2 damage + Credit token)?')))) return;
      if (!(await defeatResource(g, p, u))) return;
      await dealTo(g, p, u, 2, null);
      g.P(p).credits++;
    },
  });
  // 奇美拉號：每個友方單位身上每有一張升級就給它一個經驗代幣；然後每有一張友方升級就回復自己基地 1 點
  def("Chimaera | Grand Admiral's Might", 'card', {
    whenPlayed(g, u) {
      const p = u.ctrl;
      const counts = g.P(p).units.map((x) => [x, x.upgrades.length]);
      for (const [x, n] of counts) if (n) g.giveExp(x, n);
      const ups = g.allUnits().reduce((s, x) => s + x.upgrades.filter((y) => y.owner === p).length, 0);
      if (ups) g.healBase(p, ups);
    },
  });
  // 奇歐范：可以選兩位玩家，各抽一張
  def('Chio Fain | Four-Armed Slicer', 'card', {
    async onAttack(g, u) {
      if (!(await may(g, u.ctrl, u, L('要讓雙方各抽一張牌嗎？', 'Have both players draw a card?')))) return;
      g.draw(u.ctrl, 1);
      g.draw(1 - u.ctrl, 1);
    },
  });
  // 噎死在野心裡：對友方非載具單位造成最多 5 點；它存活的話回復自己基地等量
  def('Choke on Aspirations', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個友方非載具單位', 'choose a friendly non-Vehicle unit'), (u) => u.ctrl === p && !g.hasTrait(u, 'VEHICLE'), { ctx: { op: 'damage', n: 5, self: true } });
      if (!t) return;
      const max = Math.min(5, Math.max(0, g.remaining(t) - 1));
      const labels = ['0', '1', '2', '3', '4', '5'];
      const i = await g.pickOption(p, `${N(inst)}：${L('要造成幾點傷害？', 'deal how much damage?')}`, labels, { ctx: { aiPick: max } });
      const n = Math.max(0, i);
      if (!n) return;
      const d = await g.damageUnit(t, n, { p });
      if (g.findUnit(t.uid) && g.remaining(t) > 0) g.healBase(p, d);
    },
  });
  // 席德斯卡貝克：對手選一個自己控制的單位，給它一個弱點代幣
  def("Cid Scaleback | Can't Be Trusted", 'card', {
    async whenPlayed(g, u) {
      const q = 1 - u.ctrl;
      const ok = g.P(q).units;
      if (!ok.length) return;
      const t = await g.pickUnit(q, `${N(u)}：${L('選擇你控制的一個單位（給它弱點代幣）', 'choose a unit you control (it gets a Weakness token)')}`, (x) => ok.includes(x), {});
      g.giveToken(t || ok[0], 'Weakness');
    },
  });
  // 西卡特羅維扎戈：展示牌庫頂；對手可以支付 1，不付的話你抽那張
  def('Cikatro Vizago | Business is What Matters', 'card', {
    async onAttack(g, u) {
      const p = u.ctrl, P = g.P(p);
      if (!P.deck.length) return;
      const top = P.deck[0];
      g.revealCards && g.revealCards(p, [top], 'reveal');
      const q = 1 - p;
      const payIt = g.canPay(q, 1) && (await oppChooses(g, q, u, L(`要支付 1 阻止對手抽 ${N(top)} 嗎？`, `Pay 1 to stop them drawing ${top.card.n}?`), L('支付 1', 'Pay 1'), L('不付', "Don't pay"), (top.card.c || 0) >= 4));
      if (payIt) g.pay(q, 1);
      else g.draw(p, 1);
    },
  });
  // 西塔德研究中心：史詩行動［1］：把一個友方資源收回手牌；如果這麼做，把牌庫頂放成資源
  def('Citadel Research Center | Scarif', 'card', {
    actions: [
      {
        text: L('資源收回手牌、牌庫頂放成資源', 'Return a resource to hand, resource the top card'),
        can: (g, B) => !B.epicUsed && g.canPay(ctrlOf(B), 1),
        async run(g, B) {
          const p = ctrlOf(B);
          B.epicUsed = true;
          g.pay(p, 1);
          if (await returnResource(g, p, B)) g.resourceTop(p);
        },
      },
    ],
  });
  // 雷恩家族忠誠者：搜尋牌庫頂 5 張找和你控制的單位有共同特徵的卡
  def('Clan Wren Loyalist', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl, P = g.P(p);
      const trs = new Set(P.units.flatMap((x) => x.card.tr || []));
      const top = P.deck.splice(0, g.searchN(p, 5));
      const ok = top.filter((c) => (c.card.tr || []).some((t) => trs.has(t)));
      const pk = ok.length ? await g.pickCards(p, `${N(u)}：${L('選一張和你的單位有共同特徵的卡', 'choose a card that shares a Trait with a unit you control')}`, ok, 0, 1) : [];
      P.deck.push(...SWU.shuffle(top.filter((c) => !pk.includes(c))));
      if (pk.length) {
        g.revealCards && g.revealCards(p, pk, 'search');
        P.hand.push(pk[0]);
      }
    },
  });
  // 寇迪指揮官：另一個友方共和國單位進場時（含代幣），給它一個經驗代幣
  def('Clone Commander Cody | Loyal to the Republic', 'card', {
    onEvent(g, self, ev) {
      if (ev.type !== 'enter' || !ev.u || ev.u.uid === self.uid || ev.u.ctrl !== self.ctrl || !g.findUnit(ev.u.uid) || !g.hasTrait(ev.u, 'REPUBLIC')) return;
      g.giveExp(ev.u, 1);
    },
  });
  // 關閉護盾門：選一個基地，本階段下一次對它造成的傷害被防止
  def('Close the Shield Gate', 'card', {
    async event(g, p, inst) {
      const b = await pickBase(g, p, inst, false);
      (g.G.shieldGate = g.G.shieldGate || {})[b] = g.G.phaseId;
    },
  });
  // 尤拉倫上校（領袖面）：攻擊；然後可以用另一個費用比它低的單位攻擊
  def('Colonel Yularen | This is Why We Plan', 'leader', {
    actions: [
      {
        text: L('攻擊，再用更便宜的單位攻擊', 'Attack, then attack with a cheaper unit'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((u) => g.canAttackWith(u)),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          const r = await attackWith(g, p, Ld);
          if (!r) return;
          const c = r.a.card.c || 0;
          await attackWith(g, p, Ld, (u) => u.uid !== r.a.uid && (u.card.c || 0) < c, () => ({}), { optional: true });
        },
      },
    ],
  });
  // 葛瑞指揮官：友方單位和升級上有 3 個以上指揮圖示時獲得突襲 4
  def('Commander Gree | Of the 41st Elite Corps', 'card', {
    static: (g, u) => {
      let n = 0;
      for (const x of g.P(u.ctrl).units) {
        n += (x.card.a || []).filter((a) => a === 'Command').length;
        for (const up of x.upgrades) if (up.owner === u.ctrl) n += (up.card.a || []).filter((a) => a === 'Command').length;
      }
      return n >= 3 ? { p: 0, h: 0, kw: { Raid: 4 } } : null;
    },
  });
  // 開始巡邏：把棄牌堆的另一張卡放到擁有者牌庫底；如果這麼做，建立 X 翼代幣
  def('Commence Patrol', 'card', {
    async event(g, p, inst) {
      const cands = g.G.players.flatMap((P) => P.discard.filter((c) => c.uid !== inst.uid));
      if (!cands.length) return;
      const pk = await g.pickCards(p, `${N(inst)}：${L('選棄牌堆一張卡放到擁有者牌庫底', 'choose a card in a discard pile to put on the bottom of its owner\'s deck')}`, cands, 1, 1);
      if (!pk.length) return;
      const c = pk[0];
      const P = g.P(c.owner);
      P.discard = P.discard.filter((x) => x !== c);
      P.deck.push(c);
      g.createToken(p, 'X-Wing', 1);
    },
  });
  // 共同目標：友方單位每有一種阿斯佩克特，給一個單位 +1/+1
  def('Common Cause', 'card', {
    async event(g, p, inst) {
      const n = aspectsAmong(g, p).size;
      const t = await pick(g, p, inst, L(`給一個單位 +${n}/+${n}`, `give a unit +${n}/+${n}`), () => true, { ctx: { op: 'buff', p: n, h: n } });
      if (t && n) g.buff(t, n, n, 'phase');
    },
  });
  // 腐化光劍：附著單位是原力單位時，獲得「攻擊時：防守者這次攻擊 -2/-0」
  def('Corrupted Saber', 'card', {
    grantFor: (g, up, host) =>
      g.hasTrait(host, 'FORCE')
        ? {
            onAttack(g, u, atk) {
              if (atk && atk.defender && g.findUnit(atk.defender.uid)) g.buff(atk.defender, -2, 0, 'attack');
            },
          }
        : null,
  });
  // 克利克斯馬丁：可以打出一張英雄單位；你在每個「單位數最多」的區域讓它少 2 費
  def('Crix Madine | Strike Team Strategist', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      let k = 0;
      for (const ar of ['Ground', 'Space']) if (g.P(p).units.filter((x) => x.arena === ar).length > g.opp(p).units.filter((x) => x.arena === ar).length) k++;
      const disc = 2 * k;
      const ok = g.P(p).hand.filter((c) => c.card.t === 'Unit' && (c.card.a || []).includes('Heroism') && g.canPay(p, Math.max(0, g.costOf(p, c.card) - disc)));
      if (!ok.length) return;
      const pk = await g.pickCards(p, `${N(u)}：${L(`可以打出一張英雄單位（少 ${disc} 費）`, `you may play a Heroism unit (${disc} less)`)}`, ok, 0, 1);
      if (pk.length) await g.playCard(p, pk[0].uid, 'hand', { discount: disc });
    },
  });
  // 狡猾計策：看對手手牌，可以棄其中一張（那位玩家抽一張）；橫置一個敵方單位；可以用一個單位攻擊，+3/+0
  def('Cunning Ploy', 'card', {
    async event(g, p, inst) {
      const O = g.P(1 - p);
      await g.showCards(p, O.hand, `${N(inst)}：${L('對手的手牌', "opponent's hand")}`);
      if (O.hand.length) {
        const pk = await g.pickCards(p, `${N(inst)}：${L('可以棄掉其中一張（對手再抽一張）', 'you may discard one (they draw a card)')}`, O.hand, 0, 1);
        if (pk.length) {
          O.hand = O.hand.filter((c) => c !== pk[0]);
          O.discard.push(pk[0]);
          g.noteHandDiscard(1 - p, pk[0]);
          g.draw(1 - p, 1);
        }
      }
      const t = await pick(g, p, inst, L('橫置一個敵方單位', 'exhaust an enemy unit'), (u) => u.ctrl !== p, { ctx: { op: 'exhaust' } });
      if (t) g.exhaust(t);
      await attackWith(g, p, inst, () => true, () => ({ power: 3 }), { optional: true });
    },
  });
  // 好奇鳥群：支付最多 6；每支付 1 給這個單位一個經驗代幣
  def('Curious Flock', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const max = Math.min(6, g.readyResources(p) + (g.creditsUsable(p) ? g.P(p).credits : 0));
      const labels = [];
      for (let i = 0; i <= max; i++) labels.push(String(i));
      const i = await g.pickOption(p, `${N(u)}：${L('要支付幾點？', 'pay how many?')}`, labels, { ctx: { aiPick: Math.min(max, 3) } });
      const n = Math.max(0, i);
      if (!n || !g.canPay(p, n)) return;
      g.pay(p, n);
      g.giveExp(u, n);
    },
  });
  // DDC 防禦者：附著單位獲得「被攻擊時：可以對這個單位區域的一個單位造成 1 點傷害並橫置它」
  def('DDC Defender', 'card', {
    grantFor: (g, up, host) => ({
      async whenAttacked(g, u) {
        const t = await pick(g, u.ctrl, up, L('可以對這個區域的一個單位造成 1 點傷害並橫置它', "you may deal 1 damage to a unit in this unit's arena and exhaust it"), (x) => x.arena === u.arena, { optional: true, ctx: { op: 'damage', n: 1 } });
        if (!t) return;
        await g.damageUnit(t, 1, { p: u.ctrl });
        if (g.findUnit(t.uid)) g.exhaust(t);
      },
    }),
  });
  // 達斯尼希路斯：對其他單位中剩餘生命最少的單位造成 3 點；如果它不是載具，給這個單位經驗代幣
  async function nihilus(g, u) {
    const os = g.allUnits().filter((x) => x !== u);
    if (!os.length) return;
    const mn = Math.min(...os.map((x) => g.remaining(x)));
    const t = await pick(g, u.ctrl, u, L('選擇剩餘生命最少的單位', 'choose the unit with the least remaining HP'), (x) => os.includes(x) && g.remaining(x) === mn, { ctx: { op: 'damage', n: 3 } });
    if (!t) return;
    const veh = g.hasTrait(t, 'VEHICLE');
    await g.damageUnit(t, 3, { p: u.ctrl });
    if (!veh && g.findUnit(u.uid)) g.giveExp(u, 1);
  }
  def('Darth Nihilus | Lord of Hunger', 'card', { whenPlayed: nihilus, onAttack: nihilus });
  // 達斯維達（無法阻擋，單位面）：棄任意張手牌，對一個單位或基地造成等量傷害
  def('Darth Vader | Unstoppable', 'unit', {
    async onAttack(g, u) {
      const p = u.ctrl, P = g.P(p);
      if (!P.hand.length) return;
      const pk = await g.pickCards(p, `${N(u)}：${L('棄任意張手牌（每張 1 點傷害）', 'discard any number of cards (1 damage each)')}`, P.hand, 0, P.hand.length, { aiPick: 1 });
      for (const c of pk) {
        P.hand = P.hand.filter((x) => x !== c);
        P.discard.push(c);
        g.noteHandDiscard(p, c);
      }
      const n = pk.length;
      if (!n) return;
      const r = await g.pickTarget(p, `${N(u)}：${L(`造成 ${n} 點傷害`, `deal ${n} damage`)}`, { units: g.allUnits(), bases: [0, 1], ctx: { op: 'damage', n } });
      if (!r) return;
      if (r.unit) await g.damageUnit(r.unit, n, { p });
      else g.damageBase(r.base, n, { p });
    },
  });
  // 挑釁鎚頭艦：攻擊單位時可以 +4/+0；如果這麼做，攻擊完成後擊敗這個單位
  def('Defiant Hammerhead', 'card', {
    async onAttack(g, u, atk) {
      if (!atk || atk.base || !(await may(g, u.ctrl, u, L('要 +4/+0，攻擊後擊敗自己嗎？', 'Give this unit +4/+0 and defeat it after the attack?')))) return;
      g.buff(u, 4, 0, 'attack');
      u.hammerheadDoom = atk.id;
    },
    async onFriendlyAttackEnd(g, self, atk) {
      if (atk.attacker.uid === self.uid && self.hammerheadDoom === atk.id && g.findUnit(self.uid)) await g.defeat(self);
    },
  });
  // 落葉劑坦克：防守單位不是機器人或載具時，可以支付 2 給它 2 個弱點代幣
  def('Defoliator Tank', 'card', {
    async onAttack(g, u, atk) {
      const d = atk && atk.defender;
      if (!d || g.hasTrait(d, 'DROID') || g.hasTrait(d, 'VEHICLE') || !g.canPay(u.ctrl, 2)) return;
      if (!(await may(g, u.ctrl, u, L('要支付 2 給防守單位 2 個弱點代幣嗎？', 'Pay 2 to give the defender 2 Weakness tokens?')))) return;
      g.pay(u.ctrl, 2);
      g.giveToken(d, 'Weakness');
      g.giveToken(d, 'Weakness');
    },
  });
  // 展示品：擊敗一個敵方非領袖單位，它的控制者把它從擁有者棄牌堆放成資源
  def('Display Piece', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('擊敗一個敵方非領袖單位', 'defeat an enemy non-leader unit'), (u) => u.ctrl !== p && !g.isLeaderUnit(u), { ctx: { op: 'defeat' } });
      if (!t) return;
      const ctrl = t.ctrl, owner = t.owner, uid = t.uid, tok = isTok(t);
      await g.defeat(t);
      if (tok || g.findUnit(uid)) return;
      const D = g.P(owner);
      const c = D.discard.find((x) => x.uid === uid);
      if (!c) return;
      D.discard = D.discard.filter((x) => x !== c);
      g.P(ctrl).resources.push({ ...c, exhausted: true });
    },
  });
  // 原力的擾動：本階段有友方單位離場的話，原力與你同在，並可以給一個單位護盾
  def('Disturbance in the Force', 'card', {
    async event(g, p, inst) {
      if (!leftPlayThisPhase(g, p)) return;
      await GFX.runSteps({ g, p, card: inst.card, ok: true }, [{ op: 'force' }]);
      const t = await pick(g, p, inst, L('可以給一個單位護盾代幣', 'you may give a Shield token to a unit'), () => true, { optional: true, ctx: { op: 'buff', h: 1 } });
      if (t) g.giveShield(t);
    },
  });
  // 皮爾辛博士：攻擊時，如果這個單位剩餘生命 3 以上，抽一張
  def('Doctor Pershing | Dedicated to Research', 'card', {
    onAttack(g, u) {
      if (g.remaining(u) >= 3) g.draw(u.ctrl, 1);
    },
  });
  // 別碰任何東西：對隨機一個敵方單位造成 3 點
  def("Don't Touch Anything", 'card', {
    async event(g, p, inst) {
      const es = g.P(1 - p).units;
      if (!es.length) return;
      const t = es[g.rnd ? g.rnd(es.length) : Math.floor(Math.random() * es.length)];
      await g.damageUnit(t, 3, { p });
    },
  });
  // 背部砲塔：附著單位獲得「攻擊時對單位造成戰鬥傷害：擊敗那個單位」
  def('Dorsal Turret', 'card', {
    grantFor: (g, up, host) => ({
      async onFriendlyAttackEnd(g, w, atk) {
        if (w !== host || atk.attacker.uid !== host.uid) return;
        const d = atk.defender;
        if (d && atk.dealtToD > 0 && g.findUnit(d.uid)) await g.defeat(d, { by: host });
      },
    }),
  });
  // 雙重背叛：交換一個友方和一個敵方非領袖單位的控制權；拿到較便宜單位的玩家建立差額的信用代幣
  def('Double-Cross', 'card', {
    async event(g, p, inst) {
      const f = await pick(g, p, inst, L('選擇一個友方非領袖單位', 'choose a friendly non-leader unit'), (u) => u.ctrl === p && !g.isLeaderUnit(u), {});
      const e = await pick(g, p, inst, L('選擇一個敵方非領袖單位', 'choose an enemy non-leader unit'), (u) => u.ctrl !== p && !g.isLeaderUnit(u), { ctx: { op: 'takeControl' } });
      if (!f || !e) return;
      const move = (u, to) => {
        const from = g.P(u.ctrl);
        from.units = from.units.filter((x) => x !== u);
        u.ctrl = to;
        g.P(to).units.push(u);
      };
      move(f, 1 - p);
      move(e, p);
      const cf = f.card.c || 0, ce = e.card.c || 0;
      if (cf !== ce) g.P(cf < ce ? 1 - p : p).credits += Math.abs(cf - ce);
      await g.enforceUnique(p, e);
      await g.enforceUnique(1 - p, f);
    },
  });
  // 德林吉爾孢子：攻擊並擊敗單位時，給這個單位等於被擊敗單位費用的經驗代幣
  def('Drengir Spawn', 'card', {
    onAttackDefeat(g, u, atk) {
      const n = (atk.defender && atk.defender.card.c) || 0;
      if (n && g.findUnit(u.uid)) g.giveExp(u, n);
    },
  });
  // 德萊登沃斯（我很激動）：可以讓這次攻擊戰力加倍；如果這麼做，下個重整階段不重置
  def('Dryden Vos | I Get All Worked Up', 'card', {
    async onAttack(g, u) {
      if (!(await may(g, u.ctrl, u, L('要讓戰力加倍（下個重整階段不重置）嗎？', "Double this unit's power (it won't ready next regroup)?")))) return;
      g.buff(u, g.power(u, true), 0, 'attack');
      u.skipRegroupReady = g.G.round;
    },
  });
  // 德萊登沃斯（我從不問第二次）
  const drydenPlay = async (g, p, src, maxCost) => {
    const ok = g.P(p).hand.filter((c) => c.card.t === 'Unit' && (maxCost == null || (c.card.c || 0) <= maxCost) && g.canPay(p, g.costOf(p, c.card)));
    if (!ok.length) return;
    const pk = await g.pickCards(p, `${N(src)}：${L('打出一個單位（本階段獲得伏擊）', 'play a unit (it gains Ambush for this phase)')}`, ok, 0, 1);
    if (!pk.length) return;
    g.addNext(p, { f: (c) => c.key === pk[0].card.key, kw: { Ambush: true }, phaseId: g.G.phaseId });
    await g.playCard(p, pk[0].uid, 'hand');
  };
  const discardCost = async (g, p, src, f, label) => {
    const P = g.P(p);
    const ok = P.hand.filter((c) => f(c.card));
    if (!ok.length) return null;
    const pk = await g.pickCards(p, `${N(src)}：${label}`, ok, 1, 1);
    if (!pk.length) return null;
    P.hand = P.hand.filter((c) => c !== pk[0]);
    P.discard.push(pk[0]);
    g.noteHandDiscard(p, pk[0]);
    return pk[0];
  };
  def('Dryden Vos | I Never Ask Twice', 'leader', {
    actions: [
      {
        text: L('棄 6 費以上手牌：打出 5 費以下單位（伏擊）', 'Discard a 6+ cost card: play a unit costing 5 or less (Ambush)'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).hand.some((c) => (c.card.c || 0) >= 6),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          if (await discardCost(g, p, Ld, (c) => (c.c || 0) >= 6, L('棄一張費用 6 以上的手牌', 'discard a card that costs 6 or more'))) await drydenPlay(g, p, Ld, 5);
        },
      },
    ],
  });
  def('Dryden Vos | I Never Ask Twice', 'unit', {
    actions: [
      {
        text: L('棄一張手牌：打出一個單位（伏擊）', 'Discard a card: play a unit (Ambush)'),
        can: (g, u) => g.P(u.ctrl).hand.length > 1,
        async run(g, u) {
          if (await discardCost(g, u.ctrl, u, () => true, L('棄一張手牌', 'discard a card'))) await drydenPlay(g, u.ctrl, u, null);
        },
      },
    ],
  });


  // ===================== 第 3 批：Premier 可用卡（E～L） =====================
  // ---------- 引擎小補丁（只加記錄與旗標，不改原本流程） ----------
  {
    const G0 = SWU.Game.prototype;
    const du = G0.damageUnit;
    G0.damageUnit = async function (u, n, src = {}) {
      // 「這次攻擊防止對它造成的所有傷害」（I Have You Now）
      if (u && u.preventAll != null && this.G.attack && u.preventAll === this.G.attack.id) return 0;
      const r = await du.call(this, u, n, src);
      if (r > 0 && u) u.damagedPhase = this.G.phaseId;
      return r;
    };
    const at = G0.attackTargets;
    G0.attackTargets = function (attacker, opts = {}) {
      const r = at.call(this, attacker, opts);
      const ph = this.G.phaseId;
      // 「本階段不能攻擊基地」（Fly Casual、Scramble Fighters）
      if (attacker.noBasePhase === ph) r.base = false;
      // 「本階段不能被攻擊（除非有哨兵）」（Go Into Hiding）
      if (r.units) r.units = r.units.filter((u) => !(u.hidePhase === ph && !this.has(u, 'Sentinel')));
      return r;
    };
    const ct = G0.createToken;
    G0.createToken = function (p, name, n = 1) {
      const out = ct.call(this, p, name, n);
      if (out && out.length) (this.G.tokenLog = this.G.tokenLog || []).push({ p, phaseId: this.G.phaseId });
      return out;
    };
    const gt = G0.giveToken, gs = G0.giveShield, ge = G0.giveExp;
    const noteGive = (g) => (g.G.tokenGiven = g.G.tokenGiven || []).push({ p: g.G.active, phaseId: g.G.phaseId });
    G0.giveToken = function (u, name) { noteGive(this); return gt.call(this, u, name); };
    G0.giveShield = function (u) { noteGive(this); return gs.call(this, u); };
    G0.giveExp = function (u, n = 1) { noteGive(this); return ge.call(this, u, n); };
    const fire0 = G0.fire;
    G0.fire = async function (p, hook, ...args) {
      await fire0.call(this, p, hook, ...args);
      const G = this.G;
      if (hook === 'onFriendlyAttack') {
        const atk = args[0];
        // Payroll Heist：本階段每個友方單位獲得「攻擊時：建立信用代幣」
        if (G.payroll && G.payroll[p] === G.phaseId && atk && atk.attacker && atk.attacker.ctrl === p) {
          this.P(p).credits++;
          this.log('logToken', this.P(p).name, 'Credit', 1);
        }
        if (atk) G.lastAtk = { p, base: !!atk.base, phaseId: G.phaseId };
      }
      if (hook === 'onEnemyAttack') {
        const atk = args[0];
        // Implicate：本階段「被攻擊時：建立間諜代幣」
        const d = atk && atk.defender;
        if (d && d.implicatePhase === G.phaseId && this.findUnit(d.uid)) this.createToken(d.ctrl, 'Spy', 1);
      }
    };
  }
  const tokenCreatedThisPhase = (g, p) => (g.G.tokenLog || []).some((x) => x.p === p && x.phaseId === g.G.phaseId);
  const gaveTokenThisPhase = (g, p) => (g.G.tokenGiven || []).some((x) => x.p === p && x.phaseId === g.G.phaseId);
  const discardHand = (g, p, c) => {
    const P = g.P(p);
    P.hand = P.hand.filter((x) => x !== c);
    P.discard.push(c);
    g.log('logDiscard', P.name, c.card.n);
    g.noteHandDiscard(p, c);
  };
  const playFromHandF = async (g, p, src, f, opts = {}) => {
    const disc = opts.discount || 0;
    const ok = g.P(p).hand.filter((c) => f(c.card) && (opts.free || g.canPay(p, Math.max(0, g.costOf(p, c.card, { ignoreAspect: opts.ignoreAspect }) - disc))));
    if (!ok.length) return null;
    const pk = await g.pickCards(p, `${N(src)}：${opts.q || L('選擇要打出的牌', 'choose a card to play')}`, ok, opts.must ? 1 : 0, 1);
    if (!pk.length) return null;
    const before = new Set(g.P(p).units.map((u) => u.uid));
    if (opts.kw) g.addNext(p, { f: (c) => c.key === pk[0].card.key, kw: opts.kw, phaseId: g.G.phaseId });
    await g.playCard(p, pk[0].uid, 'hand', { discount: disc, free: opts.free, ignoreAspect: opts.ignoreAspect, ready: opts.ready });
    return g.P(p).units.find((u) => u.uid === pk[0].uid && !before.has(u.uid)) || { played: pk[0] };
  };
  const searchTop = async (g, p, src, n, f, opts = {}) => {
    const P = g.P(p);
    const top = P.deck.splice(0, g.searchN(p, n));
    const ok = top.filter((c) => f(c.card));
    const pk = ok.length ? await g.pickCards(p, `${N(src)}：${opts.q || L('選擇一張', 'choose a card')}`, ok, 0, opts.max || 1) : [];
    const rest = top.filter((c) => !pk.includes(c));
    if (pk.length && !opts.noReveal) g.revealCards && g.revealCards(p, pk, 'search');
    return { pick: pk, rest, top };
  };
  const bottomRandom = (g, p, cards) => g.P(p).deck.push(...SWU.shuffle(cards));
  const odd = (c) => (c.c || 0) % 2 === 1;

  // 伊斯柯斯：被擊敗時可以使用原力；如果這麼做，把這張卡放成資源
  def('Eeth Koth | Spiritual Warrior', 'card', {
    async whenDefeated(g, u) {
      const P = g.P(u.owner);
      if (!g.P(u.ctrl).force || !(await may(g, u.ctrl, u, L('要使用原力把這張卡放成資源嗎？', 'Use the Force to put this card into play as a resource?')))) return;
      const c = P.discard.find((x) => x.uid === u.uid);
      g.useForce(u.ctrl);
      if (!c) return;
      P.discard = P.discard.filter((x) => x !== c);
      g.P(u.ctrl).resources.push({ ...c, exhausted: true });
    },
  });
  // 彈射：把一張駕駛員升級拆下來變成地面單位並橫置，抽一張
  def('Eject', 'card', {
    async event(g, p, inst) {
      const ups = [];
      for (const h of g.allUnits()) for (const up of h.upgrades) if ((up.pilot || g.hasTrait(up, 'PILOT')) && !up.leaderPilot && up.card.t === 'Unit') ups.push({ uid: up.uid, card: up.card, host: h, up });
      if (ups.length) {
        const pk = await g.pickCards(p, `${N(inst)}：${L('選一張駕駛員升級', 'choose a Pilot upgrade')}`, ups, 1, 1);
        const x = pk[0];
        if (x) {
          x.host.upgrades = x.host.upgrades.filter((y) => y !== x.up);
          const ctrl = x.up.owner;
          const u = g.makeUnit({ uid: x.up.uid, card: x.up.card, owner: x.up.owner }, ctrl, { exhausted: true, hidden: false });
          u.arena = 'Ground';
          g.P(ctrl).units.push(u);
          g.log('logNote', L(`${N(x.up)} 彈射到地面`, `${x.up.card.n} ejects to the ground arena`));
        }
      }
      g.draw(p, 1);
    },
  });
  // 艾美莉卡爾：可以對另一個地面單位造成 1 點；如果是你控制的，本階段下一個單位少 1 費
  def('Emerie Karr | For Your Own Good', 'card', {
    async whenPlayed(g, u) {
      const t = await dealTo(g, u.ctrl, u, 1, (x) => x !== u && x.arena === 'Ground', { optional: true });
      if (t && t.ctrl === u.ctrl) g.addNext(u.ctrl, { f: (c) => c.t === 'Unit', n: 1, phaseId: g.G.phaseId });
    },
  });
  // 白卜庭（如我所料）：選一個橫置的友方單位，其他友方單位每有一個就給它一個優勢代幣
  const palpDesign = async (g, p, src, optional, notSelf) => {
    const t = await pick(g, p, src, L('選一個橫置的友方單位', 'choose an exhausted friendly unit'), (x) => x.ctrl === p && x.exhausted && (!notSelf || x !== src), { optional, ctx: { op: 'buff', p: 1 } });
    if (!t) return;
    const n = g.P(p).units.filter((x) => x !== t).length;
    for (let i = 0; i < n; i++) g.giveToken(t, 'Advantage');
  };
  def('Emperor Palpatine | According to My Design', 'leader', {
    actions: [{ text: L('橫置的友方單位：其他友方單位數個優勢代幣', 'Exhausted friendly unit: an Advantage per other friendly unit'), can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((x) => x.exhausted), async run(g, Ld) { Ld.exhausted = true; await palpDesign(g, ctrlOf(Ld), Ld, false, false); } }],
  });
  def('Emperor Palpatine | According to My Design', 'unit', { onAttack: (g, u) => palpDesign(g, u.ctrl, u, true, true) });
  // 邪惡無所不在：擊敗一個費用不高於友方單位邪惡圖示數量的單位
  def('Evil is Everywhere', 'card', {
    async event(g, p, inst) {
      const n = g.P(p).units.reduce((s, u) => s + (u.card.a || []).filter((a) => a === 'Villainy').length, 0);
      const t = await pick(g, p, inst, L(`擊敗一個費用 ${n} 以下的單位`, `defeat a unit that costs ${n} or less`), (u) => (u.card.c || 0) <= n, { ctx: { op: 'defeat' } });
      if (t) await g.defeat(t);
    },
  });
  // 西昂之眼：搜尋牌庫頂 8 張找費用不高於這個單位戰力的單位，免費打出並就緒
  def('Eye of Sion | Delivered from Exile', 'card', {
    actions: [
      {
        text: L('搜尋 8 張：免費打出單位（就緒）', 'Search 8: play a unit for free (ready)'),
        can: (g, u) => !u.exhausted,
        async run(g, u) {
          u.exhausted = true;
          const p = u.ctrl, pw = g.power(u);
          const { pick: pk, rest } = await searchTop(g, p, u, 8, (c) => c.t === 'Unit' && (c.c || 0) <= pw, { q: L(`選一個費用 ${pw} 以下的單位`, `choose a unit that costs ${pw} or less`) });
          bottomRandom(g, p, rest);
          if (pk.length) await g.playCard(p, pk[0].uid, 'deck', { inst: pk[0], free: true, ready: true });
        },
      },
    ],
  });
  // 艾斯拉（機不可失）：友方單位攻擊結束時，如果對基地造成 3 點以上戰鬥傷害，給另一個單位優勢代幣
  const ezraNow = async (g, src, atk, leader) => {
    const p = ctrlOf(src);
    if (atk.attacker.ctrl !== p || !(atk.baseDamage >= 3)) return;
    if (leader) {
      if (src.exhausted || src.deployed || !(await may(g, p, src, L('要橫置領袖給另一個單位優勢代幣嗎？', 'Exhaust this leader to give an Advantage token to a different unit?')))) return;
      src.exhausted = true;
    }
    const t = await pick(g, p, src, L('給另一個單位優勢代幣', 'give an Advantage token to a different unit'), (x) => x.uid !== atk.attacker.uid, { optional: !leader, ctx: { op: 'buff', p: 1 } });
    if (t) g.giveToken(t, 'Advantage');
  };
  def("Ezra Bridger | It's Now or Never", 'leader', { onFriendlyAttackEnd: (g, Ld, atk) => ezraNow(g, Ld, atk, true) });
  def("Ezra Bridger | It's Now or Never", 'unit', { onFriendlyAttackEnd: (g, u, atk) => ezraNow(g, u, atk, false) });
  // 對峙：本階段還沒有玩家拿過主動權時，可以重置一個敵方單位；如果這麼做，重置同區域一個友方單位
  def('Face Off', 'card', {
    async event(g, p, inst) {
      if (g.G.initiativeTaken) return;
      const e = await pick(g, p, inst, L('可以重置一個敵方單位', 'you may ready an enemy unit'), (u) => u.ctrl !== p && u.exhausted, { optional: true, ctx: { op: 'ready' } });
      if (!e) return;
      g.ready(e);
      const f = await pick(g, p, inst, L('重置同區域一個友方單位', 'ready a friendly unit in the same arena'), (u) => u.ctrl === p && u.arena === e.arena, { ctx: { op: 'ready' } });
      if (f) g.ready(f);
    },
  });
  // 命中注定的告別：本階段有友方單位離場 → 分配 3 個優勢代幣；有友方領袖單位離場 → 5 個
  def('Fateful Goodbye', 'card', {
    async event(g, p, inst) {
      const ldr = (g.G.defeated || []).some((d) => d.phaseId === g.G.phaseId && d.ctrl === p && d.leader);
      if (!ldr && !leftPlayThisPhase(g, p)) return;
      await GFX.runSteps({ g, p, card: inst.card, ok: true }, [{ op: 'divToken', n: ldr ? 5 : 3, name: 'Advantage', target: { side: 'friendly', f: {} } }]);
    },
  });
  // 恐懼與死人：本階段每從手牌棄掉一張，這張卡少 1 費
  def('Fear and Dead Men', 'card', {
    costMod: (g, p) => -(g.G.discardLog || []).filter((d) => d.owner === p && d.from === 'hand' && d.phaseId === g.G.phaseId).length,
    async event(g, p) {
      for (const u of g.P(1 - p).units.filter((u) => u.arena === 'Ground')) await g.damageUnit(u, 4, { p });
    },
  });
  // 芬尼克山德（準備作戰）：［1 費、橫置、橫置一個友方單位］打出一個單位，它就緒進場
  const fennecReady = async (g, p, src) => {
    const f = await pick(g, p, src, L('橫置一個友方單位（費用）', 'exhaust a friendly unit (cost)'), (u) => u.ctrl === p && !u.exhausted, { ctx: { op: 'exhaust', self: true } });
    if (!f) return;
    g.exhaust(f);
    await playFromHandF(g, p, src, (c) => c.t === 'Unit', { ready: true, q: L('打出一個單位（就緒進場）', 'play a unit (it enters play ready)') });
  };
  def('Fennec Shand | Ready for War', 'leader', {
    actions: [{ text: L('橫置友方單位：打出就緒的單位', 'Exhaust a friendly unit: play a unit ready'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).units.some((u) => !u.exhausted), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await fennecReady(g, p, Ld); } }],
  });
  def('Fennec Shand | Ready for War', 'unit', {
    actions: [{ text: L('橫置友方單位：打出就緒的單位', 'Exhaust a friendly unit: play a unit ready'), can: (g, u) => g.canPay(u.ctrl, 1) && g.P(u.ctrl).units.some((x) => !x.exhausted), async run(g, u) { g.pay(u.ctrl, 1); await fennecReady(g, u.ctrl, u); } }],
  });
  // 費里克斯起義：對一個單位造成「你在它區域的單位數 ×2」點傷害
  def('Ferrix Uprising', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個單位', 'choose a unit'), () => true, { ctx: { op: 'damage', n: 4 } });
      if (t) await g.damageUnit(t, 2 * g.P(p).units.filter((u) => u.arena === t.arena).length, { p });
    },
  });
  // 以火攻火：選同區域的一個友方單位和一個敵方單位，各造成 3 點
  def('Fight Fire With Fire', 'card', {
    async event(g, p, inst) {
      const f = await pick(g, p, inst, L('選擇一個友方單位', 'choose a friendly unit'), (u) => u.ctrl === p && g.opp(p).units.some((e) => e.arena === u.arena), { ctx: { op: 'damage', n: 3, self: true } });
      if (!f) return;
      const e = await pick(g, p, inst, L('選擇同區域的一個敵方單位', 'choose an enemy unit in the same arena'), (u) => u.ctrl !== p && u.arena === f.arena, { ctx: { op: 'damage', n: 3 } });
      if (!e) return;
      await g.damageUnit(f, 3, { p });
      await g.damageUnit(e, 3, { p });
    },
  });
  // 排氣：攻擊 +2/+0 並獲得壓制；攻擊後如果它對基地造成傷害，擊敗它
  def('Flash the Vents', 'card', {
    async event(g, p, inst) {
      const r = await attackWith(g, p, inst, () => true, () => ({ power: 2, kw: { Overwhelm: true } }));
      if (r && r.atk && r.atk.baseDamage > 0 && g.findUnit(r.a.uid)) await g.defeat(r.a);
    },
  });
  // 審判官的逃亡：可以從棄牌堆把一個原力單位和一張光劍升級收回手牌
  def('Flight of the Inquisitor', 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      for (const [f, q] of [[(c) => c.t === 'Unit' && (c.tr || []).includes('FORCE'), L('可以收回一個原力單位', 'you may return a Force unit')], [(c) => c.t === 'Upgrade' && (c.tr || []).includes('LIGHTSABER'), L('可以收回一張光劍升級', 'you may return a Lightsaber upgrade')]]) {
        const ok = P.discard.filter((c) => f(c.card));
        if (!ok.length) continue;
        const pk = await g.pickCards(p, `${N(inst)}：${q}`, ok, 0, 1);
        if (pk.length) {
          P.discard = P.discard.filter((c) => c !== pk[0]);
          P.hand.push(pk[0]);
        }
      }
    },
  });
  // 輕鬆飛：重置一個載具單位，本階段它不能攻擊基地
  def('Fly Casual', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('重置一個載具單位', 'ready a Vehicle unit'), (u) => g.hasTrait(u, 'VEHICLE'), { ctx: { op: 'ready' } });
      if (!t) return;
      g.ready(t);
      t.noBasePhase = g.G.phaseId;
    },
  });
  // 集中火力：選一個單位，同區域每個友方載具單位對它造成等於戰力的傷害
  def('Focus Fire', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個單位', 'choose a unit'), () => true, { ctx: { op: 'damage', n: 4 } });
      if (!t) return;
      for (const v of g.P(p).units.filter((u) => u.arena === t.arena && g.hasTrait(u, 'VEHICLE'))) if (g.findUnit(t.uid)) await g.damageUnit(t, g.power(v), { p });
    },
  });
  // 循著道路：搜尋牌庫頂 8 張找最多 2 個原力單位，展示後放回牌庫頂
  def('Following the Path', 'card', {
    async event(g, p, inst) {
      const { pick: pk, rest } = await searchTop(g, p, inst, 8, (c) => c.t === 'Unit' && (c.tr || []).includes('FORCE'), { max: 2, q: L('選最多 2 個原力單位放到牌庫頂', 'choose up to 2 Force units to put on top') });
      bottomRandom(g, p, rest);
      g.P(p).deck.unshift(...pk);
    },
  });
  // 原力加速：攻擊；這次攻擊獲得「攻擊時：把防守者身上任意張非獨特升級收回擁有者手牌」
  def('Force Speed', 'card', {
    async event(g, p, inst) {
      await attackWith(g, p, inst, () => true, () => ({}), {
        async onAttack(atk) {
          const d = atk.defender;
          if (!d || !g.findUnit(d.uid)) return;
          const ups = d.upgrades.filter((x) => !x.card.u && !x.leaderPilot);
          if (!ups.length) return;
          const pk = await g.pickCards(p, `${N(inst)}：${L('把防守者身上的非獨特升級收回手牌', "return non-unique upgrades on the defender to their owners' hands")}`, ups, 0, ups.length);
          for (const up of pk) {
            d.upgrades = d.upgrades.filter((x) => x !== up);
            if (!/Token/.test(up.card.t)) g.P(up.owner).hand.push({ uid: up.uid, card: up.card, owner: up.owner });
            g.log('logBounce', up.card.n);
          }
        },
      });
    },
  });
  // 驚喜不斷：把一張費用 2 以下的升級收回擁有者手牌；給一個單位護盾
  const bounceUpgrade = async (g, p, src, f, optional) => {
    const ups = [];
    for (const h of g.allUnits()) for (const up of h.upgrades) if (!up.leaderPilot && f(up, h)) ups.push({ uid: up.uid, card: up.card, host: h, up });
    if (!ups.length) return null;
    const pk = await g.pickCards(p, `${N(src)}：${L('把一張升級收回擁有者手牌', "return an upgrade to its owner's hand")}`, ups, optional ? 0 : 1, 1);
    if (!pk.length) return null;
    const { host, up } = pk[0];
    host.upgrades = host.upgrades.filter((x) => x !== up);
    if (!/Token/.test(up.card.t)) g.P(up.owner).hand.push({ uid: up.uid, card: up.card, owner: up.owner });
    g.log('logBounce', up.card.n);
    return up;
  };
  def('Full of Surprises', 'card', {
    async event(g, p, inst) {
      await bounceUpgrade(g, p, inst, (up) => (up.card.c || 0) <= 2, false);
      const t = await pick(g, p, inst, L('給一個單位護盾', 'give a Shield token to a unit'), () => true, { ctx: { op: 'buff', h: 1 } });
      if (t) g.giveShield(t);
    },
  });
  def('Junior Senator', 'card', { whenPlayed: (g, u) => bounceUpgrade(g, u.ctrl, u, (up) => (up.card.c || 0) <= 3, true) });
  // 全副武裝：如果對手上一個行動攻擊了你的基地，打出一個單位，本階段它獲得伏擊
  def('Fully Armed and Operational', 'card', {
    async event(g, p, inst) {
      const la = g.G.lastAtk;
      if (!la || la.phaseId !== g.G.phaseId || la.p === p || !la.base) return;
      await playFromHandF(g, p, inst, (c) => c.t === 'Unit', { kw: { Ambush: true } });
    },
  });
  // 電擊躍進：重置一個本階段受過傷害的單位
  def('Galvanized Leap', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('重置一個本階段受過傷害的單位', 'ready a unit that was damaged this phase'), (u) => u.damagedPhase === g.G.phaseId, { ctx: { op: 'ready' } });
      if (t) g.ready(t);
    },
  });
  // 巨型戈拉克斯：你控制恩多基地時，對手選一項：你對他的單位或基地造成 3 點；或他棄一張手牌並擊敗一個資源
  async function gorax(g, u) {
    const p = u.ctrl, q = 1 - p;
    if (!g.controlsBaseTrait(p, 'ENDOR')) return;
    const i = await g.pickOption(q, `${N(u)}：${L('選擇一項', 'choose one')}`, [L('對手對你的一個單位或基地造成 3 點', 'They deal 3 damage to a unit or base you control'), L('棄一張手牌並擊敗一個資源', 'Discard a card and defeat a resource')], { ctx: { aiPick: 0 } });
    if (i === 1) {
      await g.discardFromHand(q, 1);
      await defeatResource(g, q, u);
      return;
    }
    const r = await g.pickTarget(p, `${N(u)}：${L('造成 3 點傷害', 'deal 3 damage')}`, { units: g.P(q).units, bases: [q], ctx: { op: 'damage', n: 3 } });
    if (r && r.unit) await g.damageUnit(r.unit, 3, { p });
    else if (r) g.damageBase(q, 3, { p });
  }
  def('Giant Gorax', 'card', { onAttack: gorax, whenDefeated: gorax });
  // 躲起來：選一個單位，本階段它不能被攻擊（除非有哨兵）
  def('Go Into Hiding', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個單位（本階段不能被攻擊）', "choose a unit (it can't be attacked this phase)"), () => true, { ctx: { op: 'buff', h: 1 } });
      if (t) t.hidePhase = g.G.phaseId;
    },
  });
  // 索恩大將軍（大謀略家）：打出時對手可以選一個自己的非領袖單位讓這個單位俘虜；不選的話重置這個單位
  def('Grand Admiral Thrawn | Grand Schemer', 'card', {
    async whenPlayed(g, u) {
      const q = 1 - u.ctrl;
      const ok = g.P(q).units.filter((x) => !g.isLeaderUnit(x));
      let t = null;
      if (ok.length) {
        const cheap = ok.slice().sort((a, b) => (a.card.c || 0) - (b.card.c || 0))[0];
        const give = await oppChooses(g, q, u, L('要選一個自己的非領袖單位讓它被俘虜嗎？（不選的話對手的索恩重置）', 'Choose a non-leader unit to be captured? (If not, Thrawn readies)'), L('選一個單位', 'Choose a unit'), L('不選', "Don't"), isTok(cheap) || (cheap.card.c || 0) <= 2);
        if (give) t = await g.pickUnit(q, `${N(u)}：${L('選擇要被俘虜的單位', 'choose the unit to be captured')}`, (x) => ok.includes(x), {});
      }
      if (t) g.capture(u, t);
      else g.ready(u);
    },
    async whenDefeated(g, u) {
      const p = u.ctrl;
      const f = await pick(g, p, u, L('選擇一個友方單位（它來俘虜）', 'choose a friendly unit (it captures)'), (x) => x.ctrl === p && x !== u && g.opp(p).units.some((e) => e.arena === x.arena && !g.isLeaderUnit(e)), {});
      if (!f) return;
      const e = await pick(g, p, u, L('選擇同區域的敵方非領袖單位', 'choose an enemy non-leader unit in the same arena'), (x) => x.ctrl !== p && x.arena === f.arena && !g.isLeaderUnit(x), { ctx: { op: 'capture' } });
      if (e) g.capture(f, e);
    },
  });
  // 索恩（勝利屬於我）：攻擊；你和防守玩家單位數相同時獲得回復 2
  def('Grand Admiral Thrawn | Victory is Mine', 'leader', {
    actions: [{ text: L('攻擊（單位數相同時回復 2）', 'Attack (Restore 2 if unit counts are equal)'), can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((u) => g.canAttackWith(u)), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; await attackWith(g, p, Ld, () => true, () => (g.P(p).units.length === g.P(1 - p).units.length ? { kw: { Restore: 2 } } : {})); } }],
  });
  // 大審判官（消息傳得很快）：用友方單位攻擊，防守者這次攻擊 -2/-0
  def('Grand Inquisitor | Stories Travel Quickly', 'leader', {
    actions: [{ text: L('攻擊（防守者 -2/-0）', 'Attack (defender gets -2/-0)'), can: (g, Ld) => !Ld.exhausted && !!g.P(ctrlOf(Ld)).force && g.P(ctrlOf(Ld)).units.some((u) => g.canAttackWith(u)), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.useForce(p); await attackWith(g, p, Ld, () => true, () => ({}), { onAttack: (atk) => { if (atk.defender && g.findUnit(atk.defender.uid)) g.buff(atk.defender, -2, 0, 'attack'); } }); } }],
  });
  // 塔金（拿走克倫尼克的成就）：取得敵方非領袖載具的控制權；塔金離場時歸還
  def("Grand Moff Tarkin | Taking Krennic's Achievement", 'card', {
    async whenPlayed(g, u) {
      const t = await pick(g, u.ctrl, u, L('取得一個敵方非領袖載具單位的控制權', 'take control of an enemy non-leader Vehicle unit'), (x) => x.ctrl !== u.ctrl && !g.isLeaderUnit(x) && g.hasTrait(x, 'VEHICLE'), { ctx: { op: 'takeControl' } });
      if (!t) return;
      g.P(t.ctrl).units = g.P(t.ctrl).units.filter((x) => x !== t);
      t.ctrl = u.ctrl;
      g.P(u.ctrl).units.push(t);
      g.log('logTakeControl', g.P(u.ctrl).name, t.card.n);
      u.tarkinTook = t.uid;
    },
    whenLeavesPlay(g, u) {
      tarkinReturn(g, u);
    },
    whenDefeated(g, u) {
      tarkinReturn(g, u);
    },
  });
  function tarkinReturn(g, u) {
      const t = u.tarkinTook && g.findUnit(u.tarkinTook);
      if (!t || t.ctrl === t.owner) return;
      g.P(t.ctrl).units = g.P(t.ctrl).units.filter((x) => x !== t);
      t.ctrl = t.owner;
      g.P(t.owner).units.push(t);
  }
  // 格里夫卡爾加（請容我介紹）：本階段你的基地被攻擊過，建立曼達洛人代幣
  def('Greef Karga | Introductions are in Order', 'card', {
    actions: [
      {
        text: L('基地被攻擊過：建立曼達洛人代幣', 'If your base was attacked: create a Mandalorian token'),
        can: (g, u) => !u.exhausted && g.canPay(u.ctrl, 1),
        run(g, u) {
          u.exhausted = true;
          g.pay(u.ctrl, 1);
          const ab = (g.G.attackedBase || [[], []])[u.ctrl] || [];
          const hit = ab.length && (g.G.baseAttackPhase || {})[u.ctrl] === g.G.phaseId;
          if (hit) g.createToken(u.ctrl, 'Mandalorian', 1);
        },
      },
    ],
  });
  {
    const G0 = SWU.Game.prototype;
    const cd = G0.combatDamage;
    G0.combatDamage = async function (atk) {
      if (atk && atk.base) (this.G.baseAttackPhase = this.G.baseAttackPhase || {})[1 - atk.attacker.ctrl] = this.G.phaseId;
      return cd.call(this, atk);
    };
  }
  // 古古：回復一個單位最多 2 點；如果這麼做，對一個單位造成回復的量
  def('Grogu | Mysterious Child', 'card', {
    actions: [
      {
        text: L('回復最多 2 點，再造成等量傷害', 'Heal up to 2, then deal that much damage'),
        can: (g, u) => !u.exhausted,
        async run(g, u) {
          u.exhausted = true;
          const t = await pick(g, u.ctrl, u, L('回復一個單位最多 2 點', 'heal up to 2 damage from a unit'), (x) => x.damage > 0, { ctx: { op: 'heal', n: 2 } });
          const h = t ? g.heal(t, 2) : 0;
          if (h) await dealTo(g, u.ctrl, u, h, null);
        },
      },
    ],
  });
  // 甘根城衛兵：你控制另一個甘根單位或那布基地時獲得護盾
  def('Gunga City Guard', 'card', { static: (g, u) => (g.P(u.ctrl).units.some((x) => x !== u && g.hasTrait(x, 'GUNGAN')) || g.controlsBaseTrait(u.ctrl, 'NABOO') ? { p: 0, h: 0, kw: { Shielded: true } } : null) });
  // 韓蘇洛（賭徒）：搜尋牌庫頂 10 張抽一張，然後隨機棄一張手牌
  def("Han Solo | Gamblin' Man", 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const { pick: pk, rest } = await searchTop(g, p, u, 10, () => true, { noReveal: true });
      bottomRandom(g, p, rest);
      if (pk.length) g.P(p).hand.push(pk[0]);
      const H = g.P(p).hand;
      if (H.length) discardHand(g, p, H[g.rnd ? g.rnd(H.length) : 0]);
    },
  });
  // 韓蘇洛（我有好預感，單位面）：擊敗任意個友方代幣，對一個單位造成等量傷害
  def('Han Solo | I Got a Really Good Feeling', 'unit', {
    async onAttack(g, u) {
      const p = u.ctrl, P = g.P(p);
      const toks = [...P.units.filter(isTok).map((x) => ({ uid: x.uid, card: x.card, u: x })), ...P.units.flatMap((x) => tokenUps(x).map((y) => ({ uid: y.uid, card: y.card, host: x, up: y })))];
      const pk = toks.length ? await g.pickCards(p, `${N(u)}：${L('擊敗任意個友方代幣', 'defeat any number of friendly tokens')}`, toks, 0, toks.length) : [];
      let n = 0;
      for (const t of pk) {
        if (t.host) g.removeUpgrade(t.host, t.up);
        else await g.defeat(t.u);
        n++;
      }
      if (n) await dealTo(g, p, u, n, null);
    },
  });
  // 韓蘇洛（別跟我說機率，領袖面）：展示牌庫頂，然後攻擊；兩者費用都是奇數且不同的話 +1/+0
  def('Han Solo | Never Tell Me the Odds', 'leader', {
    actions: [
      {
        text: L('展示牌庫頂並攻擊', 'Reveal the top card, then attack'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((u) => g.canAttackWith(u)),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          const top = g.P(p).deck[0];
          if (top) g.revealCards && g.revealCards(p, [top], 'reveal');
          await attackWith(g, p, Ld, () => true, (a) => (top && odd(top.card) && odd(a.card) && (top.card.c || 0) !== (a.card.c || 0) ? { power: 1 } : {}));
        },
      },
    ],
  });
  // 韓的金骰子：附著單位獲得「攻擊時：棄牌庫頂一張；費用是奇數就建立信用代幣」
  def("Han's Golden Dice", 'card', {
    grantFor: (g, up, host) => ({
      onAttack(g, u) {
        const P = g.P(u.ctrl);
        const top = P.deck[0];
        g.mill(u.ctrl, 1);
        if (top && odd(top.card)) {
          P.credits++;
          g.log('logToken', P.name, 'Credit', 1);
        }
      },
    }),
  });
  // 無情戰術：橫置一個單位並 -2/-0；它戰力變 0 且不是領袖的話，可以把它收回手牌
  def('Heartless Tactics', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('橫置一個單位並 -2/-0', 'exhaust a unit and give it -2/-0'), () => true, { ctx: { op: 'exhaust' } });
      if (!t) return;
      g.exhaust(t);
      g.buff(t, -2, 0, 'phase');
      if (g.power(t) <= 0 && !g.isLeaderUnit(t) && (await may(g, p, inst, L(`要把 ${N(t)} 收回擁有者手牌嗎？`, `Return ${t.card.n} to its owner's hand?`)))) g.returnToHand(t);
    },
  });
  // 重型爆能砲：可以對一個地面單位造成 1 點，再 1 點，再 1 點（分三次）
  def('Heavy Blaster Cannon', 'card', {
    async whenPlayed(g, inst, host) {
      const p = host ? host.ctrl : inst.owner;
      const t = await pick(g, p, inst, L('可以對一個地面單位造成 1 點傷害三次', 'you may deal 1 damage to a ground unit three times'), (u) => u.arena === 'Ground', { optional: true, ctx: { op: 'damage', n: 3 } });
      for (let i = 0; i < 3 && t && g.findUnit(t.uid); i++) await g.damageUnit(t, 1, { p });
    },
  });
  // 螺旋星際戰機：對手控制太空單位 → 護盾；否則 2 個優勢代幣
  def('Helix Starfighter', 'card', {
    whenPlayed(g, u) {
      if (g.opp(u.ctrl).units.some((x) => x.arena === 'Space')) g.giveShield(u);
      else {
        g.giveToken(u, 'Advantage');
        g.giveToken(u, 'Advantage');
      }
    },
  });
  // 赫拉（並非孤軍奮戰）：你控制 2 個以上單位時，打出英雄單位無視阿斯佩克特懲罰
  const heraIgnore = { ignorePenalty: (g, src, c) => c.t === 'Unit' && (c.a || []).includes('Heroism') && g.P(ctrlOf(src)).units.length >= 2 };
  def('Hera Syndulla | Not Fighting Alone', 'leader', heraIgnore);
  def('Hera Syndulla | Not Fighting Alone', 'unit', { ...heraIgnore });
  // 雇用駭客：展示一副牌庫頂 2 張，可以橫置一個和其中一張有共同特徵的單位，然後放回牌庫底
  def('Hired Slicer', 'card', {
    async onAttack(g, u) {
      const p = u.ctrl;
      const i = await g.pickOption(p, `${N(u)}：${L('展示哪一副牌庫？', 'reveal which deck?')}`, [L('自己的', 'Yours'), L('對手的', "Opponent's")], { ctx: { aiPick: 1 } });
      const q = i === 1 ? 1 - p : p;
      const D = g.P(q);
      const top = D.deck.splice(0, 2);
      if (!top.length) return;
      g.revealCards && g.revealCards(q, top, 'reveal');
      const trs = new Set(top.flatMap((c) => c.card.tr || []));
      const t = await pick(g, p, u, L('可以橫置一個有共同特徵的單位', 'you may exhaust a unit that shares a Trait'), (x) => (x.card.tr || []).some((tr) => trs.has(tr)), { optional: true, ctx: { op: 'exhaust' } });
      if (t) g.exhaust(t);
      bottomRandom(g, q, top);
    },
  });
  // 擋住他們：一個友方單位把等於戰力的傷害任意分配給它區域的單位
  def('Hold Them Off', 'card', {
    async event(g, p, inst) {
      const s = await pick(g, p, inst, L('選擇一個友方單位', 'choose a friendly unit'), (u) => u.ctrl === p, { ctx: { op: 'buff', p: 1 } });
      if (!s) return;
      const us = g.allUnits().filter((u) => u.arena === s.arena);
      await g.dealDivided(p, g.power(s), us, { p });
    },
  });
  // 獵犬之牙號：攻擊結束時如果存活，可以擊敗一個戰力比它低的單位
  def("Hound's Tooth | Hunters' Approach", 'card', {
    async onFriendlyAttackEnd(g, self, atk) {
      if (atk.attacker.uid !== self.uid || !g.findUnit(self.uid)) return;
      const pw = g.power(self);
      const t = await pick(g, self.ctrl, self, L('可以擊敗一個戰力比它低的單位', 'you may defeat a unit with less power than this unit'), (x) => g.power(x) < pw, { optional: true, ctx: { op: 'defeat' } });
      if (t) await g.defeat(t);
    },
  });
  // 我是你父親：對敵方單位造成 7 點，除非它的控制者說「不」；說不的話你抽 3 張
  def('I Am Your Father', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個敵方單位', 'choose an enemy unit'), (u) => u.ctrl !== p, { ctx: { op: 'damage', n: 7 } });
      if (!t) return;
      const no = await oppChooses(g, t.ctrl, inst, L(`要說「不」嗎？（不說的話 ${N(t)} 受 7 點傷害；說了對手抽 3 張）`, `Say "no"? (Otherwise ${t.card.n} takes 7 damage; if you do, they draw 3)`), L('不！', 'No!'), L('承受傷害', 'Take the damage'), g.remaining(t) <= 7 && (t.card.c || 0) >= 4);
      if (no) g.draw(p, 3);
      else await g.damageUnit(t, 7, { p });
    },
  });
  // 我抓到你了：用載具攻擊，這次攻擊防止對它造成的所有傷害
  def('I Have You Now', 'card', {
    async event(g, p, inst) {
      await attackWith(g, p, inst, (u) => g.hasTrait(u, 'VEHICLE'), () => ({}), { onAttack: (atk) => { atk.attacker.preventAll = atk.id; } });
    },
  });
  // 我找到他們了：展示牌庫頂 3 張，抽一個單位，其餘棄掉
  def("I've Found Them", 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const top = P.deck.splice(0, 3);
      if (!top.length) return;
      g.revealCards && g.revealCards(p, top, 'reveal');
      const ok = top.filter((c) => c.card.t === 'Unit');
      const pk = ok.length ? await g.pickCards(p, `${N(inst)}：${L('抽一個單位', 'draw a unit')}`, ok, 1, 1) : [];
      for (const c of top) {
        if (pk.includes(c)) P.hand.push(c);
        else {
          P.discard.push(c);
          g.noteDiscarded(c, 'deck');
        }
      }
    },
  });
  // 伊瑪甘迪：你資源比對手少時，可以把一張手牌放成資源；如果這麼做，再把牌庫頂放成資源
  def('Ima-Gun Di | Holding out for Resupply', 'card', {
    async whenDefeated(g, u) {
      const p = u.ctrl, P = g.P(p);
      if (!(P.resources.length < g.opp(p).resources.length) || !P.hand.length) return;
      const pk = await g.pickCards(p, `${N(u)}：${L('可以把一張手牌放成資源', 'you may resource a card from your hand')}`, P.hand, 0, 1);
      if (!pk.length) return;
      P.hand = P.hand.filter((c) => c !== pk[0]);
      P.resources.push({ ...pk[0], exhausted: true });
      g.resourceTop(p);
    },
  });
  // 牽連：本階段一個單位獲得哨兵與「被攻擊時：建立間諜代幣」
  def('Implicate', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個單位', 'choose a unit'), () => true, { ctx: { op: 'buff', h: 1 } });
      if (!t) return;
      g.buff(t, 0, 0, 'phase', { Sentinel: true });
      t.implicatePhase = g.G.phaseId;
    },
  });
  // 不可能的逃脫：橫置一個友方單位或使用原力；如果做了其中之一，橫置一個敵方單位並抽一張
  def('Impossible Escape', 'card', {
    async event(g, p, inst) {
      const opts = [];
      if (g.P(p).units.some((u) => !u.exhausted)) opts.push('ex');
      if (g.P(p).force) opts.push('force');
      if (!opts.length) return;
      const labels = opts.map((o) => (o === 'ex' ? L('橫置一個友方單位', 'Exhaust a friendly unit') : L('使用原力', 'Use the Force')));
      const i = await g.pickOption(p, `${N(inst)}：${L('選擇一項（可以不做）', 'choose one (optional)')}`, labels, { optional: true, ctx: { aiPick: opts.indexOf('force') >= 0 ? opts.indexOf('force') : 0 } });
      if (i < 0) return;
      if (opts[i] === 'force') g.useForce(p);
      else {
        const f = await pick(g, p, inst, L('橫置一個友方單位', 'exhaust a friendly unit'), (u) => u.ctrl === p && !u.exhausted, { ctx: { op: 'exhaust', self: true } });
        if (!f) return;
        g.exhaust(f);
      }
      const e = await pick(g, p, inst, L('橫置一個敵方單位', 'exhaust an enemy unit'), (u) => u.ctrl !== p, { ctx: { op: 'exhaust' } });
      if (e) g.exhaust(e);
      g.draw(p, 1);
    },
  });
  // 即興發揮：看牌庫頂，可以打出它（少 1 費）；不打的話可以棄掉
  def('Improvise', 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const top = P.deck[0];
      if (!top) return;
      await g.showCards(p, [top], `${N(inst)}：${L('牌庫頂', 'top of your deck')}`);
      const can = ['Unit', 'Event', 'Upgrade'].includes(top.card.t) && g.canPay(p, Math.max(0, g.costOf(p, top.card) - 1));
      if (can && (await may(g, p, inst, L(`要打出 ${N(top)}（少 1 費）嗎？`, `Play ${top.card.n} (1 less)?`)))) {
        P.deck.shift();
        await g.playCard(p, top.uid, 'deck', { inst: top, discount: 1 });
        return;
      }
      if (await may(g, p, inst, L('要把它棄掉嗎？', 'Discard it?'))) g.mill(p, 1);
    },
  });
  // 戰火正熾：本階段每個單位獲得哨兵並失去破壞者
  def('In the Heat of Battle', 'card', {
    event(g) {
      for (const u of g.allUnits()) {
        g.buff(u, 0, 0, 'phase', { Sentinel: true });
        u.loseKwPhase = { phaseId: g.G.phaseId, kws: [...((u.loseKwPhase && u.loseKwPhase.phaseId === g.G.phaseId && u.loseKwPhase.kws) || []), 'Saboteur'] };
      }
    },
  });
  // 還沒結束：選一項：重置一個本階段沒攻擊也沒進場的單位；或建立間諜代幣
  def("It's Not Over Yet", 'card', {
    async event(g, p, inst) {
      const ok = (u) => u.exhausted && u.playedPhase !== g.G.phaseId && !(g.G.attackers || []).some((a) => a.phaseId === g.G.phaseId && a.uid === u.uid);
      const i = await g.pickOption(p, `${N(inst)}：${L('選擇一項', 'choose one')}`, [L('重置一個本階段沒攻擊也沒進場的單位', "Ready a unit that didn't attack or enter play this phase"), L('建立間諜代幣', 'Create a Spy token')], { ctx: { aiPick: g.P(p).units.some(ok) ? 0 : 1 } });
      if (i === 1) return g.createToken(p, 'Spy', 1);
      const t = await pick(g, p, inst, L('可以重置一個單位', 'you may ready a unit'), ok, { optional: true, ctx: { op: 'ready' } });
      if (t) g.ready(t);
    },
  });
  // 賈巴（左右都有賞金）：選一個敵方單位，本階段它防守時攻擊者 +4/+0
  def('Jabba the Hutt | Bounties Left and Right', 'card', {
    actions: [
      {
        text: L('敵方單位：本階段攻擊它的攻擊者 +4/+0', 'Enemy unit: attackers get +4/+0 against it this phase'),
        can: (g, u) => !u.exhausted && g.opp(u.ctrl).units.length > 0,
        async run(g, u) {
          u.exhausted = true;
          const t = await pick(g, u.ctrl, u, L('選擇一個敵方單位', 'choose an enemy unit'), (x) => x.ctrl !== u.ctrl, { ctx: { op: 'buff', p: -1 } });
          if (t) t.jabbaMark = g.G.phaseId;
        },
      },
    ],
  });
  {
    const G0 = SWU.Game.prototype;
    const pw = G0.power;
    G0.power = function (u, attacking) {
      let v = pw.call(this, u, attacking);
      const atk = this.G.attack;
      if (atk && atk.attacker === u && atk.defender && atk.defender.jabbaMark === this.G.phaseId) v += 4;
      return v;
    };
  }
  // 賈巴（犯罪老大，領袖面）：［1 費、橫置、把一個友方地下世界單位收回手牌］建立信用代幣
  def('Jabba the Hutt | Crime Boss', 'leader', {
    actions: [
      {
        text: L('收回地下世界單位：信用代幣', 'Return an Underworld unit: Credit token'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).units.some((u) => g.hasTrait(u, 'UNDERWORLD') && !g.isLeaderUnit(u)),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          const t = await pick(g, p, Ld, L('把一個友方地下世界單位收回手牌', 'return a friendly Underworld unit to hand'), (u) => u.ctrl === p && g.hasTrait(u, 'UNDERWORLD') && !g.isLeaderUnit(u), {});
          if (!t) return;
          Ld.exhausted = true;
          g.pay(p, 1);
          g.returnToHand(t);
          g.P(p).credits++;
          g.log('logToken', g.P(p).name, 'Credit', 1);
        },
      },
    ],
  });
  // 賈巴（了不起的人）：一個受傷的友方單位對敵方單位造成 1 點；它身上有 3 點以上傷害的話改成 2 點
  def('Jabba the Hutt | Wonderful Human Being', 'leader', {
    actions: [
      {
        text: L('受傷友方單位造成 1（3 傷以上 2）', 'Damaged friendly unit deals 1 (2 if it has 3+ damage)'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).units.some((u) => u.damage > 0),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          g.pay(p, 1);
          const s = await pick(g, p, Ld, L('選擇一個受傷的友方單位', 'choose a damaged friendly unit'), (u) => u.ctrl === p && u.damage > 0, {});
          if (s) await dealTo(g, p, Ld, s.damage >= 3 ? 2 : 1, (u) => u.ctrl !== p);
        },
      },
    ],
  });
  // 賈巴的蘭可獸：對手選一個自己的地面單位，你可以對它造成 7 點
  def("Jabba's Rancor | Snack Time!", 'card', {
    async onAttack(g, u) {
      const q = 1 - u.ctrl;
      const ok = g.P(q).units.filter((x) => x.arena === 'Ground');
      if (!ok.length) return;
      const t = await g.pickUnit(q, `${N(u)}：${L('選擇你的一個地面單位', 'choose a ground unit you control')}`, (x) => ok.includes(x), {});
      const x = t || ok[0];
      if (await may(g, u.ctrl, u, L(`要對 ${N(x)} 造成 7 點傷害嗎？`, `Deal 7 damage to ${x.card.n}?`))) await g.damageUnit(x, 7, { p: u.ctrl });
    },
  });
  // 加加賓克斯（炸彈將軍）：本階段你給過單位代幣升級時，對一個單位造成 1 點並回復一個基地 1 點
  const jarjar = async (g, p, src, optional) => {
    if (!gaveTokenThisPhase(g, p)) return;
    const t = await dealTo(g, p, src, 1, null, { optional });
    if (!t && optional) return;
    const b = await pickBase(g, p, src, false);
    g.healBase(b, 1);
  };
  def('Jar Jar Binks | Bombad General', 'leader', {
    actions: [{ text: L('1 點傷害並回復基地 1', 'Deal 1 damage and heal 1 from a base'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && gaveTokenThisPhase(g, ctrlOf(Ld)), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await jarjar(g, p, Ld, false); } }],
  });
  def('Jar Jar Binks | Bombad General', 'unit', { onAttack: (g, u) => jarjar(g, u.ctrl, u, true) });
  // 加加賓克斯（笨拙的代表）：攻擊時棄牌庫頂一張；費用 6 以上的話這次攻擊 +4/+0
  def('Jar Jar Binks | Bumbling Representative', 'card', {
    onAttack(g, u) {
      const top = g.P(u.ctrl).deck[0];
      g.mill(u.ctrl, 1);
      if (top && (top.card.c || 0) >= 6) g.buff(u, 4, 0, 'attack');
    },
  });
  // 快活輕型貨船：你控制的單位每有一種阿斯佩克特就給這個單位一個經驗代幣
  def('Jaunty Light Freighter', 'card', { whenPlayed: (g, u) => { const n = aspectsAmong(g, u.ctrl).size; if (n) g.giveExp(u, n); } });
  // 絕地向量號：控制另一個絕地單位 +1/+0，控制光劍升級再 +1/+0
  def('Jedi Vector', 'card', {
    static: (g, u) => {
      let n = 0;
      if (g.P(u.ctrl).units.some((x) => x !== u && g.hasTrait(x, 'JEDI'))) n++;
      if (g.allUnits().some((x) => x.upgrades.some((y) => y.owner === u.ctrl && (y.card.tr || []).includes('LIGHTSABER')))) n++;
      return n ? { p: n, h: 0 } : null;
    },
  });
  // 喬德納納伍德：可以支付 4；如果這麼做，選一個區域，橫置那個區域的每個單位
  def("Jod Na Nawood | We Don't Want War", 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      if (!g.canPay(p, 4) || !(await may(g, p, u, L('要支付 4 橫置一個區域的每個單位嗎？', 'Pay 4 to exhaust each unit in an arena?')))) return;
      g.pay(p, 4);
      const ar = await pickArena(g, p, u, (a) => g.allUnits().filter((x) => x.arena === a && !x.exhausted).reduce((s, x) => s + (x.ctrl === p ? -1 : 1), 0));
      for (const x of g.allUnits().filter((x) => x.arena === ar)) g.exhaust(x);
    },
  });
  // 跳躍光速：把一個友方太空單位和它身上任意張非領袖升級收回擁有者手牌；本階段下次打出同名卡可以免費
  def('Jump to Lightspeed', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個友方太空單位', 'choose a friendly space unit'), (u) => u.ctrl === p && u.arena === 'Space' && !g.isLeaderUnit(u), { ctx: { op: 'bounce' } });
      if (!t) return;
      const ups = t.upgrades.filter((x) => !x.leaderPilot && !/Token/.test(x.card.t));
      const pk = ups.length ? await g.pickCards(p, `${N(inst)}：${L('一起收回哪些升級？', 'return which upgrades too?')}`, ups, 0, ups.length) : [];
      for (const up of pk) {
        t.upgrades = t.upgrades.filter((x) => x !== up);
        g.P(up.owner).hand.push({ uid: up.uid, card: up.card, owner: up.owner });
      }
      const key = t.card.key;
      g.returnToHand(t);
      g.addNext(p, { f: (c) => c.key === key, n: 99, phaseId: g.G.phaseId });
    },
  });
  // 金恩厄索（父親的復仇）：重置最多 3 個合計費用 7 以下的單位，本階段它們各獲得破壞者
  def("Jyn Erso | Her Father's Revenge", 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const cands = g.allUnits().filter((x) => x.exhausted);
      const pk = cands.length ? await g.pickCards(p, `${N(u)}：${L('重置最多 3 個合計費用 7 以下的單位', 'ready up to 3 units with combined cost 7 or less')}`, cands.map((x) => ({ uid: x.uid, card: x.card })), 0, 3, {}, { sumMax: 7 }) : [];
      for (const x of pk) {
        const t = g.findUnit(x.uid);
        if (!t) continue;
        g.ready(t);
        g.buff(t, 0, 0, 'phase', { Saboteur: true });
      }
    },
  });
  // 金恩厄索（作戰時刻）：本階段有友方叛軍單位被擊敗時，搜尋牌庫頂 3 張抽一張
  const jynTime = async (g, p, src) => {
    if (!(g.G.defeated || []).some((d) => d.phaseId === g.G.phaseId && d.ctrl === p && (d.card.tr || []).includes('REBEL'))) return;
    const { pick: pk, rest } = await searchTop(g, p, src, 3, () => true, { noReveal: true });
    bottomRandom(g, p, rest);
    if (pk.length) g.P(p).hand.push(pk[0]);
  };
  def('Jyn Erso | Time to Fight', 'leader', {
    actions: [{ text: L('叛軍被擊敗過：搜尋 3 張', 'If a Rebel was defeated: search 3'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await jynTime(g, p, Ld); } }],
  });
  def('Jyn Erso | Time to Fight', 'unit', { onAttack: (g, u) => jynTime(g, u.ctrl, u) });
  // 基莫利亞重型戰機：對一位玩家造成 3 點間接傷害，橫置每個因此受傷的單位
  def('Kimoglia Heavy Fighter', 'card', {
    async whenPlayed(g, u) {
      const q = 1 - u.ctrl;
      const before = new Map(g.P(q).units.map((x) => [x.uid, x.damage]));
      await g.dealIndirect(u.ctrl, q, 3, { p: u.ctrl });
      for (const x of g.P(q).units) if (x.damage > (before.get(x.uid) || 0)) g.exhaust(x);
    },
  });
  // 格拉克查瓦國王：其他友方伍基人單位每有一個，把牌庫頂放成資源並重置它
  def('King Grakchawwaa | King of Kashyyyk', 'card', {
    whenPlayed(g, u) {
      const n = g.P(u.ctrl).units.filter((x) => x !== u && g.hasTrait(x, 'WOOKIEE')).length;
      const P = g.P(u.ctrl);
      for (let i = 0; i < n && P.deck.length; i++) {
        g.resourceTop(u.ctrl);
        P.resources[P.resources.length - 1].exhausted = false;
      }
    },
  });
  // 奇費斯托（領袖面）：本階段你用絕地單位攻擊過時，對一個單位造成 2 點
  def('Kit Fisto | Focused Jedi Master', 'leader', {
    actions: [{ text: L('絕地攻擊過：2 點傷害', 'If a Jedi attacked: 2 damage'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && (g.G.attackers || []).some((a) => a.phaseId === g.G.phaseId && a.ctrl === ctrlOf(Ld) && g.hasTrait(a.u, 'JEDI')), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await dealTo(g, p, Ld, 2, null); } }],
  });
  // 克瑞亞的低語：抽 3 張，然後把一張手牌放牌庫頂、另一張放牌庫底
  def("Kreia's Whispers", 'card', {
    async event(g, p, inst) {
      g.draw(p, 3);
      const P = g.P(p);
      for (const [where, q] of [['top', L('選一張手牌放到牌庫頂', 'put a card from your hand on top of your deck')], ['bottom', L('選另一張手牌放到牌庫底', 'put another card on the bottom of your deck')]]) {
        if (!P.hand.length) return;
        const pk = await g.pickCards(p, `${N(inst)}：${q}`, P.hand, 1, 1);
        const c = pk[0] || P.hand[0];
        P.hand = P.hand.filter((x) => x !== c);
        if (where === 'top') P.deck.unshift(c);
        else P.deck.push(c);
      }
    },
  });
  // 凱羅忍（我們還沒完，領袖面）：棄一張手牌；棄的是升級的話抽一張
  def("Kylo Ren | We're Not Done Yet", 'leader', {
    actions: [
      {
        text: L('棄一張手牌（升級就抽一張）', 'Discard a card (draw if it was an upgrade)'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).hand.length > 0,
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          const c = await discardCost(g, p, Ld, () => true, L('棄一張手牌', 'discard a card'));
          if (c && c.card.t === 'Upgrade') g.draw(p, 1);
        },
      },
    ],
  });
  // 藍道（爭取時間，領袖面）：打出一張手牌；如果這麼做且你控制地面和太空單位，給一個單位護盾
  def('Lando Calrissian | Buying Time', 'leader', {
    actions: [
      {
        text: L('打出一張手牌（兩個區域都有單位就給護盾）', 'Play a card (Shield if you control a ground and a space unit)'),
        can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          g.pay(p, 1);
          const r = await playFromHandF(g, p, Ld, (c) => ['Unit', 'Event', 'Upgrade'].includes(c.t));
          const us = g.P(p).units;
          if (r && us.some((u) => u.arena === 'Ground') && us.some((u) => u.arena === 'Space')) {
            const t = await pick(g, p, Ld, L('給一個單位護盾', 'give a Shield token to a unit'), () => true, { ctx: { op: 'buff', h: 1 } });
            if (t) g.giveShield(t);
          }
        },
      },
    ],
  });
  // 莉亞（快上運輸艦！）：回復一個友方單位 1 點，再回復另一個友方單位 1 點
  def('Leia Organa | Get to Your Transports!', 'unit', {
    async onAttack(g, u) {
      const a = await pick(g, u.ctrl, u, L('回復一個友方單位 1 點', 'heal 1 damage from a friendly unit'), (x) => x.ctrl === u.ctrl, { ctx: { op: 'heal', n: 1 } });
      if (a) g.heal(a, 1);
      const b = await pick(g, u.ctrl, u, L('回復另一個友方單位 1 點', 'heal 1 damage from another friendly unit'), (x) => x.ctrl === u.ctrl && x !== a, { ctx: { op: 'heal', n: 1 } });
      if (b) g.heal(b, 1);
    },
  });
  // 莉亞（秘密血統）：揭示一個阿斯佩克特，給一個和揭示的卡沒有共同阿斯佩克特的單位經驗代幣
  const leiaBlood = async (g, p, src, optional) => {
    const P = g.P(p);
    const ASP = ['Vigilance', 'Command', 'Aggression', 'Cunning', 'Heroism'];
    const ok = P.hand.filter((c) => (c.card.a || []).some((a) => ASP.includes(a)));
    if (!ok.length) return;
    const pk = await g.pickCards(p, `${N(src)}：${L('揭示一張手牌', 'disclose a card from your hand')}`, ok, optional ? 0 : 1, 1);
    if (!pk.length) return;
    g.revealCards && g.revealCards(p, pk, 'reveal');
    const as = pk[0].card.a || [];
    const t = await pick(g, p, src, L('給一個和揭示的卡沒有共同阿斯佩克特的單位經驗代幣', "give an Experience token to a unit that doesn't share an aspect"), (u) => !(u.card.a || []).some((a) => as.includes(a)), { ctx: { op: 'buff', p: 1, h: 1 } });
    if (t) g.giveExp(t, 1);
  };
  def('Leia Organa | Of A Secret Bloodline', 'leader', {
    actions: [{ text: L('揭示：給經驗代幣', 'Disclose: give an Experience token'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).hand.length > 0, async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await leiaBlood(g, p, Ld, false); } }],
  });
  def('Leia Organa | Of A Secret Bloodline', 'unit', { onAttack: (g, u) => leiaBlood(g, u.ctrl, u, true) });
  // 莉亞（駕駛員就位）：可以用駕駛員單位或身上有駕駛員的單位攻擊，+1/+0 並獲得回復 1
  def('Leia Organa | Pilots, To Your Stations', 'card', {
    whenPlayed: (g, u) => attackWith(g, u.ctrl, u, (x) => g.hasTrait(x, 'PILOT') || x.upgrades.some((y) => y.pilot || y.leaderPilot || g.hasTrait(y, 'PILOT')), () => ({ power: 1, kw: { Restore: 1 } }), { optional: true }),
  });
  // 莉亞（愛你的人）
  def('Leia Organa | Someone Who Loves You', 'leader', {
    actions: [{ text: L('一個單位每有一種阿斯佩克特 +1/+1', 'A unit gets +1/+1 per aspect it has'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 2), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 2); const t = await pick(g, p, Ld, L('選擇一個單位', 'choose a unit'), () => true, { ctx: { op: 'buff', p: 2, h: 2 } }); if (t) { const n = new Set(t.card.a || []).size; if (n) g.buff(t, n, n, 'phase'); } } }],
  });
  def('Leia Organa | Someone Who Loves You', 'unit', {
    async whenDeployed(g, u) {
      const n = aspectsAmong(g, u.ctrl).size;
      const t = await pick(g, u.ctrl, u, L(`給一個單位 ${n} 個經驗代幣`, `give ${n} Experience tokens to a unit`), () => true, { ctx: { op: 'buff', p: n, h: n } });
      if (t && n) g.giveExp(t, n);
    },
  });
  // 致命鎮壓：擊敗一個非領袖單位，對自己基地造成等於它戰力的傷害
  def('Lethal Crackdown', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('擊敗一個非領袖單位', 'defeat a non-leader unit'), (u) => !g.isLeaderUnit(u), { ctx: { op: 'defeat' } });
      if (!t) return;
      const pw = g.power(t);
      await g.defeat(t);
      g.damageBase(p, pw, { p });
    },
  });
  // 自由號：橫置一個敵方單位，把它身上費用 4 以下的升級全部收回擁有者手牌
  async function liberty(g, u) {
    const t = await pick(g, u.ctrl, u, L('橫置一個敵方單位', 'exhaust an enemy unit'), (x) => x.ctrl !== u.ctrl, { ctx: { op: 'exhaust' } });
    if (!t) return;
    g.exhaust(t);
    for (const up of t.upgrades.filter((x) => (x.card.c || 0) <= 4 && !x.leaderPilot)) {
      t.upgrades = t.upgrades.filter((x) => x !== up);
      if (!/Token/.test(up.card.t)) g.P(up.owner).hand.push({ uid: up.uid, card: up.card, owner: up.owner });
      g.log('logBounce', up.card.n);
    }
  }
  def('Liberty | Draw Their Fire!', 'card', { whenPlayed: liberty, onAttack: liberty });
  // 光劍投擲：從手牌棄一張光劍卡；如果這麼做，對地面單位造成 4 點並抽一張
  def('Lightsaber Throw', 'card', {
    async event(g, p, inst) {
      const c = await discardCost(g, p, inst, (c) => (c.tr || []).includes('LIGHTSABER'), L('棄一張光劍卡', 'discard a Lightsaber card'));
      if (!c) return;
      await dealTo(g, p, inst, 4, (u) => u.arena === 'Ground');
      g.draw(p, 1);
    },
  });
  // 原木陷阱：用友方單位攻擊，然後再攻擊一次（即使橫置；第二次不能攻擊基地）
  def('Log Trap', 'card', {
    async event(g, p, inst) {
      const r = await attackWith(g, p, inst);
      if (!r || !g.findUnit(r.a.uid)) return;
      r.a.exhausted = false;
      if (g.attackTargets(r.a, { noBase: true }).units.length) await g.attack(r.a, { noBase: true });
      else r.a.exhausted = true;
    },
  });
  // 低空戰鬥：把一個太空單位移到地面；如果這麼做，可以用地面單位攻擊 +2/+0
  def('Low Altitude Combat', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('把一個太空單位移到地面', 'move a space unit to the ground arena'), (u) => u.arena === 'Space', {});
      if (!t) return;
      t.arena = 'Ground';
      await attackWith(g, p, inst, (u) => u.arena === 'Ground', () => ({ power: 2 }), { optional: true });
    },
  });
  // 路克（獲利或毀滅）：對手選一項：他建立信用代幣、你重置這個單位；或你可以造成 5 點
  def('Luke Skywalker | Profit or be Destroyed', 'card', {
    async whenPlayed(g, u) {
      const q = 1 - u.ctrl;
      const i = await g.pickOption(q, `${N(u)}：${L('選擇一項', 'choose one')}`, [L('你建立信用代幣，對手的路克重置', 'You create a Credit token; Luke readies'), L('對手可以造成 5 點傷害', 'They may deal 5 damage to a unit')], { ctx: { aiPick: g.P(q).units.some((x) => g.remaining(x) <= 5 && (x.card.c || 0) >= 4) ? 0 : 1 } });
      if (i === 0) {
        g.P(q).credits++;
        g.ready(u);
      } else await dealTo(g, u.ctrl, u, 5, null, { optional: true });
    },
  });
  // 光明的存在：把棄牌堆最多 3 個原力單位隨機放到牌庫底，給同樣數量的單位 +4/+4
  def('Luminous Beings', 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const ok = P.discard.filter((c) => c.card.t === 'Unit' && (c.card.tr || []).includes('FORCE'));
      const pk = ok.length ? await g.pickCards(p, `${N(inst)}：${L('選最多 3 個原力單位放到牌庫底', 'choose up to 3 Force units to put on the bottom')}`, ok, 0, 3) : [];
      P.discard = P.discard.filter((c) => !pk.includes(c));
      bottomRandom(g, p, pk);
      const done = new Set();
      for (let i = 0; i < pk.length; i++) {
        const t = await pick(g, p, inst, L('給一個單位 +4/+4', 'give a unit +4/+4'), (u) => !done.has(u.uid), { ctx: { op: 'buff', p: 4, h: 4 } });
        if (!t) break;
        done.add(t.uid);
        g.buff(t, 4, 4, 'phase');
      }
    },
  });

  // ===================== 第 4 批：Premier 可用卡（M～P） =====================
  {
    const G0 = SWU.Game.prototype;
    // 「在攻擊時被擊敗」紀錄（Oppression Breeds Rebellion）
    const defeat0 = G0.defeat;
    G0.defeat = async function (u, why) {
      const att = !!(this.G.attack && this.G.attack.attacker === u);
      const len = (this.G.defeated || []).length;
      const r = await defeat0.call(this, u, why);
      if (att) {
        const d = (this.G.defeated || [])[len];
        if (d && d.uid === u.uid) d.attacking = true;
      }
      return r;
    };
    // 「這次攻擊失去所有能力」（One Way Out）
    const isBlank0 = G0.isBlank;
    G0.isBlank = function (u) {
      if (u && u.blankAtk != null && this.G.attack && this.G.attack.id === u.blankAtk) return true;
      return isBlank0.call(this, u);
    };
  }
  const cardKws = (c) => c.kw || [];
  const unitKws = (g, u) => Object.keys(g.kw(u) || {}).filter((k) => g.kw(u)[k]);
  const sharesKw = (g, c, u) => cardKws(c).some((k) => unitKws(g, u).includes(k));
  const hasTr = (c, t) => (c.tr || []).includes(t);
  // 把單位放到牌庫頂／底（不是擊敗）
  function toDeck(g, u, top) {
    if (!g.findUnit(u.uid) || g.isLeaderUnit(u)) return false;
    const P = g.P(u.ctrl);
    const be = g.eff(u);
    P.units = P.units.filter((x) => x !== u);
    for (const up of u.upgrades) g.dropUpgrade(up, u);
    (g.G.left = g.G.left || []).push({ uid: u.uid, ctrl: u.ctrl, phaseId: g.G.phaseId });
    if (be && be.whenLeavesPlay) g.safe(() => be.whenLeavesPlay(g, u));
    if (!isTok(u)) {
      const c = { uid: u.uid, card: u.origCard || u.card, owner: u.owner };
      if (top) g.P(u.owner).deck.unshift(c);
      else g.P(u.owner).deck.push(c);
    }
    g.log('logBottom', u.card.n);
    return true;
  }
  // 選一個玩家（AI：預設對手）
  async function pickPlayer(g, p, card, q, aiOpp = true) {
    const i = await g.pickOption(p, `${N(card)}：${q}`, [L('自己', 'Yourself'), L('對手', 'Opponent')], { ctx: { aiPick: aiOpp ? 1 : 0 } });
    return i === 0 ? p : 1 - p;
  }
  const defeatedThisPhase = (g, p, f = () => true) => (g.G.defeated || []).filter((d) => d.phaseId === g.G.phaseId && d.ctrl === p && f(d));

  // 瑪茲卡納塔（領袖）：打出一張邊緣或地下世界單位，少 1 費，給它弱點代幣
  const mazPlay = async (g, p, src) => {
    const r = await playFromHandF(g, p, src, (c) => c.t === 'Unit' && (hasTr(c, 'FRINGE') || hasTr(c, 'UNDERWORLD')), { discount: 1, q: L('打出一張邊緣或地下世界單位（少 1 費）', 'play a Fringe or Underworld unit (costs 1 less)') });
    if (r && r.uid && g.findUnit(r.uid)) g.giveToken(r, 'Weakness');
  };
  const mazOk = (g, p) => g.P(p).hand.some((c) => c.card.t === 'Unit' && (hasTr(c.card, 'FRINGE') || hasTr(c.card, 'UNDERWORLD')));
  def('Maz Kanata | Eclectic Pirate Queen', 'leader', {
    actions: [{ text: L('打出邊緣／地下世界單位（少 1 費，給弱點）', 'Play a Fringe/Underworld unit (1 less, Weakness)'), can: (g, Ld) => !Ld.exhausted && mazOk(g, ctrlOf(Ld)), async run(g, Ld) { Ld.exhausted = true; await mazPlay(g, ctrlOf(Ld), Ld); } }],
  });
  def('Maz Kanata | Eclectic Pirate Queen', 'unit', {
    actions: [{ text: L('打出邊緣／地下世界單位（少 1 費，給弱點）', 'Play a Fringe/Underworld unit (1 less, Weakness)'), can: (g, u) => mazOk(g, u.ctrl), async run(g, u) { await mazPlay(g, u.ctrl, u); } }],
  });
  // 心靈控制：橫置總戰力 4 以下的任意單位；控制原力單位的話，它們本階段失去所有能力
  def('Mind Trick', 'card', {
    async event(g, p, inst) {
      let left = 4;
      const done = [];
      for (;;) {
        const t = await pick(g, p, inst, L(`橫置一個單位（剩餘戰力額度 ${left}）`, `exhaust a unit (${left} power left)`), (u) => !done.includes(u) && g.power(u) <= left, { optional: true, ctx: { op: 'exhaust' } });
        if (!t) break;
        done.push(t);
        left -= g.power(t);
        g.exhaust(t);
      }
      if (g.P(p).units.some((u) => g.hasTrait(u, 'FORCE'))) for (const u of done) u.blankPhase = g.G.phaseId;
    },
  });
  // 迷霧獵人：本階段打過賞金獵人或駕駛員卡 → 可以抽一張
  def("Mist Hunter | The Findsman's Pursuit", 'card', {
    async onAttack(g, u) {
      const ok = (g.G.playLog || []).some((x) => x.p === u.ctrl && x.phaseId === g.G.phaseId && (hasTr(x.card, 'BOUNTY HUNTER') || hasTr(x.card, 'PILOT')));
      if (ok && (await may(g, u.ctrl, u, L('抽一張牌？', 'Draw a card?')))) g.draw(u.ctrl, 1);
    },
  });
  // 莫夫吉迪恩（領袖）：本階段有友方帝國單位被擊敗 → 打出一張單位，少 1 費
  def('Moff Gideon | Indomitable Warlord', 'leader', {
    actions: [{ text: L('帝國單位陣亡過：打出單位（少 1 費）', 'If an Imperial unit died: play a unit (1 less)'), can: (g, Ld) => !Ld.exhausted && defeatedThisPhase(g, ctrlOf(Ld), (d) => hasTr(d.card, 'IMPERIAL')).length > 0 && g.P(ctrlOf(Ld)).hand.some((c) => c.card.t === 'Unit'), async run(g, Ld) { Ld.exhausted = true; await playFromHandF(g, ctrlOf(Ld), Ld, (c) => c.t === 'Unit', { discount: 1 }); } }],
  });
  // 摩根艾斯貝絲（領袖）：選一個本階段攻擊過的友方單位，打出跟它有相同關鍵字的手牌單位，少 1 費
  def('Morgan Elsbeth | Following the Call', 'leader', {
    actions: [
      {
        text: L('打出跟攻擊過的單位有相同關鍵字的單位（少 1 費）', 'Play a unit sharing a Keyword with a unit that attacked (1 less)'),
        can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((u) => (g.G.attackers || []).some((a) => a.uid === u.uid && a.phaseId === g.G.phaseId)),
        async run(g, Ld) {
          const p = ctrlOf(Ld);
          Ld.exhausted = true;
          const a = await pick(g, p, Ld, L('選一個本階段攻擊過的友方單位', 'choose a friendly unit that attacked this phase'), (u) => u.ctrl === p && (g.G.attackers || []).some((x) => x.uid === u.uid && x.phaseId === g.G.phaseId), { ctx: { op: 'buff' } });
          if (a) await playFromHandF(g, p, Ld, (c) => c.t === 'Unit' && sharesKw(g, c, a), { discount: 1 });
        },
      },
    ],
  });
  def('Morgan Elsbeth | Following the Call', 'unit', {
    onAttack(g, u) {
      const p = u.ctrl;
      // 柏偉 2026-12-04：嚴格限定「下一個」打出的單位；不符合條件也會用掉
      g.addNext(p, { f: (c) => c.t === 'Unit' && g.P(p).units.some((x) => sharesKw(g, c, x)), n: 1, phaseId: g.G.phaseId, strictUnit: true });
    },
  });
  // 摩根艾斯貝絲（真實的故事）：翻開牌庫頂；費用 6 以上就抽，否則棄掉
  def('Morgan Elsbeth | Tales Based on Truths', 'card', {
    onAttack(g, u) {
      const P = g.P(u.ctrl);
      const c = P.deck[0];
      if (!c) return;
      g.revealCards && g.revealCards(u.ctrl, [c], 'reveal');
      if ((c.card.c || 0) >= 6) g.draw(u.ctrl, 1);
      else g.mill(u.ctrl, 1);
    },
  });
  // 神秘失蹤：一個玩家選自己的非領袖單位；你可以擊敗它，這麼做的話那個玩家建立野獸代幣
  def('Mysterious Disappearance', 'card', {
    async event(g, p, inst) {
      const q = await pickPlayer(g, p, inst, L('選擇一個玩家（他選自己的一個非領袖單位）', 'choose a player (they choose a non-leader unit they control)'));
      const t = await g.pickUnit(q, `${N(inst)}：${L('選一個你控制的非領袖單位', 'choose a non-leader unit you control')}`, (u) => u.ctrl === q && !g.isLeaderUnit(u), { ctx: { op: q === p ? 'buff' : 'sacrifice' } });
      if (!t || !(await may(g, p, inst, L(`擊敗 ${N(t)}？`, `Defeat ${N(t)}?`)))) return;
      await g.defeat(t);
      g.createToken(q, 'Beast', 1);
    },
  });
  // 神秘修道院：原力與你同在，每場遊戲最多 3 次（不是史詩行動）
  def('Mystic Monastery | Mortis', 'card', {
    actions: [{ text: L('獲得原力（每場 3 次）', 'The Force is with you (3 per game)'), can: (g, B) => (B.mmUses || 0) < 3 && !g.P(ctrlOf(B)).force, run(g, B) { B.mmUses = (B.mmUses || 0) + 1; const P = g.P(ctrlOf(B)); P.force = true; g.log('logForce', P.name); } }],
  });
  // 談判者號：把牌庫頂放進資源，然後可以把一個友方資源收回手牌
  const negotiator = async (g, u) => {
    const p = u.ctrl;
    g.resourceTop(p);
    if (await may(g, p, u, L('把一個友方資源收回手牌？', 'Return a friendly resource to hand?'))) await returnResource(g, p, u);
  };
  def('Negotiator | Prepare the Troops', 'card', { onAttack: negotiator, whenDefeated: negotiator });
  // 別跟我說機率：雙方各磨 3 張，按奇數費用張數對一個單位造成傷害
  def('Never Tell Me the Odds', 'card', {
    async event(g, p, inst) {
      const cs = [...g.mill(1 - p, 3), ...g.mill(p, 3)];
      const n = cs.filter((c) => odd(c.card)).length;
      if (n > 0) await dealTo(g, p, inst, n, null);
    },
  });
  // 新戰術：選一個非領袖單位，擁有者把它放牌庫頂或底
  def('New Tactics', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個非領袖單位', 'choose a non-leader unit'), (u) => !g.isLeaderUnit(u), { ctx: { op: 'bounce' } });
      if (!t) return;
      const i = await g.pickOption(t.owner, `${N(inst)}：${L(`把 ${N(t)} 放到牌庫`, `put ${N(t)} on your deck`)}`, [L('牌庫頂', 'Top'), L('牌庫底', 'Bottom')], { ctx: { aiPick: 0 } });
      toDeck(g, t, i === 0);
    },
  });
  // 無人知曉：每個友方官員單位，橫置一個敵方單位
  def('No One Ever Knew', 'card', {
    async event(g, p, inst) {
      const n = g.P(p).units.filter((u) => g.hasTrait(u, 'OFFICIAL')).length;
      const done = [];
      for (let i = 0; i < n; i++) {
        const t = await pick(g, p, inst, L(`橫置一個敵方單位（${i + 1}/${n}）`, `exhaust an enemy unit (${i + 1}/${n})`), (u) => u.ctrl !== p && !done.includes(u), { ctx: { op: 'exhaust' } });
        if (!t) break;
        done.push(t);
        g.exhaust(t);
      }
    },
  });
  // 無所畏懼：友方單位 +2/+2，然後可以擊敗戰力不高於它的非領袖單位
  def('Nothing Left to Fear', 'card', {
    async event(g, p, inst) {
      const f = await pick(g, p, inst, L('給一個友方單位 +2/+2', 'give a friendly unit +2/+2'), (u) => u.ctrl === p, { ctx: { op: 'buff', p: 2, h: 2 } });
      if (!f) return;
      g.buff(f, 2, 2, 'phase');
      const pw = g.power(f);
      const t = await pick(g, p, inst, L(`可以擊敗一個戰力 ${pw} 以下的非領袖單位`, `you may defeat a non-leader unit with ${pw} or less power`), (u) => !g.isLeaderUnit(u) && g.power(u) <= pw, { optional: true, ctx: { op: 'defeat' } });
      if (t) await g.defeat(t);
    },
  });
  // 紐特干雷（完全合法）：每個友方單位對不同的敵方單位各造成 1 點傷害
  def('Nute Gunray | Perfectly Legal', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const done = [];
      for (const f of g.P(p).units.slice()) {
        if (!g.findUnit(f.uid)) continue;
        const t = await pick(g, p, u, L(`${N(f)} 對一個敵方單位造成 1 點傷害`, `${N(f)} deals 1 damage to an enemy unit`), (x) => x.ctrl !== p && !done.includes(x.uid), { ctx: { op: 'damage', n: 1 } });
        if (!t) break;
        done.push(t.uid);
        await g.damageUnit(t, 1, { p, unit: f });
      }
    },
  });
  // 紐特干雷（領袖）：本階段有 2 個以上友方單位被擊敗 → 建立戰鬥機器人
  def('Nute Gunray | Vindictive Viceroy', 'leader', {
    actions: [{ text: L('2 個友方單位陣亡過：建立戰鬥機器人', 'If 2+ friendly units died: create a Battle Droid'), can: (g, Ld) => !Ld.exhausted && defeatedThisPhase(g, ctrlOf(Ld)).length >= 2, run(g, Ld) { Ld.exhausted = true; g.createToken(ctrlOf(Ld), 'Battle Droid', 1); } }],
  });
  // 歐比王（領袖）：給一個沒有經驗代幣的單位經驗代幣
  const noExp = (u) => !u.upgrades.some((x) => x.card.n === 'Experience');
  def('Obi-Wan Kenobi | Courage Makes Heroes', 'leader', {
    actions: [{ text: L('給沒有經驗的單位經驗代幣', 'Give Experience to a unit without one'), can: (g, Ld) => !Ld.exhausted && !!g.P(ctrlOf(Ld)).force && g.allUnits().some(noExp), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.useForce(p); const t = await pick(g, p, Ld, L('給一個沒有經驗代幣的單位經驗代幣', 'give an Experience token to a unit without one'), noExp, { ctx: { op: 'buff', p: 1, h: 1 } }); if (t) g.giveExp(t, 1); } }],
  });
  // 歐米茄（領袖）：花 1，用英雄單位攻擊，這次攻擊獲得堅毅
  def('Omega | Close Your Eyes and Focus', 'leader', {
    actions: [{ text: L('英雄單位攻擊（獲得堅毅）', 'Attack with a Heroic unit (gains Grit)'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).units.some((u) => (u.card.a || []).includes('Heroism') && g.canAttackWith(u)), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await attackWith(g, p, Ld, (u) => (u.card.a || []).includes('Heroism'), () => ({ kw: { Grit: true } })); } }],
  });
  // 唯一出路：攻擊 +1/+0 獲得壓制；攻擊單位時防守者這次攻擊失去所有能力
  def('One Way Out', 'card', {
    async event(g, p, inst) {
      await attackWith(g, p, inst, () => true, () => ({ power: 1, kw: { Overwhelm: true } }), { onAttack: (atk) => { if (atk.defender && atk.defender.uid) atk.defender.blankAtk = atk.id; } });
    },
  });
  // 壓迫孕育反抗：本階段有友方單位在攻擊時被擊敗 → 抽 3
  def('Oppression Breeds Rebellion', 'card', {
    event(g, p) {
      if (defeatedThisPhase(g, p, (d) => d.attacking).length) g.draw(p, 3);
    },
  });
  // 超載運輸艇：可以擊敗一張貼在太空單位上的升級卡
  const overcharged = async (g, u) => {
    const p = u.ctrl;
    const pool = [];
    for (const h of g.allUnits()) if (h.arena === 'Space') for (const up of h.upgrades) if (!up.leaderPilot) pool.push({ uid: up.uid, card: up.card, host: h, up });
    if (!pool.length) return;
    const pk = await g.pickCards(p, `${N(u)}：${L('可以擊敗一張貼在太空單位上的升級卡', 'you may defeat an upgrade attached to a space unit')}`, pool, 0, 1);
    for (const { host, up } of pk) {
      g.removeUpgrade(host, up);
      g.log('logDefeat', up.card.n);
    }
    if (pk.length) await g.checkState();
  };
  def('Overcharged Transport', 'card', { whenPlayed: overcharged, whenDefeated: overcharged });
  // 學徒星際戰機：控制原力單位或原力升級時 +1/+1
  def('Padawan Starfighter', 'card', {
    static: (g, u) => (g.P(u.ctrl).units.some((x) => g.hasTrait(x, 'FORCE') || x.upgrades.some((up) => hasTr(up.card, 'FORCE'))) ? { p: 1, h: 1 } : null),
  });
  // 薪資搶劫：本階段每個友方單位獲得「攻擊時：建立信用代幣」
  def('Payroll Heist', 'card', {
    event(g, p) {
      (g.G.payroll = g.G.payroll || {})[p] = g.G.phaseId;
    },
  });
  // 彭克雷爾：完成攻擊且存活 → 可以擊敗剩餘血量低於這個單位戰力的單位
  def("Pong Krell | It's Treason, Then", 'card', {
    async onFriendlyAttackEnd(g, u, atk) {
      if (!atk || atk.attacker !== u || !g.findUnit(u.uid)) return;
      const pw = g.power(u);
      const t = await pick(g, u.ctrl, u, L(`可以擊敗一個剩餘血量低於 ${pw} 的單位`, `you may defeat a unit with less than ${pw} remaining HP`), (x) => g.remaining(x) < pw, { optional: true, ctx: { op: 'defeat' } });
      if (t) await g.defeat(t);
    },
  });
  // PreMor 運兵車：每控制一個地面單位給一個經驗
  def('PreMor Personnel Carrier', 'card', {
    whenPlayed(g, u) {
      const n = g.P(u.ctrl).units.filter((x) => x.arena === 'Ground').length;
      if (n) g.giveExp(u, n);
    },
  });
  // 深淵號：選一個玩家棄一張；他手牌比你多的話再棄一張
  const profundity = async (g, u) => {
    const p = u.ctrl;
    const q = await pickPlayer(g, p, u, L('選擇一個玩家棄牌', 'choose a player to discard'));
    await g.discardFromHand(q, 1);
    if (q !== p && g.P(q).hand.length > g.P(p).hand.length) await g.discardFromHand(q, 1);
  };
  def('Profundity | We Fight!', 'card', { whenPlayed: profundity, whenDefeated: profundity });
  // 保護莢艙：友方非載具單位對敵方單位造成等於它剩餘血量的傷害
  def('Protect the Pod', 'card', {
    async event(g, p, inst) {
      const s = await pick(g, p, inst, L('選一個友方非載具單位', 'choose a friendly non-Vehicle unit'), (u) => u.ctrl === p && !g.hasTrait(u, 'VEHICLE'), { ctx: { op: 'buff' } });
      if (!s) return;
      const n = g.remaining(s);
      const t = await pick(g, p, inst, L(`對一個敵方單位造成 ${n} 點傷害`, `deal ${n} damage to an enemy unit`), (u) => u.ctrl !== p, { ctx: { op: 'damage', n } });
      if (t && n > 0) await g.damageUnit(t, n, { p, unit: s });
    },
  });
  // 心靈感應：選棄牌堆另一張卡，搜尋牌庫頂 5 張找有相同特徵的卡加入手牌
  def('Psychometry', 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const ok = P.discard.filter((c) => c.uid !== inst.uid && (c.card.tr || []).length);
      if (!ok.length) return;
      const ch = (await g.pickCards(p, `${N(inst)}：${L('選棄牌堆的一張卡', 'choose a card in your discard pile')}`, ok, 1, 1))[0] || ok[0];
      const tr = ch.card.tr || [];
      const { pick: pk, rest } = await searchTop(g, p, inst, 5, (c) => (c.tr || []).some((t) => tr.includes(t)));
      P.hand.push(...pk);
      bottomRandom(g, p, rest);
    },
  });
  // 追查線索：選一個玩家棄一張；費用 3 以下的話建立間諜代幣
  def('Pursue the Lead', 'card', {
    async event(g, p, inst) {
      const q = await pickPlayer(g, p, inst, L('選擇一個玩家棄牌', 'choose a player to discard'));
      const cs = await g.discardFromHand(q, 1);
      if (cs && cs[0] && (cs[0].card.c || 0) <= 3) g.createToken(p, 'Spy', 1);
    },
  });
  // 組建團隊：搜尋 8 張找警戒、侵略或狡詐單位
  def('Putting a Team Together', 'card', {
    async event(g, p, inst) {
      const { pick: pk, rest } = await searchTop(g, p, inst, 8, (c) => c.t === 'Unit' && (c.a || []).some((a) => ['Vigilance', 'Aggression', 'Cunning'].includes(a)));
      g.P(p).hand.push(...pk);
      bottomRandom(g, p, rest);
    },
  });

  // ===================== 第 4 批：Q～R =====================
  const giveCredit = (g, p, n = 1) => {
    g.P(p).credits = (g.P(p).credits || 0) + n;
    g.log('logToken', g.P(p).name, 'Credit', n);
  };
  const atkDefeat = (g, d) => d && d.uid && g.findUnit(d.uid);
  // 奇米爾：可以磨牌庫頂一張；不是反派的話給一個敵方單位弱點代幣
  def('Qimir | Everyone Has a Weakness', 'card', {
    async whenDefeated(g, u) {
      const p = u.ctrl;
      if (!g.P(p).deck.length || !(await may(g, p, u, L('棄掉牌庫頂一張？', 'Discard the top card of your deck?')))) return;
      const [c] = g.mill(p, 1);
      if (c && !(c.card.a || []).includes('Villainy')) {
        const t = await pick(g, p, u, L('給一個敵方單位弱點代幣', 'give a Weakness token to an enemy unit'), (x) => x.ctrl !== p, { ctx: { op: 'damage', n: 1 } });
        if (t) g.giveToken(t, 'Weakness');
      }
    },
  });
  // 奎岡（影響機運）：看牌庫頂 3 張，可以棄 1 張，其餘依任意順序放回牌庫頂
  const quiGonLook = async (g, u) => {
    const p = u.ctrl;
    const P = g.P(p);
    const top = P.deck.slice(0, 3);
    if (!top.length) return;
    const pk = await g.pickCards(p, `${N(u)}：${L('可以棄掉其中一張（其餘放回牌庫頂）', 'you may discard one (the rest go back on top)')}`, top, 0, 1);
    for (const c of pk) {
      P.deck = P.deck.filter((x) => x !== c);
      P.discard.push(c);
      g.noteDiscarded(c, 'deck');
      g.log('logDiscard', P.name, c.card.n);
    }
  };
  def('Qui-Gon Jinn | Influencing Chance', 'card', { whenPlayed: quiGonLook, onAttack: quiGonLook });
  // 奎岡（談判會很短）：可以選一個非領袖地面單位，擁有者把它放牌庫頂或底
  def('Qui-Gon Jinn | The Negotiations will be Short', 'card', {
    async whenDefeated(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以選一個非領袖地面單位放回牌庫', 'you may choose a non-leader ground unit to put on its deck'), (x) => !g.isLeaderUnit(x) && x.arena === 'Ground', { optional: true, ctx: { op: 'bounce' } });
      if (!t) return;
      const i = await g.pickOption(t.owner, `${N(u)}：${L(`把 ${N(t)} 放到牌庫`, `put ${N(t)} on your deck`)}`, [L('牌庫頂', 'Top'), L('牌庫底', 'Bottom')], { ctx: { aiPick: 0 } });
      toDeck(g, t, i === 0);
    },
  });
  // 昆蘭沃斯（黑暗門徒）：戰力 6 以上才可以對敵方基地造成 2 點
  def('Quinlan Vos | Dark Disciple', 'card', {
    async onAttack(g, u) {
      if (g.power(u) >= 6 && (await may(g, u.ctrl, u, L('對敵方基地造成 2 點傷害？', 'Deal 2 damage to an enemy base?')))) g.damageBase(1 - u.ctrl, 2, { p: u.ctrl });
    },
  });
  // 昆蘭沃斯（領袖）：打出單位時可以橫置領袖，對費用相同的敵方單位 1 點；單位面：費用相同或更低
  def('Quinlan Vos | Sticking the Landing', 'leader', {
    async onFriendlyPlay(g, Ld, u) {
      const p = ctrlOf(Ld), c = u.card.c || 0;
      if (Ld.exhausted || !g.P(1 - p).units.some((x) => (x.card.c || 0) === c)) return;
      if (!(await may(g, p, Ld, L('橫置領袖，對費用相同的敵方單位造成 1 點？', 'Exhaust leader to deal 1 damage to an enemy unit with the same cost?')))) return;
      Ld.exhausted = true;
      await dealTo(g, p, Ld, 1, (x) => x.ctrl !== p && (x.card.c || 0) === c);
    },
  });
  def('Quinlan Vos | Sticking the Landing', 'unit', {
    async onFriendlyPlay(g, self, u) {
      const p = self.ctrl, c = u.card.c || 0;
      if (u === self || !g.P(1 - p).units.some((x) => (x.card.c || 0) <= c)) return;
      await dealTo(g, p, self, 1, (x) => x.ctrl !== p && (x.card.c || 0) <= c, { optional: true });
    },
  });
  // R2-D2（計畫的一部分）：搜尋 5 張找跟友方單位有相同面向的單位
  def('R2-D2 | Part of the Plan', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const as = aspectsAmong(g, p);
      const { pick: pk, rest } = await searchTop(g, p, u, 5, (c) => c.t === 'Unit' && (c.a || []).some((a) => as.has(a)));
      g.P(p).hand.push(...pk);
      bottomRandom(g, p, rest);
    },
  });
  // R5-D4：攻擊時擊敗防守單位身上所有升級
  def('R5-D4 | Built for Adventure', 'card', {
    async onAttack(g, u, atk) {
      const d = atk && atk.defender;
      if (!atkDefeat(g, d)) return;
      for (const up of d.upgrades.slice()) {
        g.removeUpgrade(d, up);
        if (!up.leaderPilot) g.log('logDefeat', up.card.n);
      }
      await g.checkState();
    },
  });
  // 劫掠隊：控制另一個塔斯肯單位或塔圖因基地時，可以橫置一個地面單位
  def('Raiding Party', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const b = g.P(p).base.card;
      if (!(g.P(p).units.some((x) => x !== u && g.hasTrait(x, 'TUSKEN')) || b.s === 'Tatooine' || hasTr(b, 'TATOOINE'))) return;
      const t = await pick(g, p, u, L('可以橫置一個地面單位', 'you may exhaust a ground unit'), (x) => x.arena === 'Ground', { optional: true, ctx: { op: 'exhaust' } });
      if (t) g.exhaust(t);
    },
  });
  // 魯莽行動：攻擊 +1/+0；攻擊結束時有對對手基地造成戰鬥傷害的話，對手棄一張
  def('Rash Action', 'card', {
    async event(g, p, inst) {
      const r = await attackWith(g, p, inst, () => true, () => ({ power: 1 }));
      if (r && r.atk && r.atk.baseDamage > 0 && r.a && g.findUnit(r.a.uid)) await g.discardFromHand(1 - p, 1);
    },
  });
  // 魯莽犧牲：從手牌棄一張單位，對費用更高的單位造成 5 點
  def('Reckless Sacrifice', 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const us = P.hand.filter((c) => c.card.t === 'Unit');
      if (!us.length) return;
      const c = (await g.pickCards(p, `${N(inst)}：${L('從手牌棄一張單位', 'discard a unit from your hand')}`, us, 1, 1))[0] || us[0];
      discardHand(g, p, c);
      await dealTo(g, p, inst, 5, (u) => (u.card.c || 0) > (c.card.c || 0));
    },
  });
  // 改造：非領袖單位 -3/-0，然後取得控制權到重整階段
  def('Rehabilitation', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('選擇一個非領袖單位（-3/-0 並取得控制權）', 'choose a non-leader unit (-3/-0, take control)'), (u) => !g.isLeaderUnit(u), { ctx: { op: 'takeControl' } });
      if (!t) return;
      g.buff(t, -3, 0, 'phase');
      if (t.ctrl === p) return;
      g.P(t.ctrl).units = g.P(t.ctrl).units.filter((u) => u !== t);
      t.ctrl = p;
      g.P(p).units.push(t);
      t.returnCtrl = g.G.round;
      g.log('logTakeControl', g.P(p).name, t.card.n);
    },
  });
  // 更新：可以擊敗一張狀態升級，基地回復 3
  def('Renew', 'card', {
    async event(g, p, inst) {
      const pool = [];
      for (const h of g.allUnits()) for (const up of h.upgrades) if (hasTr(up.card, 'CONDITION')) pool.push({ uid: up.uid, card: up.card, host: h, up });
      if (pool.length) {
        const pk = await g.pickCards(p, `${N(inst)}：${L('可以擊敗一張狀態升級', 'you may defeat a Condition upgrade')}`, pool, 0, 1);
        for (const { host, up } of pk) {
          g.removeUpgrade(host, up);
          g.log('logDefeat', up.card.n);
        }
        if (pk.length) await g.checkState();
      }
      g.healBase(p, 3);
    },
  });
  // 共鳴：友方非領袖單位跟友方領袖有相同特徵 → 回復一個單位或基地 4
  def('Resonate', 'card', {
    async event(g, p, inst) {
      const ld = g.P(p).leader.card;
      if (!g.P(p).units.some((u) => !g.isLeaderUnit(u) && (ld.tr || []).some((t) => g.hasTrait(u, t)))) return;
      const r = await g.pickTarget(p, `${N(inst)}：${L('回復 4 點傷害', 'heal 4 damage')}`, { units: g.allUnits(), bases: [p, 1 - p], ctx: { op: 'heal', n: 4 } });
      if (r && r.unit) g.heal(r.unit, 4);
      else if (r && r.base != null) g.healBase(r.base, 4);
    },
  });
  // 恢復自由：打出一張單位，友方單位每個英雄圖示少 1 費
  def('Restore Freedom', 'card', {
    async event(g, p, inst) {
      const n = g.P(p).units.reduce((s, u) => s + (u.card.a || []).filter((a) => a === 'Heroism').length, 0);
      await playFromHandF(g, p, inst, (c) => c.t === 'Unit', { discount: n });
    },
  });
  // 報復：擊敗一個本階段對基地造成過傷害的單位
  def('Retaliation', 'card', {
    async event(g, p, inst) {
      const hit = new Set((g.G.baseHits || []).filter((h) => h.phaseId === g.G.phaseId && h.by).map((h) => h.by));
      const t = await pick(g, p, inst, L('擊敗一個本階段對基地造成過傷害的單位', 'defeat a unit that dealt damage to a base this phase'), (u) => hit.has(u.uid), { ctx: { op: 'defeat' } });
      if (t) await g.defeat(t);
    },
  });
  // 芮（無名小卒，領袖）：本階段打過非單位的原力卡 → 對一個單位 1 點
  def('Rey | Nobody', 'leader', {
    actions: [{ text: L('打過非單位原力卡：1 點傷害', 'If you played a non-unit Force card: 1 damage'), can: (g, Ld) => !Ld.exhausted && (g.G.playLog || []).some((x) => x.p === ctrlOf(Ld) && x.phaseId === g.G.phaseId && x.card.t !== 'Unit' && hasTr(x.card, 'FORCE')), async run(g, Ld) { Ld.exhausted = true; await dealTo(g, ctrlOf(Ld), Ld, 1, null); } }],
  });
  // 破舊四跳機：可以翻開牌庫頂；不是單位的話給另一個單位經驗代幣
  def('Rickety Quadjumper', 'card', {
    async onAttack(g, u) {
      const P = g.P(u.ctrl);
      if (!P.deck.length || !(await may(g, u.ctrl, u, L('翻開牌庫頂？', 'Reveal the top card of your deck?')))) return;
      g.revealCards && g.revealCards(u.ctrl, [P.deck[0]], 'reveal');
      if (P.deck[0].card.t === 'Unit') return;
      const t = await pick(g, u.ctrl, u, L('給另一個單位經驗代幣', 'give an Experience token to another unit'), (x) => x !== u, { ctx: { op: 'buff', p: 1, h: 1 } });
      if (t) g.giveExp(t, 1);
    },
  });
  // 里奧杜蘭特（貝克特的左右手）：可以讓費用 3 以下的非領袖單位回手；擁有者可以免費打出它，獲得護盾
  def("Rio Durant | Beckett's Right Hands", 'card', {
    async whenPlayed(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以讓一個費用 3 以下的非領袖單位回到手牌', 'you may return a non-leader unit that costs 3 or less to hand'), (x) => !g.isLeaderUnit(x) && (x.card.c || 0) <= 3, { optional: true, ctx: { op: 'bounce' } });
      if (!t) return;
      const q = t.owner, uid = t.uid, tok = isTok(t);
      g.returnToHand(t);
      const c = !tok && g.P(q).hand.find((x) => x.uid === uid);
      if (!c || !(await g.yesno(q, `${N(u)}：${L(`免費打出 ${c.card.n}？`, `Play ${c.card.n} for free?`)}`, { card: c.card.key }))) return;
      await g.playCard(q, uid, 'hand', { free: true });
      const nu = g.findUnit(uid);
      if (nu && !nu.upgrades.some((x) => x.card.n === 'Shield')) g.giveShield(nu);
    },
  });
  // 里許盧：取得一個有弱點代幣的敵方非領袖單位控制權到下次重整
  def('Rish Loo | Traitorous Minister', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const t = await pick(g, p, u, L('取得一個有弱點代幣的敵方非領袖單位', 'take control of an enemy non-leader unit with a Weakness token'), (x) => x.ctrl !== p && !g.isLeaderUnit(x) && x.upgrades.some((up) => up.card.n === 'Weakness'), { ctx: { op: 'takeControl' } });
      if (!t) return;
      g.P(t.ctrl).units = g.P(t.ctrl).units.filter((x) => x !== t);
      t.ctrl = p;
      g.P(p).units.push(t);
      t.returnCtrl = g.G.round;
      g.log('logTakeControl', g.P(p).name, t.card.n);
    },
  });
  // 羅迪亞保釋人：雙方各建立一個信用代幣
  def('Rodian Bondsman', 'card', {
    whenDefeated(g, u) {
      giveCredit(g, u.ctrl);
      giveCredit(g, 1 - u.ctrl);
    },
  });
  // 蘿絲（領袖）：回復一個本階段攻擊過的載具單位 2 點
  def('Rose Tico | Saving What We Love', 'leader', {
    actions: [{ text: L('回復攻擊過的載具 2 點', 'Heal 2 from a Vehicle that attacked'), can: (g, Ld) => !Ld.exhausted && (g.G.attackers || []).some((a) => a.phaseId === g.G.phaseId && g.findUnit(a.uid) && g.hasTrait(a.u, 'VEHICLE')), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; const ids = new Set((g.G.attackers || []).filter((a) => a.phaseId === g.G.phaseId).map((a) => a.uid)); const t = await pick(g, p, Ld, L('回復一個本階段攻擊過的載具單位 2 點', 'heal 2 damage from a Vehicle unit that attacked this phase'), (u) => ids.has(u.uid) && g.hasTrait(u, 'VEHICLE'), { ctx: { op: 'heal', n: 2 } }); if (t) g.heal(t, 2); } }],
  });

  // ===================== 第 4 批：S =====================
  const readyRes = (g, p, n) => {
    const ex = g.P(p).resources.filter((r) => r.exhausted);
    ex.slice(0, n).forEach((r) => (r.exhausted = false));
    return Math.min(n, ex.length);
  };
  {
    // 「下次受到傷害時防止 2 點」（Shien Flurry）
    const G0 = SWU.Game.prototype;
    const du0 = G0.damageUnit;
    G0.damageUnit = function (u, n, src) {
      if (u && n > 0 && u.prevent2Phase != null && u.prevent2Phase === this.G.phaseId) {
        u.prevent2Phase = null;
        n = Math.max(0, n - 2);
        this.log('logNote', SWU.lang === 'en' ? 'Prevented 2 damage' : '防止了 2 點傷害');
        if (!n) return 0;
      }
      return du0.call(this, u, n, src);
    };
  }
  // 薩賓（克朗內斯特的解放者）：從一個牌庫棄 2 張，可以對一個單位造成等於兩張費用差的傷害
  def('Sabine Wren | Liberator of Krownest', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const q = await pickPlayer(g, p, u, L('選擇要棄 2 張的牌庫', 'choose a deck to discard 2 cards from'));
      const cs = g.mill(q, 2);
      if (cs.length < 2) return;
      const n = Math.abs((cs[0].card.c || 0) - (cs[1].card.c || 0));
      if (n > 0) await dealTo(g, p, u, n, null, { optional: true });
    },
  });
  // 薩賓的光劍：裝備者是 Sabine Wren 或原力單位時獲得回復 2
  def("Sabine's Lightsaber | Not Alone", 'card', {
    attachedStatic: (g, up, u) => (u.card.n === 'Sabine Wren' || g.hasTrait(u, 'FORCE') ? { kw: { Restore: 2 } } : null),
  });
  // 索格雷拉（領袖）：攻擊 +2/+0 獲得壓制，完成攻擊後擊敗它
  const sawAttack = async (g, p, src, filter, optional) => {
    const r = await attackWith(g, p, src, filter, () => ({ power: 2, kw: { Overwhelm: true } }), { optional });
    if (r && r.a && g.findUnit(r.a.uid)) await g.defeat(r.a);
  };
  def('Saw Gerrera | Bring Down the Empire', 'leader', {
    actions: [{ text: L('攻擊 +2/+0 壓制，之後擊敗它', 'Attack +2/+0 Overwhelm, then defeat it'), can: (g, Ld) => !Ld.exhausted && g.P(ctrlOf(Ld)).units.some((u) => g.canAttackWith(u)), async run(g, Ld) { Ld.exhausted = true; await sawAttack(g, ctrlOf(Ld), Ld, () => true, false); } }],
  });
  // 索格雷拉（為了大義）：可以讓另一個友方單位本階段戰力加倍
  def('Saw Gerrera | For the Cause', 'card', {
    async onAttack(g, u) {
      const t = await pick(g, u.ctrl, u, L('可以讓另一個友方單位戰力加倍', "you may double another friendly unit's power"), (x) => x.ctrl === u.ctrl && x !== u && g.power(x) > 0, { optional: true, ctx: { op: 'buff', p: 2 } });
      if (t) g.buff(t, g.power(t), 0, 'phase');
    },
  });
  // 緊急起飛：建立 8 個 TIE 戰機並重置，本階段不能攻擊基地
  def('Scramble Fighters', 'card', {
    event(g, p) {
      for (const t of g.createToken(p, 'TIE Fighter', 8)) {
        g.ready(t);
        t.noBasePhase = g.G.phaseId;
      }
    },
  });
  // 二姊：可以磨 2 張，每張原力卡重整一個資源
  def('Second Sister | Seeking the Holocron', 'card', {
    async onAttack(g, u) {
      const p = u.ctrl;
      if (!g.P(p).deck.length || !(await may(g, p, u, L('棄掉牌庫頂 2 張？', 'Discard 2 cards from your deck?')))) return;
      const n = g.mill(p, 2).filter((c) => hasTr(c.card, 'FORCE')).length;
      if (n) readyRes(g, p, n);
    },
  });
  // 假裝的秘密戰鬥：橫置一個友方單位；它每有一個不同面向，橫置同區域一個敵方單位
  def('Secret Battle of Pretend', 'card', {
    async event(g, p, inst) {
      const f = await pick(g, p, inst, L('橫置一個友方單位', 'exhaust a friendly unit'), (u) => u.ctrl === p && !u.exhausted, { ctx: { op: 'exhaust' } });
      if (!f) return;
      g.exhaust(f);
      const n = new Set(f.card.a || []).size;
      const done = [];
      for (let i = 0; i < n; i++) {
        const t = await pick(g, p, inst, L(`橫置同區域一個敵方單位（${i + 1}/${n}）`, `exhaust an enemy unit in the same arena (${i + 1}/${n})`), (u) => u.ctrl !== p && u.arena === f.arena && !done.includes(u), { ctx: { op: 'exhaust' } });
        if (!t) break;
        done.push(t);
        g.exhaust(t);
      }
    },
  });
  // 用原力感知：選一個數字，搜尋 5 張拿一張；費用等於數字的話可以給原力單位 3 個優勢
  def('Sense Through the Force', 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const top5 = P.deck.slice(0, 5);
      const costs = top5.map((c) => c.card.c || 0);
      const best = costs.length ? costs.sort((a, b) => costs.filter((x) => x === b).length - costs.filter((x) => x === a).length)[0] : 0;
      const labels = [...Array(10).keys()].map(String);
      const num = await g.pickOption(p, `${N(inst)}：${L('選擇一個數字', 'choose a number')}`, labels, { ctx: { aiPick: Math.min(9, best) } });
      const { pick: pk, rest } = await searchTop(g, p, inst, 5, () => true);
      P.hand.push(...pk);
      bottomRandom(g, p, rest);
      if (pk[0] && (pk[0].card.c || 0) === num) {
        const t = await pick(g, p, inst, L('可以給一個原力單位 3 個優勢代幣', 'you may give 3 Advantage tokens to a Force unit'), (u) => g.hasTrait(u, 'FORCE'), { optional: true, ctx: { op: 'buff', p: 3 } });
        if (t) for (let i = 0; i < 3; i++) g.giveToken(t, 'Advantage');
      }
    },
  });
  // 分離主義先鋒號：對手選他控制的一個單位或基地，你可以對它造成 2 點
  const harbinger = async (g, u) => {
    const p = u.ctrl, q = 1 - p;
    const r = await g.pickTarget(q, `${N(u)}：${L('選一個你控制的單位或基地（對手可以對它造成 2 點）', 'choose a unit or base you control (opponent may deal 2 damage to it)')}`, { units: g.P(q).units, bases: [q], ctx: { op: 'heal', n: 2 } });
    if (!r || !(await may(g, p, u, L('造成 2 點傷害？', 'Deal 2 damage?')))) return;
    if (r.unit) await g.damageUnit(r.unit, 2, { p, unit: u });
    else g.damageBase(q, 2, { p, unit: u });
  };
  def('Separatist Harbinger', 'card', { whenPlayed: harbinger, onAttack: harbinger });
  // 希恩連擊：打出一張原力單位（付費），本階段獲得伏擊；本階段下次受到傷害時防止 2 點
  def('Shien Flurry', 'card', {
    async event(g, p, inst) {
      const r = await playFromHandF(g, p, inst, (c) => c.t === 'Unit' && hasTr(c, 'FORCE'), { kw: { Ambush: true } });
      if (r && r.uid && g.findUnit(r.uid)) r.prevent2Phase = g.G.phaseId;
    },
  });
  // 欣哈蒂的惡魔戰機：可以給一個單位 2 個優勢；不是被戰鬥傷害擊敗的話改給 3 個
  def("Shin Hati's Fiend Fighter | Compact and Agile", 'card', {
    async whenDefeated(g, u, why) {
      const n = why && why.combat ? 2 : 3;
      const t = await pick(g, u.ctrl, u, L(`可以給一個單位 ${n} 個優勢代幣`, `you may give ${n} Advantage tokens to a unit`), (x) => x.ctrl === u.ctrl, { optional: true, ctx: { op: 'buff', p: n } });
      if (t) for (let i = 0; i < n; i++) g.giveToken(t, 'Advantage');
    },
  });
  // 拆船廠（史詩行動）：磨 3 張，可以把其中一張放回牌庫頂
  def('Shipbreaking Yard | Bracca', 'card', {
    actions: [
      {
        text: L('史詩：磨 3 張，可以放回一張到牌庫頂', 'Epic: discard 3, may return one to top'),
        can: (g, B) => !B.epicUsed && g.P(ctrlOf(B)).deck.length > 0,
        async run(g, B) {
          B.epicUsed = true;
          const p = ctrlOf(B), P = g.P(p);
          const cs = g.mill(p, 3);
          const pk = cs.length ? await g.pickCards(p, `${N(B)}：${L('可以把一張放回牌庫頂', 'you may return one to the top of your deck')}`, cs, 0, 1) : [];
          for (const c of pk) {
            P.discard = P.discard.filter((x) => x !== c);
            P.deck.unshift(c);
          }
        },
      },
    ],
  });
  // 先開槍：攻擊 +1/+0，先造成戰鬥傷害
  def('Shoot First', 'card', {
    async event(g, p, inst) {
      await attackWith(g, p, inst, () => true, () => ({ power: 1, strikeFirst: true }));
    },
  });
  // 泰迪里姆號：磨 1 張；奇數費用的話可以給另一個單位經驗
  def('Shuttle Tydirium | Fly Casual', 'card', {
    async onAttack(g, u) {
      const [c] = g.mill(u.ctrl, 1);
      if (!c || !odd(c.card)) return;
      const t = await pick(g, u.ctrl, u, L('可以給另一個單位經驗代幣', 'you may give an Experience token to another unit'), (x) => x !== u, { optional: true, ctx: { op: 'buff', p: 1, h: 1 } });
      if (t) g.giveExp(t, 1);
    },
  });
  // 斯萊摩爾（領袖）：場上有 4 個以上橫置單位才能建立間諜
  def('Sly Moore | Cipher in the Dark', 'leader', {
    actions: [{ text: L('4 個以上橫置單位：建立間諜', '4+ exhausted units: create a Spy'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.allUnits().filter((u) => u.exhausted).length >= 4, run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); g.createToken(p, 'Spy', 1); } }],
  });
  // 史諾克（黑暗崛起）：對其他每個單位 4 點，每有友方單位因此被擊敗抽一張
  def('Supreme Leader Snoke | Darkness Rising', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const mine = g.P(p).units.filter((x) => x !== u).map((x) => x.uid);
      for (const x of g.allUnits().filter((x) => x !== u)) if (g.findUnit(x.uid)) await g.damageUnit(x, 4, { p, unit: u });
      await g.checkState();
      const n = mine.filter((id) => !g.findUnit(id)).length;
      if (n) g.draw(p, n);
    },
  });
  // 史諾克（權力之座）：給友方反派單位中戰力最高的單位經驗
  const snokeExp = async (g, p, src) => {
    const vs = g.P(p).units.filter((u) => (u.card.a || []).includes('Villainy'));
    if (!vs.length) return;
    const mx = Math.max(...vs.map((u) => g.power(u)));
    const t = await pick(g, p, src, L('給戰力最高的友方反派單位經驗', 'give Experience to your most powerful Villainy unit'), (u) => vs.includes(u) && g.power(u) === mx, { ctx: { op: 'buff', p: 1, h: 1 } });
    if (t) g.giveExp(t, 1);
  };
  def('Supreme Leader Snoke | In the Seat of Power', 'leader', {
    actions: [{ text: L('給最強反派單位經驗', 'Give Experience to the most powerful Villainy unit'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).units.some((u) => (u.card.a || []).includes('Villainy')), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await snokeExp(g, p, Ld); } }],
  });
  def('Supreme Leader Snoke | In the Seat of Power', 'unit', { onAttack: (g, u) => snokeExp(g, u.ctrl, u) });
  // 希娜拉珊：每個友方單位重整一個友方資源
  def('Synara San | Harboring a Secret', 'card', {
    onAttack(g, u) {
      readyRes(g, u.ctrl, g.P(u.ctrl).units.length);
    },
  });
  // 標記器：可以攻擊；賞金獵人 +2/+0
  def('Target Tagger', 'card', {
    async whenPlayed(g, u) {
      await attackWith(g, u.ctrl, u, () => true, (a) => (g.hasTrait(a, 'BOUNTY HUNTER') ? { power: 2 } : {}), { optional: true });
    },
  });
  // 提卡：選一項：給一個單位哨兵，或讓一個單位失去哨兵（本階段）
  def("Teeka | You're in Luck", 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      const enemySent = g.P(1 - p).units.some((x) => g.has(x, 'Sentinel'));
      const i = await g.pickOption(p, `${N(u)}：${L('選擇一項', 'choose one')}`, [L('給一個單位哨兵', 'Give a unit Sentinel'), L('一個單位失去哨兵', 'A unit loses Sentinel')], { ctx: { aiPick: enemySent ? 1 : 0 } });
      if (i === 1) {
        const t = await pick(g, p, u, L('讓一個單位失去哨兵', 'a unit loses Sentinel'), (x) => g.has(x, 'Sentinel'), { ctx: { op: 'debuff' } });
        if (t) t.loseKwPhase = { phaseId: g.G.phaseId, kws: [...((t.loseKwPhase && t.loseKwPhase.phaseId === g.G.phaseId && t.loseKwPhase.kws) || []), 'Sentinel'] };
      } else {
        const t = await pick(g, p, u, L('給一個單位哨兵', 'give a unit Sentinel'), (x) => x.ctrl === p, { ctx: { op: 'buff' } });
        if (t) g.buff(t, 0, 0, 'phase', { Sentinel: true });
      }
    },
  });
  // 暴風突擊：本階段你對敵方基地造成過傷害 → 對每個敵方太空單位 2 點
  def('Tempest Assault', 'card', {
    async event(g, p) {
      if (!(g.G.baseHits || []).some((h) => h.p === 1 - p && h.phaseId === g.G.phaseId)) return;
      for (const u of g.P(1 - p).units.filter((x) => x.arena === 'Space')) if (g.findUnit(u.uid)) await g.damageUnit(u, 2, { p });
    },
  });

  // ===================== 第 4 批：T～Z =====================
  // 議長穿梭機：控制 Chancellor Palpatine（領袖或單位）時，可以給一個單位經驗
  def("The Chancellor's Shuttle | Grim Harbinger", 'card', {
    async whenDefeated(g, u) {
      if (!controlsNamed(g, u.ctrl, 'Chancellor Palpatine')) return;
      const t = await pick(g, u.ctrl, u, L('可以給一個單位經驗代幣', 'you may give an Experience token to a unit'), () => true, { optional: true, ctx: { op: 'buff', p: 1, h: 1 } });
      if (t) g.giveExp(t, 1);
    },
  });
  // 委託人：本階段建立過代幣 → 橫置一個敵方單位
  const clientEx = async (g, p, src) => {
    if (!tokenCreatedThisPhase(g, p)) return;
    const t = await pick(g, p, src, L('橫置一個敵方單位', 'exhaust an enemy unit'), (u) => u.ctrl !== p, { ctx: { op: 'exhaust' } });
    if (t) g.exhaust(t);
  };
  def('The Client | Please Lower Your Blaster', 'leader', {
    actions: [{ text: L('建立過代幣：橫置敵方單位', 'If you created a token: exhaust an enemy unit'), can: (g, Ld) => !Ld.exhausted && tokenCreatedThisPhase(g, ctrlOf(Ld)) && g.P(1 - ctrlOf(Ld)).units.length > 0, async run(g, Ld) { Ld.exhausted = true; await clientEx(g, ctrlOf(Ld), Ld); } }],
  });
  def('The Client | Please Lower Your Blaster', 'unit', { onAttack: (g, u) => clientEx(g, u.ctrl, u) });
  // 精英小隊：打出時／這個單位受到傷害時，可以對另一個獨特單位造成 2 點
  const eliteSquad = async (g, u) => {
    if (!g.findUnit(u.uid)) return;
    await dealTo(g, u.ctrl, u, 2, (x) => x !== u && !!x.card.u, { optional: true });
  };
  def('The Elite Squad | Neutralizing Insurgents', 'card', {
    whenPlayed: eliteSquad,
    async onEvent(g, self, ev) {
      if (ev.type === 'damage' && ev.uid === self.uid && ev.n > 0) await eliteSquad(g, self);
    },
  });
  // 審判官 TIE：手牌 4 張以上的玩家各棄一張
  def("The Inquisitor's TIE | Would Rather Win", 'card', {
    async onAttack(g, u) {
      for (const q of [u.ctrl, 1 - u.ctrl]) if (g.P(q).hand.length >= 4) await g.discardFromHand(q, 1);
    },
  });
  // 卡昆的沙拉克：把棄牌堆一個單位放牌庫底，對敵方地面單位造成等於它戰力的傷害
  def('The Sarlacc of Carkoon | Horror of the Dune Sea', 'card', {
    async onAttack(g, u) {
      const p = u.ctrl, P = g.P(p);
      const us = P.discard.filter((c) => c.card.t === 'Unit');
      if (!us.length) return;
      const c = (await g.pickCards(p, `${N(u)}：${L('把棄牌堆一個單位放到牌庫底', 'put a unit from your discard pile on the bottom of your deck')}`, us, 1, 1))[0] || us[0];
      P.discard = P.discard.filter((x) => x !== c);
      P.deck.push(c);
      const n = c.card.p || 0;
      if (n > 0) await dealTo(g, p, u, n, (x) => x.ctrl !== p && x.arena === 'Ground');
    },
  });
  // 學生指導師父：友方單位本階段 +1/+0，每有一個戰力比它低的其他友方單位
  def('The Student Guides the Master', 'card', {
    async event(g, p, inst) {
      const cnt = (u) => g.P(p).units.filter((x) => x !== u && g.power(x) < g.power(u)).length;
      const t = await pick(g, p, inst, L('選一個友方單位（每個戰力比它低的其他友方單位 +1/+0）', 'choose a friendly unit (+1/+0 per other friendly unit with less power)'), (u) => u.ctrl === p, { ctx: { op: 'buff', p: 2 } });
      if (t) {
        const n = cnt(t);
        if (n) g.buff(t, n, 0, 'phase');
      }
    },
  });
  // 戰士（領袖）：花 1，打出一張戰力 3 以下的手牌單位（付費），本階段獲得伏擊
  def('The Warrior | Deft Duelist', 'leader', {
    actions: [{ text: L('打出戰力 3 以下的單位（獲得伏擊）', 'Play a unit with 3 or less power (gains Ambush)'), can: (g, Ld) => !Ld.exhausted && g.canPay(ctrlOf(Ld), 1) && g.P(ctrlOf(Ld)).hand.some((c) => c.card.t === 'Unit' && (c.card.p || 0) <= 3), async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; g.pay(p, 1); await playFromHandF(g, p, Ld, (c) => c.t === 'Unit' && (c.p || 0) <= 3, { kw: { Ambush: true } }); } }],
  });
  // 納布安全部隊：對手控制升級的話，給一個單位經驗
  def('Theed Security', 'card', {
    async whenPlayed(g, u) {
      if (!g.P(1 - u.ctrl).units.some((x) => x.upgrades.length)) return;
      const t = await pick(g, u.ctrl, u, L('給一個單位經驗代幣', 'give an Experience token to a unit'), () => true, { ctx: { op: 'buff', p: 1, h: 1 } });
      if (t) g.giveExp(t, 1);
    },
  });
  // 熱雷管：裝備者被擊敗時如果是就緒的，對每個敵方地面單位 2 點
  def('Thermal Detonator', 'card', {
    grantFor: () => ({
      async whenDefeated(g, u) {
        if (u.exhausted) return;
        for (const x of g.P(1 - u.ctrl).units.filter((x) => x.arena === 'Ground')) if (g.findUnit(x.uid)) await g.damageUnit(x, 2, { p: u.ctrl });
      },
    }),
  });
  // 他們討厭那艘船：對手建立 2 個 TIE 並重置；然後打出一張載具單位，少 3 費
  def('They Hate That Ship', 'card', {
    async event(g, p, inst) {
      for (const t of g.createToken(1 - p, 'TIE Fighter', 2)) g.ready(t);
      await playFromHandF(g, p, inst, (c) => c.t === 'Unit' && hasTr(c, 'VEHICLE'), { discount: 3 });
    },
  });
  // 三姊（復仇循環）：可以造成 2 點；那個單位的控制者可以造成 3 點；再來的控制者可以造成 4 點
  def('Third Sister | Cycle of Vengeance', 'card', {
    async whenPlayed(g, u) {
      let who = u.ctrl;
      for (const n of [2, 3, 4]) {
        const t = await g.pickUnit(who, `${N(u)}：${L(`可以對一個單位造成 ${n} 點傷害`, `you may deal ${n} damage to a unit`)}`, () => true, { optional: true, ctx: { op: 'damage', n } });
        if (!t) return;
        const c = t.ctrl;
        await g.damageUnit(t, n, { p: who });
        who = c;
      }
    },
  });
  // 及時增援：選一個對手，他每 2 個資源你建立一個 X 翼代幣，本階段獲得哨兵
  def('Timely Reinforcements', 'card', {
    event(g, p) {
      const n = Math.floor(g.P(1 - p).resources.length / 2);
      for (const t of g.createToken(p, 'X-Wing', n)) g.buff(t, 0, 0, 'phase', { Sentinel: true });
    },
  });
  // 相信你的直覺：使用原力；這麼做的話攻擊 +2/+0 先造成傷害
  def('Trust Your Instincts', 'card', {
    async event(g, p, inst) {
      if (!g.P(p).force) return;
      g.useForce(p);
      await attackWith(g, p, inst, () => true, () => ({ power: 2, strikeFirst: true }));
    },
  });
  // 臥底行動：重置一個本階段打出的單位；費用 3 以下的話建立間諜
  def('Undercover Operation', 'card', {
    async event(g, p, inst) {
      const ids = new Set((g.G.playLog || []).filter((x) => x.phaseId === g.G.phaseId).map((x) => x.uid));
      const t = await pick(g, p, inst, L('重置一個本階段打出的單位', 'ready a unit that was played this phase'), (u) => ids.has(u.uid), { ctx: { op: 'ready' } });
      if (!t) return;
      g.ready(t);
      if ((t.card.c || 0) <= 3) g.createToken(p, 'Spy', 1);
    },
  });
  // 無拘野心：裝備者身上每張不叫 Advantage 的升級（包括這張）給一個優勢
  def('Unfettered Ambition', 'card', {
    whenPlayed(g, up, t) {
      if (!t || !g.findUnit(t.uid)) return;
      const n = t.upgrades.filter((x) => x.card.n !== 'Advantage').length;
      for (let i = 0; i < n; i++) g.giveToken(t, 'Advantage');
    },
  });
  // 目標一致：每個名稱不同的友方單位，讓你所有單位 +1/+1
  def('Unity of Purpose', 'card', {
    event(g, p) {
      const n = new Set(g.P(p).units.map((u) => u.card.n)).size;
      if (n) for (const u of g.P(p).units) g.buff(u, n, n, 'phase');
    },
  });
  // 范恩：擊敗一張友方升級 → 2 點傷害
  const friendlyUps = (g, p) => {
    const out = [];
    for (const h of g.allUnits()) for (const up of h.upgrades) if (up.owner === p && !up.leaderPilot) out.push({ uid: up.uid, card: up.card, host: h, up });
    return out;
  };
  const vaneCost = async (g, p, src, optional) => {
    const pool = friendlyUps(g, p);
    if (!pool.length) return false;
    const pk = await g.pickCards(p, `${N(src)}：${L('擊敗一張友方升級', 'defeat a friendly upgrade')}`, pool, optional ? 0 : 1, 1);
    if (!pk.length) return false;
    g.removeUpgrade(pk[0].host, pk[0].up);
    g.log('logDefeat', pk[0].card.n);
    await g.checkState();
    return true;
  };
  def('Vane | Quarrelsome Pirate', 'leader', {
    actions: [{ text: L('擊敗友方升級：對基地 2 點', 'Defeat a friendly upgrade: 2 damage to a base'), can: (g, Ld) => !Ld.exhausted && friendlyUps(g, ctrlOf(Ld)).length > 0, async run(g, Ld) { const p = ctrlOf(Ld); Ld.exhausted = true; if (!(await vaneCost(g, p, Ld, false))) return; const b = await pickBase(g, p, Ld, true); g.damageBase(b, 2, { p }); } }],
  });
  def('Vane | Quarrelsome Pirate', 'unit', {
    async onAttack(g, u, atk) {
      const p = u.ctrl;
      if (!(await vaneCost(g, p, u, true))) return;
      const d = atk && atk.defender && g.findUnit(atk.defender.uid) ? [atk.defender] : [];
      const r = await g.pickTarget(p, `${N(u)}：${L('對防守單位或一個基地造成 2 點', 'deal 2 damage to the defending unit or a base')}`, { units: d, bases: [1 - p, p], ctx: { op: 'damage', n: 2 } });
      if (r && r.unit) await g.damageUnit(r.unit, 2, { p, unit: u });
      else if (r && r.base != null) g.damageBase(r.base, 2, { p, unit: u });
    },
  });
  // 齊射：友方單位對敵方單位造成等於它突襲值的傷害
  def('Volley Fire', 'card', {
    async event(g, p, inst) {
      const raid = (u) => +((g.kw(u) || {}).Raid || 0);
      const s = await pick(g, p, inst, L('選一個有突襲的友方單位', 'choose a friendly unit with Raid'), (u) => u.ctrl === p && raid(u) > 0, { ctx: { op: 'buff' } });
      if (!s) return;
      await dealTo(g, p, inst, raid(s), (u) => u.ctrl !== p);
    },
  });
  // 瓦托：對手選一項：你給友方單位經驗，或你抽一張
  def('Watto', 'card', {
    async onAttack(g, u) {
      const p = u.ctrl;
      const i = await g.pickOption(1 - p, `${N(u)}：${L('替對手選一項', 'choose one for your opponent')}`, [L('對手給一個友方單位經驗', 'They give an Experience token to a friendly unit'), L('對手抽一張', 'They draw a card')], { ctx: { aiPick: 0 } });
      if (i === 1) return g.draw(p, 1);
      const t = await pick(g, p, u, L('給一個友方單位經驗代幣', 'give an Experience token to a friendly unit'), (x) => x.ctrl === p, { ctx: { op: 'buff', p: 1, h: 1 } });
      if (t) g.giveExp(t, 1);
    },
  });
  // 此刻即是時候：從資源打出一張有密謀的卡（付費），然後把牌庫頂放進資源
  def('When Has Become Now', 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const ok = P.resources.filter((r) => (r.card.kw || []).includes('Plot'));
      if (ok.length) {
        const pk = await g.pickCards(p, `${N(inst)}：${L('從資源打出一張有密謀的卡', 'play a card with Plot from your resources')}`, ok, 0, 1);
        if (pk.length && g.canPay(p, g.costOf(p, pk[0].card, { from: 'resource' }))) await g.playCard(p, pk[0].uid, 'resource');
      }
      g.resourceTop(p);
    },
  });
  // 一網打盡：攻擊；這次攻擊的溢出傷害可以造成給同區域另一個單位
  def('Wipe Them Out', 'card', {
    async event(g, p, inst) {
      let pre = null;
      let toUnit = true;
      const r = await attackWith(g, p, inst, () => true, () => ({}), { onAttack: async (atk) => {
        if (!(atk.defender && atk.defender.uid)) return;
        pre = { d: atk.defender, rem: g.remaining(atk.defender), shield: atk.defender.upgrades.some((x) => x.card.n === 'Shield') };
        // 攻擊者有 Overwhelm：溢出傷害二選一（打基地或打同區另一個單位），不會兩邊都打（柏偉 2026-12-04）
        if (g.has(atk.attacker, 'Overwhelm')) {
          const i = await g.pickOption(p, `${N(inst)}：${L('溢出傷害要打哪裡？', 'Where should the excess damage go?')}`, [L('同區另一個單位', 'Another unit in the same arena'), L('對手基地（Overwhelm）', "Opponent's base (Overwhelm)")], { ctx: { aiPick: 0 } });
          toUnit = i !== 1;
          if (toUnit) atk.noOverwhelm = true;
        }
      } });
      if (!toUnit) return;
      if (!r || !r.a || !pre || pre.shield || g.findUnit(pre.d.uid)) return;
      const ex = g.power(r.a) - pre.rem;
      if (ex <= 0) return;
      await dealTo(g, p, inst, ex, (u) => u.arena === pre.d.arena && u !== r.a, { optional: true });
    },
  });
  // 瑞克（摧毀帝國）：每個玩家選自己的一個單位，各受 3 點
  def('Wrecker | Wrecking the Empire', 'card', {
    async whenPlayed(g, u) {
      const ch = [];
      for (const q of [u.ctrl, 1 - u.ctrl]) {
        const t = await g.pickUnit(q, `${N(u)}：${L('選一個你控制的單位（受到 3 點傷害）', 'choose a unit you control (it takes 3 damage)')}`, (x) => x.ctrl === q, { ctx: { op: 'sacrifice' } });
        if (t) ch.push(t);
      }
      for (const t of ch) if (g.findUnit(t.uid)) await g.damageUnit(t, 3, { p: u.ctrl, unit: u });
    },
  });
  // 你已經安全了，孩子：擊敗剩餘血量 3 以下的敵方太空單位；對手沒有太空單位的話可以給經驗
  def("You're All Clear, Kid", 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('擊敗一個剩餘血量 3 以下的敵方太空單位', 'defeat an enemy space unit with 3 or less remaining HP'), (u) => u.ctrl !== p && u.arena === 'Space' && g.remaining(u) <= 3, { ctx: { op: 'defeat' } });
      if (!t) return;
      await g.defeat(t);
      if (g.findUnit(t.uid) || g.P(1 - p).units.some((u) => u.arena === 'Space')) return;
      const x = await pick(g, p, inst, L('可以給一個單位經驗代幣', 'you may give an Experience token to a unit'), () => true, { optional: true, ctx: { op: 'buff', p: 1, h: 1 } });
      if (x) g.giveExp(x, 1);
    },
  });
  // 你是我唯一的希望：看牌庫頂，可以打出它，少 5 費；基地剩 5 血以下的話免費
  def("You're My Only Hope", 'card', {
    async event(g, p, inst) {
      const P = g.P(p);
      const c = P.deck[0];
      if (!c) return;
      await g.showCards(p, [c], `${N(inst)}：${L('牌庫頂', 'top of your deck')}`);
      const free = (P.base.card.h || 0) - (P.base.damage || 0) <= 5;
      if (!free && !g.canPay(p, Math.max(0, g.costOf(p, c.card) - 5))) return;
      if (!(await may(g, p, inst, L(`打出 ${c.card.n}${free ? '（免費）' : '（少 5 費）'}？`, `Play ${c.card.n}${free ? ' for free' : ' for 5 less'}?`)))) return;
      P.deck.shift();
      P.hand.push(c);
      await g.playCard(p, c.uid, 'hand', free ? { free: true } : { discount: 5 });
    },
  });


  // ===================== 2026-12-04 柏偉確認的規則判定 =====================
  // 波加（忠誠的瓦拉克蜥）：打出時／被擊敗時：選棄牌堆一個不叫 Boga 的非載具單位；本階段你可以從棄牌堆打出它，少 1 費（要用自己的行動打）
  {
    const boga = async (g, p, src) => {
      const P = g.P(p);
      const ok = P.discard.filter((c) => c.card.t === 'Unit' && !(c.card.tr || []).includes('VEHICLE') && c.card.n !== 'Boga');
      if (!ok.length) return;
      const pk = await g.pickCards(p, `${N(src)}：${L('選棄牌堆一個非載具單位（本階段可以從棄牌堆打出，少 1 費）', 'Choose a non-Vehicle unit in your discard pile (you may play it from there this phase for 1 less)')}`, ok, 1, 1);
      if (!pk.length) return;
      (P.discardPlays = P.discardPlays || []).push({ uid: pk[0].uid, phaseId: g.G.phaseId, discount: 1 });
      g.log('logNote', `${src.card.n}: ${pk[0].card.n}`);
    };
    def('Boga | Loyal Varactyl', 'card', {
      async whenPlayed(g, u) { await boga(g, u.ctrl, u); },
      async whenDefeated(g, snap) { await boga(g, snap.ctrl, snap); },
    });
  }
  // 辛．德拉利格：打出時可以從手牌免費打一張光劍升級「在這個單位上」；這麼做的話重置他
  def('Cin Drallig | Esteemed Blademaster', 'card', {
    async whenPlayed(g, u) {
      const p = u.ctrl;
      if (!g.findUnit(u.uid)) return;
      const P = g.P(p);
      const ok = P.hand.filter((c) => c.card.t === 'Upgrade' && (c.card.tr || []).includes('LIGHTSABER') && g.upgradeTargets(p, c.card).includes(u));
      if (!ok.length) return;
      const pk = await g.pickCards(p, `${N(u)}：${L('可以免費打一張光劍升級在他身上（之後重置他）', 'You may play a Lightsaber upgrade on him for free (then ready him)')}`, ok, 0, 1);
      if (!pk.length) return;
      await g.playCard(p, pk[0].uid, 'hand', { free: true, target: u });
      if (g.findUnit(u.uid) && u.upgrades.some((x) => x.uid === pk[0].uid)) g.ready(u);
    },
  });
  // 逮捕：你的基地俘虜一個敵方非領袖單位；重整階段開始時它的擁有者救回（橫置回場）
  def('Arrest', 'card', {
    async event(g, p, inst) {
      const t = await pick(g, p, inst, L('你的基地俘虜一個敵方非領袖單位', 'Your base captures an enemy non-leader unit'), (u) => u.ctrl !== p && !g.isLeaderUnit(u), { ctx: { op: 'capture' } });
      if (!t) return;
      const base = g.P(p).base;
      g.capture(base, t);
      if (!(base.captured || []).some((c) => c.uid === t.uid)) return;
      const round = g.G.round;
      (g.G.delayed = g.G.delayed || []).push({ at: 'regroupStart', round, run: (g2) => {
        const B = g2.P(p).base;
        const mine = (B.captured || []).filter((c) => c.uid === t.uid);
        if (!mine.length) return;
        B.captured = (B.captured || []).filter((c) => c.uid !== t.uid);
        const tmp = { captured: mine };
        g2.rescue(tmp);
      } });
    },
  });
  // 坎托諾：附著單位獲得「攻擊結束時：看牌庫頂；費用 2 以下可以免費打出」（攻擊者被打死也照樣觸發；不打就留在牌庫頂）
  def('Camtono', 'card', {
    attachedOnAttack(g, up, a, atk) {
      const p = a.ctrl;
      (atk.endHooks = atk.endHooks || []).push(async () => {
        const P = g.P(p);
        const top = P.deck[0];
        if (!top) return;
        if (g.io[p] && g.io[p].isHuman && g.showCards) await g.showCards(p, [top], L('坎托諾：牌庫頂', 'Camtono: top of your deck'));
        if ((top.card.c || 0) > 2 || !['Unit', 'Event', 'Upgrade'].includes(top.card.t)) return;
        if (top.card.t === 'Upgrade' && !/^Fortify/m.test(top.card.tx || '') && !g.upgradeTargets(p, top.card).length) return;
        if (!(await may(g, p, { card: up.card }, L(`要免費打出 ${N(top)} 嗎？`, `Play ${top.card.n} for free?`)))) return;
        P.deck.shift();
        await g.playCard(p, top.uid, 'deck', { inst: top, free: true });
      });
    },
  });

  // ---------- 套用 ----------
  window.SWU_PROGRAMS = window.SWU_PROGRAMS || {};
  Object.assign(window.SWU_PROGRAMS, FIX_PROG);
  SWU.FX4_FIXED = Object.keys(FIX_PROG);
})();
