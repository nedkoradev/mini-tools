// NED-IQ Transport Lab v1 solver.
// Flat panels on a deck: x = width (W), y = length (D), z = height (H).
// A panel lies flat; its thickness h is vertical. Rotation is 90° in plane.
// Objective (lexicographic): fewer loads, lower tallest load, lower sum of
// heights, lower centre of mass, better support.
// The search is deterministic for a given seed and effort.

export const SOLVER_VERSION = '1.0.0';

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function orients(a, b, rotate) {
  return rotate && a !== b ? [[a, b], [b, a]] : [[a, b]];
}

export function fits(p, area) {
  return p.h <= area.h && orients(p.a, p.b, area.rotate).some(([w, d]) => w <= area.w && d <= area.d);
}

function ov(ax, ay, aw, ad, b) {
  const dx = Math.min(ax + aw, b.x + b.w) - Math.max(ax, b.x);
  if (dx <= 0) return 0;
  const dy = Math.min(ay + ad, b.y + b.d) - Math.max(ay, b.y);
  return dy > 0 ? dx * dy : 0;
}

// Supported fraction of the footprint, 0 if the centre is not over a support.
export function supportRatio(x, y, w, d, sup) {
  const cx = x + w / 2, cy = y + d / 2;
  let centre = false, a = 0;
  for (const r of sup) {
    const o = ov(x, y, w, d, r);
    if (!o) continue;
    a += o;
    if (!centre && cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.d) centre = true;
  }
  return centre ? a / (w * d) : 0;
}

class Load {
  constructor(items = []) {
    this.items = items;
    this.dirty = true;
  }
  clone() {
    return new Load(this.items.map(p => ({...p})));
  }
  get height() {
    let h = 0;
    for (const p of this.items) if (p.z + p.h > h) h = p.z + p.h;
    return h;
  }
  tops() {
    if (this.dirty) {
      this._tops = new Map();
      for (const p of this.items) {
        const t = p.z + p.h;
        if (!this._tops.has(t)) this._tops.set(t, []);
        this._tops.get(t).push(p);
      }
      this._levels = [0, ...[...this._tops.keys()].sort((a, b) => a - b)];
      this.dirty = false;
    }
    return this._tops;
  }
  levels() {
    this.tops();
    return this._levels;
  }
  add(p) {
    this.items.push(p);
    this.dirty = true;
    if (this._free) {
      this._free.delete(p.z);
      this._free.delete(p.z + p.h);
    }
  }
  // Upper bound of free supported area at level z.
  free(z, A) {
    if (!this._free) this._free = new Map();
    let f = this._free.get(z);
    if (f !== undefined) return f;
    if (!z) {
      f = A.w * A.d;
      for (const p of this.items) if (p.z === 0) f -= p.w * p.d;
    } else {
      const sup = this.tops().get(z) || [];
      f = 0;
      for (const s of sup) f += s.w * s.d;
      for (const p of this.items) if (p.z === z) for (const s of sup) f -= ov(p.x, p.y, p.w, p.d, s);
    }
    this._free.set(z, f);
    return f;
  }
}

