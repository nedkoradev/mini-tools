import test from 'node:test';
import assert from 'node:assert/strict';
import {solve, validate, fits} from '../solver.mjs';
import {solveV016} from '../legacy-v016.mjs';
import {DATASETS, toPanels} from '../datasets.mjs';

const area = (w, d, h, support = 0.8, rotate = true) => ({w, d, h, support, rotate});
const heights = r => r.bins.map(b => Math.max(...b.map(p => p.z + p.h)));
const key = r => [r.bins.length, Math.max(0, ...heights(r)), heights(r).reduce((a, b) => a + b, 0)];
const notWorse = (a, b) => {
  const x = key(a), y = key(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return true;
};
const lyulin = toPanels(DATASETS.lyulin.panels);

function check(panels, A, r) {
  const good = panels.filter(p => fits(p, A));
  assert.deepEqual(validate(r.bins, good, A), []);
  assert.equal(r.bins.flat().length + r.bad.length, panels.length);
  for (const p of r.bins.flat()) assert.ok(Number.isInteger(p.x) && Number.isInteger(p.y) && Number.isInteger(p.z), 'whole mm');
}

test('all data sets give valid plans', () => {
  for (const [name, set] of Object.entries(DATASETS)) {
    const panels = toPanels(set.panels);
    for (const A of [area(1200, 800, 800), area(1600, 800, 600, 1, false)]) {
      const r = solve(panels, A, {effort: 'quick', maxMs: 1500});
      check(panels, A, r);
      assert.ok(r.bins.length >= 1 || !panels.some(p => fits(p, A)), name);
    }
  }
});

test('Lyulin 1200×800×800 fits in one load', () => {
  const A = area(1200, 800, 800);
  const r = solve(lyulin, A, {effort: 'standard'});
  check(lyulin, A, r);
  assert.equal(r.bins.length, 1);
  assert.equal(r.bad.length, 7);
  assert.ok(heights(r)[0] <= 560, 'height ' + heights(r)[0]);
});

test('a wider area keeps a still valid earlier plan', () => {
  const small = area(1200, 800, 800);
  const before = solve(lyulin, small, {effort: 'quick'});
  for (const w of [1300, 1600]) {
    const A = area(w, 800, 800);
    const r = solve(lyulin, A, {effort: 'quick', seed: 5, candidates: [before.bins]});
    check(lyulin, A, r);
    // 1600 lets the 1553/1546 mm panels in; the plan still may not need more loads.
    assert.ok(r.bins.length <= before.bins.length, `${w}: ${r.bins.length} > ${before.bins.length}`);
    if (r.bad.length === before.bad.length) assert.ok(notWorse(r, before), `${w}: ${key(r)} worse than ${key(before)}`);
  }
});

test('improving never replaces a plan with a worse one', () => {
  const A = area(1200, 800, 800);
  let cur = solve(lyulin, A, {effort: 'quick'});
  for (const seed of [2, 3]) {
    const next = solve(lyulin, A, {effort: 'quick', seed, candidates: [cur.bins]});
    check(lyulin, A, next);
    assert.ok(notWorse(next, cur));
    cur = next;
  }
});

test('the search is deterministic and independent of input order', () => {
  const A = area(1200, 800, 800);
  const a = solve(lyulin, A, {effort: 'quick'});
  const b = solve([...lyulin].reverse(), A, {effort: 'quick'});
  assert.deepEqual(a.bins, b.bins);
});

test('the v0.16 baseline still produces valid plans', () => {
  const A = area(1200, 800, 800);
  const r = solveV016(lyulin, A);
  check(lyulin, A, r);
});
