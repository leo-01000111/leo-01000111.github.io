#!/usr/bin/env node
/* Test every answer key in korepetycje/karty/sheets/*.json against the real checker
 * (korepetycje/karty/karty.js). A key must pass its own check as 'ok'. For expr keys
 * this also proves the key is in final form (no negative exponents, each variable once).
 * Optional per-answer "tests": [{"in": "...", "expect": "ok|form|bad|error"}] are run too.
 * Exit code 1 on any failure. Run: node scripts/check_karty.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('../korepetycje/karty/karty.js');

const dir = path.join(__dirname, '..', 'korepetycje', 'karty', 'sheets');
let bad = 0, n = 0;
const L = 'abcdefghijklmnopqrstuvwxyz';

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
  const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  s.tasks.forEach((t, ti) => t.parts.forEach((p, pi) => (p.answers || []).forEach((a, ai) => {
    const where = `${f} zad. ${ti + 1}${L[pi]}) answer ${ai + 1}`;
    const run = (input, expect) => {
      n++;
      let r;
      try { r = K.Check[a.type](a, input); } catch (e) { r = { s: 'crash: ' + e.message }; }
      if (r.s !== expect) { bad++; console.error(`FAIL ${where}: input ${JSON.stringify(input)} -> ${r.s}, expected ${expect}`); }
    };
    if (a.type === 'num') [].concat(a.key).forEach((k) => run(String(k), 'ok'));
    else if (a.type === 'expr' || a.type === 'pow' || a.type === 'sci') run(a.key, 'ok');
    else if (a.type === 'choice') run(String(a.key), 'ok');
    else if (a.type === 'order') run(a.key.join(','), 'ok');
    else if (a.type === 'interval') run(a.key, 'ok');
    else if (a.type === 'set') run(a.key.join('; ') || '∅', 'ok');
    (a.tests || []).forEach((tc) => run(tc.in, tc.expect));
  })));
}

/* engine self-tests */
const self = [
  ['num', { key: '27/8' }, '3,375', 'ok'], ['num', { key: '27/8' }, '27/8', 'ok'], ['num', { key: '-1/2' }, '−0,5', 'ok'],
  ['num', { key: '1.5' }, '1 1/2', 'ok'], ['num', { key: '3200000' }, '3 200 000', 'ok'], ['num', { key: '8' }, '8 km', 'ok'],
  ['num', { key: '27/8' }, '(2/3)^-3', 'form'], ['num', { key: '4' }, '5', 'bad'], ['num', { key: '4' }, 'abc', 'error'],
  ['num', { key: '84.5', rtol: 0.02 }, '85', 'ok'], ['num', { key: '84.5', rtol: 0.02 }, '80', 'bad'],
  ['expr', { key: 'x/y^2' }, 'x*y^-2', 'form'], ['expr', { key: 'x/y^2' }, 'x/y^2', 'ok'], ['expr', { key: 'a^7' }, 'a^5*a^-2*a^4', 'form'],
  ['expr', { key: 'a^5/(2b^5)' }, 'a^5/(2*b^5)', 'ok'], ['expr', { key: 'a^7' }, 'a^6', 'bad'], ['expr', { key: 'y^8/(2x)' }, '0.5y^8/x', 'ok'],
  ['pow', { key: '2^7' }, '2^7', 'ok'], ['pow', { key: '2^7' }, '128', 'form'], ['pow', { key: '2^7' }, '4^3*2', 'form'], ['pow', { key: '5^3' }, '5^(3)', 'ok'],
  ['sci', { key: '4,7*10^-4' }, '4,7·10^-4', 'ok'], ['sci', { key: '4,7*10^-4' }, '0,00047', 'form'], ['sci', { key: '4,7*10^-4' }, '47*10^-5', 'form'],
  ['sci', { key: '5*10^2' }, '5*10^2 s', 'ok'], ['sci', { key: '4,7*10^-4' }, '4,7*10^4', 'bad'],
  // π, √, trig
  ['num', { key: 'pi/2' }, 'π/2', 'ok'], ['num', { key: 'pi/2' }, 'pi/2 rad', 'ok'], ['num', { key: 'pi/2' }, '1,57', 'bad'],
  ['num', { key: 'pi/2', rtol: 0.01 }, '1,57', 'ok'], ['num', { key: '2*sqrt(3)' }, '2√3', 'ok'], ['num', { key: '2*sqrt(3)' }, '2', 'bad'],
  ['num', { key: '4*pi' }, '4π s', 'ok'], ['num', { key: '0.5' }, 'sin(π/6)', 'ok'], ['num', { key: '8' }, '2^3', 'form'],
  ['expr', { key: '0.03*sin(pi*t+pi/6)' }, 'x(t) = 0,03sin(πt+π/6)', 'ok'], ['expr', { key: '0.03*sin(pi*t+pi/6)' }, '0,03cos(πt-π/3)', 'ok'],
  ['expr', { key: '0.03*sin(pi*t+pi/6)' }, '0,03sin(πt)', 'bad'], ['expr', { key: '-0.4*pi^2*cos(2*pi*t)' }, 'a(t)=-0,4π^2cos(2πt)', 'ok'],
  ['expr', { key: '2*cos(4*t)' }, '2cos4t', 'bad'],
  ['expr', { key: '0.03*pi*cos(pi*t)', rtol: 0.01 }, '0,0942cos(πt)', 'ok'], ['expr', { key: '0.03*pi*cos(pi*t)', rtol: 0.01 }, '0,09cos(πt)', 'bad'],
  ['expr', { key: '0.03*pi*cos(pi*t)', rtol: 0.01 }, '0,03πcos(πt)', 'ok'],
  // interval
  ['interval', { key: '(-inf;-2)u<3;inf)' }, '(−∞, −2) ∪ ⟨3, +∞)', 'ok'], ['interval', { key: '(-inf;-2)u<3;inf)' }, 'x∈(-oo;-2) U [3;+inf)', 'ok'],
  ['interval', { key: '(-inf;-2)u<3;inf)' }, '<3;inf)u(-inf;-2)', 'ok'], ['interval', { key: '(-inf;-2)u<3;inf)' }, '(-inf;-2>u<3;inf)', 'bad'],
  ['interval', { key: '(-inf;-2)u<3;inf)' }, '(-inf;-2)u(3;inf)', 'bad'], ['interval', { key: '(-inf;-2)u<3;inf)' }, '(-inf;2)u<3;inf)', 'bad'],
  ['interval', { key: '<1;5>' }, '[1, 5]', 'ok'], ['interval', { key: '<1;5>' }, '<1;3>u<3;5>', 'ok'], ['interval', { key: '<1;5>' }, '<1;3)u(3;5>', 'bad'],
  ['interval', { key: '(1/2;3,5)' }, '(0,5; 7/2)', 'ok'], ['interval', { key: '(-sqrt(2);sqrt(2))' }, '(-√2; √2)', 'ok'],
  ['interval', { key: 'R' }, '(-inf;inf)', 'ok'], ['interval', { key: 'R\\{2}' }, '(-inf;2)u(2;inf)', 'ok'], ['interval', { key: 'R\\{2}' }, 'R', 'bad'],
  ['interval', { key: '∅' }, 'brak', 'ok'], ['interval', { key: '{2}' }, '<2;2>', 'ok'], ['interval', { key: '{-1;2}' }, '{2;-1}', 'ok'],
  ['interval', { key: '(-inf;1)u(5;inf)' }, '<-inf;1)u(5;inf)', 'bad'], ['interval', { key: '<3;inf)' }, '<3;inf>', 'bad'],
  ['interval', { key: '(-inf;-2)u<3;inf)' }, 'abc', 'error'], ['interval', { key: '(-inf;-2)u<3;inf)' }, '(-2,5,3)', 'error'],
  // set
  ['set', { key: ['-2', '3'] }, '3; -2', 'ok'], ['set', { key: ['-2', '3'] }, 'x1 = -2 lub x2 = 3', 'ok'], ['set', { key: ['-2', '3'] }, '{-2; 3}', 'ok'],
  ['set', { key: ['-2', '3'] }, '-2', 'bad'], ['set', { key: ['-2', '3'] }, '-2; 3; 4', 'bad'], ['set', { key: ['-2', '3'] }, '-2, 3', 'ok'],
  ['set', { key: ['2.5'] }, '2,5', 'ok'], ['set', { key: ['1-sqrt(2)', '1+sqrt(2)'] }, '1+√2; 1-√2', 'ok'],
  ['set', { key: [] }, '∅', 'ok'], ['set', { key: [] }, '0', 'bad'], ['set', { key: ['0'] }, '0', 'ok'], ['set', { key: ['2'] }, '2; 2', 'ok'],
  ['set', { key: ['-2', '3'] }, 'abc', 'error'],
];
for (const [type, ans, input, expect] of self) {
  n++;
  const r = K.Check[type](ans, input);
  if (r.s !== expect) { bad++; console.error(`FAIL engine ${type} key ${ans.key}: ${JSON.stringify(input)} -> ${r.s}, expected ${expect}`); }
}

console.log(`check_karty: ${n - bad}/${n} checks passed`);
process.exit(bad ? 1 : 0);
