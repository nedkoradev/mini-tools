import {validate, metrics, fits, SOLVER_VERSION} from './solver.mjs';
import {DATASETS, toPanels} from './datasets.mjs';
import {LoadView, colorFor, THICK_COLORS} from './view3d.mjs';
import {readCutList} from './xlsx.mjs';

const $ = id => document.getElementById(id);
const ALGO = {v1: 'Нов v' + SOLVER_VERSION, v016: 'Стар v0.16'};
const EFFORT = {quick: 'бързо', standard: 'стандартно', intensive: 'интензивно'};

let panels = [];
let datasetKey = 'lyulin';
let runs = [];
let runSeq = 0;
let seed = 1;
let worker = null;
let pending = null;

// ---- data ---------------------------------------------------------------

for (const [k, v] of Object.entries(DATASETS)) $('dataset').add(new Option(v.name, k));
$('dataset').add(new Option('Собствени данни', 'custom'));

function setPanels(list, key) {
  panels = list;
  datasetKey = key;
  runs = [];
  const t = new Map();
  for (const p of panels) t.set(p.h, (t.get(p.h) || 0) + 1);
  $('dataInfo').textContent = panels.length + ' детайла · дебелини: ' + [...t].sort((a, b) => a[0] - b[0]).map(([h, n]) => h + ' мм × ' + n).join(', ');
  renderRuns();
  schedule(0);
}

$('dataset').onchange = () => {
  const k = $('dataset').value;
  if (k === 'custom') { $('customBox').open = true; return; }
  if (xlsxSets.has(k)) { setPanels(toPanels(xlsxSets.get(k)), k); return; }
  setPanels(toPanels(DATASETS[k].panels), k);
};

$('useCustom').onclick = () => {
  const list = [];
  for (const raw of $('custom').value.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const f = line.split(/[;\t,]/).map(s => s.trim());
    const nums = f.slice(1).map(Number);
    const [a, b, h, n = 1] = nums;
    if (![a, b, h, n].every(v => Number.isInteger(v) && v > 0)) {
      $('status').textContent = 'Невалиден ред: ' + line;
      return;
    }
    for (let i = 0; i < n; i++) list.push([n > 1 ? f[0] + '-' + (i + 1) : f[0], a, b, h]);
  }
  if (!list.length) { $('status').textContent = 'Няма въведени детайли'; return; }
  $('dataset').value = 'custom';
  setPanels(toPanels(list), 'custom:' + Date.now());
};

$('xlsx').onchange = async () => {
  const file = $('xlsx').files[0];
  if (!file) return;
  try {
    const r = await readCutList(await file.arrayBuffer());
    if (!r.panels.length) throw new Error('Няма редове с размери');
    const key = 'xlsx:' + file.name;
    let opt = [...$('dataset').options].find(o => o.value === key);
    if (!opt) $('dataset').add(opt = new Option('XLSX: ' + file.name, key));
    xlsxSets.set(key, r.panels);
    $('dataset').value = key;
    setPanels(toPanels(r.panels), key);
    $('dataInfo').textContent += ` · от ред ${r.header + 1}` + (r.skipped.length ? ` · пропуснати редове без размери: ${r.skipped.join(', ')}` : '');
  } catch (e) {
    $('status').textContent = 'XLSX: ' + (e.message || e);
  } finally {
    $('xlsx').value = '';
  }
};
const xlsxSets = new Map();

function readArea() {
  const v = ['W', 'D', 'H'].map(id => Number($(id).value));
  if (!v.every(x => Number.isInteger(x) && x > 0)) return null;
  return {w: v[0], d: v[1], h: v[2], support: Number($('support').value) / 100, rotate: $('rotate').checked};
}
const areaKey = a => [a.w, a.d, a.h, a.support, a.rotate].join('|');

// ---- runs ---------------------------------------------------------------

function busy(on, text = '') {
  for (const id of ['run', 'improve', 'compare']) $(id).disabled = on;
  $('stop').disabled = !on;
  $('prog').hidden = !on;
  if (!on) $('prog').value = 0;
  $('status').textContent = text;
}

function stop() {
  if (worker) { worker.terminate(); worker = null; }
  clearTimeout(pending);
}

