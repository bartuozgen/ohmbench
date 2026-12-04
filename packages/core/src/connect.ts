import { parseAttrs } from './attrs.ts';
import { transformPoint, type Point } from './geometry.ts';
import { parseSymbol, simulationPins, symbolReference } from './symbol.ts';
import type { Connectivity, Diagnostic, InstanceRecord, Net, SchDocument, SymbolDef, SymbolResolver, WireRecord } from './types.ts';
export function instanceSymbols(doc: SchDocument, resolve: SymbolResolver, path: string): Map<string, SymbolDef | null> {
    const cache = new Map<string, SymbolDef | null>(), result = new Map<string, SymbolDef | null>();
    doc.records.forEach((r, i) => {
        if (r.kind !== 'instance')
            return;
        const next = doc.records[i + 1];
        if (next?.kind === 'embedded')
            result.set(r.id, parseSymbol(r.symbol, path, { records: next.records, trailing: '' }));
        else {
            const ref=symbolReference(r);
            if (!cache.has(ref)) {
                const filename = ref.endsWith('.sym') ? ref : ref + '.sym';
                let symbol = resolve(ref, path);
                if (!symbol && filename !== ref) symbol = resolve(filename, path);
                if (!symbol && !filename.includes('/')) symbol = resolve('devices/' + filename, path);
                cache.set(ref, symbol);
            }
            result.set(r.id, cache.get(ref)!);
        }
    });
    return result;
}
export const isLabel = (type: string) => ['label', 'ipin', 'opin', 'iopin', 'global'].includes(type);
export function connect(doc: SchDocument, resolve: SymbolResolver, path = '', symbols = instanceSymbols(doc, resolve, path), ignoreOverrides?: ReadonlyMap<string,string>): Connectivity {
    const coords: Point[] = [], parent: number[] = [], locations = new Map<string, number>();
    const degree: number[] = [], diagnostics: Diagnostic[] = [];
    function point(x: number, y: number) {
        const key = x + ',' + y, existing = locations.get(key);
        if (existing !== undefined)
            return existing;
        const id = coords.length;
        coords.push([x, y]);
        parent.push(id);
        degree.push(0);
        locations.set(key, id);
        return id;
    }
    function root(i: number): number {
        while (i !== parent[i]) {
            parent[i] = parent[parent[i]!]!;
            i = parent[i]!;
        }
        return i;
    }
    function union(a: number, b: number) { parent[root(b)] = root(a); }
    const wires: {
        r: WireRecord;
        a: number;
        b: number;
    }[] = [], pins: {
        r: InstanceRecord;
        pin: string;
        p: number;
        label: boolean;
    }[] = [];
    const labels: {
        name: string;
        p: number;
        id: string;
    }[] = [];
    const wireLabels: typeof labels = [];
    const labelNames = new Set<string>();
    for (const r of doc.records) {
        if (r.kind === 'wire') {
            const a = point(r.x1, r.y1), b = point(r.x2, r.y2);
            wires.push({ r, a, b });
            degree[a]!++;
            degree[b]!++;
            union(a, b);
            const lab = parseAttrs(r.props).lab;
            if (lab && !/^#net\d+$/.test(lab))
                wireLabels.push({ name: lab, p: a, id: r.id });
        }
        else if (r.kind === 'instance') {
            const sym = symbols.get(r.id);
            const properties = parseAttrs(r.props);
            if (!sym) {
                diagnostics.push({ severity: 'error', code: 'missing-symbol', message: 'Missing symbol ' + r.symbol, recordIds: [r.id] });
                // A missing label may have named other segments through its pins.
                // Its cached wire names cannot establish that connectivity.
                if (properties.lab) labelNames.add(properties.lab);
                continue;
            }
            const label = isLabel(sym.type);
            const ignore = ignoreOverrides?.get(r.id) ?? properties.spice_ignore ?? sym.attrs.spice_ignore;
            if (sym.type === 'short' && /^(true|1|yes)$/i.test(ignore ?? '')) continue;
            const lab = label ? properties.lab ?? sym.template.lab : '';
            if (lab) labelNames.add(lab);
            const aliases = new Map<string, number>();
            for (const pin of simulationPins(sym)) {
                const p = point(...transformPoint(pin.x, pin.y, r));
                const aliasKey = ignore === 'short' ? '' : pin.name;
                const alias = aliases.get(aliasKey);
                if (alias !== undefined)
                    union(alias, p);
                else
                    aliases.set(aliasKey, p);
                pins.push({ r, pin: pin.name, p, label });
                degree[p]!++;
                if (lab)
                    labels.push({ name: lab, p, id: r.id });
            }
        }
    }
    // Binary searches on the perpendicular coordinate restrict each wire to its strip.
    const sorted = [0, 1].map(k => coords.map((_, i) => i).sort((a, b) => coords[a]![k]! - coords[b]![k]! || coords[a]![1 - k]! - coords[b]![1 - k]!));
    function lower(order: number[], k: number, v: number, other: number) {
        let l = 0, h = order.length;
        while (l < h) {
            const m = (l + h) >>> 1;
            const p = coords[order[m]!]!;
            if (p[k]! < v || p[k] === v && p[1 - k]! < other)
                l = m + 1;
            else
                h = m;
        }
        return l;
    }
    for (const { r, a, b } of wires) {
        const dx = r.x2 - r.x1, dy = r.y2 - r.y1, k = Math.abs(dx) < Math.abs(dy) ? 0 : 1;
        const order = sorted[k]!, start = coords[a]!, end = coords[b]!;
        const hi = Math.max(start[k], end[k]);
        for (let j = lower(order, k, Math.min(start[k], end[k]), Math.min(start[1 - k]!, end[1 - k]!)); j < order.length; j++) {
            const p = order[j]!, [x, y] = coords[p]!;
            if (coords[p]![k] > hi || coords[p]![k] === hi && coords[p]![1 - k]! > Math.max(start[1 - k]!, end[1 - k]!))
                break;
            if (p === a || p === b || x < Math.min(r.x1, r.x2) || x > Math.max(r.x1, r.x2) || y < Math.min(r.y1, r.y2) || y > Math.max(r.y1, r.y2))
                continue;
            if ((x - r.x1) * dy === (y - r.y1) * dx) {
                union(a, p);
                degree[p]! += 2;
            }
        }
    }
    const names = new Map<number, string>(), netsByName = new Map<string, Net>(), wireNames = new Map<string, string>(), pinNames = new Map<string, string>();
    function assignLabel({ name, p, id }: typeof labels[number]) {
        const k = root(p), old = names.get(k);
        if (old && old !== name)
            diagnostics.push({ severity: 'error', code: 'net-conflict', message: 'Conflicting net labels ' + old + ' and ' + name, recordIds: [id] });
        else
            names.set(k, name);
    }
    // Wire lab attributes can cache an earlier name. A label symbol on
    // the connected component provides its current name.
    labels.forEach(assignLabel);
    const labeledRoots = new Set(names.keys());
    for (const label of wireLabels) {
        if (!labeledRoots.has(root(label.p)) && !labelNames.has(label.name))
            assignLabel(label);
    }
    const occupied = new Set(Array.from(names.values(), s => s.toLowerCase()));
    let serial = 0;
    function net(p: number) {
        const k = root(p);
        let name = names.get(k);
        if (!name) {
            do {
                name = '#net' + ++serial;
            } while (occupied.has(name.slice(1)));
            names.set(k, name);
        }
        let n = netsByName.get(name);
        if (!n) {
            n = { name, auto: name.startsWith('#net'), pins: [], wireIds: [] };
            netsByName.set(name, n);
        }
        return n;
    }
    for (const { r, a, b } of wires) {
        const n = net(a);
        if (degree[a] === 1 || degree[b] === 1)
            diagnostics.push({severity:'warning', code:'dangling-wire', message:'Unconnected wire endpoint on ' + n.name, recordIds:[r.id]});
        wireNames.set(r.id, n.name);
        n.wireIds.push(r.id);
    }
    for (const { r, pin, p, label } of pins) {
        const n = net(p);
        pinNames.set(r.id + '\0' + pin, n.name);
        n.pins.push({ instanceId: r.id, pin });
        if (!label && degree[p] === 1)
            diagnostics.push({ severity: 'warning', code: 'unconnected-pin', message: r.symbol + ' pin ' + pin + ' is unconnected', recordIds: [r.id] });
    }
    const inputs = new Set<string>(), driven = new Set<string>();
    for (const {r,pin,p,label} of pins) {
        const sym=symbols.get(r.id)!;
        if (label && sym.type !== 'ipin' && sym.type !== 'iopin' && sym.type !== 'global') continue;
        const direction=sym.pins.find(port=>port.name===pin)?.dir;
        const name=net(p).name;
        if (!label && direction==='in') inputs.add(name);
        else driven.add(name);
    }
    for (const name of inputs) if (!driven.has(name)) {
        const n=netsByName.get(name)!;
        diagnostics.push({severity:'warning',code:'undriven-net',message:'No driver on '+name,recordIds:[...n.wireIds,...n.pins.map(p=>p.instanceId)]});
    }
    return { nets: [...netsByName.values()], netOfPin: (id, p) => pinNames.get(id + '\0' + p), netOfWire: id => wireNames.get(id), junctions: coords.filter((_, i) => degree[i]! >= 3), diagnostics };
}
