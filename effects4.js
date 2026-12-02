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
  const pick = (g, p, card, q, filter, opts = {}) => g.pickUnit(p, `${N(card)}：${q}`, filter, { optional: !!opts.optional, ctx: opts.ctx });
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
    await g.attack(a, { power: b.power || 0, hp: b.hp || 0, kw: b.kw, noBase: opts.noBase, onAttackExtra: (atk) => { atkRef = atk; if (opts.onAttack) return opts.onAttack(atk); } });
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
      if (r > 0) (this.G.baseHits = this.G.baseHits || []).push({ p, phaseId: this.G.phaseId });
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

  // ---------- 套用 ----------
  window.SWU_PROGRAMS = window.SWU_PROGRAMS || {};
  Object.assign(window.SWU_PROGRAMS, FIX_PROG);
  SWU.FX4_FIXED = Object.keys(FIX_PROG);
})();
