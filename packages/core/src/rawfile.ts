import type { WaveDataset, WaveVariable } from './types.ts';
function sample(token: string): number {
    if (/^[+-]?inf(?:inity)?$/i.test(token))
        return token.startsWith('-') ? -Infinity : Infinity;
    if (/^[+-]?nan$/i.test(token))
        return NaN;
    const value = Number(token);
    if (!token || Number.isNaN(value))
        throw new Error('Invalid RAW sample');
    return value;
}
export function parseRaw(input: ArrayBuffer | Uint8Array | string): WaveDataset[] {
    const source = typeof input === 'string' ? input : undefined;
    const bytes = typeof input === 'string' ? undefined : input instanceof Uint8Array ? input : new Uint8Array(input);
    const length = source?.length ?? bytes!.length;
    const at = (offset: number) => source === undefined ? bytes![offset]! : source.charCodeAt(offset);
    function readText(start: number, end: number) {
        if (source !== undefined)
            return source.slice(start, end);
        let text = '';
        for (let i = start; i < end; i += 8192)
            text += String.fromCharCode(...bytes!.subarray(i, Math.min(end, i + 8192)));
        if (!/[^\x00-\x7f]/.test(text))
            return text;
        try {
            return decodeURIComponent(text.replace(/[\s\S]/g, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')));
        }
        catch {
            return text;
        }
    }
    const view = bytes ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : undefined;
    let pos = 0;
    function line(): string {
        const start = pos;
        while (pos < length && at(pos) !== 10)
            pos++;
        const s = readText(start, pos);
        if (pos < length)
            pos++;
        return s.trim();
    }
    const plots: WaveDataset[] = [];
    while (pos < length) {
        const header: Record<string, string> = Object.create(null), variables: WaveVariable[] = [];
        let mode = '', inVars = false;
        while (pos < length) {
            const s = line();
            if (!s)
                continue;
            if (/^(Binary|Values):$/i.test(s)) {
                mode = s.toLowerCase();
                break;
            }
            if (/^variables:/i.test(s)) {
                inVars = true;
                continue;
            }
            if (inVars) {
                const m = /^(\d+)\s+(\S+)\s+(\S+)/.exec(s);
                if (!m || Number(m[1]) !== variables.length)
                    throw new Error('Invalid RAW variable');
                variables.push({ name: m[2]!, unit: m[3]! });
            }
            else {
                const k = s.indexOf(':');
                if (k < 0)
                    throw new Error('Invalid RAW header');
                header[s.slice(0, k).toLowerCase()] = s.slice(k + 1).trim();
            }
        }
        if (!mode && !Object.keys(header).length)
            break;
        const points = Number(header['no. points']), count = Number(header['no. variables']), complex = /\bcomplex\b/i.test(header.flags ?? '');
        if (!mode || !Number.isSafeInteger(points) || points < 0 || !count || count !== variables.length)
            throw new Error('Incomplete RAW header');
        const binary = mode === 'binary:', stride = complex ? 16 : 8;
        if (binary && !view)
            throw new Error('Binary RAW data requires a byte buffer');
        if (points * count * (binary ? stride : 1) > length - pos)
            throw new Error('Truncated RAW data');
        const real = variables.map(() => new Float64Array(points)), imag = complex ? variables.map(() => new Float64Array(points)) : undefined;
        function token() {
            while (pos < length && at(pos) <= 32)
                pos++;
            const start = pos;
            while (pos < length && at(pos) > 32)
                pos++;
            if (start === pos || pos - start > 512)
                throw new Error('Invalid RAW value');
            return readText(start, pos);
        }
        for (let i = 0; i < points; i++) {
            if (!binary && Number(token()) !== i)
                throw new Error('Invalid RAW point index');
            for (let j = 0; j < count; j++) {
                if (binary) {
                    real[j]![i] = view!.getFloat64(pos, true);
                    if (imag)
                        imag[j]![i] = view!.getFloat64(pos + 8, true);
                    pos += stride;
                }
                else {
                    const parts = token().split(',');
                    if (parts.length !== (complex ? 2 : 1))
                        throw new Error('Invalid RAW sample');
                    real[j]![i] = sample(parts[0]!);
                    if (imag)
                        imag[j]![i] = sample(parts[1]!);
                }
            }
        }
        plots.push({ title: header.title ?? '', plot: header.plotname ?? '', variables, complex, points, real, ...(imag ? { imag } : {}) });
    }
    return plots;
}
