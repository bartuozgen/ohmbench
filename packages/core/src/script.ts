import { getAttr, parseAttrs } from './attrs.ts';
import { connect, instanceSymbols, isLabel } from './connect.ts';
import { applyEdits, uniqueInstanceName } from './edit.ts';
import { bounds, transformPoint, type Bounds, type Point } from './geometry.ts';
import { simulationPins, symbolReference } from './symbol.ts';
import { write } from './write.ts';
import type { EditOp, InstanceRecord, SchDocument, SchRecord, SymbolDef, SymbolResolver } from './types.ts';

/**
 * A line language for schematic edits. The author names devices, pins and nets;
 * this module finds positions, labels and wires. See `scriptHelp`.
 */
export const scriptHelp = `!set NAME key=value ...            change parameters (name=NEW renames)
!add SYMBOL NAME(net,net,...) key=value ...   new device; nets in the symbol's pin order, _ leaves a pin open. Optional: near OTHER, @x,y, r90, r180, r270, flip
!wire A.pin B.pin                  connect two pins
!net A.pin NET                     connect a pin to a named net (replaces its present connection)
!del NAME NAME ...                 delete devices
!move NAME dx dy                   move a device, wires follow (grid 10, x right, y down)
!text x,y "words"                  place a note
!sim                               run the simulation after the edits`;

const GRID = 10;
const snap = (v: number) => Math.round(v / GRID) * GRID;
const overlaps = (a: Bounds, b: Bounds) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const at = (p: Point) => p[0] + ',' + p[1];

/** Splits on blanks, keeping quoted parts together. \n, \" and \\ work inside quotes. */
export function scriptWords(line: string): string[] {
    const words: string[] = [];
    let word = '', quoted = false, started = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i]!;
        if (quoted && c === '\\' && i + 1 < line.length) {
            const next = line[++i]!;
            word += next === 'n' ? '\n' : next === '"' || next === '\\' ? next : '\\' + next;
        } else if (c === '"') {
            quoted = !quoted;
            started = true;
        } else if (!quoted && /\s/.test(c)) {
            if (started) words.push(word);
            word = '';
            started = false;
        } else {
            word += c;
            started = true;
        }
    }
    if (quoted) throw Error('Missing closing quote');
    if (started) words.push(word);
    return words;
}

