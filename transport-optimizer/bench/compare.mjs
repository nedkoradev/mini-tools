// Comparison: Transport Lab v0.16 (standard and "improve") vs the new solver.
// Usage: node transport-optimizer/bench/compare.mjs [quick|standard|intensive ...] > results.md
import {solve, metrics, validate, fits} from '../solver.mjs';
import {solveV016} from '../legacy-v016.mjs';
import {DATASETS, toPanels} from '../datasets.mjs';

const efforts = process.argv.slice(2).length ? process.argv.slice(2) : ['quick', 'standard'];
const AREAS = {
  lyulin: [[1200, 800, 800], [1400, 800, 800], [1600, 800, 800], [1200, 1000, 800], [1600, 1200, 800], [2400, 1200, 800], [1200, 800, 600], [1200, 800, 800, 0.9], [1200, 800, 800, 1]],
  kitchen: [[1200, 800, 800], [2400, 1200, 1000]],
  wardrobe: [[2400, 1200, 800], [2500, 1300, 1000, 0.9]],
  small: [[1200, 800, 800], [2400, 1200, 1000, 0.9]],
  mixed: [[1200, 800, 800], [1600, 800, 600, 1, false]],
};

const pct = v => Math.round(v * 100) + '%';
function row(name, A, label, r, ms, panels) {
  const m = metrics(r.bins, A);
  const ok = validate(r.bins, panels.filter(p => fits(p, A)), A).length === 0;
  const hs = m.map(x => x.height);
  return `| ${name} | ${A.w}×${A.d}×${A.h} / ${pct(A.support)}${A.rotate ? '' : ' без завъртане'} | ${label} | ${r.bins.length} | ${hs.join(' + ')} | ${m.map(x => pct(x.fill)).join(' / ')} | ${m.map(x => pct(x.floorUse)).join(' / ')} | ${pct(Math.min(...m.map(x => x.minSupport)))} | ${r.bad.length} | ${(ms / 1000).toFixed(1)} s | ${ok ? '✓' : '✗'} |`;
}

console.log('| Набор | Площ / опора | Алгоритъм | Товари | Височини, мм | Запълване | Под | Мин. опора | Извън | Време | Валиден |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const [key, areas] of Object.entries(AREAS)) {
  const panels = toPanels(DATASETS[key].panels);
  for (const [w, d, h, support = 0.8, rotate = true] of areas) {
    const A = {w, d, h, support, rotate};
    for (const deep of [false, true]) {
      const t = Date.now();
      const r = solveV016(panels, A, deep);
      console.log(row(key, A, deep ? 'v0.16 подобри' : 'v0.16', r, Date.now() - t, panels));
    }
    for (const effort of efforts) {
      const t = Date.now();
      const r = solve(panels, A, {effort});
      console.log(row(key, A, 'v1 ' + effort, r, Date.now() - t, panels));
    }
  }
}
