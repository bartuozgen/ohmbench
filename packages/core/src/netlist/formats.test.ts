import { expect, it } from 'vitest';
import { netlist, parseSch, loadSymbol, writeSch, applyOps, type NetlistOptions, type SymbolResolver } from '../index.ts';
const symbols: Record<string, string> = {
    in: 'K {type=ipin}\nB 5 -1 -1 1 1 {name=p dir=in}',
    out: 'K {type=opin}\nB 5 -1 -1 1 1 {name=p dir=out}',
    buf: 'K {type=buffer template="name=B1" format="@name @pinlist @symname" lvs_format="LVS @name @@A @#1:net_name @#0:pinnumber" spectre_format="@name ( @pinlist ) gain" verilog_format="assign @@Z = @@A;" vhdl_format="@@Z <= @@A;" tedax_format="footprint @name SOT23"}\nB 5 -1 -1 1 1 {name=A dir=in pinnumber=2}\nB 5 19 -1 21 1 {name=Z dir=out pinnumber=1}',
};
const resolve: SymbolResolver = ref => symbols[ref] ? loadSymbol(ref, ref, symbols[ref]!) : null;
const original = 'C {in} 0 0 0 0 {lab=clk}\nC {out} 20 0 0 0 {lab=q}\nC {buf} 0 0 0 0 {name=B1}\n';
const doc = parseSch(original);
const opts: NetlistOptions = { topName: 'test', topPath: 'test.sch', format: 'spice' };
it('supports both editor and server entry points and keeps undo atomic', () => {
    expect(writeSch(doc)).toBe(original);
    const edited = applyOps(doc, [{ op: 'add_instance', symbol: 'buf', x: 100, y: 0, props: {} }], { resolveSym: resolve });
    expect(edited.errors).toEqual([]);
    expect(writeSch(edited.doc)).toContain('name=B2');
    const failed = applyOps(doc, [{ op: 'delete', ids: ['r2'] }, { op: 'set_prop', instance: 'missing', key: 'name', value: 'x' }]);
    expect(failed.doc).toBe(doc);
    expect(failed.errors.length).toBe(1);
    expect(netlist(doc, opts, resolve, () => null)).toEqual(netlist(doc, resolve, () => null, opts));
});
it.each([
    ['verilog', ['module test(input clk, output q);', 'assign q = clk;']],
    ['vhdl', ['clk : in std_logic', 'q : out std_logic', 'q <= clk;']],
    ['spectre', ['simulator lang=spectre', 'B1 ( clk q ) gain']],
    ['tedax', ['begin netlist v1 test', 'conn clk B1 2', 'conn q B1 1', 'footprint B1 SOT23']],
] as const)('uses %s format and signal names', (format, fragments) => {
    const result = netlist(doc, resolve, () => null, { ...opts, format });
    expect(result.diagnostics).toEqual([]);
    for (const s of fragments)
        expect(result.text).toContain(s);
});
it('uses LVS format, physical pin numbers, and net names independently', () => {
    expect(netlist(doc, resolve, () => null, { ...opts, lvs: true }).text).toContain('LVS B1 clk q 2');
});
it('applies SPICE controls when expanding hierarchical definitions', () => {
    const child = parseSch('S {.param inside=1}\nC {buf} 0 0 0 0 {name=B2}\nC {code} 0 0 0 0 {name=TOP only_toplevel=true value=toponly}');
    const definitions: Record<string, string> = { ...symbols, code: 'K {type=netlist_commands format="@value"}', cell: 'K {type=subcircuit default_schematic=other.sch template="name=X1 gain=2" format="@name @symname gain=@gain"}' };
    const resolver: SymbolResolver = ref => loadSymbol(ref, ref, definitions[ref]!);
    const make = (props: string) => netlist(parseSch('C {code} 0 0 0 0 {place=header value=.param}\nC {cell} 0 0 0 0 {name=X1 ' + props + '}\nC {code} 0 0 0 0 {place=end value=.finish}'), resolver, (ref) => ref === 'other.sch' ? { path: ref, doc: child } : null, opts).text;
    const result = make('');
    expect(result).toMatch(/\.param\nX1 cell gain=2\n\.subckt cell gain=2/);
    expect(result).toContain('B2 net1 net2 buf');
    expect(result).not.toContain('toponly');
    expect(result).toMatch(/\.ends\n\.finish\n\.end/);
    expect(make('spice_stop=true')).not.toContain('B2');
    expect(make('spice_primitive=true')).not.toContain('.subckt');
    expect(make('spice_sym_def=".subckt cell\n.ends"')).toContain('.subckt cell\n.ends');
    expect(make('spice_ignore=true')).not.toContain('X1');
});