export class EditScript {
    readonly ops: EditOp[] = [];
    simulate = false;
    private doc: SchDocument;
    private given: ReadonlySet<string>;
    /** Pins of the nets that had only a generated name when the script began. Those names change with every edit. */
    private unnamed: ReadonlyMap<string, (readonly [string, string])[]>;
    constructor(private base: SchDocument, private resolve: SymbolResolver, private path: string) {
        this.doc = base;
        this.given = new Set(base.records.map(r => r.id));
        this.unnamed = new Map(this.connectivity(base).nets.filter(n => /^#net\d+$/.test(n.name)).map(n => [n.name.slice(1), n.pins.map(p => [p.instanceId, p.pin] as const)]));
    }

    get document() { return this.doc; }

    /** Runs one command. Either all of its edits are kept or none. */
    run(line: string) {
        const [verb, ...words] = scriptWords(line.trim().replace(/^!/, ''));
        if (verb === 'sim') {
            this.simulate = true;
            return;
        }
        const actions: Record<string, (words: string[]) => void> = {
            set: w => this.set(w), add: w => this.add(w), wire: w => this.wire(w), net: w => this.net(w),
            del: w => this.remove(w), move: w => this.move(w), text: w => this.text(w),
        };
        if (!verb || !Object.hasOwn(actions, verb)) throw Error('Unknown command ' + (verb ?? ''));
        const doc = this.doc, ops = this.ops.slice();
        try {
            actions[verb]!(words);
            // The receiver only gets the edits, so they alone must lead to the same drawing.
            if (write(this.apply(this.base, this.ops)) !== write(this.doc)) throw Error('This cannot be combined with the earlier commands');
        } catch (error) {
            this.doc = doc;
            this.ops.splice(0, Infinity, ...ops);
            throw error;
        }
    }

    private symbols(doc = this.doc) { return instanceSymbols(doc, this.resolve, this.path); }
    private connectivity(doc = this.doc) { return connect(doc, this.resolve, this.path); }
    private instances(doc = this.doc) { return doc.records.filter((r): r is InstanceRecord => r.kind === 'instance'); }

    private push(op: EditOp) {
        this.doc = this.apply(this.doc, [op]);
        this.ops.push(op);
    }

    private apply(doc: SchDocument, ops: EditOp[]) {
        return applyEdits(doc, ops, { resolveSymbol: this.resolve, fromPath: this.path, wireFollow: true }).doc;
    }

    private find(name: string | undefined) {
        const all = this.instances();
        const exact = all.find(r => getAttr(r.props, 'name') === name);
        const loose = all.filter(r => getAttr(r.props, 'name')?.toLowerCase() === name?.toLowerCase());
        const found = exact ?? (loose.length === 1 ? loose[0] : undefined);
        if (!found) throw Error('No device named ' + name);
        return found;
    }

    private pin(reference: string | undefined) {
        const dot = reference?.lastIndexOf('.') ?? -1;
        if (!reference || dot < 1) throw Error('Expected DEVICE.pin, got ' + reference);
        const device = this.find(reference.slice(0, dot)), wanted = reference.slice(dot + 1);
        const sym = this.symbols().get(device.id);
        const pins = sym ? simulationPins(sym) : [];
        const loose = pins.filter(p => p.name.toLowerCase() === wanted.toLowerCase());
        const pin = pins.find(p => p.name === wanted) ?? (loose.length === 1 ? loose[0] : undefined);
        if (!pin) throw Error(reference.slice(0, dot) + ' has no pin ' + wanted + (pins.length ? '. Pins: ' + pins.map(p => p.name).join(' ') : ''));
        return { device, sym: sym!, pin, point: transformPoint(pin.x, pin.y, device) };
    }

    private parameters(words: string[]) {
        return words.map(word => {
            const i = word.indexOf('=');
            if (i < 1) throw Error('Expected key=value, got ' + word);
            return [word.slice(0, i), word.slice(i + 1)] as const;
        });
    }

    /** The spelling of a parameter that the device already has, since symbols differ in w and W. */
    private key(wanted: string, known: Record<string, string>) {
        return wanted in known ? wanted : Object.keys(known).find(k => k.toLowerCase() === wanted.toLowerCase()) ?? wanted;
    }

    private set([name, ...words]: string[]) {
        let device = this.find(name);
        const parameters = this.parameters(words);
        if (!parameters.length) throw Error('Nothing to set on ' + name);
        for (const [wanted, value] of parameters) {
            const key = this.key(wanted, parseAttrs(device.props));
            const current = getAttr(device.props, 'name')!;
            if (key === 'name' && this.instances().some(r => r.id !== device.id && getAttr(r.props, 'name')?.toLowerCase() === value.toLowerCase()))
                throw Error('The name ' + value + ' is already used');
            this.push({ op: 'set_prop', instance: current, key, value });
            device = this.instances().find(r => r.id === device.id)!;
        }
    }

    private symbol(reference: string | undefined): SymbolDef {
        if (!reference) throw Error('Missing symbol name');
        const wanted = reference.replace(/\.sym$/, '');
        // Reuse the spelling that the schematic already uses for this symbol.
        const used = this.instances().map(symbolReference).find(ref => ref.replace(/\.sym$/, '') === wanted || ref.replace(/\.sym$/, '').endsWith('/' + wanted));
        for (const ref of [used, 'devices/' + wanted + '.sym', wanted + '.sym', reference]) {
            const symbol = ref && this.resolve(ref, this.path);
            if (symbol) return { ...symbol, ref };
        }
        throw Error('No symbol ' + reference);
    }

    private insert(symbol: SymbolDef, place: Pick<InstanceRecord, 'x' | 'y' | 'rot' | 'flip'>, props: Record<string, string>) {
        const occupied = new Set(this.instances().map(r => getAttr(r.props, 'name')?.toLowerCase() ?? ''));
        const name = uniqueInstanceName(props.name ?? symbol.template.name ?? 'X1', occupied);
        this.push({ op: 'add_instance', symbol: symbol.ref, ...place, props: { ...props, name } });
        return this.instances().at(-1)!;
    }

    /** The lasting name of a net. A net known by its generated name gets a label first. */
    private netName(name: string) {
        const pins = this.unnamed.get(name.replace(/^#/, ''));
        for (const [id, pinName] of pins ?? []) {
            const device = this.instances().find(r => r.id === id), sym = this.symbols().get(id), pin = sym?.pins.find(p => p.name === pinName);
            if (!device || !sym || !pin) continue;
            const now = this.connectivity().netOfPin(id, pinName);
            if (now && !/^#net\d+$/.test(now)) return now;
            const fresh = this.freshNet();
            this.label(fresh, transformPoint(pin.x, pin.y, device), this.side(sym, pin, device));
            return fresh;
        }
        return name;
    }

    private label(net: string, point: Point, side: Point) {
        const ground = net === '0';
        if (side[0]) {
            // A short wire keeps the label clear of the device's own text.
            const end: Point = [point[0] + side[0] * (side[0] > 0 ? 40 : 20), point[1]];
            const stub: EditOp = { op: 'add_wire', x1: point[0], y1: point[1], x2: end[0], y2: end[1] };
            const clear = !this.obstacles().some(b => overlaps(b, [end[0] - 5, end[1] - 5, end[0] + 5, end[1] + 15]));
            if (clear && this.joinsOnly(this.partition(this.doc), applyEdits(this.doc, [stub]).doc)) {
                this.push(stub);
                point = end;
                if (ground) side = [0, 1];
            }
        }
        const supply = !ground && this.instances().some(r => /(^|\/)vdd\.sym$/.test(r.symbol) && getAttr(r.props, 'lab') === net);
        // Ground and supply symbols read well only below and above a pin.
        const symbol = this.symbol(ground && side[1] >= 0 && !side[0] ? 'gnd' : supply && side[1] <= 0 && !side[0] ? 'vdd' : 'lab_pin');
        this.insert(symbol, { x: point[0], y: point[1], rot: 0, flip: side[0] > 0 ? 1 : 0 }, { name: 'p1', lab: net });
    }

    /** Unit vector pointing away from the device body at a pin. */
    private side(sym: SymbolDef, pin: { x: number; y: number }, device: Pick<InstanceRecord, 'x' | 'y' | 'rot' | 'flip'>): Point {
        const xs = sym.pins.map(p => p.x), ys = sym.pins.map(p => p.y);
        const left = pin.x === Math.min(...xs), right = pin.x === Math.max(...xs), top = pin.y === Math.min(...ys), bottom = pin.y === Math.max(...ys);
        const horizontal = Math.abs(pin.x) >= Math.abs(pin.y) && (left || right) || !(top || bottom);
        const local: Point = horizontal ? [pin.x < 0 ? -1 : 1, 0] : [0, pin.y < 0 ? -1 : 1];
        const [x, y] = transformPoint(local[0], local[1], { ...device, x: 0, y: 0 });
        return [x, y];
    }

    private obstacles(): Bounds[] {
        const symbols = this.symbols();
        return this.doc.records.flatMap((r): Bounds[] => {
            if (r.kind === 'instance') {
                const body = this.body(symbols.get(r.id), r);
                return [body];
            }
            const b = bounds(r);
            return b ? [[b[0] - 1, b[1] - 1, b[2] + 1, b[3] + 1]] : [];
        });
    }

    /** Space taken by a device, with room for its name and value. */
    private body(sym: SymbolDef | null | undefined, place: Pick<InstanceRecord, 'x' | 'y' | 'rot' | 'flip'> & { props?: string }): Bounds {
        const properties = { ...sym?.template, ...parseAttrs(place.props ?? '') };
        const shown = (text: string) => text.replace(/@(\w+)/g, (_, key: string) => properties[key] ?? '####');
        const points: Point[] = [[place.x, place.y]];
        for (const part of sym?.doc.records ?? []) {
            const b = part.kind === 'text' ? bounds({ ...part, text: shown(part.text) }) : bounds(part);
            if (b) points.push(...([[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]] as Point[]).map(([x, y]) => transformPoint(x, y, place)));
        }
        const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }

    private freePlace(sym: SymbolDef, anchor: Point, turn: Pick<InstanceRecord, 'rot' | 'flip'>) {
        const obstacles = this.obstacles();
        const body = this.body(sym, { x: 0, y: 0, ...turn });
        // Room for a net label or a wire around every side.
        const area: Bounds = [body[0] - 50, body[1] - 20, body[2] + 40, body[3] + 30];
        const origin: Point = [snap(anchor[0]), snap(anchor[1])];
        for (let radius = 0; radius <= 400; radius++) {
            let best: Point | undefined, distance = Infinity;
            for (let i = -radius; i <= radius; i++) for (const [dx, dy] of [[i, -radius], [i, radius], [-radius, i], [radius, i]] as Point[]) {
                const x = origin[0] + dx * GRID, y = origin[1] + dy * GRID, d = dx * dx + dy * dy;
                if (d >= distance || obstacles.some(o => overlaps(o, [area[0] + x, area[1] + y, area[2] + x, area[3] + y]))) continue;
                best = [x, y];
                distance = d;
            }
            if (best) return best;
        }
        throw Error('No free space near the requested place');
    }

    private netPoints(net: string): Point[] {
        const connectivity = this.connectivity(), symbols = this.symbols();
        const found = connectivity.nets.find(n => n.name.toLowerCase() === net.toLowerCase());
        return (found?.pins ?? []).flatMap(p => {
            const device = this.instances().find(r => r.id === p.instanceId)!, pin = symbols.get(device.id)?.pins.find(q => q.name === p.pin);
            return pin ? [transformPoint(pin.x, pin.y, device)] : [];
        });
    }

    private add([reference, ...words]: string[]) {
        const symbol = this.symbol(reference);
        const head = /^([^()\s]+)(?:\((.*)\))?$/.exec(words.shift() ?? '');
        if (!head) throw Error('Expected NAME(net,...)');
        const name = head[1]!, pins = simulationPins(symbol);
        const nets = (head[2] ?? '').split(',').map(n => n.trim()).map(n => n === '_' ? '' : n);
        if (nets.some(n => /\s/.test(n))) throw Error('Net names cannot contain blanks');
        if (nets.length > Math.max(1, pins.length)) throw Error(name + ' has ' + pins.length + ' pins: ' + pins.map(p => p.name).join(' '));
        if (this.instances().some(r => getAttr(r.props, 'name')?.toLowerCase() === name.toLowerCase())) throw Error('The name ' + name + ' is already used');
        nets.forEach((net, i) => { nets[i] = net && this.netName(net); });
        let place: Point | undefined, near: string | undefined, rot: InstanceRecord['rot'] = 0, flip: InstanceRecord['flip'] = 0;
        const settings: string[] = [];
        while (words.length) {
            const word = words.shift()!, position = /^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(word);
            if (word.includes('=')) settings.push(word);
            else if (position) place = [snap(Number(position[1])), snap(Number(position[2]))];
            else if (word === 'near') near = words.shift();
            else if (/^r(90|180|270)$/.test(word)) rot = Number(word.slice(1)) / 90 as InstanceRecord['rot'];
            else if (word === 'flip') flip = 1;
            else throw Error('Unexpected ' + word);
        }
        const parameters = { ...symbol.template, ...Object.fromEntries(this.parameters(settings).map(([k, v]) => [this.key(k, symbol.template), v])), name };
        if (!place) {
            const anchors = near ? [this.find(near)].map((r): Point => [r.x, r.y]) : nets.filter(n => n && n !== '0').flatMap(n => {
                const points = this.netPoints(n);
                return points.length && points.length <= 6 ? points : [];
            });
            const boxes = this.obstacles();
            const anchor: Point = anchors.length ? [anchors.reduce((s, p) => s + p[0], 0) / anchors.length, anchors.reduce((s, p) => s + p[1], 0) / anchors.length]
                : boxes.length ? [Math.max(...boxes.map(b => b[2])) + 60, boxes.reduce((s, b) => s + (b[1] + b[3]) / 2, 0) / boxes.length] : [0, 0];
            place = this.freePlace(symbol, anchor, { rot, flip });
        }
        const device = this.insert(symbol, { x: place[0], y: place[1], rot, flip }, parameters);
        pins.forEach((pin, i) => {
            if (nets[i]) this.label(nets[i]!, transformPoint(pin.x, pin.y, device), this.side(symbol, pin, device));
        });
    }

    /** Net of every device pin, to check that a wire joined what was asked and nothing else. */
    private partition(doc: SchDocument) {
        const connectivity = this.connectivity(doc);
        return new Map(connectivity.nets.flatMap(n => n.pins.map(p => [p.instanceId + '\0' + p.pin, n.name] as const)));
    }

    /** Whether the pins of `doc` are grouped as before, apart from the nets that `joined` maps together. */
    private joinsOnly(before: Map<string, string>, doc: SchDocument, joined = (net: string) => net) {
        const after = this.partition(doc), forward = new Map<string, string>(), back = new Map<string, string>();
        return [...before].every(([pin, old]) => {
            const now = after.get(pin)!, net = joined(old);
            if ((forward.get(net) ?? now) !== now || (back.get(now) ?? net) !== net) return false;
            forward.set(net, now);
            back.set(now, net);
            return true;
        });
    }

    private wire([from, to]: string[]) {
        const a = this.pin(from), b = this.pin(to), before = this.partition(this.doc);
        const key = (p: typeof a) => p.device.id + '\0' + p.pin.name;
        const netA = before.get(key(a))!, netB = before.get(key(b))!;
        if (netA === netB) return;
        const named = [netA, netB].filter(n => !/^#net\d+$/.test(n));
        if (named.length === 2) throw Error(from + ' is on ' + netA + ' and ' + to + ' is on ' + netB + '. Use !net to change one of them');
        const [x1, y1] = a.point, [x2, y2] = b.point, joined = (n: string) => n === netB ? netA : n;
        const sideA = this.side(a.sym, a.pin, a.device), sideB = this.side(b.sym, b.pin, b.device);
        const out = (p: Point, side: Point, d: number): Point => [p[0] + side[0] * d, p[1] + side[1] * d];
        const routes: Point[][] = [[a.point, [x2, y1], b.point], [a.point, [x1, y2], b.point]];
        for (const d of [20, 30, 40, 60]) {
            const p = out(a.point, sideA, d), q = out(b.point, sideB, d);
            routes.push([a.point, p, [q[0], p[1]], q, b.point], [a.point, p, [p[0], q[1]], q, b.point]);
        }
        const bodies = this.instances().filter(r => r.id !== a.device.id && r.id !== b.device.id).map(r => this.shape(r));
        for (const route of routes) {
            const points = route.filter((p, i) => !i || at(p) !== at(route[i - 1]!));
            const segments = points.slice(1).map((p, i) => [points[i]!, p] as const);
            if (segments.some(([p, q]) => bodies.some(box => overlaps(box, [Math.min(p[0], q[0]) - 1, Math.min(p[1], q[1]) - 1, Math.max(p[0], q[0]) + 1, Math.max(p[1], q[1]) + 1])))) continue;
            const ops = segments.map(([p, q]): EditOp => ({ op: 'add_wire', x1: p[0], y1: p[1], x2: q[0], y2: q[1] }));
            if (this.joinsOnly(before, applyEdits(this.doc, ops).doc, joined)) {
                ops.forEach(op => this.push(op));
                return;
            }
        }
        // No clean path: join by name instead.
        const net = named[0] ?? this.freshNet();
        if (netA !== net) this.label(net, a.point, sideA);
        if (netB !== net) this.label(net, b.point, sideB);
    }

    /** Drawn lines and pins of a device, without its texts. */
    private shape(r: InstanceRecord): Bounds {
        const sym = this.symbols().get(r.id);
        return bounds(r, sym ? { ...sym, doc: { ...sym.doc, records: sym.doc.records.filter(p => p.kind !== 'text') } } : null)!;
    }

    private freshNet() {
        const used = new Set(this.connectivity().nets.map(n => n.name.toLowerCase()));
        let n = 1;
        while (used.has('n' + n)) n++;
        return 'n' + n;
    }

    private net([reference, name]: string[]) {
        if (!name || /\s/.test(name)) throw Error('Expected !net DEVICE.pin NET');
        let target = this.pin(reference);
        name = this.netName(name);
        const current = () => this.connectivity().netOfPin(target.device.id, target.pin.name);
        if (current() === name) return;
        const before = current();
        const others = this.partition(this.doc);
        others.delete(target.device.id + '\0' + target.pin.name);
        if (before) this.detach(target.point, target.device.id, true);
        target = this.pin(reference);
        this.label(name, target.point, this.side(target.sym, target.pin, target.device));
        if (current() !== name) throw Error(reference + ' stays on ' + before + '. Move it away from the pin it touches first');
        // Labels were replaced on the way and new ones may have taken over their ids.
        const symbols = this.symbols();
        for (const key of others.keys()) {
            const symbol = symbols.get(key.split('\0')[0]!);
            if (!symbol || isLabel(symbol.type)) others.delete(key);
        }
        if (!this.joinsOnly(others, this.doc)) throw Error('Taking ' + reference + ' off its net would change other connections');
    }

    /**
     * Removes the wires and labels that hang only on this point. With `cut` the point is also taken off wires that
     * lead on to other devices; those keep their net through labels.
     */
    private detach(point: Point, device: string, cut: boolean) {
        const ids = new Set<string>(), symbols = this.symbols(), before = this.partition(this.doc);
        let here: Point | undefined = point;
        while (here) {
            const [x, y] = here as Point, start = here === point;
            const wires = this.doc.records.filter(r => !ids.has(r.id) && r.kind === 'wire' && (r.x2 - r.x1) * (y - r.y1) === (r.y2 - r.y1) * (x - r.x1)
                && x >= Math.min(r.x1, r.x2) && x <= Math.max(r.x1, r.x2) && y >= Math.min(r.y1, r.y2) && y <= Math.max(r.y1, r.y2));
            const wire: SchRecord | undefined = wires[0];
            const ends = wire?.kind === 'wire' && (wire.x1 === x && wire.y1 === y || wire.x2 === x && wire.y2 === y);
            const others = this.instances().filter(r => r.id !== device && !ids.has(r.id) && symbols.get(r.id)?.pins.some(p => at(transformPoint(p.x, p.y, r)) === at([x, y])));
            const labels = others.filter(r => isLabel(symbols.get(r.id)!.type));
            const shared = labels.length < others.length || wires.length > 1 || !!wire && (!ends || labels.length > 0);
            if (shared && !(start && cut)) break;
            for (const r of labels) ids.add(r.id);
            for (const r of wires) ids.add(r.id);
            here = !shared && wire?.kind === 'wire' ? wire.x1 === x && wire.y1 === y ? [wire.x2, wire.y2] : [wire.x1, wire.y1] : undefined;
        }
        if (!ids.size) return;
        this.drop(ids);
        this.reconnect(before, device);
    }

    /** Labels the parts of nets that fell apart or lost their name, so that all other pins stay connected as before. */
    private reconnect(before: Map<string, string>, device: string) {
        const after = this.partition(this.doc), parts = new Map<string, Map<string, string>>();
        for (const [pin, net] of before) {
            const now = after.get(pin);
            if (now === undefined || pin.startsWith(device + '\0')) continue;
            if (!parts.has(net)) parts.set(net, new Map());
            if (!parts.get(net)!.has(now)) parts.get(net)!.set(now, pin);
        }
        const symbols = this.symbols();
        for (const [net, fragments] of parts) {
            const unnamed = /^#net\d+$/.test(net);
            if (unnamed && fragments.size < 2) continue;
            const name = unnamed ? this.freshNet() : net;
            for (const [now, pin] of fragments) {
                if (now === name) continue;
                const [id, pinName] = pin.split('\0'), r = this.instances().find(r => r.id === id)!, sym = symbols.get(id!)!;
                const p = sym.pins.find(p => p.name === pinName)!;
                this.label(name, transformPoint(p.x, p.y, r), this.side(sym, p, r));
            }
        }
    }

    /** Deletes records, whether they came with the document or were made by this script. */
    private drop(ids: ReadonlySet<string>) {
        const known = this.doc.records.filter(r => ids.has(r.id));
        const made = known.filter(r => !this.given.has(r.id));
        const rest = known.filter(r => !made.includes(r)).map(r => r.id);
        for (const r of made) {
            const name = r.kind === 'instance' ? getAttr(r.props, 'name') : undefined;
            for (let i = this.ops.length - 1; i >= 0; i--) {
                const op = this.ops[i]!;
                if (op.op === 'add_instance' && op.props.name === name || op.op === 'set_prop' && op.instance === name
                    || r.kind === 'wire' && op.op === 'add_wire' && op.x1 === r.x1 && op.y1 === r.y1 && op.x2 === r.x2 && op.y2 === r.y2) this.ops.splice(i, 1);
            }
        }
        this.doc = applyEdits(this.doc, [{ op: 'delete', ids: made.map(r => r.id) }]).doc;
        if (rest.length) this.push({ op: 'delete', ids: rest });
    }

    private remove(names: string[]) {
        if (!names.length) throw Error('Nothing to delete');
        const devices = names.map(name => this.find(name)), symbols = this.symbols();
        const points = devices.flatMap(r => (symbols.get(r.id)?.pins ?? []).map(p => transformPoint(p.x, p.y, r)));
        this.drop(new Set(devices.map(r => r.id)));
        // Labels and wire ends that only served the deleted pins would stay behind as clutter.
        for (const point of points) this.detach(point, '', false);
    }

    private move([name, dx, dy]: string[]) {
        const device = this.find(name), x = snap(Number(dx)), y = snap(Number(dy));
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Expected !move NAME dx dy');
        const index = this.ops.findIndex(op => op.op === 'add_instance' && op.props.name === name);
        if (index < 0) {
            const before = this.partition(this.doc);
            this.push({ op: 'move', ids: [device.id], dx: x, dy: y });
            if (!this.joinsOnly(before, this.doc)) throw Error('There ' + name + ' or its wires would touch another net. Choose another distance');
            return;
        }
        throw Error('Give ' + name + ' its position with @x,y when adding it');
    }

    private text([position, ...words]: string[]) {
        const p = /^@?(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(position ?? '');
        if (!p || !words.length) throw Error('Expected !text x,y "words"');
        this.push({ op: 'add_text', text: words.join(' '), x: snap(Number(p[1])), y: snap(Number(p[2])) });
    }
}

/** A compact listing of the circuit for the assistant: one device per line with the net on each pin. */
export function describe(doc: SchDocument, resolve: SymbolResolver, path: string): string {
    const symbols = instanceSymbols(doc, resolve, path), connectivity = connect(doc, resolve, path, symbols);
    const lines: string[] = [], used = new Map<string, string[]>();
    for (const r of doc.records) {
        if (r.kind !== 'instance') continue;
        const sym = symbols.get(r.id), { name, ...properties } = parseAttrs(r.props);
        if (sym && isLabel(sym.type)) continue;
        const short = symbolReference(r).replace(/^devices\//, '').replace(/\.sym$/, ''), pins = sym ? simulationPins(sym) : [];
        used.set(short, pins.map(p => p.name));
        const nets = pins.map(p => (connectivity.netOfPin(r.id, p.name) ?? '_').replace('#', ''));
        const parameters = Object.entries(properties).map(([k, v]) => k + '=' + (/[\s"]|^$/.test(v) ? JSON.stringify(v) : v));
        lines.push([short, name + '(' + nets.join(',') + ')', '@' + r.x + ',' + r.y, ...(r.rot ? ['r' + r.rot * 90] : []), ...(r.flip ? ['flip'] : []), ...parameters].join(' '));
    }
    return [...lines, '', 'Pins: ' + [...used].filter(([, pins]) => pins.length).map(([name, pins]) => name + '(' + pins.join(',') + ')').join(' ')].join('\n');
}

const quantity = String.raw`[-+]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[-+]?\d+)?\s?(?:meg|[afpnuµmkgt])?(?:ohm|Ω|[fhva]|hz)?`;
/** Plain requests that need no model: "RD1 10k", "set RD1 to 10k", "RD1'i 10k yap", "M1 w=40u l=2u", "delete R3", "simulate". */
export function quickCommand(request: string, doc: SchDocument): string[] | undefined {
    const text = request.trim().replace(/[.!]$/, '');
    if (/^(run|sim|simulate|run (?:the )?simulation|simüle et|simülasyonu? (?:çalıştır|başlat)|çalıştır)$/i.test(text)) return ['!sim'];
    const devices = new Map(doc.records.flatMap(r => r.kind === 'instance' && getAttr(r.props, 'name') ? [[getAttr(r.props, 'name')!.toLowerCase(), r] as const] : []));
    const named = (word: string) => {
        const r = devices.get(word.toLowerCase().replace(/['’]?[iıuüyae]?$/, m => /^['’]/.test(m) ? '' : m));
        return r && getAttr(r.props, 'name');
    };
    const removal = /^(?:delete|remove|del|sil)\s+(\S+)$|^(\S+)\s+sil$/i.exec(text), victim = removal && named(removal[1] ?? removal[2]!);
    if (victim) return ['!del ' + victim];
    const assign = /^(?:set\s+)?(\S+)\s+((?:\w+=[^\s"]+\s*)+)$/i.exec(text), target = assign && named(assign[1]!);
    if (target) {
        const properties = parseAttrs(devices.get(target.toLowerCase())!.props);
        // Unknown parameter names may be a mistake that the model can interpret.
        return assign![2]!.trim().split(/\s+/).every(p => Object.keys(properties).some(k => k.toLowerCase() === p.split('=')[0]!.toLowerCase())) ? ['!set ' + target + ' ' + assign![2]!.trim()] : undefined;
    }
    const value = new RegExp(String.raw`^(?:(?:set|change|make)\s+)?((?:\S+(?:\s*,\s*|\s+(?:and|ve)\s+))*\S+?)\s*(?:=|\s(?:to|=)\s|\s)\s*(${quantity})(?:\s+(?:yap|olsun))?$`, 'i').exec(text);
    if (!value) return undefined;
    const names = value[1]!.split(/\s*,\s*|\s+(?:and|ve)\s+/).map(named);
    const amount = value[2]!.replace(/\s/g, '').replace(',', '.').replace('µ', 'u').replace(/(?:ohm|Ω|hz)$/i, '').replace(/([afpnumkgt])[fhva]$/i, '$1');
    if (!names.length || !names.every(name => name && /^[-+\d.]/.test(parseAttrs(devices.get(name.toLowerCase())!.props).value ?? ''))) return undefined;
    // A source value such as "dc 0.9 ac 1" does not match above; its meaning needs the model.
    if (names.some(name => /\s/.test(parseAttrs(devices.get(name!.toLowerCase())!.props).value ?? ''))) return undefined;
    return names.map(name => '!set ' + name + ' value=' + amount);
}
