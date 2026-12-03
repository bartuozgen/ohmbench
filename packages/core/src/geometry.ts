import { getAttr } from './attrs.ts';
import type { ArcRecord, InstanceRecord, SchRecord, SymbolDef } from './types.ts';
export type Point = [
    number,
    number
];
export type Bounds = [
    number,
    number,
    number,
    number
];
export function transformPoint(x: number, y: number, i: Pick<InstanceRecord, 'rot' | 'flip' | 'x' | 'y'>): Point {
    if (i.flip)
        x = -x;
    switch (i.rot) {
        case 1: return [i.x - y, i.y + x];
        case 2: return [i.x - x, i.y - y];
        case 3: return [i.x + y, i.y - x];
        default: return [i.x + x, i.y + y];
    }
}
export function segmentDistance(x: number, y: number, x1: number, y1: number, x2: number, y2: number): number {
    const dx = x2 - x1, dy = y2 - y1;
    const t = Math.min(1, Math.max(0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
}
function extent(points: Point[]): Bounds | null {
    if (!points.length)
        return null;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, y] of points) {
        a = Math.min(a, x);
        b = Math.min(b, y);
        c = Math.max(c, x);
        d = Math.max(d, y);
    }
    return [a, b, c, d];
}
function inSweep(angle: number, arc: ArcRecord): boolean {
    const swept = (angle - arc.start) * Math.sign(arc.sweep);
    return (swept % 360 + 360) % 360 <= Math.abs(arc.sweep);
}
export function bounds(r: SchRecord, symbol?: SymbolDef | null): Bounds | null {
    switch (r.kind) {
        case 'line':
        case 'box':
        case 'wire': return extent([[r.x1, r.y1], [r.x2, r.y2]]);
        case 'poly': return extent(r.points);
        case 'arc': {
            const angles = [r.start, r.start + r.sweep, ...[0, 90, 180, 270].filter(a => inSweep(a, r))];
            return extent(angles.map(a => [r.x + r.r * Math.cos(a * Math.PI / 180), r.y - r.r * Math.sin(a * Math.PI / 180)]));
        }
        case 'instance': {
            const points: Point[] = [[r.x, r.y]];
            for (const part of symbol?.doc.records ?? []) {
                const b = bounds(part);
                if (b)
                    for (const x of [b[0], b[2]])
                        for (const y of [b[1], b[3]])
                            points.push(transformPoint(x, y, r));
            }
            return extent(points);
        }
        case 'text': {
            const lines = r.text.split('\n');
            const w = Math.max(...lines.map(l => l.length)) * 10 * r.hsize, h = lines.length * 20 * r.vsize;
            return extent(([[0, 0], [w, 0], [0, h], [w, h]] as Point[]).map(([x, y]) => transformPoint(x, y, r)));
        }
        default: return null;
    }
}
export function hitTest(r: SchRecord, x: number, y: number, tolerance = 4, symbol?: SymbolDef | null): boolean {
    if (r.kind === 'wire' || r.kind === 'line')
        return segmentDistance(x, y, r.x1, r.y1, r.x2, r.y2) <= tolerance;
    const b = bounds(r, symbol);
    if (!b || x < b[0] - tolerance || x > b[2] + tolerance || y < b[1] - tolerance || y > b[3] + tolerance)
        return false;
    if (r.kind === 'arc') {
        const angle = Math.atan2(r.y - y, x - r.x) * 180 / Math.PI;
        if (inSweep(angle, r))
            return Math.abs(Math.hypot(x - r.x, y - r.y) - r.r) <= tolerance;
        return [r.start, r.start + r.sweep].some(a => Math.hypot(x - r.x - r.r * Math.cos(a * Math.PI / 180), y - r.y + r.r * Math.sin(a * Math.PI / 180)) <= tolerance);
    }
    if (r.kind === 'poly') {
        let inside = false;
        for (let i = 0; i < r.points.length; i++) {
            const a = r.points[i]!, b = r.points[(i + 1) % r.points.length]!;
            if (i + 1 < r.points.length && segmentDistance(x, y, ...a, ...b) <= tolerance)
                return true;
            if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]))
                inside = !inside;
        }
        return inside && /^(true|1|full)$/i.test(getAttr(r.props, 'fill') ?? '');
    }
    return true;
}