function launch(algo, effort, area, opts = {}) {
  stop();
  return new Promise(resolve => {
    worker = new Worker(new URL('./worker.mjs', import.meta.url), {type: 'module'});
    busy(true, (algo === 'v1' ? 'Изчисляване' : 'Изчисляване със стария алгоритъм') + '…');
    worker.onmessage = ({data}) => {
      if (data.type === 'progress') {
        if (data.iters) $('prog').value = data.it / data.iters;
        $('status').textContent = `Търсене… ${data.loads} товар(а), най-висок ${data.height} мм`;
        return;
      }
      worker.terminate();
      worker = null;
      if (data.type === 'error') { busy(false, 'Грешка: ' + data.message); resolve(null); return; }
      const run = addRun(algo, effort, area, data.result, data.ms, opts.note);
      busy(false, opts.done ? opts.done(run) : 'Готово за ' + fmtMs(data.ms));
      resolve(run);
    };
    worker.onerror = e => { worker = null; busy(false, 'Грешка: ' + (e.message || 'worker')); resolve(null); };
    worker.postMessage({algo, effort, area, panels, seed: opts.seed ?? 1, candidates: opts.candidates || []});
  });
}

function fmtMs(ms) {
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s';
}

function addRun(algo, effort, area, result, ms, note) {
  const good = panels.filter(p => fits(p, area));
  const errors = validate(result.bins, good, area);
  const m = metrics(result.bins, area);
  const run = {id: ++runSeq, algo, effort, area, result, ms, m, errors, note};
  runs.push(run);
  renderRuns();
  selectInViews(run);
  return run;
}

