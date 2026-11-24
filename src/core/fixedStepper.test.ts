import { expect, test } from 'vitest';
import { createFixedStepper } from './fixedStepper';

test('accumulates partial steps', () => {
  const s = createFixedStepper(1 / 60, 5);
  expect(s.advance(1 / 120)).toEqual({ steps: 0, alpha: 0.5 });
  expect(s.advance(1 / 120).steps).toBe(1);
});

test('caps a huge frame at maxSteps and drops the rest', () => {
  const s = createFixedStepper(1 / 60, 5);
  expect(s.advance(3)).toEqual({ steps: 5, alpha: 0 });
  expect(s.advance(0).steps).toBe(0);
});
