import { expect, it } from 'vitest';
import { getAttr, parseAttrs, removeAttr, setAttr } from './attrs.ts';
import { parse } from './parse.ts';
it('changes only the first effective occurrence, preserving whitespace and quotes', () => {
    const raw = '\n  a="first value"\tb=42   a=shadow\n';
    expect(parseAttrs(raw)).toEqual({ a: 'first value', b: '42' });
    const edited = setAttr(raw, 'a', 'line 1\nline 2');
    expect(edited).toBe('\n  a="line 1\nline 2"\tb=42   a=shadow\n');
    expect(getAttr(edited, 'a')).toBe('line 1\nline 2');
    expect(removeAttr(raw, 'a')).toBe('\n  \tb=42   \n');
});
it.each(['', 'a "quote"', 'a}b{c', 'a\\b', 'ends\\', 'a\\\"b', 'x \n y'])('encodes %j through both file and attribute quoting', v => {
    const raw = setAttr('name=s', 'value', v);
    const doc = parse('C {s} 0 0 0 0 {' + raw + '}\nC {t} 0 0 0 0 {}\n');
    expect(doc.records).toHaveLength(2);
    expect(getAttr(raw, 'value')).toBe(v);
});
