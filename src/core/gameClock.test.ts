import { expect, test } from 'vitest';
import { createGameClock } from './gameClock';

test('a full day takes 48 real minutes', () => {
  const c = createGameClock({ startHour: 0 });
  c.advance(24 * 60);
  expect(c.hour).toBeCloseTo(12, 6);
});

test('wraps past midnight', () => {
  const c = createGameClock({ startHour: 23.5 });
  c.advance(120);
  expect(c.hour).toBeCloseTo(0.5, 6);
});

test('timeScale multiplies and setHour wraps', () => {
  const c = createGameClock({ startHour: 0 });
  c.timeScale = 2;
  c.advance(60);
  expect(c.hour).toBeCloseTo(1, 6);
  c.setHour(25);
  expect(c.hour).toBeCloseTo(1, 6);
  c.setHour(-1);
  expect(c.hour).toBeCloseTo(23, 6);
});
