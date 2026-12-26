// "Curious?" demo for the Undercut card: pull off an undercut with one PIT button.
// Loaded by assets/main.js on the first click; reuses the .pend dialog styles.
(function () {
  'use strict';

  // ── the race ──
  // Time runs in laps of a reference car. Every car has a lag: seconds behind that reference.
  // Tyres lose pace with age, following closely blocks a pass, a stop costs PIT seconds.
  var LAP = 90, PIT = 21, REF = 1.0, OUTLAP = 0.35, AGE0 = 5, CLEAR = 2.2;
  function wear(a) { return 0.07 * a + 0.006 * a * a; }

  function Race(rnd) {
    var R = { t: 0, cars: [], call: false, events: [], over: '', margin: 0 };
    function car(o) { o.age = AGE0; o.pit = 0; o.stops = 0; o.held = 0; o.last = 0; o.stopAt = 0; return o; }
    var rival = car({ id: 'rival', lag: 0, pitLoss: PIT + (rnd() - 0.5) * 0.6 });
    var you = car({ id: 'you', lag: 1.35 + rnd() * 0.4, pitLoss: PIT + (rnd() - 0.5) * 0.4 });
    you.gap0 = you.lag;
    R.rival = rival; R.you = you; R.cars.push(rival, you);
    R.plan = 15 + Math.floor(rnd() * 6);          // tyre age at which the rival stops anyway
    R.reply = rnd() < 0.8 ? 1 : 2;                // laps he needs to answer your stop
    // slower cars further back, in loose groups
    var at = 11 + rnd() * 4;
    while (at < 42) {
      var n = 1 + Math.floor(rnd() * 3), p = REF + 0.35 + rnd() * 0.25;
      for (var i = 0; i < n; i++) { R.cars.push({ id: 'slow', lag: at, pace: p, pit: 0 }); at += 1.8 + rnd() * 0.7; }
      at += 3.4 + rnd() * 3.4;
    }

    R.gain = function () { return wear(rival.age) - wear(0.5) - OUTLAP; }; // what a lap on fresh tyres is worth now
    R.gap = function () { return you.lag - rival.lag; };
    R.rejoin = function () { return you.lag + PIT; };
    R.ahead = function (lag) { // seconds to the next slow car in front of that place
      var best = 99;
      for (var i = 2; i < R.cars.length; i++) { var d = lag - R.cars[i].lag; if (d > -0.9 && d < best) best = d; }
      return best;
    };
    R.clear = function () { return R.ahead(R.rejoin()) > CLEAR; };

    function lapsDone(c) { return Math.floor(R.t - c.lag / LAP + 1e-9); }
    function box(c) { c.pit = c.pitLoss; c.stops++; c.stopAt = R.t; if (c === you) { you.gainAt = R.gain(); you.gapAt = R.gap(); } R.events.push(c.id + 'In'); }
    function drive(c, dt) {
      if (c.pit > 0) {
        var d = Math.min(c.pit, LAP * dt); c.pit -= d; c.lag += d - REF * dt; c.age = 0;
        if (c.pit <= 0) { c.pit = 0; c.out = R.t; R.events.push(c.id + 'Out'); if (c === you) you.air = R.ahead(you.lag); }
        return;
      }
      var pace = wear(c.age) + (c.stops && c.age < 1 ? OUTLAP : 0), to = c.lag + (pace - REF) * dt, i, o, room, stuck = false;
      for (i = 0; i < R.cars.length; i++) {
        o = R.cars[i]; if (o === c || o.pit > 0 || o.lag > c.lag || o === c.pass) continue;
        room = o.id === 'slow' ? 0.7 : c.stops ? 0.9 : c.gap0 || 0.9;
        if (to - o.lag < room) {
          if (o.id === 'slow') { c.held += dt; if (c.held > 0.9) { c.pass = o; c.held = 0; continue; } c.traffic = (c.traffic || 0) + dt; }
          to = Math.max(to, Math.min(c.lag + 1.2 * dt, o.lag + room)); stuck = true;
        }
      }
      if (!stuck) c.held = 0;
      c.lag = to; c.age += dt;
    }
    R.step = function (dt) {
      if (R.over) return;
      R.t += dt;
      for (var i = 2; i < R.cars.length; i++) R.cars[i].lag += (R.cars[i].pace - REF) * dt;
      var ly = lapsDone(you), lr = lapsDone(rival);
      if (ly > you.last) { you.last = ly; if (R.call && !you.stops) { box(you); R.first = R.first || 'you'; } }
      if (lr > rival.last) {
        rival.last = lr;
        if (!rival.stops && (rival.age >= R.plan || (you.stops && R.t - you.stopAt > R.reply - 0.5))) { box(rival); R.first = R.first || 'rival'; }
      }
      drive(rival, dt); drive(you, dt);
      var both = you.stops && rival.stops && !you.pit && !rival.pit;
      if (both && !R.met) { R.met = R.t; R.margin = -R.gap(); } // seconds ahead as the second car leaves the pits
      if (both && R.t - R.met > 1.6) R.over = R.margin > 0 ? (R.first === 'rival' ? 'over' : 'won') : R.first === 'rival' ? 'late' : Math.abs(you.stopAt - rival.stopAt) < 0.5 ? 'same' : you.gainAt > you.gapAt - 0.1 && you.traffic > 0.1 ? 'traffic' : you.gainAt > you.gapAt - 0.1 ? 'close' : 'early';
      else if (!you.stops && you.age > 26) R.over = 'never';
    };
    return R;
  }

  // ── text ──
  var fr = /^fr/i.test(document.documentElement.lang);
  var SITE = 'https://undercut.leongorecki.eu/' + (fr ? 'fr/' : '');
  var TX = fr ? {
    title: 'Réussissez un undercut', close: 'Fermer', brand: 'Undercut : le site',
    canvas: 'Écart avec le rival, tour après tour. Votre voiture est en rouge. En bas, des voitures plus lentes.',
    gap: 'Écart à combler', gain: 'Gain par tour en pneus neufs', secs: ' s',
    pit: 'Au stand', called: 'Au stand à la fin du tour', done: 'Arrêt effectué', key: 'Espace',
    you: 'Vous', rival: 'Rival', here: 'Retour en piste ici', clear: 'piste libre', busy: 'trafic', axis: ' s derrière',
    note: 'Course simplifiée, avec des chiffres inventés.',
    startT: 'Vous êtes bloqué derrière un rival', startB: 'Impossible de le doubler en piste. Arrêtez-vous avant lui, roulez vite en pneus neufs et ressortez devant quand il s’arrête. Un seul bouton : le bon moment, c’est quand le gain dépasse l’écart et que la piste est libre.',
    start: 'Partir', again: 'Rejouer', site: 'Voir Undercut',
    mWait: 'Les pneus s’usent. Attendez le bon moment.', mGo: 'Le gain suffit et la piste est libre.', mBusy: 'Le gain suffit, mais vous sortiriez dans le trafic.',
    mCall: 'Au stand, au stand.', youIn: 'Changement de pneus.', youOut: 'Pneus neufs. Le rival doit répondre.', rivalIn: 'Le rival s’arrête.', rivalFirst: 'Le rival s’est arrêté avant vous.', rivalOut: 'Le rival ressort…',
    won: ['Undercut réussi : {m} s d’avance', 'En pneus neufs, vous gagniez {g} s par tour. Quand le rival s’est arrêté, il était trop tard pour lui. La courbe rouge que vous venez de tracer est le logo d’Undercut.'],
    over: ['Overcut réussi : {m} s d’avance', 'Le rival s’est arrêté en premier, et vous êtes quand même ressorti devant. C’est l’inverse d’un undercut.'],
    early: ['Trop tôt : {m} s de retard', 'Les pneus neufs ne rapportaient que {g} s par tour, et l’écart était de {a} s. Attendez que ses pneus s’usent.'],
    close: ['Raté de peu : {m} s de retard', 'Le gain couvrait à peine l’écart. Un tour de plus aurait aidé.'],
    traffic: ['Bloqué dans le trafic : {m} s de retard', 'Vous êtes ressorti derrière des voitures plus lentes, et le gain des pneus neufs a disparu. Attendez que la piste soit libre.'],
    late: ['Trop tard : {m} s de retard', 'Le rival s’est arrêté le premier et a pris l’avantage des pneus neufs.'],
    same: ['Même tour : {m} s de retard', 'Vous vous êtes arrêtés au même tour, donc personne n’a rien gagné.'],
    never: ['Disqualifié', 'Il faut s’arrêter au moins une fois par course.'],
    score: 'Undercuts réussis : {w} sur {n}.'
  } : {
    title: 'Pull off an undercut', close: 'Close', brand: 'Undercut website',
    canvas: 'Gap to your rival, lap by lap. Your car is red. Slower cars are further back.',
    gap: 'Gap to close', gain: 'Gain per lap on fresh tyres', secs: ' s',
    pit: 'Pit', called: 'Pitting this lap', done: 'Stop done', key: 'Space',
    you: 'You', rival: 'Rival', here: 'You rejoin here', clear: 'clear road', busy: 'traffic', axis: ' s behind',
    note: 'Simplified race with invented numbers.',
    startT: 'You are stuck behind a rival', startB: 'You cannot pass on track. Stop first, go faster on fresh tyres, and be ahead when your rival comes out of the pits. There is one button. Press it when the gain is bigger than the gap and the road is clear.',
    start: 'Start', again: 'Race again', site: 'See Undercut',
    mWait: 'Tyres are wearing. Wait for it.', mGo: 'The gain is enough and the road is clear.', mBusy: 'The gain is enough, but you would rejoin in traffic.',
    mCall: 'Box, box.', youIn: 'Changing tyres.', youOut: 'Fresh tyres. Your rival has to answer.', rivalIn: 'Your rival is stopping.', rivalFirst: 'Your rival stopped before you.', rivalOut: 'Your rival is coming out…',
    won: ['Undercut: {m} s ahead', 'On fresh tyres you gained {g} s a lap. When your rival stopped, it was too late. The red line you just drew is the Undercut logo.'],
    over: ['Overcut: {m} s ahead', 'Your rival stopped first and you still came out ahead. That is the opposite of an undercut.'],
    early: ['Too early: {m} s behind', 'Fresh tyres were only worth {g} s a lap, and the gap was {a} s. Let your rival’s tyres wear out first.'],
    close: ['Just short: {m} s behind', 'The gain barely covered the gap. One more lap would have helped.'],
    traffic: ['Stuck in traffic: {m} s behind', 'You came out behind slower cars and lost what the fresh tyres gave you. Wait for a clear road.'],
    late: ['Too late: {m} s behind', 'Your rival stopped first and got the fresh tyres before you.'],
    same: ['Same lap: {m} s behind', 'You both stopped on the same lap, so nobody gained.'],
    never: ['Disqualified', 'Every car has to stop at least once.'],
    score: 'Undercuts so far: {w} of {n}.'
  };
  // Undercut app icon, flat version (public/favicon.svg in the undercut repo)
  var ICON = '<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><rect width="64" height="64" rx="14" fill="#F3EEE2"/><g transform="translate(5.5 9.5) scale(1.16)" fill="none" stroke-width="6.5" stroke-linecap="round"><path d="M5 15H33" stroke="#A59D8C"/><path d="M5 15C12 15 11 35 19 35H27C35 35 34 15 43 15" stroke="#B3241B"/><circle cx="43" cy="15" r="5" fill="#B3241B"/></g></svg>';
  var ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="square" stroke-linejoin="miter"><path d="M3.5 12H18.5"></path><path d="M12 5.2L18.8 12L12 18.8"></path></g></svg>';
  function num(v) { var s = Math.max(0.1, Math.abs(v)).toFixed(1); return fr ? s.replace('.', ',') : s; }
  function fill(s, o) { return s.replace(/\{(\w)\}/g, function (_, k) { return o[k]; }); }

  // ── state ──
  var LAP_S = 1.15;               // seconds of play per lap; stops are shown slower
  var race = null, hist = [], running = false, wins = 0, races = 0;
  var pace = 1, scroll = 0, raf = 0, last = 0, recorded = -1, said = '';
  var dlg, cv, ctx, stats, gapOut, gainOut, gainBox, msg, pitB, card, cardT, cardB, cardS, goB, siteA;
  var prevOverflow = '', themeObs = null, colors = {}, focusT = 0;
  var geo = { w: 0, h: 0, d: 1, s: 1, road: 0, roadW: 0, pitX: 0, lap: 60 };
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)');

  function begin() {
    race = Race(Math.random); hist = []; recorded = -1; pace = 1; running = true;
    card.hidden = true; stats.hidden = false; say(TX.mWait);
    pitB.disabled = false; pitB.firstChild.textContent = TX.pit; pitB.focus({ preventScroll: true });
    record();
  }
  function callPit() {
    if (!running || race.call) return;
    race.call = true; pitB.disabled = true; pitB.firstChild.textContent = TX.called; say(TX.mCall);
  }
  function say(t) { if (t !== said) { said = t; msg.textContent = t; } }
  function record() {
    if (race.t - recorded < 1 / 40) return;
    recorded = race.t;
    hist.push({ t: race.t, g: race.cars.map(function (c) { return c.lag - race.rival.lag; }) });
  }
  function finish() {
    running = false; races++;
    if (race.over === 'won') wins++;
    var t = TX[race.over], o = { m: num(race.margin), g: num(race.you.gainAt), a: num(race.you.gapAt), w: wins, n: races };
    stats.hidden = true; say('');
    showCard(fill(t[0], o), fill(t[1], o), fill(TX.score, o), TX.again);
  }
  function showCard(t, b, s, go) {
    cardT.textContent = t; cardB.textContent = b; cardS.textContent = s; cardS.hidden = siteA.hidden = !s;
    goB.firstChild.textContent = go; card.hidden = false;
    // a late press on the space bar must not start the next race
    clearTimeout(focusT); focusT = setTimeout(function () { if (!card.hidden && dlg.open) goB.focus({ preventScroll: true }); }, s ? 700 : 0);
  }

  function advance(real) {
    var slow = race.you.pit > 0 || race.rival.pit > 0, want = slow ? 0.2 : 1;
    pace += (want - pace) * Math.min(1, real * (slow ? 30 : 5));
    var left = real / LAP_S * pace;
    while (left > 0 && !race.over) { var dt = Math.min(left, 0.004); race.step(dt); left -= dt; record(); }
    scroll += real * (race.rival.pit > 0 ? 0.25 : 1) * (slow ? 0.6 : 1);
    var y = race.you, e;
    while ((e = race.events.shift())) {
      if (e === 'rivalIn') say(y.stops ? TX.rivalIn : TX.rivalFirst);
      else if (e === 'youIn') { say(TX.youIn); pitB.firstChild.textContent = TX.done; }
      else if (e === 'youOut') say(race.rival.stops ? TX.rivalFirst : TX.youOut);
      else if (e === 'rivalOut' && y.stops) say(TX.rivalOut);
    }
    var ok = race.gain() > race.gap();
    if (!race.call && !race.rival.stops) say(!ok ? TX.mWait : race.clear() ? TX.mGo : TX.mBusy);
    if (!y.stops && !race.rival.stops) {
      gapOut.textContent = num(race.gap()) + TX.secs;
      gainOut.textContent = (race.gain() < 0.05 ? (fr ? '0,0' : '0.0') : num(race.gain())) + TX.secs;
      gainBox.classList.toggle('is-ok', ok);
    }
    if (race.over) finish();
  }

  // ── drawing ──
  // Up is ahead. The road is seen from the rival: everything is placed by its gap to that car,
  // and the chart on the left is the history of the same gaps.
  function Y(g) { return (g + 4) * geo.s; }
  function readColors() {
    var cs = getComputedStyle(dlg);
    ['--ink', '--ink-muted', '--surface', '--ground', '--rule'].forEach(function (n) { colors[n] = cs.getPropertyValue(n).trim(); });
    cs = getComputedStyle(pitB); colors.you = cs.getPropertyValue('--uc-red').trim(); colors.ok = cs.getPropertyValue('--uc-green').trim();
    colors.mono = getComputedStyle(msg).fontFamily;
  }
  function sizeAll() {
    if (!dlg || !dlg.open) return;
    readColors();
    var r = cv.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    if (r.width < 2 || r.height < 2) return;
    cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
    var W = r.width, H = r.height, roadW = Math.max(66, Math.min(120, W * 0.13)), pit = roadW * 0.55;
    geo = { w: W, h: H, d: d, s: H / 31, roadW: roadW, road: W - roadW - pit - 14, pitW: pit, pitX: W - pit, lap: (W - roadW - pit) / (W < 600 ? 6.5 : 9) };
    draw();
  }
  function carAt(x, y, L, body, line, ghost) { // seen from above, nose up
    var w = L * 0.42; ctx.save(); ctx.translate(x, y);
    if (ghost) { ctx.setLineDash([4, 3]); ctx.strokeStyle = line; ctx.lineWidth = 1.5; ctx.strokeRect(-w / 2 - 2, -L / 2 - 2, w + 4, L + 4); ctx.restore(); return; }
    ctx.fillStyle = line;
    [[-1, -0.3], [1, -0.3], [-1, 0.24], [1, 0.24]].forEach(function (p) { ctx.fillRect(p[0] * w * 0.42 - w * 0.13, p[1] * L - L * 0.1, w * 0.26, L * 0.2); });
    ctx.fillStyle = body;
    ctx.fillRect(-w / 2, -L / 2, w, L * 0.09); ctx.fillRect(-w * 0.42, L * 0.4, w * 0.84, L * 0.1);
    ctx.beginPath(); ctx.moveTo(-w * 0.09, -L / 2); ctx.lineTo(w * 0.09, -L / 2); ctx.lineTo(w * 0.24, L * 0.02); ctx.lineTo(w * 0.15, L * 0.44); ctx.lineTo(-w * 0.15, L * 0.44); ctx.lineTo(-w * 0.24, L * 0.02); ctx.closePath(); ctx.fill();
    ctx.fillStyle = line; ctx.beginPath(); ctx.arc(0, L * 0.02, w * 0.1, 0, 7); ctx.fill();
    ctx.restore();
  }
  function line(i, now, color, width, cut) {
    ctx.beginPath(); var on = false, k, g, x;
    for (k = 0; k < hist.length; k++) {
      x = geo.road - 6 - (now - hist[k].t) * geo.lap; if (x < -40) continue;
      g = hist[k].g[i]; if (cut && (g < -6 || g > 30)) { on = false; continue; }
      if (on) ctx.lineTo(x, Y(g)); else ctx.moveTo(x, Y(g)); on = true;
    }
    g = race.cars[i].lag - race.rival.lag; if (on) ctx.lineTo(geo.road - 6, Y(g));
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = ctx.lineCap = 'round'; ctx.stroke();
  }
  function text(s, x, y, color, align, bold) {
    ctx.font = (bold ? '600 ' : '400 ') + '12px ' + colors.mono; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeStyle = colors['--surface']; ctx.strokeText(s, x, y); ctx.fillStyle = color; ctx.fillText(s, x, y);
  }
  function lane(c) { // 0 on the road, 1 in the pit lane
    if (!c.pit) return 0;
    var p = 1 - c.pit / c.pitLoss; return Math.min(1, p / 0.15, (1 - p) / 0.15);
  }
  function draw() {
    var G = geo, i, y, L = Math.min(38, G.s * 1.7), now = race ? race.t : 0;
    ctx.setTransform(G.d, 0, 0, G.d, 0, 0); ctx.clearRect(0, 0, G.w, G.h);
    // gap axis
    ctx.lineWidth = 1; ctx.strokeStyle = colors['--rule'];
    for (i = 5; i <= 25; i += 5) {
      y = Math.round(Y(i)) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(G.road, y); ctx.stroke();
      if (i === 5 || i === 20) text(i + TX.axis, 12, y, colors['--ink-muted']);
    }
    // road and pit lane
    ctx.fillStyle = colors['--ground']; ctx.fillRect(G.road, 0, G.roadW, G.h); ctx.fillRect(G.pitX, 0, G.pitW, G.h);
    ctx.fillStyle = colors['--ink']; ctx.fillRect(G.road, 0, 2, G.h); ctx.fillRect(G.road + G.roadW - 2, 0, 2, G.h); ctx.fillRect(G.pitX, 0, 2, G.h);
    ctx.setLineDash([16, 20]); ctx.lineDashOffset = -(still && still.matches ? 0 : (scroll * 340) % 36);
    ctx.strokeStyle = colors['--ink-muted']; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(G.road + G.roadW / 2, -40); ctx.lineTo(G.road + G.roadW / 2, G.h); ctx.stroke(); ctx.setLineDash([]);
    if (!race) return;

    var you = race.you, rival = race.rival, xl = G.road + G.roadW * 0.27, xr = G.road + G.roadW * 0.73, xp = G.pitX + G.pitW / 2;
    ctx.globalAlpha = 0.45; for (i = 2; i < race.cars.length; i++) line(i, now, colors['--ink-muted'], 2, true); ctx.globalAlpha = 1;
    line(0, now, colors['--ink-muted'], 5); line(1, now, colors.you, 5);
    for (i = 2; i < race.cars.length; i++) carAt(xl, Y(race.cars[i].lag - rival.lag), L, colors['--ink-muted'], colors['--ink-muted']);
    carAt(xl + (xp - xl) * lane(rival), Y(0), L, colors['--ink'], colors['--ink-muted']);
    var g = you.lag - rival.lag, k;
    if (!you.stops && !rival.stops) {
      var ok = race.clear(), c = ok ? colors.ok : colors.you; y = Y(g + PIT);
      ctx.setLineDash([6, 5]); ctx.strokeStyle = c; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(G.road - G.lap * 2.2, y); ctx.lineTo(G.road + G.roadW * 0.5, y); ctx.stroke(); ctx.setLineDash([]);
      carAt(xr, y, L, c, c, true);
      text(TX.here + (G.w < 600 ? '' : ': ' + (ok ? TX.clear : TX.busy)), G.road - 10, y - 13, c, 'right', true);
      if (G.w < 600) text(ok ? TX.clear : TX.busy, G.road - 10, y + 13, c, 'right', true);
    }
    k = lane(you); carAt(xr + (xp - xr) * k, Y(g), L, colors.you, colors['--ink']);
    var up = g < 0 ? -1 : 1; // labels on the outer side of each line
    text(TX.rival, G.road - 12, Y(0) - 15 * up, colors['--ink'], 'right', true);
    text(TX.you, G.road - 12, Y(g) + 15 * up, colors.you, 'right', true);
  }

  // ── DOM ──
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function build() {
    dlg = el('dialog', 'pend uc'); dlg.setAttribute('aria-labelledby', 'ucTitle');
    var head = el('div', 'pend__head'), brand = el('a', 'pend__brand', ICON + '<span>Undercut</span>');
    brand.href = SITE; brand.setAttribute('aria-label', TX.brand); head.appendChild(brand);
    head.appendChild(el('h2', 'pend__title', TX.title)).id = 'ucTitle';
    var tools = el('div', 'pend__tools'), cb = el('button', 'pend__btn pend__close', '<span aria-hidden="true">×</span>');
    cb.type = 'button'; cb.setAttribute('aria-label', TX.close); cb.addEventListener('click', close);
    tools.appendChild(cb); head.appendChild(tools); dlg.appendChild(head);

    var stage = el('div', 'pend__stage');
    cv = el('canvas'); cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', TX.canvas); stage.appendChild(cv);
    stats = el('dl', 'uc__stats', '<div><dt>' + TX.gap + '</dt><dd></dd></div><div><dt>' + TX.gain + '</dt><dd></dd></div>');
    gapOut = stats.children[0].lastChild; gainBox = stats.children[1]; gainOut = gainBox.lastChild; stats.hidden = true; stage.appendChild(stats);
    card = el('div', 'uc__card', '<p class="pend__cta-title"></p><p class="pend__cta-body"></p><p class="uc__score"></p>' +
      '<div class="pend__cta-actions"><button type="button" class="hp-btn hp-btn--primary hp-btn--sm"><span></span></button>' +
      '<a class="hp-btn hp-btn--sm" href="' + SITE + '"><span>' + TX.site + '</span>' + ARROW + '</a></div>');
    card.setAttribute('aria-live', 'polite');
    cardT = card.children[0]; cardB = card.children[1]; cardS = card.children[2]; goB = card.querySelector('button'); siteA = card.querySelector('a');
    goB.addEventListener('click', begin); stage.appendChild(card); dlg.appendChild(stage);

    var bar = el('div', 'pend__bar'), say = el('div', 'uc__say');
    msg = el('p', 'uc__msg'); msg.setAttribute('aria-live', 'polite'); say.appendChild(msg); say.appendChild(el('p', 'pend__hint', TX.note)); bar.appendChild(say);
    pitB = el('button', 'uc__pit', '<span>' + TX.pit + '</span><kbd>' + TX.key + '</kbd>'); pitB.type = 'button'; pitB.disabled = true;
    pitB.addEventListener('click', callPit); bar.appendChild(pitB); dlg.appendChild(bar);
    document.body.appendChild(dlg); ctx = cv.getContext('2d');

    dlg.addEventListener('close', onClosed);
    dlg.addEventListener('click', function (e) { if (e.target === dlg) close(); }); // backdrop
    // keep page handlers (corridor wheel and keys) out while the demo is open
    dlg.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    dlg.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') e.stopPropagation();
      if (e.code === 'Space' && running && !(e.target.closest && e.target.closest('.pend__head'))) { e.preventDefault(); if (!e.repeat) callPit(); }
    });
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    var real = Math.min(0.05, (now - last) / 1000 || 0); last = now;
    if (running) { advance(real); draw(); }
  }
  function open() {
    if (!dlg) build();
    prevOverflow = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';
    race = null; running = false; stats.hidden = true; say(''); pitB.disabled = true; pitB.firstChild.textContent = TX.pit;
    dlg.showModal(); showCard(TX.startT, TX.startB, '', TX.start); sizeAll();
    window.addEventListener('resize', sizeAll);
    themeObs = new MutationObserver(function () { requestAnimationFrame(sizeAll); });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function close() { if (dlg && dlg.open) dlg.close(); }
  function onClosed() {
    cancelAnimationFrame(raf); clearTimeout(focusT); running = false;
    window.removeEventListener('resize', sizeAll); if (themeObs) themeObs.disconnect();
    document.documentElement.style.overflow = prevOverflow;
  }

  window.UndercutDemo = { open: open };
})();
