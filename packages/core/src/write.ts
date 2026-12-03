import type { SchDocument, SchRecord } from './types.ts';
const block = (s: string) => '{' + s + '}';
const field = (s: string) => block(s.replace(/[\\{}]/g, '\\$&'));
function changed(r: SchRecord): boolean {
    return !!r.dirty || (r.kind === 'embedded' && r.records.some(changed));
}
function record(r: SchRecord, newline: string): string {
    if (r.raw !== undefined && !changed(r))
        return r.raw;
    const end = r.raw === undefined ? newline : r.raw.match(/\r?\n$/)?.[0] ?? '';
    let parts: (string | number)[];
    switch (r.kind) {
        case 'unknown': return r.raw;
        case 'embedded': return (r.raw?.match(/^[^\n]*\n/)?.[0] ?? '[' + newline) + body(r.records, newline) + (r.raw?.match(/[^\n]*\][^\S\n]*\n?$/)?.[0] ?? ']' + end);
        case 'header':
            parts = [r.tag, block(r.text)];
            break;
        case 'instance':
            parts = ['C', field(r.symbol), r.x, r.y, r.rot, r.flip, block(r.props)];
            break;
        case 'text':
            parts = ['T', field(r.text), r.x, r.y, r.rot, r.flip, r.hsize, r.vsize, block(r.props)];
            break;
        case 'wire':
            parts = ['N', r.x1, r.y1, r.x2, r.y2, block(r.props)];
            break;
        case 'box':
        case 'line':
            parts = [r.kind === 'box' ? 'B' : 'L', r.layer, r.x1, r.y1, r.x2, r.y2, block(r.props)];
            break;
        case 'arc':
            parts = ['A', r.layer, r.x, r.y, r.r, r.start, r.sweep, block(r.props)];
            break;
        case 'poly':
            parts = ['P', r.layer, r.points.length, ...r.points.flat(), block(r.props)];
            break;
    }
    return parts.join(' ') + end;
}
function body(records: SchRecord[], newline: string): string {
    let result = '';
    for (const r of records) {
        if (result && !result.endsWith('\n'))
            result += newline;
        result += record(r, newline);
    }
    return result;
}
export function write(doc: SchDocument): string {
    return body(doc.records, doc.records[0]?.raw?.includes('\r\n') ? '\r\n' : '\n') + doc.trailing;
}
export const writeSchematic = write;
