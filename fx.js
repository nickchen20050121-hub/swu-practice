/* 外觀切換＋打擊特效（2026-12-30）。只讀遊戲狀態，不改規則；設定存在 SWU.AI.settings.skin。
   特效畫在自己的一層 #fx，不會被牌桌重畫洗掉；「減少動態效果」或關閉動畫時全部不播。 */
(function () {
  const SWU = window.SWU;
  const SKINS = [
    ['classic', '原本的樣子', 'Classic'],
    ['bridge', '太空艦橋', 'Starship bridge'],
    ['table', '高級實體牌桌', 'Tournament table'],
    ['battle', '電影感戰場', 'Battlefield'],
  ];
  const Skin = (SWU.Skin = {
    list: SKINS,
    get() {
      const k = SWU.AI.settings.skin;
      return SKINS.some((x) => x[0] === k) ? k : 'bridge';
    },
    set(k) {
      SWU.AI.settings.skin = k;
      SWU.AI.save();
      Skin.apply();
    },
    apply() {
      const k = Skin.get(), r = document.documentElement;
      if (k === 'classic') delete r.dataset.skin;
      else r.dataset.skin = k;
      const tc = document.querySelector('meta[name="theme-color"]');
      if (tc && k !== 'classic') tc.content = { bridge: '#050914', table: '#141618', battle: '#120d0b' }[k];
      embers(k === 'battle');
    },
  });
  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion:reduce)').matches;
  const on = () => SWU.AI.settings.anim !== false && !reduced() && !document.hidden;
  function layer() {
    let el = document.getElementById('fx');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fx';
      el.setAttribute('aria-hidden', 'true');
      document.body.append(el);
    }
    return el;
  }
  function embers(want) {
    document.querySelectorAll('.fx-ember').forEach((x) => x.remove());
    if (!want || !on()) return;
    const L = layer();
    for (let i = 0; i < 14; i++) {
      const e = document.createElement('i');
      e.className = 'fx-ember';
      e.style.cssText = `left:${(i * 137) % 100}%;animation-delay:-${(i * 1.7) % 9}s;animation-duration:${8 + (i % 5) * 1.4}s`;
      L.append(e);
    }
  }
  function put(cls, x, y, frames, opt, text) {
    const e = document.createElement('div');
    e.className = cls;
    if (x != null) (e.style.left = x + 'px'), (e.style.top = y + 'px');
    if (text != null) e.textContent = text;
    layer().append(e);
    const a = e.animate(frames, { fill: 'both', ...opt });
    a.onfinish = () => e.remove();
    setTimeout(() => e.remove(), (opt.delay || 0) + opt.duration + 400);
    return e;
  }
  const OUT = 'cubic-bezier(.16,1,.3,1)';
  function rectOf(key) {
    const el = document.querySelector(`[data-fx="${key}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, el } : null;
  }
  const FX = (SWU.FX = {
    number(x, y, n, heal, delay = 0) {
      put('fx-num' + (heal ? ' heal' : '') + (n >= 6 && !heal ? ' big' : ''), x, y, [
        { transform: 'translate(-50%,-50%) scale(.4)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(1.25)', opacity: 1, offset: 0.14 },
        { transform: 'translate(-50%,-60%) scale(1)', opacity: 1, offset: 0.24 },
        { transform: 'translate(-50%,-105%) scale(1)', opacity: 1, offset: 0.72 },
        { transform: 'translate(-50%,-130%) scale(.96)', opacity: 0 },
      ], { duration: 950, easing: OUT, delay }, (heal ? '+' : '-') + n);
    },
    burst(x, y, n = 4, delay = 0) {
      const s = 0.55 + Math.min(n, 9) * 0.09;
      put('fx-burst', x, y, [{ transform: 'scale(.2)', opacity: 1 }, { transform: `scale(${s})`, opacity: 0.95, offset: 0.3 }, { transform: `scale(${s * 1.35})`, opacity: 0 }], { duration: 380, easing: 'ease-out', delay });
      const k = innerWidth < 700 ? 6 : 12;
      for (let i = 0; i < k; i++) {
        const a = (i / k) * 6.283 + (i % 3) * 0.3, d = (46 + (i % 4) * 22) * s * 1.4;
        put('fx-spark', x, y, [{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d + 16}px) scale(.3)`, opacity: 0 }], { duration: 420 + (i % 4) * 70, easing: OUT, delay });
      }
    },
    ring(x, y) {
      put('fx-ring', x, y, [{ transform: 'scale(.4)', opacity: 0.95 }, { transform: 'scale(1.7)', opacity: 0 }], { duration: 480, easing: OUT });
    },
    bolt(a, b, mine) {
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
      for (let i = 0; i < 3; i++) {
        const e = put('fx-bolt', a.x, a.y, [{ transform: `rotate(${ang}rad) translateX(0)`, opacity: 1 }, { transform: `rotate(${ang}rad) translateX(${Math.max(0, len - 60)}px)`, opacity: 1 }], { duration: 170, easing: 'ease-in', delay: 90 + i * 70 });
        e.style.setProperty('--c', mine ? '#46b7ff' : '#ff4f3d');
      }
    },
    baseHit(p, n) {
      if (p === 0) put('fx-vig', null, null, [{ opacity: 0 }, { opacity: Math.min(0.75, 0.25 + n * 0.07), offset: 0.2 }, { opacity: 0 }], { duration: 460 });
      const b = document.getElementById('board');
      if (b && n >= 3) {
        const d = Math.min(9, 2 + n);
        b.animate([{ transform: 'none' }, { transform: `translateX(${-d}px)` }, { transform: `translateX(${d}px)` }, { transform: `translateX(${-d * 0.6}px)` }, { transform: `translateX(${d * 0.4}px)` }, { transform: 'none' }], { duration: 300 });
      }
    },
    ghost(html, r) {
      const e = put('fx-ghost', r.x - r.w / 2, r.y - r.h / 2, [
        { transform: 'none', filter: 'none', opacity: 1 },
        { transform: 'scale(1.03)', filter: 'brightness(2.2) saturate(.2)', opacity: 1, offset: 0.2 },
        { transform: 'translateY(16px) rotate(5deg) scale(.88)', filter: 'brightness(.5) saturate(0)', opacity: 0 },
      ], { duration: 460, easing: 'cubic-bezier(.4,0,1,1)' });
      e.style.width = r.w + 'px';
      e.style.setProperty('--cw', r.w + 'px');
      e.append(html);
    },
    turn(text) {
      layer().querySelectorAll('.fx-turn').forEach((x) => x.remove());
      put('fx-turn', null, null, [
        { transform: 'translate(-58%,-50%)', opacity: 0 },
        { transform: 'translate(-50%,-50%)', opacity: 1, offset: 0.22 },
        { transform: 'translate(-50%,-50%)', opacity: 1, offset: 0.74 },
        { transform: 'translate(-44%,-50%)', opacity: 0 },
      ], { duration: 1150, easing: 'ease-out' }, text);
    },
  });

  /* 每次牌桌重畫前後各拍一張「快照」，比出誰受傷、誰倒下、誰進場 */
  let prev = null, boltAt = 0;
  function state(g) {
    const m = new Map();
    for (const p of [0, 1]) {
      const P = g.P(p);
      m.set('b' + p, { d: P.base.damage, base: p });
      for (const u of P.units) m.set('u' + u.uid, { d: u.damage, unit: 1 });
    }
    return m;
  }
  Skin.before = function (g) {
    // 重畫前記下每張牌的位置和樣子（倒下的牌要用）
    if (!g || !prev || prev.g !== g || !on()) return;
    for (const [k, v] of prev.m) {
      if (!v.unit) continue;
      const r = rectOf(k);
      if (r) (v.r = r), (v.el = r.el.querySelector('.face'));
    }
  };
  Skin.after = function (g) {
    if (!g) return void (prev = null);
    const m = state(g), old = prev && prev.g === g ? prev : null;
    prev = { g, m, round: g.G.round };
    if (!old || !on() || g.replaying) return;
    const wait = Math.max(0, boltAt - Date.now());
    for (const [k, v] of m) {
      const o = old.m.get(k);
      if (!o) {
        const r = rectOf(k);
        if (r) FX.ring(r.x, r.y);
        continue;
      }
      const n = v.d - o.d;
      if (!n) continue;
      const r = rectOf(k);
      if (!r) continue;
      FX.number(r.x, r.y, Math.abs(n), n < 0, wait);
      if (n > 0) {
        FX.burst(r.x, r.y, n, wait);
        if (v.base != null) FX.baseHit(v.base, n);
      }
    }
    for (const [k, o] of old.m)
      if (o.unit && !m.has(k) && o.r) {
        if (o.el) FX.ghost(o.el, o.r);
        FX.burst(o.r.x, o.r.y, 5);
      }
    if (g.G.round !== old.round && g.G.winner == null) FX.turn(SWU.lang === 'en' ? 'ROUND ' + g.G.round : '第 ' + g.G.round + ' 回合');
  };
  Skin.attack = function (atk) {
    if (!on()) return;
    const a = rectOf('u' + atk.attacker.uid), b = atk.defender ? rectOf('u' + atk.defender.uid) : rectOf('b' + (1 - atk.p));
    if (!a || !b) return;
    FX.bolt(a, b, atk.p === 0);
    boltAt = Date.now() + 260;
    // 攻擊的牌先往後蓄力，再衝向目標。畫在特效層，不影響牌桌
    const face = a.el.querySelector('.face');
    if (!face) return;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, go = Math.min(0.62, 260 / len), tilt = Math.max(-8, Math.min(8, dx / 40));
    const e = put('fx-lunge', a.x - a.w / 2, a.y - a.h / 2, [
      { transform: 'none', opacity: 1 },
      { transform: `translate(${(-dx / len) * 14}px,${(-dy / len) * 14}px) scale(1.06)`, opacity: 1, offset: 0.24, easing: 'cubic-bezier(.6,0,1,.6)' },
      { transform: `translate(${dx * go}px,${dy * go}px) rotate(${tilt}deg) scale(1.12)`, opacity: 1, offset: 0.52, easing: OUT },
      { transform: 'none', opacity: 1, offset: 0.94 },
      { transform: 'none', opacity: 0 },
    ], { duration: 560 });
    e.style.width = a.w + 'px';
    e.style.setProperty('--cw', a.w + 'px');
    e.append(face.cloneNode(true));
  };
  // 分出勝負：大字＋雙方基地剩餘血量。不擋滑鼠，2.6 秒後自己消失
  Skin.finale = function (g, win) {
    if (!on() || Skin.get() === 'classic' || g.replaying) return;
    const en = SWU.lang === 'en', hp = (p) => Math.max(0, (g.P(p).base.card.h || 30) - g.P(p).base.damage);
    const e = put('fx-end ' + (win ? 'win' : 'lose'), null, null, [{ opacity: 0 }, { opacity: 1, offset: 0.09 }, { opacity: 1, offset: 0.82 }, { opacity: 0 }], { duration: 2600, delay: 420, easing: 'linear' });
    const T = (tag, cls, tx) => { const x = document.createElement(tag); x.className = cls; if (tx) x.textContent = tx; return x; };
    const box = T('div', 'fx-end-box'), line = T('div', 'fx-end-s');
    line.append(T('span', 'me', (en ? 'You ' : '你 ') + hp(0)), T('i', ''), T('span', 'them', 'AI ' + hp(1)));
    box.append(T('b', 'fx-end-t', win ? (en ? 'VICTORY' : '勝利') : en ? 'DEFEAT' : '落敗'), line);
    e.append(T('i', 'fx-end-ray'), box);
    box.firstChild.animate([{ transform: 'scale(1.7)', letterSpacing: '.7em', opacity: 0 }, { transform: 'none', letterSpacing: '.3em', opacity: 1 }], { duration: 620, delay: 420, easing: OUT, fill: 'both' });
    line.animate([{ transform: 'translateY(14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: 860, easing: OUT, fill: 'both' });
  };
})();
