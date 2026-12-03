interface Attribute {
    key: string;
    value: string;
    start: number;
    end: number;
}
function* attributes(raw: string): Iterable<Attribute> {
    let i = 0;
    while (i < raw.length) {
        if (/\s/.test(raw[i]!)) {
            i++;
            continue;
        }
        const start = i;
        while (i < raw.length && !/[\s=]/.test(raw[i]!))
            i++;
        const key = raw.slice(start, i);
        let value = '';
        if (raw[i] === '=') {
            i++;
            let quoted = false;
            while (i < raw.length && (quoted || !/\s/.test(raw[i]!))) {
                const c = raw[i++]!;
                if (c === '"')
                    quoted = !quoted;
                else if (c === '\\' && i < raw.length) {
                    if (raw[i] === '\\' && i + 1 < raw.length) {
                        i++;
                        if (raw[i] === '\\' && raw[i + 1] === '\\')
                            i++;
                    }
                    value += raw[i++];
                }
                else
                    value += c;
            }
        }
        yield { key, value, start, end: i };
    }
}
export function parseAttrs(raw: string): Record<string, string> {
    const result: Record<string, string> = Object.create(null);
    for (const a of attributes(raw))
        if (!Object.hasOwn(result, a.key))
            result[a.key] = a.value;
    return result;
}
export function getAttr(raw: string, key: string): string | undefined {
    let result: string | undefined;
    for (const a of attributes(raw))
        if (a.key === key)
            return a.value;
    return result;
}
export function setAttr(raw: string, key: string, value: string | null): string {
    if (!key || /[\s=]/.test(key))
        throw new Error('Invalid attribute key');
    const matches = Array.from(attributes(raw)).filter(a => a.key === key);
    if (value === null) {
        for (const a of matches.reverse())
            raw = raw.slice(0, a.start) + raw.slice(a.end);
        return raw;
    }
    const escaped = value.replace(/[\\"{}]/g, c => c === '\\' ? '\\'.repeat(4) : (c === '"' ? '\\\\' : '\\') + c);
    const entry = key + '=' + (/\s|^$/.test(value) ? '"' + escaped + '"' : escaped);
    const a = matches[0];
    if (a)
        return a.value === value ? raw : raw.slice(0, a.start) + entry + raw.slice(a.end);
    return raw + (raw && !/\s$/.test(raw) ? ' ' : '') + entry;
}
export const removeAttr = (raw: string, key: string) => setAttr(raw, key, null);