// Best position for a w×d×h panel resting at level z of a load. Returns
// {x, y, s} with s = contact score, or null.
function spotAt(load, w, d, h, z, A, S, P) {
  const W = A.w, D = A.d;
  if (w > W || d > D) return null;
  const sup = z ? load.tops().get(z) : null;
  if (z && !sup) return null;
  let bx0 = 0, bx1 = W, by0 = 0, by1 = D;
  if (z) {
    let a = 0;
    bx0 = Infinity; bx1 = -Infinity; by0 = Infinity; by1 = -Infinity;
    for (const r of sup) {
      a += r.w * r.d;
      if (r.x < bx0) bx0 = r.x;
      if (r.x + r.w > bx1) bx1 = r.x + r.w;
      if (r.y < by0) by0 = r.y;
      if (r.y + r.d > by1) by1 = r.y + r.d;
    }
    if (a < S * w * d || bx1 - bx0 < S * w || by1 - by0 < S * d) return null;
  }
  const mx = S * w, my = S * d;
  const band = [];
  for (const p of load.items) if (p.z < z + h && p.z + p.h > z) band.push(p);
  const dense = band.length + (sup ? sup.length : 0) > 24;
  const xs = new Set([0, W - w]), ys = new Set([0, D - d]);
  if (sup) for (const p of sup) { xs.add(p.x); xs.add(p.x + p.w - w); }
  for (const list of sup ? [sup, band] : [band]) {
    for (const p of list) {
      xs.add(p.x + p.w); xs.add(p.x - w);
      if (!dense) { xs.add(p.x); xs.add(p.x + p.w - w); ys.add(p.y); ys.add(p.y + p.d); ys.add(p.y - d); ys.add(p.y + p.d - d); }
    }
  }
  // Free area of each supporting top before this placement (for best fit).
  let free = null, floorFree = 0;
  if (P.waste) {
    if (z) {
      free = sup.map(s => {
        let f = s.w * s.d;
        for (const r of band) if (r.z === z) f -= ov(r.x, r.y, r.w, r.d, s);
        return f;
      });
    } else {
      floorFree = W * D;
      for (const r of band) if (r.z === 0) floorFree -= r.w * r.d;
    }
  }
  let best = null;
  const XS = [];
  for (const x of xs) if (x >= 0 && x + w <= W && Math.min(x + w, bx1) - Math.max(x, bx0) >= mx) XS.push(x);
  const okY = y => y >= 0 && y + d <= D && Math.min(y + d, by1) - Math.max(y, by0) >= my;
  // Few neighbours: every edge combination. Many: y only from the items in
  // this x strip (they are the only ones the panel can touch along y).
  let feasible = 0;
  const YS = dense ? null : [...ys].filter(okY);
  if (dense) XS.sort((a, b) => a - b);
  for (const x of XS) {
    if (dense && feasible >= 48) break;
    const col = [];
    for (const p of band) if (p.x < x + w && x < p.x + p.w) col.push(p);
    const supCol = [];
    if (sup) for (const p of sup) if (p.x < x + w && x < p.x + p.w) supCol.push(p);
    if (z && !supCol.length) continue;
    let ylist = YS;
    if (dense) {
      const yset = new Set([0, D - d]);
      for (const p of col) { yset.add(p.y + p.d); yset.add(p.y - d); }
      for (const p of supCol) { yset.add(p.y); yset.add(p.y + p.d - d); }
      ylist = [...yset].filter(okY);
    }
    for (const y of ylist) {
      let hit = false;
      for (const p of col) if (p.y < y + d && y < p.y + p.d) { hit = true; break; }
      if (hit) continue;
      let sr = 1;
      if (z) {
        sr = supportRatio(x, y, w, d, supCol);
        if (sr < S) continue;
      }
      feasible++;
      // Contact: walls, side neighbours in the band, flush tops.
      let touch = (x === 0 ? d : 0) + (x + w === W ? d : 0) + (y === 0 ? w : 0) + (y + d === D ? w : 0);
      let flush = 0;
      for (const p of band) {
        let l = 0;
        if (p.x + p.w === x || x + w === p.x) l += Math.max(0, Math.min(y + d, p.y + p.d) - Math.max(y, p.y));
        if (p.y + p.d === y || y + d === p.y) l += Math.max(0, Math.min(x + w, p.x + p.w) - Math.max(x, p.x));
        if (l) {
          touch += l;
          if (p.z + p.h === z + h) flush += l;
        }
      }
      let waste = 0;
      if (P.waste) {
        if (z) {
          let left = 0, any = 0;
          for (let i = 0; i < sup.length; i++) {
            const o = ov(x, y, w, d, sup[i]);
            if (o) { left += free[i] - o; any++; }
          }
          waste = left / (W * D);
        } else waste = P.floor * (floorFree - w * d) / (W * D);
      }
      const s = touch + P.flush * flush + P.sup * sr * (w + d) - P.corner * (x + y) - P.waste * waste - P.zpen * z;
      if (!best || s > best.s) best = {x, y, s};
    }
  }
  return best;
}

function key(p) {
  return p.a + 'x' + p.b + 'x' + p.h;
}

