import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readCutList} from '../xlsx.mjs';

test('reads a cut list with shared strings, a title row and thickness from the material', async () => {
  const r = await readCutList(readFileSync(new URL('./fixtures/cutlist-shared.xlsx', import.meta.url)));
  assert.equal(r.header, 3);
  assert.deepEqual(r.panels, [
    ['S1', 720, 560, 18], ['S2', 720, 560, 18], ['Г1', 716, 566, 3], ['П1', 1800, 600, 38],
    ['Ц-1', 564, 100, 18], ['Ц-2', 564, 100, 18], ['Ц-3', 564, 100, 18],
  ]);
});
