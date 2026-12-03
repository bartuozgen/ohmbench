import type { HeaderRecord, SchDocument, SchRecord } from './types.ts';
export function unescapeField(text: string): string {
    return text.replace(/\\([\\{}])/g, '$1');
}
function decode(raw: string, id: string): SchRecord {
    const unknown: SchRecord = { kind: 'unknown', id, raw };
    const fields: string[] = [];
    for (let i = 0; i < raw.length;) {
        if (/\s/.test(raw[i]!)) {
            i++;
            continue;
        }
        if (raw[i] !== '{') {
            const start = i++;
            while (i < raw.length && !/\s/.test(raw[i]!))
                i++;
            fields.push(raw.slice(start, i));
        }
        else {
            const start = ++i;
            let depth = 1;
            while (i < raw.length && depth) {
                const c = raw[i++];
                if (c === '\\')
                    i++;
                else if (c === '{')
                    depth++;
                else if (c === '}')
                    depth--;
            }
            if (depth)
                return unknown;
            fields.push(raw.slice(start, i - 1));
        }
    }
    const tag = fields[0];
    const counts: Record<string, number> = { C: 7, N: 6, B: 7, L: 7, A: 8, T: 9 };
    if (!tag)
        return unknown;
    const base = { id, raw };
    if ('vGKVSEF'.includes(tag) && tag.length === 1 && fields.length === 2)
        return { ...base, kind: 'header', tag: tag as HeaderRecord['tag'], text: fields[1]! };
    if (tag !== 'P' && fields.length !== counts[tag])
        return unknown;
    const n = fields.map(Number);
    const first = tag === 'C' || tag === 'T' ? 2 : 1;
    if (!n.slice(first, -1).every(Number.isFinite))
        return unknown;
    const props = fields.at(-1)!;
    const placement = { x: n[2]!, y: n[3]!, rot: n[4] as 0 | 1 | 2 | 3, flip: n[5] as 0 | 1 };
    switch (tag) {
        case 'C': return { ...base, kind: 'instance', ...placement, symbol: unescapeField(fields[1]!), props };
        case 'T': return { ...base, kind: 'text', ...placement, text: unescapeField(fields[1]!), hsize: n[6]!, vsize: n[7]!, props };
        case 'N': return { ...base, kind: 'wire', x1: n[1]!, y1: n[2]!, x2: n[3]!, y2: n[4]!, props };
        case 'L':
        case 'B': return { ...base, kind: tag === 'L' ? 'line' : 'box', layer: n[1]!, x1: n[2]!, y1: n[3]!, x2: n[4]!, y2: n[5]!, props };
        case 'A': return { ...base, kind: 'arc', layer: n[1]!, x: n[2]!, y: n[3]!, r: n[4]!, start: n[5]!, sweep: n[6]!, props };
        case 'P': {
            if (fields.length !== 4 + 2 * n[2]!)
                return unknown;
            const points: [
                number,
                number
            ][] = [];
            for (let i = 3; i < n.length - 1; i += 2)
                points.push([n[i]!, n[i + 1]!]);
            return { ...base, kind: 'poly', points, layer: n[1]!, props };
        }
        default: return unknown;
    }
}
export function parse(text: string): SchDocument {
    let offset = 0, serial = 0;
    function group(nested: boolean): SchRecord[] {
        const records: SchRecord[] = [];
        while (offset < text.length) {
            const start = offset;
            let depth = 0;
            do {
                const c = text[offset++];
                if (c === '\\' && offset < text.length)
                    offset++;
                else if (c === '{')
                    depth++;
                else if (c === '}')
                    depth = Math.max(0, depth - 1);
                else if (c === '\n' && !depth)
                    break;
            } while (offset < text.length);
            const raw = text.slice(start, offset);
            const id = 'r' + ++serial;
            if (nested && raw.trim() === ']')
                break;
            if (raw.trim() === '[') {
                const children = group(true);
                records.push({ kind: 'embedded', id, records: children, raw: text.slice(start, offset) });
            }
            else
                records.push(decode(raw, id));
        }
        return records;
    }
    const records = group(false);
    let trailing = '';
    while (records.at(-1)?.kind === 'unknown' && !records.at(-1)!.raw!.trim())
        trailing = records.pop()!.raw! + trailing;
    return { records, trailing };
}
export const parseSchematic = parse;