function score(r) {
  return [r.result.bins.length, Math.max(0, ...r.m.map(x => x.height)), r.m.reduce((s, x) => s + x.height, 0)];
}
function better(a, b) {
  const x = score(a), y = score(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}
function bestFor(area) {
  let best = null;
  for (const r of runs) if (areaKey(r.area) === areaKey(area) && !r.errors.length && r.result.bad.length === panels.filter(p => !fits(p, area)).length && (!best || better(r, best))) best = r;
  return best;
}
// All earlier plans for this panel set; the solver keeps those still valid.
function candidates() {
  return runs.filter(r => !r.errors.length).map(r => r.result.bins);
}

const pct = v => Math.round(v * 100) + '%';
function renderRuns() {
  const body = $('runs').tBodies[0];
  body.replaceChildren();
  const area = readArea();
  const best = area && bestFor(area);
  for (const r of [...runs].reverse()) {
    const tr = body.insertRow();
    if (r === best) tr.className = 'best';
    const a = r.area;
    const cells = [
      '#' + r.id,
      ALGO[r.algo] + (r.algo === 'v1' ? ' · ' + EFFORT[r.effort] : '') + (r.note ? ' · ' + r.note : ''),
      `${a.w}×${a.d}×${a.h} / ${pct(a.support)}${a.rotate ? '' : ' · без завъртане'}`,
      r.result.bins.length,
      r.m.map(x => x.height).join(' + '),
      r.m.map(x => pct(x.fill)).join(' / '),
      r.m.map(x => pct(x.floorUse)).join(' / '),
      r.m.length ? pct(Math.min(...r.m.map(x => x.minSupport))) : '—',
      r.m.length ? pct(r.m.reduce((s, x) => s + x.avgSupport * x.count, 0) / r.m.reduce((s, x) => s + x.count, 0)) : '—',
      r.result.bad.length,
      fmtMs(r.ms),
      r.errors.length ? '✗ ' + r.errors[0] : '✓',
    ];
    for (const c of cells) tr.insertCell().textContent = c;
    tr.cells[11].className = r.errors.length ? 'err' : 'ok';
  }
  const last = best || runs.at(-1);
  $('summary').textContent = last
    ? `Най-добро за текущата площ: ${last.result.bins.length} товар(а) · височини ${last.m.map(x => x.height).join(' + ')} мм · ${last.result.bins.flat().length} подредени · ${last.result.bad.length} извън габаритите (${ALGO[last.algo]})`
    : 'Няма резултат';
  for (const v of views) v.fill();
}

// ---- views --------------------------------------------------------------

class ViewPanel {
  constructor(host, title) {
    host.innerHTML = `<div class="bar"><b>${title}</b><select class="run"></select><select class="load"></select></div>
      <div class="bar"><button data-v="iso">3D</button><button data-v="front">Отпред</button><button data-v="side">Отстрани</button><button data-v="top">Отгоре</button><button data-v="back">Отзад</button></div>
      <div class="canvas"></div><p class="dims"></p>
      <div class="legend">${Object.entries(THICK_COLORS).map(([h, c]) => `<span><i style="background:#${c.toString(16).padStart(6, '0')}"></i>${h} мм</span>`).join('')}<span><i style="background:#c0392b"></i>използван габарит</span><span><i style="background:#3275b4"></i>допустим габарит</span></div>`;
    this.runSel = host.querySelector('.run');
    this.loadSel = host.querySelector('.load');
    this.dims = host.querySelector('.dims');
    this.view = new LoadView(host.querySelector('.canvas'));
    host.querySelectorAll('button[data-v]').forEach(b => { b.onclick = () => this.view.preset(b.dataset.v); });
    this.runSel.onchange = () => { this.fillLoads(); this.draw(); };
    this.loadSel.onchange = () => this.draw();
  }
  get run() {
    return runs.find(r => r.id === Number(this.runSel.value));
  }
  fill() {
    const keep = this.runSel.value;
    this.runSel.replaceChildren(...[...runs].reverse().map(r => new Option(`#${r.id} ${ALGO[r.algo]} · ${r.area.w}×${r.area.d}×${r.area.h} · ${r.result.bins.length} тов.`, r.id)));
    if (runs.some(r => String(r.id) === keep)) this.runSel.value = keep;
    this.fillLoads();
    this.draw();
  }
  fillLoads() {
    const keep = this.loadSel.value;
    const r = this.run;
    this.loadSel.replaceChildren(...(r ? r.result.bins.map((b, i) => new Option(`Товар ${i + 1} · ${b.length} бр. · ${r.m[i].height} мм`, i)) : []));
    if (r && keep < r.result.bins.length) this.loadSel.value = keep;
  }
  select(run) {
    this.runSel.value = run.id;
    this.fillLoads();
    this.loadSel.value = 0;
    this.draw();
  }
  draw() {
    const r = this.run;
    if (!r) { this.view.clear(); this.view.render(); this.dims.textContent = ''; if (this === views[0]) drawDetails(); return; }
    const i = Number(this.loadSel.value) || 0;
    const load = r.result.bins[i] || [];
    const m = r.m[i];
    this.view.show(load, r.area, this === views[0] ? currentLayer() : null);
    this.dims.textContent = m
      ? `Използвано X ${m.usedW} / ${r.area.w} · Y ${m.usedD} / ${r.area.d} · Z ${m.height} / ${r.area.h} мм · запълване ${pct(m.fill)} · под ${pct(m.floorUse)} · опора мин. ${pct(m.minSupport)}, ср. ${pct(m.avgSupport)} · център на тежестта ${Math.round(m.cog)} мм`
      : '';
    if (this === views[0]) drawDetails();
  }
}

const views = [];
for (const t of ['Изглед А', 'Изглед Б']) {
  const host = document.createElement('div');
  host.className = 'view';
  $('views').appendChild(host);
  views.push(new ViewPanel(host, t));
}

function selectInViews(run) {
  views[0].select(run);
  // View B shows the best other run, preferably the other algorithm on the same area.
  const other = [...runs].reverse().find(r => r !== run && areaKey(r.area) === areaKey(run.area) && r.algo !== run.algo) ||
    [...runs].reverse().find(r => r !== run);
  if (other) views[1].select(other);
}

function currentLayer() {
  const v = $('layer').value;
  return v === '' ? null : Number(v);
}

let detailsFor = null;
function drawDetails() {
  const r = views[0].run;
  const i = Number(views[0].loadSel.value) || 0;
  const load = r ? r.result.bins[i] || [] : [];
  const sig = r ? r.id + ':' + i : '';
  if (sig !== detailsFor) {
    detailsFor = sig;
    const levels = [...new Set(load.map(p => p.z))].sort((a, b) => a - b);
    $('layer').replaceChildren(...levels.map((z, k) => new Option(`Ниво ${k + 1} · Z = ${z} мм`, z)));
    $('rows').replaceChildren(table(load, true));
    $('bad').replaceChildren(table(r ? r.result.bad : [], false));
  }
  drawLayer(load, r ? r.area : null);
}

const byId = () => new Map(panels.map(p => [p.id, p]));
function table(list, placed) {
  const t = document.createElement('table');
  const map = byId();
  const head = t.createTHead().insertRow();
  for (const h of placed ? ['Етикет', 'A × B × дебелина', 'Положение X / Y / Z', 'Ориентация'] : ['Етикет', 'A × B × дебелина']) head.insertCell().textContent = h;
  for (const q of [...list].sort((a, b) => (a.z ?? 0) - (b.z ?? 0) || (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0))) {
    const p = map.get(q.id) || q;
    const row = t.insertRow();
    row.insertCell().textContent = p.label ?? q.id;
    row.insertCell().textContent = `${p.a} × ${p.b} × ${p.h}`;
    if (placed) {
      row.insertCell().textContent = `${q.x} / ${q.y} / ${q.z}`;
      row.insertCell().textContent = `${q.w} по X, ${q.d} по Y`;
    }
  }
  if (!list.length) t.insertRow().insertCell().textContent = '—';
  return t;
}

function drawLayer(load, area) {
  const c = $('top'), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  if (!area) return;
  const z = currentLayer() ?? 0;
  const k = Math.min((c.width - 60) / area.w, (c.height - 60) / area.d);
  const ox = 30, oy = 30;
  ctx.strokeStyle = '#456';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox, oy, area.w * k, area.d * k);
  const map = byId();
  for (const q of load.filter(q => q.z <= z && q.z + q.h > z)) {
    const X = ox + q.x * k, Y = oy + q.y * k, A = q.w * k, B = q.d * k;
    ctx.fillStyle = q.z === z ? '#' + colorFor(q.h).toString(16).padStart(6, '0') : '#dce3eb';
    ctx.fillRect(X, Y, A, B);
    ctx.strokeStyle = '#2c4a66';
    ctx.strokeRect(X, Y, A, B);
    ctx.save();
    ctx.beginPath();
    ctx.rect(X, Y, A, B);
    ctx.clip();
    ctx.fillStyle = '#123';
    ctx.font = '13px system-ui';
    ctx.fillText(map.get(q.id)?.label ?? q.id, X + 4, Y + 15);
    if (A > 70 && B > 34) ctx.fillText(`${q.w} × ${q.d}`, X + 4, Y + 30);
    ctx.restore();
  }
  // Supporting tops at this level (outline).
  if (z) {
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#c0392b';
    for (const q of load.filter(q => q.z + q.h === z)) ctx.strokeRect(ox + q.x * k, oy + q.y * k, q.w * k, q.d * k);
    ctx.setLineDash([]);
  }
  ctx.fillStyle = '#123';
  ctx.font = '13px system-ui';
  ctx.fillText(`X ${area.w} мм`, ox + area.w * k / 2 - 30, oy + area.d * k + 18);
  ctx.save();
  ctx.translate(ox - 10, oy + area.d * k / 2 + 30);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(`Y ${area.d} мм`, 0, 0);
  ctx.restore();
}
$('layer').onchange = () => views[0].draw();

