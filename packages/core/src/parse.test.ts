import { expect, it } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parse, write } from './index.ts';
export function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);
}
it.skipIf(!existsSync('fixtures'))('round trips every reference schematic and symbol', () => {
    const paths = files('fixtures').filter(p => /\.(sch|sym)$/.test(p));
    const failed = paths.filter(p => {
        const bytes = readFileSync(p);
        return !Buffer.from(write(parse(bytes.toString('latin1'))), 'latin1').equals(bytes);
    });
    process.stdout.write('Round trips ' + (paths.length - failed.length) + '/' + paths.length + ' (' + (100 * (1 - failed.length / paths.length)).toFixed(2) + '%)\n');
    expect(paths.length).toBeGreaterThan(0);
    expect(failed).toEqual([]);
});
it('edits a child without changing surrounding records or CRLF', () => {
    const input = 'C {s} 0 0 0 0 {}\r\n[\r\nB 5 0 1 2 3 {name=a}\r\n]\r\nQ 123\r\n';
    const doc = parse(input), embedded = doc.records[1];
    if (embedded?.kind !== 'embedded')
        throw Error('missing embedded symbol');
    Object.assign(embedded.records[0]!, { x1: 6, dirty: true });
    expect(write(doc)).toBe(input.replace('5 0 1', '5 6 1'));
});
it.each(['1.0', '1.1', '1.2', '1.3'])('reads typed records in file version %s', version => {
    const original = 'v {xschem version=3 file_version=' + version + '}\nC {a.sym} -10 20 3 1 {name=A}\nQ {future\nrecord}\nT {x\\}y\nz} 10 20 0 0 0.2 0.3 {}';
    const doc = parse(original);
    expect(doc.records.map(r => r.kind)).toEqual(['header', 'instance', 'unknown', 'text']);
    expect(doc.records[3]).toMatchObject({ text: 'x}y\nz', hsize: 0.2, vsize: 0.3 });
    Object.assign(doc.records[1]!, { dirty: true, x: 30 });
    expect(write(doc)).toBe(original.replace(' -10', ' 30'));
});
