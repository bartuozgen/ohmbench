import { it, expect } from 'vitest';
import { parseRaw } from './rawfile.ts';
const header = (flags: string) => 'Title: RC\nPlotname: ' + (flags === 'real' ? 'Transient' : 'AC') + '\nFlags: ' + flags + '\nNo. Variables: 2\nNo. Points: 2\nVariables:\n0 time time\n1 v(out) voltage\n';
it.each(['real', 'complex'])('reads %s ASCII and binary plots back to back', flags => {
    const complex = flags === 'complex', numbers = complex ? [0, 0, 1, -2, 3, 0, 4, -5] : [0, 1, 3, 4];
    const data = Buffer.alloc(numbers.length * 8);
    numbers.forEach((x, i) => data.writeDoubleLE(x, i * 8));
    const str = header(flags) + 'Values:\n' + (complex ? '0 0,0\n1,-2\n1 3,0\n4,-5\n' : '0 0\n1\n1 3\n4\n');
    const [a, b] = parseRaw(Buffer.concat([Buffer.from(header(flags) + 'Binary:\n'), data, Buffer.from(str)]));
    expect(a).toEqual(b);
    expect(Array.from(a!.real[1]!)).toEqual([1, 4]);
    if (complex)
        expect(Array.from(a!.imag![1]!)).toEqual([-2, -5]);
});
it('rejects truncated binary payloads before allocating', () => {
    expect(() => parseRaw(Buffer.from(header('real') + 'Binary:\n'))).toThrow('Truncated');
});
it('preserves UTF-8 titles from both text and byte inputs', () => {
    const raw = header('real').replace('RC', '低域 · µF') + 'Values:\n0 0 1\n1 3 4\n';
    for (const input of [raw, Buffer.from(raw)])
        expect(parseRaw(input)[0]?.title).toBe('低域 · µF');
});
