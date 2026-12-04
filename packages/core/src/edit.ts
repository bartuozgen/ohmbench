import { expandBus } from './bus.ts';
import { getAttr, setAttr } from './attrs.ts';
import { instanceSymbols } from './connect.ts';
import { transformPoint, type Point } from './geometry.ts';
import type { EditOp, SchDocument, SchRecord, SymbolResolver } from './types.ts';
export interface EditOptions {
    resolveSymbol?: SymbolResolver;
    fromPath?: string;
    wireFollow?: boolean;
}
export function uniqueInstanceName(name: string, occupied: ReadonlySet<string>, forceRename = false): string {
    const available = (candidate: string) => expandBus(candidate).every(bit => !occupied.has(bit.toLowerCase()));
    if (!forceRename && available(name)) return name;
    if (name.includes(',')) {
        const used = new Set(occupied);
        return name.split(',').map(part => {
            const candidate = uniqueInstanceName(part, used, forceRename);
            for (const bit of expandBus(candidate)) used.add(bit.toLowerCase());
            return candidate;
        }).join(',');
    }
    const [, base = name, suffix] = /^(.*?)(?:\d+)?(\[.*\])?$/.exec(name)!;
    let n = 1;
    while (!available((base || 'X') + n + (suffix ?? ''))) n++;
    return (base || 'X') + n + (suffix ?? '');
}
export function applyEdits(doc: SchDocument, ops: readonly EditOp[], options: EditOptions = {}) {
    let records = doc.records.slice(), serial = 0;
    const used = new Set(records.map(r => r.id));
    function id() { let s: string; do {
        s = 'e' + ++serial;
    } while (used.has(s)); used.add(s); return s; }
    function unique(name: string, except?: string) {
        const occupied = new Set<string>();
        for (const record of records) {
            if (record.kind !== 'instance' || record.id === except)
                continue;
            const instanceName = getAttr(record.props, 'name');
            if (instanceName)
                for (const bit of expandBus(instanceName))
                    occupied.add(bit.toLowerCase());
        }
        return uniqueInstanceName(name, occupied);
    }
    for (const op of ops) {
        switch (op.op) {
            case 'set_prop': {
                const r = records.find(r => r.kind === 'instance' && (r.id === op.instance || getAttr(r.props, 'name') === op.instance));
                if (!r || r.kind !== 'instance')
                    throw new Error('Unknown instance ' + op.instance);
                const value = op.key === 'name' && op.value ? unique(op.value, r.id) : op.value;
                records[records.indexOf(r)] = { ...r, dirty: true, props: setAttr(r.props, op.key, value) };
                break;
            }
            case 'add_instance': {
                const name = op.props.name || options.resolveSymbol?.(op.symbol, options.fromPath ?? '')?.template.name || 'X1';
                let props = '';
                for (const [k, v] of Object.entries({ ...op.props, name: unique(name) }))
                    props = setAttr(props, k, v);
                records.push({ kind: 'instance', id: id(), symbol: op.symbol, x: op.x, y: op.y, rot: op.rot ?? 0, flip: op.flip ?? 0, props });
                break;
            }
            case 'add_wire':
                records.push({ kind: 'wire', id: id(), x1: op.x1, y1: op.y1, x2: op.x2, y2: op.y2, props: op.label ? setAttr('', 'lab', op.label) : '' });
                break;
            case 'add_text':
                records.push({ kind: 'text', id: id(), text: op.text, x: op.x, y: op.y, rot: 0, flip: 0, hsize: op.size ?? 0.3, vsize: op.size ?? 0.3, props: '' });
                break;
            case 'delete': {
                const ids = new Set(op.ids);
                records = records.filter((r, i) => !ids.has(r.id) && !(r.kind === 'embedded' && ids.has(records[i - 1]?.id ?? '')));
                break;
            }
            case 'move': {
                const ids = new Set(op.ids), follow = new Set<string>();
                if (options.wireFollow) {
                    const defs = instanceSymbols({ records, trailing: '' }, options.resolveSymbol ?? (() => null), options.fromPath ?? '');
                    const anchors = new Map<string,Point>();
                    const moving = new Map<string,Point>();
                    const fixedPins = new Set<string>();
                    for (const r of records) {
                        if (r.kind === 'wire') {
                            for (const pt of [[r.x1,r.y1],[r.x2,r.y2]] as Point[]) anchors.set(pt.join(','),pt);
                        } else if (r.kind === 'instance') {
                            for (const pin of defs.get(r.id)?.pins ?? []) {
                                const pt = transformPoint(pin.x,pin.y,r), key = pt.join(',');
                                anchors.set(key,pt);
                                if (ids.has(r.id)) moving.set(key,pt);
                                else fixedPins.add(key);
                            }
                        }
                    }
                    for (const [key,pt] of moving) {
                        if (fixedPins.has(key)) {
                            records.push({kind:'wire', id:id(), x1:pt[0],y1:pt[1],x2:pt[0]+op.dx,y2:pt[1]+op.dy,props:''});
                        } else follow.add(key);
                    }
                    records = records.flatMap((r):SchRecord[] => {
                        if (r.kind !== 'wire' || ids.has(r.id)) return [r];
                        const dx=r.x2-r.x1,dy=r.y2-r.y1;
                        const interior = ([x,y]:Point) => (x-r.x1)*dy === (y-r.y1)*dx &&
                            (x-r.x1)*(x-r.x2)+(y-r.y1)*(y-r.y2)<0;
                        if (!follow.has([r.x1,r.y1].join(',')) && !follow.has([r.x2,r.y2].join(',')) &&
                            ![...moving.values()].some(interior)) return [r];
                        const cuts=[...anchors.values()].filter(interior).sort(([x,y],[u,v])=>(x-u)*dx+(y-v)*dy);
                        if (!cuts.length) return [r];
                        const ends:Point[]=[[r.x1,r.y1],...cuts,[r.x2,r.y2]];
                        return ends.slice(1).map(([x2,y2],i)=>({...r,id:i?id():r.id,dirty:true,x1:ends[i]![0],y1:ends[i]![1],x2,y2}));
                    });
                }
                records = records.map((r): SchRecord => {
                    const selected = ids.has(r.id);
                    if (r.kind === 'line' || r.kind === 'box' || r.kind === 'wire') {
                        const a = selected || r.kind === 'wire' && follow.has(r.x1 + ',' + r.y1);
                        const b = selected || r.kind === 'wire' && follow.has(r.x2 + ',' + r.y2);
                        return a || b ? { ...r, dirty: true, x1: r.x1 + (a ? op.dx : 0), y1: r.y1 + (a ? op.dy : 0), x2: r.x2 + (b ? op.dx : 0), y2: r.y2 + (b ? op.dy : 0) } : r;
                    }
                    if (selected && 'x' in r)
                        return { ...r, dirty: true, x: r.x + op.dx, y: r.y + op.dy };
                    if (selected && r.kind === 'poly')
                        return { ...r, dirty: true, points: r.points.map(([x, y]) => [x + op.dx, y + op.dy]) };
                    return r;
                });
            }
        }
    }
    return { doc: { ...doc, records }, snapshot: doc };
}
export function applyOps(doc: SchDocument, ops: readonly EditOp[], options: EditOptions & {
    resolveSym?: SymbolResolver;
    path?: string;
} = {}) {
    try {
        const result = applyEdits(doc, ops, { ...options, resolveSymbol: options.resolveSymbol ?? options.resolveSym, fromPath: options.fromPath ?? options.path });
        return { ...result, errors: [] as string[] };
    }
    catch (error) {
        return { doc, snapshot: doc, errors: [error instanceof Error ? error.message : String(error)] };
    }
}