// ---- actions ------------------------------------------------------------

function schedule(delay = 700) {
  stop();
  busy(false, delay ? 'Изчакване на новите размери…' : '');
  pending = setTimeout(() => $('run').click(), delay);
}
for (const id of ['W', 'D', 'H', 'support', 'rotate']) $(id).addEventListener('input', () => { renderRuns(); schedule(); });

$('run').onclick = () => {
  const area = readArea();
  if (!area) { $('status').textContent = 'Въведете положителни цели числа за размерите'; return; }
  launch('v1', $('effort').value, area, {seed: 1, candidates: candidates()});
};

$('improve').onclick = () => {
  const area = readArea();
  if (!area) return;
  const before = bestFor(area);
  seed += 1;
  launch('v1', 'intensive', area, {
    seed, candidates: candidates(), note: 'подобряване',
    done: run => {
      if (!before) return 'Готово';
      return better(run, before) ? `Подобрено: ${score(before)[1]} → ${score(run)[1]} мм (${run.result.bins.length} товар(а))`
        : 'Не е намерено по-добро решение; запазено е предишното (' + score(before)[1] + ' мм)';
    },
  });
};

$('compare').onclick = async () => {
  const area = readArea();
  if (!area) return;
  const effort = $('effort').value;
  const mine = runs.findLast(r => r.algo === 'v1' && r.effort === effort && areaKey(r.area) === areaKey(area)) ||
    await launch('v1', effort, area, {seed: 1});
  if (!mine) return;
  const old = await launch('v016', 'standard', area);
  if (old) {
    views[0].select(mine);
    views[1].select(old);
  }
};

$('stop').onclick = () => { stop(); busy(false, 'Спряно'); };
$('clear').onclick = () => { runs = []; renderRuns(); };
$('exp').onclick = () => {
  const r = views[0].run;
  if (!r) return;
  const map = byId();
  const out = {
    solver: ALGO[r.algo], effort: r.effort, area: r.area, metrics: r.m, valid: !r.errors.length,
    loads: r.result.bins.map(b => b.map(q => ({...q, label: map.get(q.id)?.label}))),
    outside: r.result.bad.map(q => ({...q, label: map.get(q.id)?.label})),
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], {type: 'application/json'}));
  a.download = 'transport-plan.json';
  a.click();
};

setPanels(toPanels(DATASETS.lyulin.panels), 'lyulin');
