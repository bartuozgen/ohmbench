import { expect, it } from 'vitest';
import { connect, parse, parseSymbol, transformPoint, applyEdits, write } from './index.ts';
const resistor = parseSymbol('r', 'r', 'K {type=resistor template="name=R1"}\nB 5 -1 -31 1 -29 {name=P dir=inout}\nB 5 -1 29 1 31 {name=M dir=inout}\n');
const label = parseSymbol('l', 'l', 'K {type=label}\nB 5 -1 -1 1 1 {name=p}');
const resolve = (ref: string) => ref === 'r' ? resistor : label;
it('connects a T, overlapping pins, and remote labels but keeps a crossing isolated', () => {
    const doc = parse('N 0 0 100 0 {}\nN 40 0 40 10 {}\nN 80 -40 80 40 {}\nC {r} 40 40 0 0 {}\nC {r} 40 100 0 0 {}\nC {l} 0 0 0 0 {lab=A[3:0]}\nC {l} 200 0 0 0 {lab=A[3:0]}');
    const c = connect(doc, resolve);
    expect(c.netOfWire('r1')).toBe('A[3:0]');
    expect(c.netOfPin('r4', 'P')).toBe('A[3:0]');
    expect(c.netOfPin('r7', 'p')).toBe('A[3:0]');
    expect(c.netOfWire('r3')).not.toBe(c.netOfWire('r1'));
    expect(c.netOfPin('r4', 'M')).toBe(c.netOfPin('r5', 'P'));
    expect(c.junctions).toContainEqual([40, 0]);
    expect(c.diagnostics.map(d => d.code)).toEqual(['dangling-wire','dangling-wire','unconnected-pin']);
});
it('diagnoses competing labels', () => {
    expect(connect(parse('C {l} 0 0 0 0 {lab=B}\nN 0 0 10 0 {}\nC {l} 10 0 0 0 {lab=A}'), resolve).diagnostics[0]?.code).toBe('net-conflict');
});
it('uses the physical component label before cached wire names', () => {
    const doc = parse('N 0 0 10 0 {lab=stale}\nN 10 0 10 10 {lab=stale}\nC {l} 10 10 0 0 {lab=VDD}\nN 30 0 40 0 {lab=wire_only}');
    const c = connect(doc, resolve);
    expect([c.netOfWire('r1'),c.netOfWire('r2'),c.netOfWire('r4')]).toEqual(['VDD','VDD','wire_only']);
    expect(c.diagnostics.some(d=>d.code==='net-conflict')).toBe(false);
});
it('rotates after mirroring, moves selected wire ends once, and restores exact source', () => {
    expect(transformPoint(5, 7, { rot: 3, flip: 1, x: 100, y: 200 })).toEqual([107, 205]);
    const original = 'C {r} 0 0 1 0 {name=R1}\nN 30 0 60 0 {}\n';
    const { doc, snapshot } = applyEdits(parse(original), [{ op: 'move', ids: ['r1'], dx: 10, dy: 20 }, { op: 'add_instance', symbol: 'r', x: 0, y: 0, props: { name: 'R1' } }], { wireFollow: true, resolveSymbol: resolve });
    expect(write(doc)).toContain('N 40 20 60 0 {}');
    expect(write(doc)).toContain('name=R2');
    expect(write(snapshot)).toBe(original);
});
it('parses and connects 2000 instances and their wires within 150 ms', () => {
    const text = Array.from({ length: 2000 }, (_, i) => 'C {r} ' + i * 80 + ' 0 1 0 {name=R' + i + '}\nN ' + (i * 80 + 30) + ' 0 ' + (i * 80 + 50) + ' 0 {}\n').join('');
    const start = performance.now();
    const c = connect(parse(text), resolve);
    const ms = performance.now() - start;
    expect(c.nets.length).toBe(2001);
    console.log('2000 instances + 2000 wires', ms.toFixed(1), 'ms');
    expect(ms).toBeLessThan(150);
});
it('keeps bus suffixes on unique instance names', () => {
    const input = parse('C {r} 0 0 0 0 {name=R1[1]}');
    const edited = applyEdits(input, [{ op: 'add_instance', symbol: 'r', x: 100, y: 0, props: { name: 'R1[3:0]' } }]);
    expect(write(edited.doc)).toContain('name=R2[3:0]');
});

it('resolves extensionless legacy references and bare device filenames', () => {
    const source = 'V {}\nG {}\nS {}\nC {devices/r} 0 0 0 0 {}\nC {r.sym} 0 60 0 0 {}\n';
    const doc = parse(source);
    const connectivity = connect(doc, ref => ref === 'devices/r.sym' ? resistor : null);
    expect(connectivity.netOfPin('r4', 'M')).toBe(connectivity.netOfPin('r5', 'P'));
    expect(connectivity.diagnostics.some(d => d.code === 'missing-symbol')).toBe(false);
    expect(write(doc)).toBe(source);
});
it('unites terminals marked short and disconnects a disabled short',()=>{
  const pass=parseSymbol('bridge','bridge','K {type=short}\nB 5 -1 -1 1 1 {name=A}\nB 5 19 -1 21 1 {name=A}');
  const open=connect(parse('C {bridge} 0 0 0 0 {spice_ignore=true}\nN -10 0 0 0 {}\nN 20 0 30 0 {}'),()=>pass);
  expect(open.netOfWire('r2')).not.toBe(open.netOfWire('r3'));
  const closed=connect(parse('C {r} 0 0 0 0 {spice_ignore=short}'),resolve);
  expect(closed.netOfPin('r1','P')).toBe(closed.netOfPin('r1','M'));
});
