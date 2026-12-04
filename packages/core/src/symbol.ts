import { parseAttrs } from './attrs.ts';
import { parse } from './parse.ts';
import type { InstanceRecord, Pin, SchDocument, SymbolDef } from './types.ts';
export function parseSymbol(ref: string, path: string, source: SchDocument | string): SymbolDef {
    const doc = typeof source === 'string' ? parse(source) : source;
    const attrs: Record<string, string> = Object.create(null);
    for (const tag of ['G', 'K'])
        for (const r of doc.records)
            if (r.kind === 'header' && r.tag === tag)
                Object.assign(attrs, parseAttrs(r.text));
    const pins: Pin[] = [];
    for (const r of doc.records) {
        if (r.kind !== 'box' || r.layer !== 5)
            continue;
        const a = parseAttrs(r.props);
        if (!a.name)
            continue;
        pins.push({ name: a.name, dir: a.dir === 'in' || a.dir === 'out' ? a.dir : 'inout', x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2, index: pins.length, attrs: a });
    }
    return { ref, path, doc, type: attrs.type ?? '', attrs, template: parseAttrs(attrs.template ?? ''), pins };
}
export function simulationPins(sym: SymbolDef) {
    return sym.pins.every(p => Number.isFinite(Number(p.attrs.sim_pinnumber)))
        ? [...sym.pins].sort((a, b) => Number(a.attrs.sim_pinnumber) - Number(b.attrs.sim_pinnumber)) : sym.pins;
}

export function symbolReference(r:InstanceRecord) {
    const start=r.symbol.indexOf('.tcl(');
    if(start<0) return r.symbol;
    const props=parseAttrs(r.props);
    return r.symbol.slice(0,start)+r.symbol.slice(start).replace(/\\\)/g,')')
        .replace(/@(\w+)/g,(original,key:string)=>props[key] ?? original);
}
