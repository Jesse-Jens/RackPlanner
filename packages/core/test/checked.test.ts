import { describe, expect, it } from 'vitest';
import { checkIsDue } from '../src/index.ts';

describe('a rack that was checked on site', () => {
  it('has to be checked again after the period, and when nobody ever did', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    expect(checkIsDue(null, 12, now)).toBe(true);
    expect(checkIsDue('2025-06-16T12:00:00.000Z', 12, now)).toBe(false);
    expect(checkIsDue('2025-06-15T12:00:00.000Z', 12, now)).toBe(true);
    expect(checkIsDue('2026-05-14T12:00:00.000Z', 1, now)).toBe(true);
  });
});