// Level-first construction: at the lowest level with free supported space,
// place the remaining panel with the best weighted area + contact score.
function fillLF(loads, rem, A, cap, S, P, maxLoads) {
  rem = rem.slice();
  for (let li = 0; rem.length; li++) {
    if (li >= maxLoads) return {loads, rem};
    if (!loads[li]) loads[li] = new Load();
    const load = loads[li];
    const dead = new Map();
    while (rem.length) {
      let pick = null;
      let minArea = Infinity;
      // Unique panel types × orientations, by decreasing score upper bound.
      const cands = [];
      const seen = new Set();
      for (let i = 0; i < rem.length; i++) {
        const q = rem[i];
        const k = key(q);
        if (seen.has(k)) continue;
        seen.add(k);
        if (q.a * q.b < minArea) minArea = q.a * q.b;
        const rw = P.rho ? Math.exp(-P.rho * q.rank) : 1;
        for (const [w, d] of orients(q.a, q.b, A.rotate)) {
          const base = w * d * q.wt * rw;
          cands.push({i, k, w, d, h: q.h, base, ub: base + P.lambda * (2 * (w + d) * (1 + P.flush) + P.sup * (w + d))});
        }
      }
      cands.sort((a, b) => b.ub - a.ub);
      for (const z of load.levels()) {
        if (z >= cap || load.free(z, A) < S * minArea) continue;
        let deadz = dead.get(z);
        if (!deadz) dead.set(z, deadz = new Set());
        for (const c of cands) {
          if (pick && c.ub <= pick.score) break;
          if (deadz.has(c.k + ':' + c.w)) continue;
          if (z + c.h > cap) { deadz.add(c.k + ':' + c.w); continue; }
          const sp = spotAt(load, c.w, c.d, c.h, z, A, S, P);
          if (!sp) { deadz.add(c.k + ':' + c.w); continue; }
          const score = c.base + P.lambda * sp.s;
          if (!pick || score > pick.score) pick = {i: c.i, x: sp.x, y: sp.y, z, w: c.w, d: c.d, score};
        }
        if (pick) break;
      }
      if (!pick) break;
      const q = rem[pick.i];
      rem.splice(pick.i, 1);
      const placed = {id: q.id, a: q.a, b: q.b, h: q.h, x: pick.x, y: pick.y, z: pick.z, w: pick.w, d: pick.d};
      load.add(placed);
      dead.delete(placed.z + placed.h);
    }
    if (!load.items.length) return {loads: loads.filter(l => l.items.length), rem};
  }
  return {loads, rem};
}

// Panel-first construction: each panel in order takes the lowest feasible
// level (first-fit over loads), then the best contact position.
function fillPF(loads, rem, A, cap, S, P, maxLoads) {
  const left = [];
  for (const q of rem) {
    let done = false;
    for (let li = 0; li < maxLoads && !done; li++) {
      if (!loads[li]) loads[li] = new Load();
      const load = loads[li];
      let pick = null;
      const need = S * q.a * q.b;
      for (const z of load.levels()) {
        if (z + q.h > cap) break;
        if (load.free(z, A) < need) continue;
        for (const [w, d] of orients(q.a, q.b, A.rotate)) {
          const sp = spotAt(load, w, d, q.h, z, A, S, P);
          if (sp && (!pick || sp.s > pick.s)) pick = {...sp, z, w, d};
        }
        if (pick && P.lowest) break;
      }
      if (pick) {
        load.add({id: q.id, a: q.a, b: q.b, h: q.h, x: pick.x, y: pick.y, z: pick.z, w: pick.w, d: pick.d});
        done = true;
      }
    }
    if (!done) left.push(q);
  }
  return {loads: loads.filter(l => l.items.length), rem: left};
}

function fill(kind, loads, rem, A, cap, S, P, maxLoads = Infinity) {
  return (kind === 'PF' ? fillPF : fillLF)(loads, rem, A, cap, S, P, maxLoads);
}

// ---- evaluation --------------------------------------------------------

function evaluate(loads) {
  let maxH = 0, sumH = 0, energy = 0, minVol = Infinity;
  for (const l of loads) {
    const h = l.height;
    maxH = Math.max(maxH, h);
    sumH += h;
    let v = 0;
    for (const p of l.items) {
      const vol = p.w * p.d * p.h;
      v += vol;
      energy += vol * (p.z + p.h / 2);
    }
    minVol = Math.min(minVol, v);
  }
  return [loads.length, maxH, sumH, loads.length > 1 ? minVol : 0, energy];
}

