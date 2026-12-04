import { expandBus } from '../bus.ts';
import { hdlNet, hdlSection, type Port } from './hdl.ts';
import { simulationPins } from '../symbol.ts';
import { parseAttrs } from '../attrs.ts';
import { connect, instanceSymbols, isLabel } from '../connect.ts';
import type { Diagnostic, NetlistOptions, NetlistResult, SchDocument, SchematicResolver, SymbolDef, SymbolResolver } from '../types.ts';
const enabled = (s?: string) => /^(1|yes|true|on)$/i.test(s ?? '');
const basename = (s: string) => s.split('/').at(-1)!.replace(/\.(?:sym|sch)$/, '');
function tclWord(s: string) { return '"' + s.replace(/[\\"$\[\]]/g, '\\$&') + '"'; }
function floatingExpression(expression: string) {
    const calls: boolean[] = [];
    return expression.replace(/\bint\s*\(|[()]|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi, token => {
        if (token.endsWith('(')) {
            const truncation = token !== '(';
            calls.push(truncation);
            return truncation ? 'double(int(' : token;
        }
        if (token === ')') return calls.pop() ? '))' : token;
        // Tcl uses integer division when both operands are integers.
        return /^\d+$/.test(token) ? token.replace(/^0+(?=\d)/, '') + '.0' : token;
    });
}
const defaultSpiceFormat = '@name @pinlist @symname';
const formatPins = (sym: SymbolDef, format: string) => simulationPins(sym)
    .filter((p, i, all) => !enabled(p.attrs[format + '_ignore']) && all.findIndex(q => q.name === p.name) === i);
const extraFields = (sym: SymbolDef) => sym.attrs.extra?.trim().split(/\s+/).filter(Boolean) ?? [];

function spicePorts(sym: SymbolDef, format: string) {
    const pins = formatPins(sym, 'spice');
    const extras = new Set(extraFields(sym));
    const ports: string[] = [];
    // SPICE takes positional nodes between the instance name and the model or
    // subcircuit name. An extra field can appear in either position.
    const words = format.replace(/^\s*tcleval\(([\s\S]*)\)\s*$/, '$1')
        .replace(/\\+\r?\n/g, ' ').trim().split(/\s+/).filter(word => word !== '+');
    const name = words.findIndex(word => /(?:^|[^\\])@name\b/.test(word));
    for (const [index, word] of words.entries()) {
        if (index <= name) continue;
        if (word === '@pinlist') {
            ports.push(...pins.map(pin => pin.name));
            continue;
        }
        const named = /^@@([\w.$!:\[\]-]+)$/.exec(word);
        const indexed = /^@#(\d+):net_name$/.exec(word);
        const field = /^@(\w+)$/.exec(word);
        if (named) ports.push(named[1]!);
        else if (indexed && sym.pins[Number(indexed[1])]) ports.push(sym.pins[Number(indexed[1])]!.name);
        else if (field && extras.has(field[1]!) && words[index + 1] && !words[index + 1]!.includes('=')) ports.push(field[1]!);
        else break;
    }
    return ports.flatMap(expandBus);
}

export function netlist(doc: SchDocument, opts: NetlistOptions, resolve: SymbolResolver, schematic: SchematicResolver): NetlistResult;
export function netlist(doc: SchDocument, resolve: SymbolResolver, schematic: SchematicResolver, opts: NetlistOptions): NetlistResult;
export function netlist(doc: SchDocument, ...args: [
    SymbolResolver,
    SchematicResolver,
    NetlistOptions
] | [
    NetlistOptions,
    SymbolResolver,
    SchematicResolver
]): NetlistResult {
    const [resolve, schematic, opts] = typeof args[0] === 'function'
        ? args as [
            SymbolResolver,
            SchematicResolver,
            NetlistOptions
        ]
        : [args[1] as SymbolResolver, args[2] as SchematicResolver, args[0]] as const;
    const diagnostics: Diagnostic[] = [], globals = new Set<string>(), models = new Set<string>(), end: string[] = [], sections: string[] = [];
    type Child = {
        path: string;
        doc: SchDocument;
        sym: SymbolDef;
        name: string;
        stop: boolean;
        context: Record<string, string>;
        spiceFormat: string;
    };
    const queue: Child[] = [], variants: Child[] = [], seen = new Set<string>();
    function evaluate(value: string) {
        const match = /^\s*tcleval\(([\s\S]*)\)\s*$/.exec(value);
        if (!match)
            return value;
        if (!opts.evalTcl)
            throw Error('Format requires Tcl evaluation');
        return opts.evalTcl('subst ' + tclWord(match[1]!));
    }
    const spice = opts.format === 'spice', format = opts.format;
    function section(doc: SchDocument, path: string, name: string, parent?: Child) {
        const { stop = false, context = {} } = parent ?? {};
        const symbols = instanceSymbols(doc, resolve, path);
        const ignores = new Map<string,string>();
        for (const record of doc.records) {
            if (record.kind !== 'instance') continue;
            const key=format+'_ignore', symbol=symbols.get(record.id);
            const value=parseAttrs(record.props)[key] ?? symbol?.template[key] ?? symbol?.attrs[key];
            if (value?.startsWith('tcleval(')) {
                try { ignores.set(record.id,evaluate(value)); }
                catch (error) { diagnostics.push({severity:'warning',code:'ignore-expression',message:String(error),path,recordIds:[record.id]}); }
            }
        }
        const conn = connect(doc, resolve, path, symbols, ignores);
        diagnostics.push(...conn.diagnostics.map(d => ({ ...d, path })));
        const header: string[] = [], devices: string[] = [], code: string[] = [], ports: Port[] = [];
        const options = Object.assign({}, ...doc.records.flatMap(r => r.kind === 'instance' && symbols.get(r.id)?.type === 'netlist_options' ? [parseAttrs(r.props)] : []));
        for (const r of doc.records) {
            if (r.kind !== 'instance')
                continue;
            const sym = symbols.get(r.id);
            if (!sym)
                continue;
            const inst = parseAttrs(r.props), a = { ...sym.attrs, ...sym.template, ...inst };
            const ignore=ignores.get(r.id) ?? a[format + '_ignore'];
            if (enabled(ignore) || ignore === 'short' || stop)
                continue;
            if (isLabel(sym.type)) {
                if (sym.type.endsWith('pin') && a.lab)
                    ports.push({ label: a.lab, direction: sym.type === 'ipin' ? 'in' : sym.type === 'opin' ? 'out' : 'inout', type: a.sig_type });
                if ((enabled(a.global) || a.global === 'ground' || sym.type === 'global') && a.lab && a.lab !== '0')
                    globals.add(a.lab);
                continue;
            }
            if (parent && enabled(a.only_toplevel))
                continue;
            const ref = (a.default_schematic || sym.ref).replace(/(?:\.(?:sch|sym))?$/, '.sch');
            let schematicName = a.schematic;
            if (schematicName?.startsWith('tcleval(')) {
                try { schematicName = evaluate(schematicName.replace(/@symname/g, basename(sym.ref))); }
                catch { schematicName = undefined; }
            }
            const cell = basename(schematicName || sym.ref);
            const fmt = (spice && (opts.lvs || enabled(options.lvs_netlist)) && a.lvs_format) || a[spice ? 'format' : format + '_format'];
            if (format !== 'tedax' && (sym.type === 'subcircuit' || sym.type === 'tcleval([symtype])') && !enabled(a[format + '_primitive'])) {
                const base = basename(sym.ref);
                const spiceFormat = fmt || defaultSpiceFormat;
                const lookup = () => schematic(ref, sym.path) ?? (ref.includes('/') ? schematic(ref.slice(ref.lastIndexOf('/') + 1), sym.path) : null);
                const sub = seen.has(base) && (cell === base || seen.has(cell)) ? null : lookup();
                if (!seen.has(base)) {
                    seen.add(base);
                    if (spice && a.spice_sym_def) {
                        try {
                            models.add(evaluate(a.spice_sym_def.replace(/@symname/g, base)));
                        }
                        catch (e) {
                            diagnostics.push({ severity: 'error', code: 'tcl-error', message: String(e), recordIds: [r.id], path });
                        }
                    }
                    else if (sub)
                        queue.push({ ...sub, sym, name: base, stop: enabled(a.spice_stop), context: sym.template, spiceFormat });
                    else
                        diagnostics.push({ severity: 'warning', code: 'missing-schematic', message: 'Missing schematic ' + ref, recordIds: [r.id], path });
                }
                if (cell !== base && !seen.has(cell)) {
                    seen.add(cell);
                    const variant = schematic(schematicName!.replace(/(?:\.sch)?$/, '.sch'), sym.path) ?? sub;
                    if (variant)
                        variants.push({ ...variant, sym, name: cell, stop: enabled(a.spice_stop), context: a, spiceFormat });
                }
            }
            if (!fmt && format !== 'tedax' && sym.type !== 'subcircuit')
                continue;
            const names = expandBus(a.name ?? ''), pins = formatPins(sym, format);
            const deviceStart = devices.length;
            for (const [i, instanceName] of names.entries()) {
                function pinNet(pin: string) {
                    const bits = expandBus((conn.netOfPin(r.id, pin) ?? '').replace(/^#net/, 'net'));
                    const width = expandBus(pin).length;
                    return hdlNet(bits.length === 1 || names.length === 1 ? bits : Array.from({ length: width }, (_, j) => bits[(i * width + j) % bits.length]!), format);
                }
                function subst(s: string, depth = 0): string {
                    return s.replace(/\\(.)|@@([\w.$!:\[\]-]+)|@#(\d+):([\w]+)|@([\w]+)/g, (_m, esc: string, pin: string, idx: string, attr: string, key: string) => {
                        if (esc)
                            return esc;
                        if (pin)
                            return pinNet(pin);
                        if (idx !== undefined) {
                            const p = sym!.pins[Number(idx)];
                            return p ? attr === 'net_name' ? pinNet(p.name) : p.attrs[attr] ?? '' : '';
                        }
                        if (key === 'name')
                            return instanceName;
                        if (key === 'symname')
                            return cell;
                        if (key === 'pinlist')
                            return pins.map(p => pinNet(p.name)).join(' ');
                        if (key === 'spiceprefix' && options.spiceprefix === 'false')
                            return '';
                        if (key.startsWith('spice_get_'))
                            return '';
                        if (key === 'savecurrent')
                            return enabled(a.savecurrent) ? '\n.save i(' + instanceName.toLowerCase() + ')' : '';
                        if (!Object.hasOwn(a, key))
                            return Object.hasOwn(context, key) ? context[key]! : '';
                        const v = a[key]!;
                        const expr = /^expr\('(.*)'\)$/s.exec(v);
                        if (expr && depth < 5) {
                            const e = expr[1]!.replace(/@(\w+)/g, (token, field: string) => inst[field] ?? token);
                            // The reference expression dialect applies a signed engineering suffix as
                            // a separate term (1.5e+06u is parsed as 1.5 + 6u).
                            const factors: Record<string,number> = {f:1e-15,p:1e-12,n:1e-9,u:1e-6,m:1e-3,k:1e3,meg:1e6,g:1e9};
                            const numericExpr = e.replace(/(\d)e([+-]\d+(?:meg|[fpnumkg]))\b/gi,'$1$2')
                                .replace(/(\d+(?:\.\d*)?|\.\d+)(meg|[fpnumkg])\b/gi, (_, n:string, unit:string) => String(Number(n)*factors[unit.toLowerCase()]!));
                            if (opts.evalTcl && /^[\d\s.+*/%(),eE-]*(?:(?:int|abs|sqrt|pow|max|min|ceil|floor)[\d\s.+*/%(),eE-]*)*$/.test(numericExpr)) {
                                try {
                                    // Tcl's remainder operator requires integer operands.
                                    const arithmetic = numericExpr.includes('%') ? numericExpr : floatingExpression(numericExpr);
                                    return opts.evalTcl('format %.15g [expr {' + arithmetic + '}]');
                                }
                                catch { /* Keep parameterized expressions for SPICE. */ }
                            }
                            return "'" + e + "'";
                        }
                        return depth < 5 && /^@[\w]+$/.test(v) ? subst(v, depth + 1) : v;
                    });
                }
                let line: string;
                if (fmt)
                    line = subst(fmt.replace(/#(\w+)#(?=@name)/g, '$1').replace(/\\+\r?\n/g, ' '));
                else if (format === 'verilog')
                    line = cell + ' ' + instanceName + ' (' + pins.map(p => '.' + p.name + '(' + pinNet(p.name) + ')').join(', ') + ');';
                else if (format === 'vhdl')
                    line = instanceName + ' : entity work.' + cell + ' port map (' + pins.map(p => p.name + ' => ' + pinNet(p.name)).join(', ') + ');';
                else if (format === 'spectre')
                    line = subst('@name ( @pinlist ) @symname');
                else if (spice)
                    line = subst(defaultSpiceFormat);
                else
                    line = '';
                if (format === 'tedax') {
                    for (const pin of pins) {
                        const number = inst['pinnumber(' + pin.name + ')'] ?? pin.attrs.pinnumber ?? String(pin.index + 1);
                        devices.push('conn ' + pinNet(pin.name) + ' ' + instanceName + ' ' + number);
                    }
                }
                try {
                    line = evaluate(evaluate(line));
                }
                catch (e) {
                    diagnostics.push({ severity: 'error', code: 'tcl-error', message: String(e), recordIds: [r.id], path });
                    continue;
                }
                if (spice && sym.type !== 'netlist_commands') {
                    line = line.replace(/[ \t]+m=1?[ \t]*$/gm, '').replace(/\r?\n[ \t]*\+[ \t]*(?=\r?\n|$)/g, '').replace(/\.save\s+v\(\s*([^()\s]+)\s*\)/gi, (_, n: string) => '.save v(' + n.toLowerCase() + ')');
                }
                const model = a[spice ? 'device_model' : format + '_device_model'];
                if (model) {
                    try {
                        models.add(evaluate(subst(model)));
                    }
                    catch (e) {
                        diagnostics.push({ severity: 'error', code: 'tcl-error', message: String(e), recordIds: [r.id], path });
                    }
                }
                if (spice && sym.type === 'probe' && /^\.save\s+(?:v\([^()]+\)\s*)+$/i.test(line)) {
                    line = Array.from(line.matchAll(/v\(\s*([^()]+?)\s*\)/gi), m => m[1]!.trim().split(/\s+/).map(n => '.save v(' + n.toLowerCase() + ')').join('\n')).join('\n');
                }
                (a.place === 'header' ? header : a.place === 'end' ? (parent ? code : end) : sym.type === 'netlist_commands' && !parent ? code : devices).push(line);
            }
            if (spice && fmt?.includes('#@name') && names.length > 1) {
                const rows = devices.splice(deviceStart).map(line => line.split('\n'));
                for (const [index] of (rows[0] ?? []).entries())
                    for (const row of rows) devices.push(row[index]!);
            }
        }
        const symPorts = parent ? spice ? spicePorts(parent.sym, parent.spiceFormat)
            : simulationPins(parent.sym).flatMap(p => expandBus(p.name)) : ports.flatMap(p => expandBus(p.label));
        const extra = parent ? extraFields(parent.sym) : [];
        const params = Object.entries(parent?.sym.template ?? {}).filter(([k]) => !['name', 'm', '+', 'spiceprefix', ...extra].includes(k)).map(([k, v]) => k + '=' + v);
        const tag = { spice: 'S', spectre: 'F', verilog: 'V', vhdl: 'G', tedax: 'E' }[format];
        const architecture = doc.records.flatMap(r => r.kind === 'header' && r.tag === tag && r.text ? [r.text.replace(/\\([{}\\])/g, '$1')] : []);
        const body = [...header, ...devices, ...architecture, ...code];
        if (spice)
            sections.push([parent ? ['.subckt', name, ...symPorts, ...params].join(' ') : '* ' + name, ...body, ...(parent ? ['.ends'] : [])].join('\n'));
        else if (format === 'verilog' || format === 'vhdl')
            sections.push(hdlSection(format, name, ports, conn.nets.map(n => n.name), body));
        else if (format === 'tedax')
            sections.push(['tEDAx v1', 'begin netlist v1 ' + name, ...body, 'end netlist'].join('\n'));
        else
            sections.push([parent ? 'subckt ' + name + ' ( ' + symPorts.join(' ') + ' )' : 'simulator lang=spectre', ...body, ...(parent ? ['ends ' + name] : [])].join('\n'));
    }
    section(doc, opts.topPath, opts.topName);
    let i = 0, j = 0;
    while (i < queue.length || j < variants.length) {
        const sub = i < queue.length ? queue[i++]! : variants[j++]!;
        section(sub.doc, sub.path, sub.name, sub);
    }
    return { text: [...sections, ...(spice ? [...globals].map(g => '.GLOBAL ' + g) : []), ...models, ...end, ...(spice ? ['.end'] : [])].join('\n') + '\n', diagnostics };
}
