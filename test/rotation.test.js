import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-rot-'));
const { wantedMonths, KEEP } = await import('../src/monthly.js');

test('deux mois gardés : les deux derniers mois complets', () => {
  assert.equal(KEEP, 2);
  assert.deepEqual(wantedMonths(new Date('2027-01-02T10:00:00Z')), ['2026-12', '2026-11']);
  assert.deepEqual(wantedMonths(new Date('2026-12-05T10:00:00Z')), ['2026-11', '2026-10']);
});
