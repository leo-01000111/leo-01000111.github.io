/* "Curious?" demo on the LG-Flow card: a wind tunnel you draw in. Smoke lines flow
   around the shape, eddies leave it, and drag and lift update live. Loaded by main.js
   on the first click. The solver below is a small lattice Boltzmann code written for
   this page: it is not LG-Flow, which is a finite-volume program. The dialog reuses the
   .pend styles of the Evans demo (assets/style.css). */
(function () {
  'use strict';
  if (window.WindTunnelDemo) return;

  // ── flow solver: lattice Boltzmann, D2Q9, two relaxation times, with a
  // shear limiter so rough hand-drawn shapes stay stable. Open sides.
  // Units are cells and steps. NX × NY fluid cells inside a one-cell border.
  var CX = [0, 1, 0, -1, 0, 1, -1, -1, 1], CY = [0, 0, 1, 0, -1, 1, 1, -1, -1], OPP = [0, 3, 4, 1, 2, 7, 8, 5, 6];
  var WT = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];
  // one step for every fluid cell: read what flows in from A, relax it, write to B.
  // On its own, with everything passed in, because browsers compile it far better that way.
  function collide(A, B, solid, ux, uy, tau, nx, ny, W) {
    var a0 = A[0], a1 = A[1], a2 = A[2], a3 = A[3], a4 = A[4], a5 = A[5], a6 = A[6], a7 = A[7], a8 = A[8];
    var b0 = B[0], b1 = B[1], b2 = B[2], b3 = B[3], b4 = B[4], b5 = B[5], b6 = B[6], b7 = B[7], b8 = B[8];
    var x, y, k;
    for (y = 1; y <= ny; y++) {
      k = y * W + 1;
      for (x = 1; x <= nx; x++, k++) {
        if (solid[k]) continue;
        var f0 = a0[k], f1 = a1[k - 1], f2 = a2[k - W], f3 = a3[k + 1], f4 = a4[k + W];
        var f5 = a5[k - 1 - W], f6 = a6[k + 1 - W], f7 = a7[k + 1 + W], f8 = a8[k - 1 + W];
        var r = f0 + f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8, ir = 1 / r;
        var u = (f1 + f5 + f8 - f3 - f6 - f7) * ir, v = (f2 + f5 + f6 - f4 - f7 - f8) * ir;
        var uu = u * u, vv = v * v, s = 1 - 1.5 * (uu + vv), r9 = r / 9, r36 = r / 36;
        // even (p) and odd (m) halves of the equilibrium, per pair of opposite directions
        var e1 = r9 * (s + 4.5 * uu), o1 = r9 * 3 * u, e2 = r9 * (s + 4.5 * vv), o2 = r9 * 3 * v;
        var c5 = u + v, c6 = v - u;
        var e5 = r36 * (s + 4.5 * c5 * c5), o5 = r36 * 3 * c5, e6 = r36 * (s + 4.5 * c6 * c6), o6 = r36 * 3 * c6;
        var p1 = (f1 + f3) * 0.5 - e1, p2 = (f2 + f4) * 0.5 - e2, p5 = (f5 + f7) * 0.5 - e5, p6 = (f6 + f8) * 0.5 - e6;
        var m1 = (f1 - f3) * 0.5 - o1, m2 = (f2 - f4) * 0.5 - o2, m5 = (f5 - f7) * 0.5 - o5, m6 = (f6 - f8) * 0.5 - o6;
        var pxx = 2 * (p1 + p5 + p6), pyy = 2 * (p2 + p5 + p6), pxy = 2 * (p5 - p6);
        // a little extra viscosity where the shear is extreme (sharp corners), next to none elsewhere
        var te = tau[x] + Math.min(0.2, 6 * (pxx * pxx + pyy * pyy + 2 * pxy * pxy));
        // rates for the even and odd halves; their product (magic number 3/16) puts walls half-way between cells
        var h = 0.5 * te - 0.0625, d = 1 / (te * h), wp = d * h, wm = d * te * (te - 0.5);
        p1 *= wp; p2 *= wp; p5 *= wp; p6 *= wp; m1 *= wm; m2 *= wm; m5 *= wm; m6 *= wm;
        b0[k] = f0 - wp * (f0 - 4 * r9 * s);
        b1[k] = f1 - p1 - m1; b3[k] = f3 - p1 + m1;
        b2[k] = f2 - p2 - m2; b4[k] = f4 - p2 + m2;
        b5[k] = f5 - p5 - m5; b7[k] = f7 - p5 + m5;
        b6[k] = f6 - p6 - m6; b8[k] = f8 - p6 + m6;
        ux[k] = u; uy[k] = v;
      }
    }
  }
  function Flow(nx, ny, u0, nu) {
    var W = nx + 2, H = ny + 2, N = W * H, i, x, y;
    var A = [], B = [];
    for (i = 0; i < 9; i++) { A.push(new Float32Array(N)); B.push(new Float32Array(N)); }
    var solid = new Uint8Array(N), ux = new Float32Array(N), uy = new Float32Array(N);
    var tau = new Float32Array(W), links = new Int32Array(0), nLinks = 0;
    var me = { nx: nx, ny: ny, W: W, H: H, u0: u0, nu: nu, solid: solid, ux: ux, uy: uy, fx: 0, fy: 0, t: 0 };
    // thicker fluid over the last cells, so eddies leave without bouncing back
    var SP = Math.round(nx * 0.1);
    for (x = 0; x < W; x++) { var q = Math.max(0, (x - (nx - SP)) / SP); tau[x] = 0.5 + 3 * nu * (1 + 12 * q * q); }

    function feq(i, r, u, v) { var c = CX[i] * u + CY[i] * v; return WT[i] * r * (1 + 3 * c + 4.5 * c * c - 1.5 * (u * u + v * v)); }
    function fillCell(k, r, u, v) { for (var i = 0; i < 9; i++) A[i][k] = B[i][k] = feq(i, r, u, v); ux[k] = u; uy[k] = v; }
    me.reset = function () {
      me.t = 0; me.fx = me.fy = 0;
      for (var k = 0; k < N; k++) fillCell(k, 1, solid[k] ? 0 : u0, 0);
    };
    // new shape: cells that turn into fluid start at rest
    me.setSolid = function (mask) {
      var k, i, x, y, L = [];
      for (y = 1; y <= ny; y++) for (x = 1; x <= nx; x++) {
        k = y * W + x;
        var m = mask && mask[(y - 1) * nx + x - 1] ? 1 : 0;
        if (m !== solid[k]) { fillCell(k, 1, 0, 0); solid[k] = m; }
      }
      for (y = 1; y <= ny; y++) for (x = 1; x <= nx; x++) {
        k = y * W + x; if (solid[k]) continue;
        for (i = 1; i < 9; i++) if (solid[k + CX[i] + CY[i] * W]) L.push(k, i);
      }
      links = new Int32Array(L); nLinks = L.length / 2;
    };
    // a soft sideways push around (cx, cy), so a symmetric wake starts to swing sooner
    me.nudge = function (cx, cy, r, v) {
      for (var y = 1; y <= ny; y++) for (var x = 1; x <= nx; x++) {
        var k = y * W + x; if (solid[k]) continue;
        var g = v * Math.exp(-((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (r * r)); if (g < 1e-5) continue;
        for (var i = 1; i < 9; i++) A[i][k] += 3 * WT[i] * CY[i] * g;
      }
    };
    me.step = function () {
      var a3 = A[3], a6 = A[6], a7 = A[7], y, k, i, n;
      // Border cells hold what flows in. Left and sides: the free stream, set once by reset(),
      // which also lets sound out (mirrored walls trap it and spoil the forces). Right: no gradient.
      for (y = 1; y <= ny; y++) {
        n = y * W + nx + 1;
        a3[n] = a3[n - 1]; a6[n] = a6[n - 1]; a7[n] = a7[n - 1];
      }
      // bounce-back: put each returning population in the solid cell it is read from
      var fx = 0, fy = 0;
      for (n = 0; n < nLinks; n++) {
        k = links[2 * n]; i = links[2 * n + 1];
        var p = A[i][k]; // moving from fluid k into the solid
        A[OPP[i]][k + CX[i] + CY[i] * W] = p;
        fx += 2 * p * CX[i]; fy += 2 * p * CY[i];
      }
      me.fx = fx; me.fy = fy;
      collide(A, B, solid, ux, uy, tau, nx, ny, W);
      var T = A; A = B; B = T; me.t++;
    };
    me.reset();
    return me;
  }

  // ── text ──
  var fr = /^fr/i.test(document.documentElement.lang);
  var SITE = 'https://lgflow.leongorecki.eu/';
  var TX = fr ? {
    title: 'Dessinez dans la soufflerie', close: 'Fermer', brand: 'LG-Flow : le site',
    shapes: 'Formes', circle: 'Cylindre', wing: 'Aile', cedric: 'Cédric',
    views: 'Affichage', smoke: 'Fumée', swirls: 'Tourbillons', tilt: 'Inclinaison',
    hint: 'Dessinez une forme, ou déplacez celle qui est là.', note: ' Calcul simplifié, en direct dans votre navigateur.',
    drag: 'Traînée', lift: 'Portance', coef: 'Coefficients rapportés à la hauteur de la forme face au vent',
    canvas: 'Soufflerie en 2D. Dessinez une forme avec le pointeur pour voir l’air la contourner. Les boutons proposent des formes toutes faites.',
    ctaTitle: 'Le vrai calcul se fait dans LG-Flow',
    ctaBody: 'Une application de bureau gratuite : 2D et 3D, chaleur, turbulence, et des résultats comparés à des valeurs publiées.',
    ctaGo: 'Voir LG-Flow', ctaLater: 'Continuer'
  } : {
    title: 'Draw in the wind tunnel', close: 'Close', brand: 'LG-Flow website',
    shapes: 'Shapes', circle: 'Cylinder', wing: 'Wing', cedric: 'Cédric',
    views: 'View', smoke: 'Smoke', swirls: 'Swirls', tilt: 'Tilt',
    hint: 'Draw a shape, or drag the one that is there.', note: ' Simplified solver, live in your browser.',
    drag: 'Drag', lift: 'Lift', coef: 'Coefficients, based on the height of the shape facing the wind',
    canvas: 'A 2D wind tunnel. Draw a shape with the pointer to see the air go around it. The buttons load ready-made shapes.',
    ctaTitle: 'Do it properly in LG-Flow',
    ctaBody: 'A free desktop app: 2D and 3D, heat, turbulence, and results checked against published values.',
    ctaGo: 'See LG-Flow', ctaLater: 'Keep playing'
  };
  // LG-Flow mark (site/assets/mark.svg in the LG-FLOW repo)
  var ICON = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect width="16" height="16" rx="2.9" fill="#191e20"/><path fill="#e9edec" d="M2 2h5v1.75H2zM2 4.5h9v1.75H2zM2 9.5h9v1.75H2zM2 12h5v1.75H2z"/><path fill="#ff6aa8" d="M2 7h12v1.75H2z"/></svg>';
  var ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="square" stroke-linejoin="miter"><path d="M3.5 12H18.5"></path><path d="M12 5.2L18.8 12L12 18.8"></path></g></svg>';

  // ── shapes ──
  // Lengths are in tunnel heights. x runs with the wind, y across it. A shape is a set
  // of lines around its own centre, drawn w thick, and filled when it is closed.
  function circle() {
    var p = []; for (var i = 0; i < 48; i++) p.push([0.1 * Math.cos(i * Math.PI / 24), 0.1 * Math.sin(i * Math.PI / 24)]);
    return { lines: [p], fill: true, w: 0, tilt: 0 };
  }
  function wing() { // NACA 0015
    var up = [], lo = [], C = 0.44;
    for (var i = 0; i <= 30; i++) {
      var s = 0.5 * (1 - Math.cos(i * Math.PI / 30));
      var t = 0.75 * (0.2969 * Math.sqrt(s) - 0.126 * s - 0.3516 * s * s + 0.2843 * s * s * s - 0.1036 * s * s * s * s);
      up.push([(s - 0.4) * C, -t * C]); lo.unshift([(s - 0.4) * C, t * C]);
    }
    return { lines: [up.concat(lo)], fill: true, w: 0.012, tilt: 12 };
  }
  // Cédric's strokes, from assets/cedric/design.js. The air sees them thick enough to close the gaps.
  var CED = [652, 254, 749, 215, 543, 264, 749, 181, 363, 164, 462, 124, 288, 229, 581, 111, 248, 279, 640, 121, 224, 324, 686, 137, 210, 364, 730, 154, 202, 402, 365, 336,
    199, 438, 307, 394, 201, 471, 286, 437, 209, 502, 279, 474, 221, 532, 284, 507, 237, 560, 295, 537, 258, 586, 312, 564, 283, 610, 338, 588, 317, 631, 373, 609,
    361, 648, 417, 625, 417, 660, 472, 638, 496, 662, 542, 644, 773, 171, 958, 96, 797, 196, 1029, 102];
  function cedric() {
    var L = [], k = 0.5 / 830;
    for (var i = 0; i < CED.length; i += 4) L.push([[(CED[i] - 560) * k, (CED[i + 1] - 390) * k], [(CED[i + 2] - 560) * k, (CED[i + 3] - 390) * k]]);
    return { lines: L, fill: false, w: 38 * k, ink: 14 * k, tilt: 0 };
  }
  var PRESETS = { circle: circle, wing: wing, cedric: cedric };

  // ── state ──
  var U0 = 0.1, CROSS_S = 6; // wind in cells per step; seconds for the wind to cross the screen
  var flow = null, shape = null, view = 'smoke', preset = '';
  var cd = 0, cl = 0, front = 1, warm = 0, acc = 0, last = 0, raf = 0, dirty = false;
  var stroke = null, grab = null;
  var geo = { s: 1, tall: false, w: 0, h: 0, d: 1, L: 1 }; // tall: the wind blows down the screen (phones)

  // ── smoke: streaklines, one per nozzle, each a ring of particles ──
  var smoke = null;
  function makeSmoke() {
    var n = 27, cap = Math.ceil(flow.nx / 1.5 * 1.7), i, j;
    smoke = { n: n, cap: cap, x: new Float32Array(n * cap), y: new Float32Array(n * cap), head: 0, every: Math.round(1.5 / U0), t: 0 };
    for (i = 0; i < n; i++) for (j = 0; j < cap; j++) { // start with straight lines across the tunnel
      var x = (cap - j) * 1.5; // newest last
      smoke.x[i * cap + j] = x > flow.nx ? -1 : x; smoke.y[i * cap + j] = (i + 0.5) / n * flow.ny;
    }
  }
  function moveSmoke(dt) {
    var S = smoke, F = flow, W = F.W, nx = F.nx, ny = F.ny, ux = F.ux, uy = F.uy, sol = F.solid, k, N = S.n * S.cap;
    for (k = 0; k < N; k++) {
      var x = S.x[k]; if (x < 0) continue;
      var y = S.y[k], gx = x + 0.5, gy = y + 0.5, i = gx | 0, j = gy | 0;
      if (i < 1) i = 1; if (j < 1) j = 1; if (i > nx - 1) i = nx - 1; if (j > ny - 1) j = ny - 1;
      var a = Math.min(1, Math.max(0, gx - i)), b = Math.min(1, Math.max(0, gy - j)), q = j * W + i;
      var c0 = (1 - a) * (1 - b), c1 = a * (1 - b), c2 = (1 - a) * b, c3 = a * b;
      x += dt * (c0 * ux[q] + c1 * ux[q + 1] + c2 * ux[q + W] + c3 * ux[q + W + 1]);
      y += dt * (c0 * uy[q] + c1 * uy[q + 1] + c2 * uy[q + W] + c3 * uy[q + W + 1]);
      if (x >= nx || x < 0 || y < 0 || y >= ny || sol[((y | 0) + 1) * W + (x | 0) + 1]) x = -1;
      S.x[k] = x; S.y[k] = y;
    }
    S.t += dt;
    if (S.t >= S.every) {
      S.t -= S.every;
      for (k = 0; k < S.n; k++) { S.x[k * S.cap + S.head] = 0; S.y[k * S.cap + S.head] = (k + 0.5) / S.n * ny; }
      S.head = (S.head + 1) % S.cap;
    }
  }

  // ── shape → solid cells ──
  var mcv = document.createElement('canvas'), mctx = mcv.getContext('2d', { willReadFrequently: true });
  function trace(c, sh) {
    c.beginPath();
    sh.lines.forEach(function (l) {
      c.moveTo(l[0][0], l[0][1]);
      for (var i = 1; i < l.length; i++) c.lineTo(l[i][0], l[i][1]);
      if (sh.fill) c.closePath();
    });
  }
  function place(c, sh) { c.translate(sh.x, sh.y); c.rotate(sh.tilt * Math.PI / 180); }
  // keep the shape inside the part of the tunnel where the walls and the inlet do not spoil it
  function clampShape() {
    var a = shape.tilt * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    shape.lines.forEach(function (l) { l.forEach(function (p) {
      var x = p[0] * ca - p[1] * sa, y = p[0] * sa + p[1] * ca;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }); });
    var B = box();
    shape.x = Math.max(B[0] - x0, Math.min(B[1] - x1, shape.x));
    shape.y = Math.max(B[2] - y0, Math.min(B[3] - y1, shape.y));
  }
  function box() { return [0.1 * geo.L, 0.62 * geo.L, 0.18, 0.82]; }
  function applyShape() {
    dirty = false;
    var nx = flow.nx, ny = flow.ny, m = new Uint8Array(nx * ny), y, x, lo = ny, hi = -1;
    clampShape();
    mcv.width = nx; mcv.height = ny;
    mctx.setTransform(ny, 0, 0, ny, 0, 0); place(mctx, shape); trace(mctx, shape);
    if (shape.fill) mctx.fill();
    if (shape.w) { mctx.lineWidth = Math.max(shape.w, 2.2 / ny); mctx.lineCap = mctx.lineJoin = 'round'; mctx.stroke(); }
    var px = mctx.getImageData(0, 0, nx, ny).data;
    for (y = 0; y < ny; y++) for (x = 0; x < nx; x++) if (px[4 * (y * nx + x) + 3] > 127) { m[y * nx + x] = 1; if (y < lo) lo = y; if (y > hi) hi = y; }
    front = Math.max(1, hi - lo + 1);
    flow.setSolid(m);
  }
  function setShape(sh, name) {
    sh.x = sh.x == null ? Math.min(0.3 * geo.L, 0.62) : sh.x; sh.y = sh.y == null ? 0.5 : sh.y;
    shape = sh; preset = name || ''; warm = 0;
    tilt.value = sh.tilt; showTilt();
    for (var k in btns) btns[k].setAttribute('aria-pressed', k === preset ? 'true' : 'false');
    applyShape();
    flow.nudge(shape.x * flow.ny + front, shape.y * flow.ny, front * 0.6, 0.3 * U0);
  }
  function showTilt() { tiltOut.textContent = Math.round(shape.tilt) + '°'; }

  // a finished pen stroke becomes a shape: closed and filled if its ends nearly meet, a thin wall otherwise
  function finishStroke() {
    var p = stroke, len = 0, i, x0 = 9, x1 = -9, y0 = 9, y1 = -9; stroke = null;
    for (i = 0; i < p.length; i++) {
      if (i) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      x0 = Math.min(x0, p[i][0]); x1 = Math.max(x1, p[i][0]); y0 = Math.min(y0, p[i][1]); y1 = Math.max(y1, p[i][1]);
    }
    if (len < 0.05) return; // a tap
    var gap = Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    setShape({ lines: [p.map(function (q) { return [q[0] - cx, q[1] - cy]; })], fill: gap < 0.22 * len, w: gap < 0.22 * len ? 0.012 : 0.022, tilt: 0, x: cx, y: cy });
  }

  // ── DOM ──
  var dlg, cv, ctx, cta, tilt, tiltOut, dragOut, liftOut, btns = {}, vbtns = {}, prevOverflow = '', themeObs = null;
  var CTA_AFTER = 30, played = 0;
  function ctaSeen() { try { return sessionStorage.getItem('tunnelCta') === '1'; } catch (e) { return false; } }
  function showCta() {
    try { sessionStorage.setItem('tunnelCta', '1'); } catch (e) {}
    cta.hidden = false; requestAnimationFrame(function () { cta.classList.add('is-in'); });
  }
  function hideCta() { cta.classList.remove('is-in'); cta.hidden = true; }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function group(label, cls, items, store, onPick) {
    var g = el('div', cls); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
    items.forEach(function (n) {
      var b = el('button', 'pend__mode', TX[n]); b.type = 'button'; b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', function () { onPick(n); });
      store[n] = b; g.appendChild(b);
    });
    return g;
  }

  function build() {
    dlg = el('dialog', 'pend tunnel'); dlg.setAttribute('aria-labelledby', 'tunnelTitle');
    var head = el('div', 'pend__head');
    var brand = el('a', 'pend__brand', ICON + '<span>LG-Flow</span>');
    brand.href = SITE; brand.setAttribute('aria-label', TX.brand);
    head.appendChild(brand);
    head.appendChild(el('h2', 'pend__title', TX.title)).id = 'tunnelTitle';
    head.appendChild(group(TX.shapes, 'pend__modes', ['circle', 'wing', 'cedric'], btns, function (n) { setShape(PRESETS[n](), n); }));
    head.appendChild(group(TX.views, 'pend__modes tunnel__views', ['smoke', 'swirls'], vbtns, setView));
    var tools = el('div', 'pend__tools');
    var cb = el('button', 'pend__btn pend__close', '<span aria-hidden="true">×</span>'); cb.type = 'button';
    cb.setAttribute('aria-label', TX.close); cb.addEventListener('click', close);
    tools.appendChild(cb); head.appendChild(tools);
    dlg.appendChild(head);

    var stage = el('div', 'pend__stage');
    cv = el('canvas'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', TX.canvas);
    stage.appendChild(cv);
    cta = el('aside', 'pend__cta',
      '<div class="pend__cta-mark">' + ICON + '</div>' +
      '<div class="pend__cta-text"><p class="pend__cta-title">' + TX.ctaTitle + '</p><p class="pend__cta-body">' + TX.ctaBody + '</p>' +
      '<div class="pend__cta-actions"><a class="hp-btn hp-btn--primary hp-btn--sm" href="' + SITE + '"><span>' + TX.ctaGo + '</span>' + ARROW + '</a>' +
      '<button type="button" class="pend__btn pend__cta-later">' + TX.ctaLater + '</button></div></div>');
    cta.hidden = true;
    cta.querySelector('.pend__cta-later').addEventListener('click', hideCta);
    stage.appendChild(cta);
    dlg.appendChild(stage);

    var bar = el('div', 'pend__bar');
    bar.appendChild(el('p', 'pend__hint', TX.hint + '<span class="tunnel__note">' + TX.note + '</span>'));
    var lab = el('label', 'tunnel__tilt', '<span>' + TX.tilt + '</span>');
    tilt = el('input'); tilt.type = 'range'; tilt.min = -45; tilt.max = 45; tilt.step = 1;
    tilt.addEventListener('input', function () { turn(+tilt.value); });
    tiltOut = el('output'); lab.appendChild(tilt); lab.appendChild(tiltOut); bar.appendChild(lab);
    var out = el('p', 'tunnel__out', TX.drag + ' <b></b> ' + TX.lift + ' <b></b>'); out.title = TX.coef;
    dragOut = out.children[0]; liftOut = out.children[1]; bar.appendChild(out);
    dlg.appendChild(bar);
    document.body.appendChild(dlg);
    ctx = cv.getContext('2d');

    dlg.addEventListener('close', onClosed);
    dlg.addEventListener('click', function (e) { if (e.target === dlg) close(); }); // backdrop
    // keep page handlers (corridor wheel and keys) out while the demo is open
    dlg.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    dlg.addEventListener('keydown', function (e) { if (e.key !== 'Escape') e.stopPropagation(); });
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', function () { stroke = grab = null; cv.classList.remove('is-grabbing'); });
  }
  function setView(v) { view = v; for (var k in vbtns) vbtns[k].setAttribute('aria-pressed', k === v ? 'true' : 'false'); }
  function turn(a) { shape.tilt = a; showTilt(); dirty = true; }

  // cells per second this machine can do, timed once on a small tunnel (about 30 ms):
  // the grid is sized so the solver takes about 7 ms of each frame
  var rate = 0;
  function speed() {
    if (rate) return rate;
    var f = Flow(120, 60, U0, 0.01), i, t;
    for (i = 0; i < 40; i++) f.step(); // let the browser compile it
    t = performance.now(); for (i = 0; i < 30; i++) f.step();
    return (rate = 30 * 7200 / Math.max(0.5, performance.now() - t) * 1000);
  }

  // ── size: the grid follows the stage, about the same number of cells whatever its proportions ──
  var colors = {};
  function readColors() {
    var cs = getComputedStyle(dlg);
    ['--ink', '--ink-muted', '--surface', '--signal', '--hold', '--edge'].forEach(function (n) { colors[n] = cs.getPropertyValue(n).trim(); });
  }
  function sizeAll() {
    if (!dlg || !dlg.open) return;
    readColors();
    var r = cv.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    if (r.width < 2 || r.height < 2) return;
    cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
    var tall = r.height > r.width, along = tall ? r.height : r.width, across = tall ? r.width : r.height, L = along / across;
    var cells = Math.max(11000, Math.min(34000, Math.pow(speed() * 0.007 * 60 * CROSS_S * U0 / Math.sqrt(L), 2 / 3)));
    var ny = Math.round(Math.max(72, Math.min(150, Math.sqrt(cells / L)))), nx = Math.round(ny * L);
    geo = { s: across, tall: tall, w: r.width, h: r.height, d: d, L: L };
    if (!flow || flow.nx !== nx || flow.ny !== ny) {
      // viscosity: a cylinder a fifth of the tunnel high sits at Re = 150
      flow = Flow(nx, ny, U0, U0 * 0.2 * ny / 150);
      makeSmoke(); img = null; warm = 0;
      if (shape) { shape.x = Math.min(shape.x, 0.5 * L); applyShape(); }
    }
  }

  // ── drawing ──
  // tunnel coordinates (heights) → screen; on a tall screen x and y swap
  function toTunnel() { var k = geo.s * geo.d; if (geo.tall) ctx.setTransform(0, k, k, 0, 0, 0); else ctx.setTransform(k, 0, 0, k, 0, 0); }
  function rgb(hex) { var h = hex.replace('#', ''); if (h.length === 3) h = h.replace(/./g, '$&$&'); var n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  var icv = document.createElement('canvas'), ictx = icv.getContext('2d'), img = null;
  function drawSwirls() {
    var nx = flow.nx, ny = flow.ny, W = flow.W, ux = flow.ux, uy = flow.uy, sol = flow.solid, x, y, k, o = 0;
    if (!img) { icv.width = nx; icv.height = ny; img = ictx.createImageData(nx, ny); }
    var D = img.data, a = rgb(colors['--signal']), b = rgb(colors['--edge']), g = 0.09 * ny / U0, fade = 0.14 * ny;
    for (y = 1; y <= ny; y++) for (x = 1; x <= nx; x++, o += 4) {
      k = y * W + x;
      var w = 0;
      if (!sol[k] && x > 1 && x < nx && y > 1 && y < ny) w = (uy[k + 1] - uy[k - 1] - ux[k + W] + ux[k - W]) * 0.5 * g;
      var c = w > 0 ? a : b, m = Math.abs(w) * Math.min(1, (y - 1) / fade, (ny - y) / fade, (nx - x) / fade); // the open edges are not worth showing
      D[o] = c[0]; D[o + 1] = c[1]; D[o + 2] = c[2]; D[o + 3] = 255 * m / (0.45 + m);
    }
    ictx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(icv, 0, 0, geo.L, 1);
  }
  function drawSmoke() {
    var S = smoke, i, j, k, ny = flow.ny, x, y, px, py;
    // a line breaks where the shape cut it; scraps of a few particles are left out
    ctx.beginPath();
    var run = [];
    function flush() { if (run.length > 11) { ctx.moveTo(run[0], run[1]); for (var m = 2; m < run.length; m += 2) ctx.lineTo(run[m], run[m + 1]); } run.length = 0; }
    for (i = 0; i < S.n; i++) {
      for (j = 0; j < S.cap; j++) {
        k = i * S.cap + (S.head + j) % S.cap; x = S.x[k]; y = S.y[k];
        if (x < 0) { flush(); continue; }
        if (run.length && Math.abs(x - px) + Math.abs(y - py) > 9) flush();
        run.push(x / ny, y / ny); px = x; py = y;
      }
      if (run.length) run.push(0, (i + 0.5) / S.n);
      flush();
    }
    ctx.strokeStyle = colors['--ink']; ctx.lineWidth = 1.5 / geo.s; ctx.lineJoin = 'round'; ctx.globalAlpha = 0.72; ctx.stroke(); ctx.globalAlpha = 1;
  }
  function drawShape() {
    ctx.save(); place(ctx, shape); trace(ctx, shape);
    ctx.lineCap = ctx.lineJoin = 'round';
    var o = 2 / geo.s;
    if (shape.ink) { // Cédric: his body for the air in the background colour, his strokes on top
      ctx.strokeStyle = colors['--surface']; ctx.lineWidth = shape.w; ctx.stroke();
      ctx.lineCap = 'butt'; ctx.strokeStyle = colors['--hold']; ctx.lineWidth = shape.ink; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0.0305, -0.134); ctx.lineTo(0.0405, -0.138); ctx.strokeStyle = colors['--ink']; ctx.stroke(); // his eye
    } else if (shape.fill) {
      ctx.strokeStyle = colors['--ink']; ctx.lineWidth = shape.w + 2 * o; ctx.stroke();
      ctx.fillStyle = colors['--signal']; ctx.fill();
      if (shape.w) { ctx.strokeStyle = colors['--signal']; ctx.lineWidth = shape.w; ctx.stroke(); }
    } else {
      ctx.strokeStyle = colors['--ink']; ctx.lineWidth = shape.w + 2 * o; ctx.stroke();
      ctx.strokeStyle = colors['--signal']; ctx.lineWidth = shape.w; ctx.stroke();
    }
    ctx.restore();
  }
  function arrow(dx, dy) { // from the middle of the shape, in tunnel heights
    var len = Math.hypot(dx, dy); if (len < 0.02) return;
    var h = Math.min(0.035, len * 0.6), w = 0.007;
    ctx.save(); ctx.translate(shape.x, shape.y); ctx.rotate(Math.atan2(dy, dx));
    ctx.beginPath(); ctx.moveTo(0, -w); ctx.lineTo(len - h, -w); ctx.lineTo(len - h, -h * 0.55); ctx.lineTo(len, 0);
    ctx.lineTo(len - h, h * 0.55); ctx.lineTo(len - h, w); ctx.lineTo(0, w); ctx.closePath();
    ctx.fillStyle = colors['--surface']; ctx.strokeStyle = colors['--ink']; ctx.lineWidth = 2 / geo.s; ctx.lineJoin = 'miter'; ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  function num(v) { var s = Math.abs(v).toFixed(1); if (fr) s = s.replace('.', ','); return (v < -0.05 ? '−' : '') + s; }
  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    toTunnel();
    if (view === 'swirls') drawSwirls(); else drawSmoke();
    drawShape();
    if (stroke) {
      ctx.beginPath(); stroke.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
      ctx.strokeStyle = colors['--hold']; ctx.lineWidth = 4 / geo.s; ctx.lineCap = ctx.lineJoin = 'round'; ctx.stroke();
    } else if (warm > 600) { arrow(cd * 0.14, 0); arrow(0, cl * 0.14); }
    dragOut.textContent = warm > 600 ? num(cd) : '…';
    liftOut.textContent = warm > 600 ? num(geo.tall ? cl : -cl) : '…';
  }

  function advance(n) {
    var q = 0.5 * U0 * U0 * front, until = performance.now() + 11, i;
    for (i = 0; i < n; i++) {
      flow.step(); warm++;
      // drag is averaged over about one eddy, lift just enough to be readable
      var a = 1 / Math.min(1500, Math.max(1, warm - 300)), b = 1 / Math.min(150, warm);
      if (warm > 300) cd += (flow.fx / q - cd) * a;
      cl += (flow.fy / q - cl) * b;
      if (i % 4 === 3) { moveSmoke(4); if (performance.now() > until) { acc = 0; break; } } // slow machine: slow motion
    }
    // safety net: a flow that blew up starts again
    if (!isFinite(flow.fx) || !isFinite(flow.ux[(flow.H >> 1) * flow.W + flow.nx - 2])) { flow.reset(); makeSmoke(); warm = 0; cd = cl = 0; }
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    var real = (now - last) / 1000 || 0; last = now;
    if (cta.hidden && !stroke && !ctaSeen() && (played += Math.min(1, real)) >= CTA_AFTER) showCta();
    if (!flow) return;
    if (dirty) applyShape();
    acc += Math.min(0.05, real) * flow.nx / U0 / CROSS_S;
    var n = Math.floor(acc / 4) * 4; acc -= n;
    advance(n);
    draw();
  }

  // ── pointer: on the shape it moves it, anywhere else it draws a new one ──
  function at(e) {
    var r = cv.getBoundingClientRect(), a = (e.clientX - r.left) / geo.s, b = (e.clientY - r.top) / geo.s;
    return geo.tall ? [b, a] : [a, b];
  }
  function onShape(p) {
    var ny = flow.ny, i = Math.floor(p[0] * ny) + 1, j = Math.floor(p[1] * ny) + 1, m = 3;
    for (var y = j - m; y <= j + m; y += m) for (var x = i - m; x <= i + m; x += m)
      if (x > 0 && y > 0 && x <= flow.nx && y <= ny && flow.solid[y * flow.W + x]) return true;
    return false;
  }
  function pen(p) { var B = box(); return [Math.max(B[0], Math.min(B[1], p[0])), Math.max(B[2], Math.min(B[3], p[1]))]; }
  function onDown(e) {
    if (e.button || !flow) return;
    var p = at(e);
    if (onShape(p)) { grab = [shape.x - p[0], shape.y - p[1]]; cv.classList.add('is-grabbing'); }
    else stroke = [pen(p)];
    cv.setPointerCapture(e.pointerId); e.preventDefault();
  }
  function onMove(e) {
    var p = at(e);
    if (grab) { shape.x = p[0] + grab[0]; shape.y = p[1] + grab[1]; dirty = true; }
    else if (stroke) {
      p = pen(p); var q = stroke[stroke.length - 1];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.006) stroke.push(p);
    } else if (flow) cv.classList.toggle('is-grabbable', onShape(p));
  }
  function onUp() { if (stroke) finishStroke(); grab = null; cv.classList.remove('is-grabbing'); }

  // ── open / close ──
  function open() {
    if (!dlg) build();
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    dlg.showModal();
    sizeAll();
    if (!shape) { setView('smoke'); setShape(circle(), 'circle'); }
    window.addEventListener('resize', sizeAll);
    themeObs = new MutationObserver(function () { requestAnimationFrame(sizeAll); });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    last = performance.now(); acc = 0;
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function close() { if (dlg && dlg.open) dlg.close(); }
  function onClosed() {
    cancelAnimationFrame(raf); stroke = grab = null;
    window.removeEventListener('resize', sizeAll);
    if (themeObs) themeObs.disconnect();
    document.documentElement.style.overflow = prevOverflow;
  }

  window.WindTunnelDemo = { open: open };
})();
