/* "Curious?" demo on the Evans card: a double pendulum on a cart, live.
   Two modes. Free: the motor is off. Controlled: a small neural network swings
   the pendulum up, and the LQR takes over near upright. Loaded by main.js on the
   first click. The physics, step and limits match scripts/pendulum/model.py;
   the network and LQR gain come from /assets/pendulum-policy.json, written by
   scripts/pendulum/train.py. */
(function () {
  'use strict';
  if (window.PendulumDemo) return;

  // ── model (keep in step with scripts/pendulum/model.py) ──
  var M = 1.0, M1 = 0.4, M2 = 0.4, L1 = 0.5, L2 = 0.5, G = 9.81;
  var B_CART = 0.5, B_JOINT = 0.002, F_MAX = 40, RAIL = 1.6;
  var K_WALL = 4000, C_WALL = 60, DT = 1 / 240;
  var CART_W = 0.3, CART_H = 0.12, BOB_R = 0.06;

  var fr = /^fr/i.test(document.documentElement.lang);
  var TX = fr ? {
    title: 'Double pendule sur chariot', free: 'Libre', ctrl: 'Régulé : LQR + RN',
    reset: 'Réinitialiser', close: 'Fermer',
    hint: 'Faites glisser le chariot ou une masse.', keys: ' Flèches : une poussée.',
    canvas: 'Simulation d’un double pendule sur un chariot. Faites glisser le chariot ou les masses.',
    sensors: 'Capteurs', ctrlBox: 'Régulateur', net: 'Réseau', netSub: 'redressement', lqrSub: 'équilibre',
    limit: 'Limite', motor: 'Moteur du chariot', plant: 'Pendule sur chariot',
    off: 'Moteur coupé', byLqr: 'Aux commandes : LQR', byNn: 'Aux commandes : réseau', force: 'force',
    loading: 'Chargement…', brand: 'Evans : le site',
    ctaTitle: 'Concevez ce type de régulateur dans Evans',
    ctaBody: 'LQR, lieu des racines, Bode et un simulateur de schémas-blocs, dans une application de bureau gratuite.',
    ctaGo: 'Voir Evans', ctaLater: 'Continuer'
  } : {
    title: 'Double pendulum on a cart', free: 'Free', ctrl: 'Controlled: LQR + NN',
    reset: 'Reset', close: 'Close',
    hint: 'Drag the cart or a bob.', keys: ' Arrow keys give it a push.',
    canvas: 'Simulation of a double pendulum on a cart. Drag the cart or the bobs.',
    sensors: 'Sensors', ctrlBox: 'Controller', net: 'Network', netSub: 'swing-up', lqrSub: 'balance',
    limit: 'Limit', motor: 'Cart motor', plant: 'Pendulum on cart',
    off: 'Motor off', byLqr: 'In control: LQR', byNn: 'In control: network', force: 'force',
    loading: 'Loading…', brand: 'Evans website',
    ctaTitle: 'Design controllers like this in Evans',
    ctaBody: 'LQR, root locus, Bode and a block-diagram simulator, in a free desktop app.',
    ctaGo: 'See Evans', ctaLater: 'Keep playing'
  };
  // Evans app icon (src/evans/ui/icons/app.svg in the evans repo)
  var EVANS_ICON = '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><rect width="64" height="64" rx="2" fill="#121314"/><rect x="4" y="4" width="56" height="56" fill="none" stroke="#f5c518" stroke-width="3"/><path d="M13 49H51" fill="none" stroke="#f5c518" stroke-width="3" stroke-linecap="square"/><path d="M13 43H17C24 43 23 15 31 15S35 29 40 27.5 46 26 51 26" fill="none" stroke="#f5c518" stroke-width="5" stroke-linecap="square" stroke-linejoin="miter"/></svg>';
  var ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="square" stroke-linejoin="miter"><path d="M3.5 12H18.5"></path><path d="M12 5.2L18.8 12L12 18.8"></path></g></svg>';
  // the call to action shows once per visit, after this much time with the demo open
  var CTA_AFTER = 25, played = 0, cta = null;
  function ctaSeen() { try { return sessionStorage.getItem('pendCta') === '1'; } catch (e) { return false; } }
  function showCta() {
    try { sessionStorage.setItem('pendCta', '1'); } catch (e) {}
    cta.hidden = false; requestAnimationFrame(function () { cta.classList.add('is-in'); });
  }
  function hideCta() { cta.classList.remove('is-in'); cta.hidden = true; }

  var policy = null, K = null, PV = null, SUB = 4, V_SETTLE = 0, V_GATE = 0, CHECK_S = 2, CHECK_EVERY = 4;

  function wrap(a) { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; }

  // drag: {kind 0 cart / 1 bob 1 / 2 bob 2, tx, ty} in world metres. The pull is
  // capped well below the motor's force: a hand nudges, it does not overpower.
  var drag = null;

  function deriv(s, u, out) {
    var x = s[0], t1 = s[1], t2 = s[2], xd = s[3], w1 = s[4], w2 = s[5];
    var c1 = Math.cos(t1), s1 = Math.sin(t1), c2 = Math.cos(t2), s2 = Math.sin(t2);
    var c12 = Math.cos(t1 - t2), s12 = Math.sin(t1 - t2), a = M1 + M2;
    var wall = 0;
    if (x > RAIL) wall = -K_WALL * (x - RAIL) - C_WALL * Math.max(xd, 0);
    else if (x < -RAIL) wall = -K_WALL * (x + RAIL) - C_WALL * Math.min(xd, 0);
    var f1 = u + wall - B_CART * xd + a * L1 * s1 * w1 * w1 + M2 * L2 * s2 * w2 * w2;
    var f2 = -M2 * L1 * L2 * s12 * w2 * w2 + a * G * L1 * s1 - B_JOINT * w1 - B_JOINT * (w1 - w2);
    var f3 = M2 * L1 * L2 * s12 * w1 * w1 + M2 * G * L2 * s2 - B_JOINT * (w2 - w1);
    if (drag) { // a spring from the pointer to the grabbed part, as generalised forces
      var px, py, vx, vy, k, c;
      if (drag.kind === 0) { px = x; py = 0; vx = xd; vy = 0; k = 300; c = 40; }
      else {
        px = x + L1 * s1; py = L1 * c1; vx = xd + L1 * c1 * w1; vy = -L1 * s1 * w1;
        if (drag.kind === 2) { px += L2 * s2; py += L2 * c2; vx += L2 * c2 * w2; vy -= L2 * s2 * w2; }
        k = 40; c = 4;
      }
      var Fx = k * (drag.tx - px) - c * vx, Fy = drag.kind === 0 ? 0 : k * (drag.ty - py) - c * vy;
      var mag = Math.hypot(Fx, Fy), cap = drag.kind === 0 ? 30 : 10;
      if (mag > cap) { Fx *= cap / mag; Fy *= cap / mag; }
      f1 += Fx;
      if (drag.kind > 0) f2 += Fx * L1 * c1 - Fy * L1 * s1;
      if (drag.kind === 2) f3 += Fx * L2 * c2 - Fy * L2 * s2;
    }
    var a11 = M + a, a12 = a * L1 * c1, a13 = M2 * L2 * c2;
    var a22 = a * L1 * L1, a23 = M2 * L1 * L2 * c12, a33 = M2 * L2 * L2;
    var k11 = a22 * a33 - a23 * a23, k12 = a13 * a23 - a12 * a33, k13 = a12 * a23 - a13 * a22;
    var k22 = a11 * a33 - a13 * a13, k23 = a12 * a13 - a11 * a23, k33 = a11 * a22 - a12 * a12;
    var det = a11 * k11 + a12 * k12 + a13 * k13;
    out[0] = xd; out[1] = w1; out[2] = w2;
    out[3] = (k11 * f1 + k12 * f2 + k13 * f3) / det;
    out[4] = (k12 * f1 + k22 * f2 + k23 * f3) / det;
    out[5] = (k13 * f1 + k23 * f2 + k33 * f3) / det;
  }

  var r1 = new Float64Array(6), r2 = new Float64Array(6), r3 = new Float64Array(6), r4 = new Float64Array(6), tmp = new Float64Array(6);
  function rk4(s, u, dt) {
    var i, h = dt || DT;
    deriv(s, u, r1);
    for (i = 0; i < 6; i++) tmp[i] = s[i] + 0.5 * h * r1[i];
    deriv(tmp, u, r2);
    for (i = 0; i < 6; i++) tmp[i] = s[i] + 0.5 * h * r2[i];
    deriv(tmp, u, r3);
    for (i = 0; i < 6; i++) tmp[i] = s[i] + h * r3[i];
    deriv(tmp, u, r4);
    for (i = 0; i < 6; i++) s[i] += h / 6 * (r1[i] + 2 * r2[i] + 2 * r3[i] + r4[i]);
  }

  function lqrU(s) {
    var e = [s[0], wrap(s[1]), wrap(s[2]), s[3], s[4], s[5]], u = 0;
    for (var i = 0; i < 6; i++) u -= K[i] * e[i];
    return u;
  }
  // cost-to-go V = e'Pe of the LQR (same P as the gain)
  function lqrV(s) {
    var e = [s[0], wrap(s[1]), wrap(s[2]), s[3], s[4], s[5]], v = 0;
    for (var i = 0; i < 6; i++) for (var j = 0; j < 6; j++) v += e[i] * PV[i][j] * e[j];
    return v;
  }

  // hand-off by prediction, as in training: near the top, run the saturated LQR
  // CHECK_S seconds ahead without the user's hand, at the simulation's own step. It takes over only if that run
  // settles with the cart clear of the stops, and lets go when the check fails.
  var probe = new Float64Array(6);
  function lqrCanCatch(s) {
    if (lqrV(s) > V_GATE) return false;
    var held = drag, ok = true; drag = null;
    probe.set(s);
    for (var n = Math.round(CHECK_S / DT); n > 0; n--) {
      rk4(probe, Math.max(-F_MAX, Math.min(F_MAX, lqrU(probe))));
      if (Math.abs(probe[0]) > RAIL - 0.05) { ok = false; break; }
    }
    drag = held;
    return ok && lqrV(probe) < V_SETTLE;
  }

  // network: tanh hidden layers, tanh on the output (as trained); keeps activations for drawing
  var acts = null;
  function netU(s) {
    var o = policy.obs_scale;
    var a0 = [s[0] / o.x, s[3] / o.xd, Math.sin(s[1]), Math.cos(s[1]), Math.sin(s[2]), Math.cos(s[2]), s[4] / o.w, s[5] / o.w];
    var layers = policy.layers, cur = a0, all = [a0];
    for (var l = 0; l < layers.length; l++) {
      var W = layers[l].W, b = layers[l].b, nx = new Array(W.length);
      for (var j = 0; j < W.length; j++) {
        var z = b[j], row = W[j];
        for (var i = 0; i < row.length; i++) z += row[i] * cur[i];
        nx[j] = Math.tanh(z);
      }
      all.push(nx); cur = nx;
    }
    acts = all;
    return cur[0] * F_MAX;
  }

  // ── state ──
  var S = new Float64Array(6), mode = 'free', caught = false, uNow = 0, uNn = 0, k = 0, inCtrl = 'off';
  var trail = [], acc = 0, last = 0, raf = 0;

  function resetFor(m) {
    S.fill(0); caught = false; k = 0; trail = []; acts = null;
    if (m === 'free') { S[1] = 2.2; S[2] = 2.9; }
    else { S[1] = Math.PI; S[2] = Math.PI; } // controlled: hanging, so the swing-up shows
  }

  function physicsStep() {
    var u = 0;
    if (mode === 'free') { caught = false; inCtrl = 'off'; }
    else {
      // the network runs all the time (it is drawn), but only drives the cart until the LQR can catch
      if (k % (SUB * CHECK_EVERY) === 0) caught = lqrCanCatch(S);
      if (k % SUB === 0) uNn = netU(S);
      u = caught ? lqrU(S) : uNn;
      inCtrl = caught ? 'lqr' : 'nn';
    }
    u = Math.max(-F_MAX, Math.min(F_MAX, u));
    uNow = u;
    rk4(S, u);
    k++;
  }

  // ── DOM ──
  var dlg, cv, ctx, arch, flow, nnWrap, nnCv, nnCtx, status, fv = {}, btns = {}, prevOverflow = '';

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  function build() {
    dlg = el('dialog', 'pend');
    dlg.setAttribute('aria-labelledby', 'pendTitle');
    var head = el('div', 'pend__head');
    var brand = el('a', 'pend__brand', EVANS_ICON + '<span>Evans</span>');
    brand.href = 'https://evans.leongorecki.eu/'; brand.setAttribute('aria-label', TX.brand);
    head.appendChild(brand);
    head.appendChild(el('h2', 'pend__title', TX.title)).id = 'pendTitle';
    var modes = el('div', 'pend__modes'); modes.setAttribute('role', 'group');
    [['free', TX.free], ['ctrl', TX.ctrl]].forEach(function (m) {
      var b = el('button', 'pend__mode', m[1]); b.type = 'button'; b.dataset.mode = m[0];
      b.addEventListener('click', function () { setMode(m[0]); });
      btns[m[0]] = b; modes.appendChild(b);
    });
    head.appendChild(modes);
    var tools = el('div', 'pend__tools');
    var rb = el('button', 'pend__btn', TX.reset); rb.type = 'button';
    rb.addEventListener('click', function () { resetFor(mode); });
    var cb = el('button', 'pend__btn pend__close', '<span aria-hidden="true">×</span>'); cb.type = 'button';
    cb.setAttribute('aria-label', TX.close);
    cb.addEventListener('click', close);
    tools.appendChild(rb); tools.appendChild(cb); head.appendChild(tools);
    dlg.appendChild(head);

    var stage = el('div', 'pend__stage');
    cv = el('canvas'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', TX.canvas);
    stage.appendChild(cv);
    cta = el('aside', 'pend__cta',
      '<div class="pend__cta-mark">' + EVANS_ICON + '</div>' +
      '<div class="pend__cta-text"><p class="pend__cta-title">' + TX.ctaTitle + '</p><p class="pend__cta-body">' + TX.ctaBody + '</p>' +
      '<div class="pend__cta-actions"><a class="hp-btn hp-btn--primary hp-btn--sm" href="https://evans.leongorecki.eu/"><span>' + TX.ctaGo + '</span>' + ARROW + '</a>' +
      '<button type="button" class="pend__btn pend__cta-later">' + TX.ctaLater + '</button></div></div>');
    cta.hidden = true;
    cta.querySelector('.pend__cta-later').addEventListener('click', hideCta);
    stage.appendChild(cta);
    dlg.appendChild(stage);
    var bar = el('div', 'pend__bar');
    bar.appendChild(el('p', 'pend__hint', TX.hint + '<span class="pend__keys">' + TX.keys + '</span>'));
    status = el('p', 'pend__status'); bar.appendChild(status);

    // architecture (desktop only): the loop as a flow chart, then the network itself
    arch = el('div', 'pend__arch');
    flow = el('div', 'pend-flow');
    flow.innerHTML =
      '<div class="pend-flow__box"><b>' + TX.sensors + '</b><span>x, θ₁, θ₂, ẋ, ω₁, ω₂</span></div>' +
      '<div class="pend-flow__arrow"><span data-f="state"></span></div>' +
      '<div class="pend-flow__box pend-flow__ctrl"><b>' + TX.ctrlBox + '</b>' +
        '<i data-f="net">' + TX.net + ' <small>' + TX.netSub + '</small></i>' +
        '<i data-f="lqr">LQR <small>' + TX.lqrSub + '</small></i></div>' +
      '<div class="pend-flow__arrow"><span data-f="u"></span></div>' +
      '<div class="pend-flow__box"><b>' + TX.limit + '</b><span>±' + F_MAX + ' N</span></div>' +
      '<div class="pend-flow__arrow"><span data-f="ul"></span></div>' +
      '<div class="pend-flow__box"><b>' + TX.motor + '</b><span data-f="motor"></span></div>' +
      '<div class="pend-flow__arrow"><span></span></div>' +
      '<div class="pend-flow__box"><b>' + TX.plant + '</b><span data-f="plant"></span></div>' +
      '<div class="pend-flow__loop" aria-hidden="true"></div>';
    Array.prototype.forEach.call(flow.querySelectorAll('[data-f]'), function (n) { fv[n.getAttribute('data-f')] = n; });
    arch.appendChild(flow);
    nnWrap = el('div', 'pend-nn');
    nnCv = el('canvas'); nnCv.setAttribute('aria-hidden', 'true');
    nnWrap.appendChild(nnCv);
    arch.appendChild(nnWrap);
    dlg.appendChild(arch);
    dlg.appendChild(bar);

    document.body.appendChild(dlg);
    ctx = cv.getContext('2d'); nnCtx = nnCv.getContext('2d');

    dlg.addEventListener('close', onClosed);
    dlg.addEventListener('click', function (e) { if (e.target === dlg) close(); }); // backdrop
    // keep page handlers (corridor wheel and keys) out while the demo is open
    dlg.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    dlg.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        var d = e.key === 'ArrowLeft' ? -1 : 1;
        S[4] += d * 0.5; S[5] += d * 0.8; e.preventDefault();
      }
      if (e.key !== 'Escape') e.stopPropagation();
    });

    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
  }

  function setMode(m) {
    mode = m; k = 0; caught = false;
    for (var key in btns) btns[key].setAttribute('aria-pressed', key === m ? 'true' : 'false');
    arch.hidden = m === 'free';
    sizeAll();
  }

  // ── view ──
  var view = { s: 100, cx: 0, cy: 0 }, colors = {};
  function readColors() {
    var cs = getComputedStyle(dlg);
    ['--ink', '--ink-muted', '--surface', '--rule', '--signal', '--hold', '--edge', '--plate', '--on-plate', '--font-mono'].forEach(function (n) {
      colors[n] = cs.getPropertyValue(n).trim();
    });
  }
  function fit(c) {
    var r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    var w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return { w: r.width, h: r.height, d: d };
  }
  function sizeAll() {
    if (!dlg || !dlg.open) return;
    var f = fit(cv);
    // room for the pendulum past the end stops
    var span = 2 * (RAIL + 0.55), tall = 2 * (L1 + L2) + 0.35;
    view.s = Math.min(f.w / span, f.h / tall);
    view.cx = f.w / 2; view.cy = f.h / 2;
    if (!arch.hidden) fit(nnCv);
    readColors();
  }
  function toPx(x, y) { return [view.cx + x * view.s, view.cy - y * view.s]; }
  function toWorld(px, py) { return [(px - view.cx) / view.s, (view.cy - py) / view.s]; }

  function parts() {
    var x = S[0], p1x = x + L1 * Math.sin(S[1]), p1y = L1 * Math.cos(S[1]);
    return { x: x, p1x: p1x, p1y: p1y, p2x: p1x + L2 * Math.sin(S[2]), p2y: p1y + L2 * Math.cos(S[2]) };
  }

  function draw() {
    var f = fit(cv), c = ctx, s = view.s;
    c.setTransform(f.d, 0, 0, f.d, 0, 0);
    c.clearRect(0, 0, f.w, f.h);
    var P = parts();

    // rail, ticks, end stops
    var a = toPx(-RAIL - CART_W / 2, 0), b = toPx(RAIL + CART_W / 2, 0);
    c.strokeStyle = colors['--ink']; c.lineWidth = 2; c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
    c.strokeStyle = colors['--rule']; c.lineWidth = 1;
    for (var t = -RAIL; t <= RAIL + 1e-4; t += 0.2) { var q = toPx(t, 0); c.beginPath(); c.moveTo(q[0], q[1] + 4); c.lineTo(q[0], q[1] + (Math.abs(t) < 1e-6 ? 14 : 9)); c.stroke(); }
    c.fillStyle = colors['--hold'];
    c.fillRect(a[0] - 0.05 * s, a[1] - 0.09 * s, 0.05 * s, 0.18 * s);
    c.fillRect(b[0], b[1] - 0.09 * s, 0.05 * s, 0.18 * s);

    // tip trail
    trail.push([P.p2x, P.p2y]); if (trail.length > 120) trail.shift();
    c.strokeStyle = colors['--edge']; c.lineWidth = 1.5;
    for (var i = 1; i < trail.length; i++) {
      var u0 = toPx(trail[i - 1][0], trail[i - 1][1]), u1 = toPx(trail[i][0], trail[i][1]);
      c.globalAlpha = 0.5 * i / trail.length; c.beginPath(); c.moveTo(u0[0], u0[1]); c.lineTo(u1[0], u1[1]); c.stroke();
    }
    c.globalAlpha = 1;

    // force arrow on the cart
    if (Math.abs(uNow) > 0.5) {
      var dir = uNow > 0 ? 1 : -1, len = Math.abs(uNow) / F_MAX * 0.45 * s;
      var st = toPx(P.x + dir * CART_W / 2, 0), y0 = st[1];
      c.strokeStyle = colors['--ink']; c.fillStyle = colors['--signal']; c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(st[0] + dir * 4, y0 - 5); c.lineTo(st[0] + dir * (4 + len), y0 - 5);
      c.lineTo(st[0] + dir * (4 + len), y0 - 10); c.lineTo(st[0] + dir * (16 + len), y0);
      c.lineTo(st[0] + dir * (4 + len), y0 + 10); c.lineTo(st[0] + dir * (4 + len), y0 + 5);
      c.lineTo(st[0] + dir * 4, y0 + 5); c.closePath(); c.fill(); c.stroke();
    }

    // cart
    var cc = toPx(P.x, 0);
    c.fillStyle = colors['--plate'];
    c.fillRect(cc[0] - CART_W / 2 * s, cc[1] - CART_H / 2 * s, CART_W * s, CART_H * s);
    c.strokeStyle = colors['--ink']; c.lineWidth = 2; // the plate is near the surface colour by night
    c.strokeRect(cc[0] - CART_W / 2 * s, cc[1] - CART_H / 2 * s, CART_W * s, CART_H * s);
    c.fillStyle = colors['--on-plate'];
    c.fillRect(cc[0] - CART_W / 2 * s, cc[1] - 0.012 * s, CART_W * s, 0.024 * s);

    // links and bobs
    var p1 = toPx(P.p1x, P.p1y), p2 = toPx(P.p2x, P.p2y);
    c.strokeStyle = colors['--ink']; c.lineWidth = Math.max(3, 0.022 * s); c.lineCap = 'round';
    c.beginPath(); c.moveTo(cc[0], cc[1]); c.lineTo(p1[0], p1[1]); c.lineTo(p2[0], p2[1]); c.stroke();
    [p1, p2].forEach(function (p) {
      c.beginPath(); c.arc(p[0], p[1], BOB_R * s, 0, 2 * Math.PI);
      c.fillStyle = colors['--signal']; c.fill(); c.lineWidth = 2; c.strokeStyle = colors['--ink']; c.stroke();
    });
    c.beginPath(); c.arc(cc[0], cc[1], 4, 0, 2 * Math.PI); c.fillStyle = colors['--surface']; c.fill(); c.lineWidth = 2; c.stroke();

    // the drag spring
    if (drag) {
      var g = drag.kind === 0 ? cc : drag.kind === 1 ? p1 : p2, tp = toPx(drag.tx, drag.kind === 0 ? 0 : drag.ty);
      c.setLineDash([4, 4]); c.strokeStyle = colors['--ink-muted']; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(g[0], g[1]); c.lineTo(tp[0], tp[1]); c.stroke(); c.setLineDash([]);
    }

    status.textContent = !policy ? TX.loading : inCtrl === 'lqr' ? TX.byLqr : inCtrl === 'nn' ? TX.byNn : TX.off;
    status.dataset.on = inCtrl;
  }

  function deg(r) { return (wrap(r) * 180 / Math.PI).toFixed(1) + '°'; }
  function drawFlow() {
    var uRaw = caught ? lqrU(S) : uNn;
    fv.state.textContent = 'θ₁ ' + deg(S[1]) + '\nθ₂ ' + deg(S[2]);
    fv.u.textContent = 'u ' + uRaw.toFixed(1) + ' N';
    fv.ul.textContent = uNow.toFixed(1) + ' N';
    fv.motor.textContent = (uNow >= 0 ? '→ ' : '← ') + Math.abs(uNow).toFixed(1) + ' N';
    fv.plant.textContent = 'x ' + S[0].toFixed(2) + ' m';
    fv.net.classList.toggle('is-on', !caught);
    fv.lqr.classList.toggle('is-on', caught);
    nnWrap.classList.toggle('is-idle', caught);
  }

  // canvas does not take color-mix: blend over the surface by hand
  function rgb(hex) { var h = hex.replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); var n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function blend(hex, t) {
    var a = rgb(hex), b = rgb(colors['--surface']); t = Math.min(1, Math.abs(t));
    return 'rgb(' + Math.round(b[0] + (a[0] - b[0]) * t) + ',' + Math.round(b[1] + (a[1] - b[1]) * t) + ',' + Math.round(b[2] + (a[2] - b[2]) * t) + ')';
  }

  var IN_LABELS = ['x', 'ẋ', 'sin θ₁', 'cos θ₁', 'sin θ₂', 'cos θ₂', 'ω₁', 'ω₂'];
  function drawNet() {
    var f = fit(nnCv), c = nnCtx;
    c.setTransform(f.d, 0, 0, f.d, 0, 0);
    c.clearRect(0, 0, f.w, f.h);
    if (!policy) return;
    var sizes = [8].concat(policy.layers.map(function (l) { return l.W.length; }));
    var A = acts || sizes.map(function (n) { return new Array(n).fill(0); });
    var padX = 40, padTop = 22, padBot = 24;
    var rows = sizes.length, gy = (f.h - padTop - padBot) / (rows - 1);
    var pos = sizes.map(function (n, l) {
      var w = f.w - 2 * padX, gx = Math.min(w / Math.max(1, n - 1), 64), x0 = f.w / 2 - gx * (n - 1) / 2;
      var out = []; for (var i = 0; i < n; i++) out.push([x0 + gx * i, padTop + gy * l]); return out;
    });
    var r = Math.max(3, Math.min(9, Math.min((f.w - 2 * padX) / 24 / 2 - 3, gy / 4)));
    var v, i, j, l;
    // edges: weight × incoming activation, scaled per layer
    for (l = 0; l < policy.layers.length; l++) {
      var W = policy.layers[l].W, prev = A[l], mx = 1e-6;
      for (j = 0; j < W.length; j++) for (i = 0; i < prev.length; i++) { v = Math.abs(W[j][i] * prev[i]); if (v > mx) mx = v; }
      c.lineWidth = 1;
      for (j = 0; j < W.length; j++) for (i = 0; i < prev.length; i++) {
        v = W[j][i] * prev[i] / mx;
        if (Math.abs(v) < 0.04) continue;
        c.strokeStyle = blend(v > 0 ? colors['--signal'] : colors['--edge'], Math.abs(v));
        c.beginPath(); c.moveTo(pos[l][i][0], pos[l][i][1]); c.lineTo(pos[l + 1][j][0], pos[l + 1][j][1]); c.stroke();
      }
    }
    // nodes
    for (l = 0; l < sizes.length; l++) for (i = 0; i < sizes[l]; i++) {
      v = Math.max(-1, Math.min(1, A[l][i]));
      c.beginPath(); c.arc(pos[l][i][0], pos[l][i][1], l === sizes.length - 1 ? r + 3 : r, 0, 2 * Math.PI);
      c.fillStyle = blend(v >= 0 ? colors['--signal'] : colors['--edge'], Math.abs(v)); c.fill();
      c.strokeStyle = colors['--ink']; c.lineWidth = 1; c.stroke();
    }
    c.fillStyle = colors['--ink-muted']; c.font = '11px ' + colors['--font-mono'];
    c.textAlign = 'center'; c.textBaseline = 'bottom';
    for (i = 0; i < 8; i++) c.fillText(IN_LABELS[i], pos[0][i][0], pos[0][i][1] - r - 3);
    c.textBaseline = 'top';
    var o = pos[sizes.length - 1][0];
    c.fillText(TX.force + ' ' + (A[sizes.length - 1][0] * F_MAX).toFixed(1) + ' N', o[0], o[1] + r + 6);
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    var real = (now - last) / 1000 || 0, dt = Math.min(0.05, real); last = now;
    // wall-clock time with the demo open (gaps over 1 s, e.g. a hidden tab, do not count)
    if (cta.hidden && !ctaSeen() && (played += Math.min(1, real)) >= CTA_AFTER) showCta();
    if (policy) {
      acc += dt;
      while (acc >= DT) { physicsStep(); acc -= DT; }
    }
    draw();
    if (policy && !arch.hidden && getComputedStyle(arch).display !== 'none') { drawFlow(); drawNet(); }
  }

  // ── pointer ──
  function hit(w) {
    var P = parts(), best = null, bd = 0.16;
    [[2, P.p2x, P.p2y], [1, P.p1x, P.p1y]].forEach(function (p) {
      var d = Math.hypot(w[0] - p[1], w[1] - p[2]); if (d < bd) { bd = d; best = p[0]; }
    });
    if (best === null && Math.abs(w[0] - P.x) < CART_W / 2 + 0.06 && Math.abs(w[1]) < CART_H / 2 + 0.08) best = 0;
    return best;
  }
  function pointerWorld(e) { var r = cv.getBoundingClientRect(); return toWorld(e.clientX - r.left, e.clientY - r.top); }
  function onDown(e) {
    var w = pointerWorld(e), best = hit(w);
    if (best === null) return;
    drag = { kind: best, tx: w[0], ty: w[1] };
    cv.setPointerCapture(e.pointerId); cv.classList.add('is-grabbing'); e.preventDefault();
  }
  function onMove(e) {
    var w = pointerWorld(e);
    if (drag) { drag.tx = w[0]; drag.ty = w[1]; return; }
    cv.classList.toggle('is-grabbable', hit(w) !== null);
  }
  function onUp() { drag = null; cv.classList.remove('is-grabbing'); }

  // ── open / close ──
  function onResize() { sizeAll(); }
  var themeObs = null;
  function open() {
    if (!dlg) { build(); resetFor('ctrl'); setMode('ctrl'); } // opens controlled: the swing-up is the show
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    dlg.showModal();
    sizeAll();
    window.addEventListener('resize', onResize);
    themeObs = new MutationObserver(function () { requestAnimationFrame(sizeAll); });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    last = performance.now(); acc = 0;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    if (!policy) {
      fetch('/assets/pendulum-policy.json?v=20261206').then(function (r) { return r.json(); }).then(function (p) {
        policy = p; K = p.K; PV = p.P; SUB = p.sub; V_SETTLE = p.v_settle; V_GATE = p.v_gate; CHECK_S = p.check_s; CHECK_EVERY = p.check_every;
      });
    }
  }
  function close() { if (dlg && dlg.open) dlg.close(); }
  function onClosed() {
    cancelAnimationFrame(raf); drag = null;
    window.removeEventListener('resize', onResize);
    if (themeObs) themeObs.disconnect();
    document.documentElement.style.overflow = prevOverflow;
  }

  window.PendulumDemo = { open: open };
})();
