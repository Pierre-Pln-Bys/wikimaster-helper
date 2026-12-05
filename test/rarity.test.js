import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierOf, analyse, verdict } from '../src/rarity.js';

const days = (from, n, views) => Array.from({ length: n }, (_, i) => ({ date: new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10), views: typeof views === 'function' ? views(i) : views }));

test('paliers de rareté', () => {
  assert.equal(tierOf(0).id, 'C'); assert.equal(tierOf(49).id, 'C'); assert.equal(tierOf(50).id, 'PC');
  assert.equal(tierOf(999).id, 'R'); assert.equal(tierOf(1000).id, 'SR'); assert.equal(tierOf(19999).id, 'UR'); assert.equal(tierOf(20000).id, 'L');
});

test('article qui décolle : UR le mois dernier, projeté L → acheter', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const daily = [...days('2026-11-01', 30, 400), ...days('2026-12-01', 10, (i) => 800 + i * 300)];
  const a = analyse(daily, now);
  assert.equal(a.lastMonth, 12000);
  const v = verdict(a);
  assert.equal(v.currentTier, 'UR'); assert.equal(v.projectedTier, 'L'); assert.equal(v.action, 'acheter');
});

test('soufflé qui retombe : L le mois dernier, projeté plus bas → vendre', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  const daily = [...days('2026-11-01', 30, 2000), ...days('2026-12-01', 10, 20)];
  const v = verdict(analyse(daily, now));
  assert.equal(v.currentTier, 'L'); assert.equal(v.action, 'vendre');
});
