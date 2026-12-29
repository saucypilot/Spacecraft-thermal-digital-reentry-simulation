import { describe, expect, it } from 'vitest';
import { formatMissionTime } from '../src/ui/Timeline';

describe('mission time readout', () => {
  it.each([
    [0, '00:00.0'],
    [59.96, '01:00.0'],
    [77.6, '01:17.6'],
    [653, '10:53.0'],
    [-10, '00:00.0'],
    [NaN, '00:00.0'],
  ])('formats %s seconds as %s', (seconds, expected) => {
    expect(formatMissionTime(seconds)).toBe(expected);
  });
});
