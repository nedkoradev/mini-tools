import {solve} from './solver.mjs';
import {solveV016} from './legacy-v016.mjs';

self.onmessage = ({data}) => {
  const started = performance.now();
  try {
    let result;
    if (data.algo === 'v016') {
      result = solveV016(data.panels, data.area, data.effort === 'intensive');
    } else {
      result = solve(data.panels, data.area, {
        effort: data.effort, seed: data.seed, candidates: data.candidates,
        onProgress: p => self.postMessage({type: 'progress', ...p}),
      });
    }
    self.postMessage({type: 'done', result, ms: Math.round(performance.now() - started)});
  } catch (e) {
    self.postMessage({type: 'error', message: String(e && e.message || e)});
  }
};
