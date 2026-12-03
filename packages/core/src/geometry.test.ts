import { expect, it } from 'vitest';
import { bounds, hitTest, parse } from './index.ts';
it('hits arc sweeps and polygon edges independently of their bounding rectangle', () => {
    const [arc, poly] = parse('A 4 0 0 10 0 270 {}\nP 4 3 0 0 10 0 0 10 {}').records;
    expect(bounds(arc!)).toEqual([-10, -10, 10, 10]);
    expect(hitTest(arc!, 7, 7, 1)).toBe(false);
    expect(hitTest(arc!, 0, -10, 1)).toBe(true);
    expect(hitTest(poly!, 9, 9, 1)).toBe(false);
    expect(hitTest(poly!, 5, 5, 1)).toBe(true);
});