function cmp(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

// ---- validation --------------------------------------------------------

export function validate(bins, panels, A) {
  const errors = [];
  const byId = new Map(panels.map(p => [p.id, p]));
  const seen = new Set();
  for (const [bi, bin] of bins.entries()) {
    for (const p of bin) {
      const o = byId.get(p.id);
      if (!o) { errors.push(`load ${bi + 1}: unknown ${p.id}`); continue; }
      if (seen.has(p.id)) errors.push(`duplicate ${p.id}`);
      seen.add(p.id);
      if (o.h !== p.h || !orients(o.a, o.b, A.rotate).some(([w, d]) => w === p.w && d === p.d))
        errors.push(`${p.id}: dimensions changed`);
      if (![p.x, p.y, p.z].every(v => Number.isFinite(v) && v >= 0) || p.x + p.w > A.w || p.y + p.d > A.d || p.z + p.h > A.h)
        errors.push(`${p.id}: outside the load area`);
      if (p.z) {
        const sup = bin.filter(q => q !== p && q.z + q.h === p.z);
        if (supportRatio(p.x, p.y, p.w, p.d, sup) < A.support - 1e-9) errors.push(`${p.id}: support below minimum`);
      }
    }
    for (let i = 0; i < bin.length; i++) for (let j = i + 1; j < bin.length; j++) {
      const p = bin[i], q = bin[j];
      if (p.z < q.z + q.h && q.z < p.z + p.h && ov(p.x, p.y, p.w, p.d, q)) errors.push(`${p.id} overlaps ${q.id}`);
    }
  }
  for (const p of panels) if (!seen.has(p.id)) errors.push(`${p.id} missing`);
  return errors;
}

// ---- metrics -----------------------------------------------------------

export function metrics(bins, A) {
  return bins.map(bin => {
    const h = Math.max(0, ...bin.map(p => p.z + p.h));
    const vol = bin.reduce((s, p) => s + p.w * p.d * p.h, 0);
    const minX = Math.min(...bin.map(p => p.x)), maxX = Math.max(...bin.map(p => p.x + p.w));
    const minY = Math.min(...bin.map(p => p.y)), maxY = Math.max(...bin.map(p => p.y + p.d));
    let minSup = 1, sumSup = 0, n = 0;
    for (const p of bin) {
      if (!p.z) continue;
      const r = supportRatio(p.x, p.y, p.w, p.d, bin.filter(q => q !== p && q.z + q.h === p.z));
      minSup = Math.min(minSup, r);
      sumSup += r;
      n++;
    }
    const floor = bin.filter(p => p.z === 0).reduce((s, p) => s + p.w * p.d, 0);
    const cog = bin.reduce((s, p) => s + p.w * p.d * p.h * (p.z + p.h / 2), 0) / (vol || 1);
    return {
      count: bin.length, height: h, usedW: maxX - minX, usedD: maxY - minY,
      fill: vol / (A.w * A.d * (h || 1)), boxFill: vol / ((maxX - minX) * (maxY - minY) * (h || 1)),
      floorUse: floor / (A.w * A.d), minSupport: minSup, avgSupport: n ? sumSup / n : 1, cog,
    };
  });
}

// ---- search ------------------------------------------------------------

const KEYS = [
  p => p.a * p.b,
  p => p.a * p.b * p.h,
  p => Math.max(p.a, p.b) * 1e4 + Math.min(p.a, p.b),
  p => Math.min(p.a, p.b) * 1e4 + Math.max(p.a, p.b),
  p => p.a + p.b,
  p => p.h * 1e8 + p.a * p.b,
  p => Math.max(p.a, p.b) * Math.sqrt(Math.min(p.a, p.b)),
];

const BASE = {lambda: 0, flush: 1, sup: 0.5, corner: 0.001, waste: 0, floor: 1, zpen: 0, lowest: true, rho: 0};
const PARAMS = [
  {...BASE},
  {...BASE, lambda: 40, flush: 2, sup: 1},
  {...BASE, lambda: 200, flush: 4, sup: 1},
  {...BASE, lambda: 10, flush: 0, sup: 0, corner: 0.01},
  {...BASE, lambda: 40, flush: 2, sup: 1, rho: 3},
  {...BASE, lambda: 40, flush: 2, sup: 1, rho: 12},
  {...BASE, lambda: 200, flush: 4, sup: 1, rho: 30},
  // Best fit: keep large tops for large panels; z only as a weak penalty.
  {...BASE, lambda: 40, waste: 20000, zpen: 2, lowest: false},
  {...BASE, lambda: 40, waste: 20000, floor: 2, zpen: 10, lowest: false},
  {...BASE, lambda: 40, waste: 8000, floor: 0.5, zpen: 0.5, lowest: false},
  {...BASE, lambda: 40, waste: 40000, floor: 1.5, zpen: 30, lowest: false},
];

const EFFORT = {standard: {starts: 16, lns: 1400, stall: 400, maxMs: 15000}};

function comparePanels(a, b) {
  return b.a * b.b - a.a * a.b || b.a - a.a || b.b - a.b || b.h - a.h || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function closure(load, removed, S) {
  // Remove panels that lost their support, repeatedly.
  let items = load.items.filter(p => !removed.has(p.id));
  for (let changed = true; changed;) {
    changed = false;
    const tops = new Map();
    for (const p of items) {
      const t = p.z + p.h;
      if (!tops.has(t)) tops.set(t, []);
      tops.get(t).push(p);
    }
    const keep = [];
    for (const p of items) {
      if (p.z && supportRatio(p.x, p.y, p.w, p.d, tops.get(p.z) || []) < S) {
        removed.add(p.id);
        changed = true;
      } else keep.push(p);
    }
    items = keep;
  }
  return new Load(items.map(p => ({...p})));
}

function settle(load, A, S) {
  let items = load.items.map(p => ({...p}));
  const P = PARAMS[1];
  for (let pass = 0; pass < 30; pass++) {
    let moved = false;
    for (const q of [...items].sort((a, b) => b.z - a.z || b.w * b.d - a.w * a.d)) {
      if (!q.z) continue;
      const top = q.z + q.h;
      if (items.some(p => p.z === top && ov(q.x, q.y, q.w, q.d, p))) continue;
      const rest = new Load(items.filter(p => p !== q));
      let spot = null;
      for (const z of rest.levels()) {
        if (z >= q.z) break;
        for (const [w, d] of orients(q.a, q.b, A.rotate)) {
          const sp = spotAt(rest, w, d, q.h, z, A, S, P);
          if (sp && (!spot || sp.s > spot.s)) spot = {...sp, z, w, d};
        }
        if (spot) break;
      }
      if (spot) {
        Object.assign(q, {x: spot.x, y: spot.y, z: spot.z, w: spot.w, d: spot.d});
        moved = true;
      }
    }
    if (!moved) break;
  }
  return new Load(items);
}

function toBins(loads) {
  return loads.map(l => l.items.map(p => ({...p})));
}

// Effort = a set of independent runs plus a final polish that also gets the
// earlier plans. Some runs use a smaller virtual deck on a 100 mm grid: their
// plans are valid on the real deck, add diversity, and make the result for a
// wider deck reuse exactly the search done for the narrower one. Run seeds
// depend only on the run's own deck, so the same run gives the same plan.
const RUN_BUDGET = {starts: 16, lns: 1400, stall: 400};
const LIMIT_MS = {quick: 5000, standard: 20000, intensive: 90000};

function gridBelow(v) {
  return v % 100 ? v - (v % 100) : v - 100;
}

function runPlan(effort, A, good) {
  // Each run: [deck width, deck depth, run index, budget].
  const okDeck = (w, d) => good.every(p => orients(p.a, p.b, A.rotate).some(([x, y]) => x <= w && y <= d));
  const long = {starts: 16, lns: 2100, stall: 600};
  if (effort === 'quick') return [[A.w, A.d, 0, RUN_BUDGET]];
  const runs = [[A.w, A.d, 0, long], [A.w, A.d, 1, long]];
  if (effort === 'intensive') for (let r = 2; r < 6; r++) runs.push([A.w, A.d, r, long]);
  const w1 = gridBelow(A.w), d1 = gridBelow(A.d);
  const virtual = effort === 'intensive' ? [[w1, A.d], [gridBelow(w1), A.d], [A.w, d1], [w1, d1]] : [[w1, A.d]];
  for (const [w, d] of virtual) if (w > 0 && d > 0 && okDeck(w, d)) runs.push([w, d, 0, RUN_BUDGET]);
  return runs;
}

const hashSeed = (...v) => v.reduce((h, x) => (Math.imul(h ^ Math.round(x * 1000), 2654435761) >>> 0), 2166136261);

export function solve(panels, area, opts = {}) {
  const effort = LIMIT_MS[opts.effort] ? opts.effort : 'standard';
  const A = {w: area.w, d: area.d, h: area.h, support: area.support ?? 0.8, rotate: area.rotate !== false};
  const t0 = Date.now();
  const limit = opts.maxMs ?? LIMIT_MS[effort];
  const base = opts.seed ?? 1;
  const good = panels.filter(p => fits(p, A));
  const plan = opts.runPlan ? opts.runPlan(A) : runPlan(effort, A, good);
  const found = [];
  let attempts = 0;
  for (const [i, [w, d, r, budget]] of plan.entries()) {
    const left = limit - (Date.now() - t0);
    if (i && left < limit * 0.15) break;
    const sub = {...A, w, d};
    const res = solveOnce(good, sub, {budget: opts.runBudget || budget || RUN_BUDGET, seed: hashSeed(base, w, d, A.h, A.support, A.rotate ? 1 : 0, r),
      maxMs: Math.max(500, left * (i ? 0.8 : 0.6))});
    attempts += res.stats.attempts;
    found.push(res.bins);
    opts.onProgress?.({phase: 'run', it: i + 1, iters: plan.length, loads: res.bins.length,
      height: Math.max(0, ...res.bins.map(b => Math.max(...b.map(p => p.z + p.h))))});
  }
  const left = limit - (Date.now() - t0);
  const res = solveOnce(panels, A, {
    budget: {starts: 0, lns: plan.length > 1 ? 800 : 0, stall: 300}, seed: hashSeed(base, A.w, A.d, A.h, 7),
    maxMs: Math.max(300, left), candidates: [...found, ...(opts.candidates || [])],
  });
  res.stats.attempts += attempts;
  res.stats.ms = Date.now() - t0;
  res.stats.runs = found.length;
  return res;
}

function solveOnce(panels, area, opts = {}) {
  const A = {w: area.w, d: area.d, h: area.h, support: area.support ?? 0.8, rotate: area.rotate !== false};
  const S = A.support;
  const E = {...EFFORT.standard, ...(opts.budget || {})};
  const rand = rng(opts.seed ?? 1);
  const started = Date.now();
  const sorted = [...panels].sort(comparePanels);
  const good = sorted.filter(p => fits(p, A));
  const bad = sorted.filter(p => !fits(p, A));
  const goodById = new Map(good.map(p => [p.id, p]));
  if (!good.length) return {bins: [], bad, height: 0, stats: {attempts: 0, ms: 0}};

  const volOf = p => p.a * p.b * p.h;
  const vol = good.reduce((s, p) => s + volOf(p), 0);
  const lbLoads = Math.ceil(vol / (A.w * A.d * A.h));
  const minThick = Math.min(...good.map(p => p.h));
  const maxThick = Math.max(...good.map(p => p.h));
  let attempts = 0;
  const progress = opts.onProgress || (() => {});

  // Final ranking: loads, tallest, sum of heights, smallest load, energy.
  let best = null, bestScore = null, bestOrigin = '';
  function offer(loads, origin) {
    const sc = evaluate(loads);
    if (!best || cmp(sc, bestScore) < 0) {
      best = loads.map(l => l.clone());
      bestScore = sc;
      bestOrigin = origin;
      return true;
    }
    return false;
  }

  function ordered(list, ki, sigma) {
    const k = KEYS[ki];
    const out = list.map(p => ({...p, wt: sigma ? Math.exp((rand() - 0.5) * sigma) : 1}))
      .map(p => ({p, v: k(p) * p.wt}))
      .sort((a, b) => b.v - a.v || comparePanels(a.p, b.p))
      .map(e => e.p);
    out.forEach((p, i) => { p.rank = out.length > 1 ? i / (out.length - 1) : 0; });
    return out;
  }
  const pickParams = () => PARAMS[Math.floor(rand() * PARAMS.length)];
  const pickKind = () => (rand() < 0.55 ? 'LF' : 'PF');

  // 0. Earlier solutions that are still valid in this area.
  // A plan missing panels that now fit gets them inserted on top.
  for (const prev of opts.candidates || []) {
    if (!prev?.length) continue;
    const bins = prev.map(bin => bin.filter(p => goodById.has(p.id)).map(p => ({...p})));
    const errors = validate(bins, good, A);
    if (errors.some(e => !e.endsWith(' missing'))) continue;
    const have = new Set(bins.flat().map(p => p.id));
    const missing = good.filter(p => !have.has(p.id));
    const base = bins.filter(b => b.length).map(b => new Load(b));
    if (!missing.length) { offer(base, 'previous'); continue; }
    for (let ki = 0; ki < KEYS.length; ki++) for (const kind of ['LF', 'PF']) {
      const r = fill(kind, base.map(l => l.clone()), ordered(missing, ki, 0), A, A.h, S, PARAMS[1]);
      offer(r.loads, 'previous+');
    }
  }

  // 1. Multi-start without a load limit: an upper bound on the load count.
  const starts = [];
  const polish = E.starts === 0 && best;
  if (!polish) for (const kind of ['LF', 'PF']) for (let ki = 0; ki < KEYS.length; ki++) for (let pi = 0; pi < PARAMS.length; pi++) {
    if (kind === 'LF' && PARAMS[pi].rho === 0 && ki > 0) continue; // LF ignores order without rank weight
    starts.push([kind, ki, pi, 0]);
  }
  for (let r = 0; r < E.starts; r++) starts.push([pickKind(), Math.floor(rand() * KEYS.length), Math.floor(rand() * PARAMS.length), 0.2 + rand() * 1.5]);
  const seeds = [];
  // Wall-clock limit: only large instances reach it; small ones stay deterministic.
  const deadline = started + (opts.maxMs ?? E.maxMs);
  const late = () => Date.now() > deadline;
  for (const [i, [kind, ki, pi, sigma]] of starts.entries()) {
    if (i >= 12 && Date.now() > started + (deadline - started) * 0.3) break;
    attempts++;
    const r = fill(kind, [], ordered(good, ki, sigma), A, A.h, S, PARAMS[pi]);
    offer(r.loads, kind + ' k' + ki + ' p' + pi);
    seeds.push([kind, ki, pi, sigma]);
  }
  progress({phase: 'start', loads: bestScore[0], height: bestScore[1]});

  // 2. Fixed load count k, minimise unplaced volume, then height.
  // Late acceptance hill climbing over ruin-and-recreate moves.
  function stateScore(loads, un) {
    const e = evaluate(loads);
    return [un.reduce((s, p) => s + volOf(p), 0), un.length, e[1], e[2], e[4]];
  }
  function runFixed(k, iters, init, capH = A.h) {
    let cur = init, curScore = stateScore(cur.loads, cur.un);
    let localBest = curScore[0] === 0 ? cur : null, lbScore = localBest ? curScore : null;
    const L = 40, hist = new Array(L).fill(curScore);
    let lastGain = 0, used = 0, bestSeen = curScore;
    for (let it = 0; it < iters; it++, used++) {
      if (it - lastGain > (localBest ? 2 : 3) * E.stall || ((it & 7) === 0 && late())) break;
      attempts++;
      const loads = cur.loads.map(l => l.clone());
      const removed = new Set();
      const feasible = cur.un.length === 0;
      const heights = loads.map(l => l.height);
      const tallest = heights.indexOf(Math.max(...heights));
      const op = rand();
      const li = loads.length && (feasible && rand() < 0.7 ? tallest : Math.floor(rand() * loads.length));
      const l = loads[li];
      if (l && l.items.length) {
        const H = heights[li];
        if (op < 0.35) {
          const t = H * (feasible ? 0.3 + 0.7 * rand() : rand());
          for (const p of l.items) if (p.z + p.h > t) removed.add(p.id);
        } else if (op < 0.75) {
          const rw = A.w * (0.2 + 0.7 * rand()), rd = A.d * (0.2 + 0.7 * rand());
          const rx = rand() * (A.w - rw), ry = rand() * (A.d - rd);
          const t = H * rand();
          for (const p of l.items) if (p.z + p.h > t && ov(rx, ry, rw, rd, p)) removed.add(p.id);
        } else if (op < 0.93) {
          const n = 1 + Math.floor(rand() * Math.min(10, l.items.length));
          for (let i = 0; i < n; i++) removed.add(l.items[Math.floor(rand() * l.items.length)].id);
        } else {
          for (const p of l.items) removed.add(p.id);
        }
        loads[li] = closure(l, removed, S);
      }
      const back = [...removed].map(id => goodById.get(id));
      const ki = Math.floor(rand() * KEYS.length);
      const sigma = rand() < 0.3 ? 0 : 0.2 + rand();
      let rem;
      if (cur.un.length && rand() < 0.5) {
        rem = [...ordered(cur.un, ki, sigma), ...ordered(back, ki, sigma)];
        rem.forEach((p, i) => { p.rank = i / Math.max(1, rem.length - 1); });
      } else rem = ordered([...cur.un, ...back], ki, sigma);
      const cap = feasible && rand() < 0.5 ? Math.min(capH, Math.max(...heights) - minThick) : capH;
      const kind = pickKind();
      const P = pickParams();
      let r = fill(kind, loads.filter(x => x.items.length), rem, A, cap, S, P, k);
      if (r.rem.length && cap < capH) {
        if (feasible) continue;
        r = fill(kind, r.loads, r.rem, A, capH, S, P, k);
      }
      const next = {loads: r.loads, un: r.rem};
      const sc = stateScore(next.loads, next.un);
      const h = hist[it % L];
      if (cmp(sc, curScore) <= 0 || cmp(sc, h) <= 0) {
        cur = next;
        curScore = sc;
        if (sc[0] === 0 && (!lbScore || cmp(sc, lbScore) < 0)) {
          localBest = {loads: cur.loads.map(x => x.clone()), un: []};
          lbScore = sc;
          offer(localBest.loads, 'lns k=' + k);
        }
      }
      if (cmp(curScore, bestSeen) < 0) { bestSeen = curScore; lastGain = it; }
      if (cmp(curScore, hist[it % L]) < 0) hist[it % L] = curScore;
      if ((it & 255) === 0) progress({phase: 'search', k, it, iters, loads: bestScore[0], height: bestScore[1]});
    }
    spent += used;
    return localBest;
  }

  function initFixed(k, part = 0, parts = 1, capH = A.h) {
    let init = null, sc = null;
    for (const [kind, ki, pi, sigma] of seeds.slice(0, 60).filter((_, i) => i % parts === part)) {
      if (init && late()) break;
      attempts++;
      const r = fill(kind, [], ordered(good, ki, sigma), A, capH, S, PARAMS[pi], k);
      const s2 = stateScore(r.loads, r.rem);
      if (!init || cmp(s2, sc) < 0) { init = {loads: r.loads, un: r.rem}; sc = s2; }
    }
    return init;
  }

  let spent = 0;
  for (let k = Math.max(1, lbLoads); seeds.length && k < bestScore[0] && spent < E.lns && !late(); k++) {
    // Three independent runs from different starts lower the variance.
    const share = Math.ceil((E.lns - spent) * 0.85 / 3);
    let found = null;
    for (let part = 0; part < 3 && !found && !late(); part++) found = runFixed(k, share, initFixed(k, part, 3));
    if (found) break;
  }
  // Remaining budget: lower the height at the best load count.
  // Height as a sequence of feasibility problems: cut the best plan at a
  // lower cap, treat the panels above it as unplaced and search again.
  let step = Math.max(minThick, Math.round(bestScore[1] * 0.04));
  while (best && spent < E.lns && !late()) {
    const capH = bestScore[1] - step;
    if (capH < maxThick) break;
    const removed = new Set();
    const loads = best.map(l => {
      for (const p of l.items) if (p.z + p.h > capH) removed.add(p.id);
      return closure(l, removed, S);
    });
    const before = bestScore;
    const chunk = Math.min(E.lns - spent, Math.max(300, E.lns >> 2));
    // Two starts: the cut best plan and fresh constructions under the cap.
    const cut = {loads, un: [...removed].map(id => goodById.get(id))};
    const fresh = seeds.length ? initFixed(bestScore[0], 0, 1, capH) : null;
    const a = stateScore(cut.loads, cut.un), b = fresh && stateScore(fresh.loads, fresh.un);
    runFixed(bestScore[0], chunk, b && cmp(b, a) < 0 ? fresh : cut, capH);
    if (cmp(bestScore, before) < 0) continue;
    if (step === minThick) break;
    step = minThick;
  }

  // Settle: move uncovered panels down to the lowest free supported spot.
  // Never raises a load, lowers the centre of gravity and closes gaps.
  const settled = best.map(l => settle(l, A, S));
  offer(settled, bestOrigin + ' + settle');

  const bins = toBins(best);
  const errors = validate(bins, good, A);
  if (errors.length) throw new Error('Invalid plan: ' + errors.slice(0, 3).join('; '));
  return {
    bins, bad,
    height: bestScore[2],
    stats: {attempts, ms: Date.now() - started, lbLoads, origin: bestOrigin, score: bestScore, timeLimited: late()},
  };
}

export const _internals = {fill, PARAMS, KEYS, Load, evaluate, comparePanels};
