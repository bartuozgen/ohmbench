import { readFileSync } from 'node:fs';
import { expect, it, describe as group } from 'vitest';
import { applyEdits, connect, describe, EditScript, getAttr, netlist, parse, parseSymbol, quickCommand, scriptWords, write, type SymbolResolver } from './index.ts';

const cache = new Map<string, ReturnType<typeof parseSymbol>>();
const resolve: SymbolResolver = ref => {
    try {
        if (!cache.has(ref)) cache.set(ref, parseSymbol(ref, ref, readFileSync('symbols/' + ref, 'utf8')));
        return cache.get(ref)!;
    } catch { return null; }
};
const ota = () => parse(readFileSync('examples/two_stage_ota.sch', 'utf8'));
const deck = (doc: ReturnType<typeof ota>) => netlist(doc, { format: 'spice', topName: 't', topPath: 't.sch' }, resolve, () => null).text;
const line = (text: string, name: string) => text.split('\n').find(l => l.toLowerCase().startsWith(name.toLowerCase() + ' '));
function play(...commands: string[]) {
    const base = ota(), script = new EditScript(base, resolve, '');
    for (const command of commands) script.run(command);
    // The receiver applies the plain edits to its own copy and must arrive at the same circuit.
    const received = applyEdits(base, script.ops, { resolveSymbol: resolve, wireFollow: true }).doc;
    expect(deck(received)).toBe(deck(script.document));
    expect(deck(parse(write(received)))).toBe(deck(received));
    return { script, text: deck(received), doc: received, errors: connect(received, resolve).diagnostics.filter(d => d.severity === 'error') };
}

group('edit script', () => {
    it('splits words with quotes and escapes', () => {
        expect(scriptWords('set V1 value="dc 1 ac 1" a="x\\ny"')).toEqual(['set', 'V1', 'value=dc 1 ac 1', 'a=x\ny']);
        expect(() => scriptWords('set V1 value="dc')).toThrow('quote');
    });
    it('sets parameters and changes nothing else', () => {
        const before = deck(ota()).split('\n'), after = play('!set RD1 value=10k', '!set M1 W=40u l=2u').text.split('\n');
        expect(after.filter((l, i) => l !== before[i])).toHaveLength(2);
        expect(line(after.join('\n'), 'M1')).toContain('w=40u l=2u');
    });
    it('adds a device on named nets in free space', () => {
        const { text, doc, errors } = play('!add capa CC(right,out) value=1p');
        expect(line(text, 'CC')).toMatch(/^CC right out 1p/);
        expect(errors).toEqual([]);
        expect(doc.records.filter(r => r.kind === 'instance' && getAttr(r.props, 'name') === 'CC')).toHaveLength(1);
        expect(deck(ota()).split('\n').every(l => text.includes(l))).toBe(true);
    });
    it('adds a transistor with ground and supply symbols and leaves open pins open', () => {
        const { text } = play('!add nmos4 M9(out,plus,0,0) near M3 model=NDEV w=5u l=1u', '!add res R9(VDD,_) value=1k');
        expect(line(text, 'M9')).toMatch(/^M9 out plus 0 0 NDEV w=5u l=1u/);
        expect(line(text, 'R9')).toMatch(/^R9 VDD net\d+ 1k/);
    });
    it('wires two pins and joins only those nets', () => {
        const { text } = play('!add res R8(_,0) value=5k near RL', '!wire R8.P M1.s');
        const tail = line(text, 'M1')!.split(/\s+/)[3];
        expect(line(text, 'R8')).toMatch(new RegExp('^R8 ' + tail + ' 0 5k'));
        for (const name of ['M2', 'M3', 'RD1', 'RD2', 'RL', 'CL']) expect(line(text, name)!.split(/\s+/).length).toBe(line(deck(ota()), name)!.split(/\s+/).length);
        expect(() => play('!wire M1.g M2.g')).toThrow('Use !net');
    });
    it('reconnects a pin to another net', () => {
        const { text, errors } = play('!net M1.g bias');
        expect(line(text, 'M1')).toMatch(/^M1 left bias /);
        expect(line(text, 'Vplus')).toMatch(/^Vplus plus 0/);
        expect(errors).toEqual([]);
        expect(line(play('!net M3.g left').text, 'M3')).toMatch(/^M3 out left /);
    });
    it.each(['M1.d', 'M1.s', 'M2.d', 'M2.s', 'M3.d', 'RD1.M', 'RD2.P', 'RL.P', 'CL.p'])('moves %s to a new net and leaves every other pin where it was', pin => {
        const groups = (doc: ReturnType<typeof ota>) => {
            const c = connect(doc, resolve);
            const name = (id: string) => getAttr((doc.records.find(r => r.id === id) as { props: string }).props, 'name');
            return c.nets.map(n => n.pins.map(p => name(p.instanceId) + '.' + p.pin).filter(p => p !== pin && !/^(p|l|v?dd|gnd)\d*\./i.test(p)).sort().join(' ')).filter(Boolean).sort();
        };
        const { doc, text } = play('!net ' + pin + ' elsewhere');
        expect(groups(doc)).toEqual(groups(ota()));
        expect(line(text, pin.split('.')[0]!)).toContain(' elsewhere');
        const named = (t: string) => new Set(t.match(/\b(left|right|out|plus|minus|VDD)\b/g));
        expect(named(text)).toEqual(named(deck(ota())));
    });
    it('joins a net that has only a generated name', () => {
        const tail = line(describe(ota(), resolve, ''), 'nmos4')!.match(/M1\(left,plus,(net\d+)/)![1]!;
        for (const commands of [['!del Itail', '!add nmos4 M7(' + tail + ',bias,0,0)'], ['!add nmos4 M7(bias,bias,0,0)', '!net M7.d ' + tail]]) {
            const { text } = play(...commands), node = line(text, 'M7')!.split(/\s+/)[1];
            expect(line(text, 'M1')!.split(/\s+/)[3]).toBe(node);
            expect(line(text, 'M2')!.split(/\s+/)[3]).toBe(node);
        }
    });
    it('deletes devices with their labels, also ones it just made', () => {
        const { text, script } = play('!del CL');
        expect(line(text, 'CL')).toBeUndefined();
        expect(line(text, 'RL')).toMatch(/^RL out 0/);
        expect(script.document.records.filter(r => r.kind === 'instance' && /p20|p21/.test(getAttr(r.props, 'name') ?? ''))).toEqual([]);
        expect(play('!add capa CC(right,out) value=1p', '!del CC').script.ops).toEqual([]);
    });
    it('deletes what an earlier script added', () => {
        const script = new EditScript(play('!add capa CC(right,out) value=1p').script.document, resolve, '');
        script.run('!del CC');
        expect(deck(script.document)).toBe(deck(ota()));
    });
    it('moves with wires attached', () => expect(play('!move M1 -20 10').text).toBe(deck(ota())));
    it('keeps new devices off the text of a code block', () => {
        const { doc } = play('!add nmos4 M8(a,b,0,0) near Analysis');
        const at = (name: string) => doc.records.find(r => r.kind === 'instance' && getAttr(r.props, 'name') === name) as { x: number; y: number; props: string };
        const code = at('Analysis'), device = at('M8'), lines = getAttr(code.props, 'value')!.split('\n').length;
        expect(device.x + 40 < code.x || device.x > code.x + 150 || device.y + 40 < code.y || device.y > code.y + lines * 5).toBe(true);
    });
    it('refuses a move that would short nets', () => {
        for (const name of ['M1', 'M2', 'M3', 'RD1', 'RL', 'CL']) for (const [x, y] of [[60, 30], [-40, 20], [0, -50], [20, 0]]) {
            const script = new EditScript(ota(), resolve, '');
            try { script.run('!move ' + name + ' ' + x + ' ' + y); } catch (error) { expect(String(error)).toContain('another net'); }
            expect(deck(script.document)).toBe(deck(ota()));
        }
    });
    it('keeps nothing of a failed command', () => {
        const script = new EditScript(ota(), resolve, '');
        for (const bad of ['!set RX value=1', '!set RD1 value', '!add nosuch X1(a)', '!add res RD1(a,b)', '!add res R7(a,b,c)', '!wire M1.q M2.g', '!net M1 x', '!launch', '!set RD1 value=1k name=RD2'])
            expect(() => script.run(bad), bad).toThrow();
        expect(script.ops).toEqual([]);
        expect(deck(script.document)).toBe(deck(ota()));
    });
    it('describes a circuit by nets in pin order', () => {
        const text = describe(ota(), resolve, '');
        expect(text).toContain('nmos4 M1(left,plus,');
        expect(text).toContain('capa(p,m)');
        expect(text).not.toContain('lab_pin');
    });
});
it.each([
    ['RD1 10k', ['!set RD1 value=10k']], ['set rd1 to 10k', ['!set RD1 value=10k']], ["RD1'i 10k yap", ['!set RD1 value=10k']], ['RD1=4,7k', ['!set RD1 value=4.7k']],
    ['RD1 ve RD2 10 k yap', ['!set RD1 value=10k', '!set RD2 value=10k']], ['change RD1 and RD2 to 10k.', ['!set RD1 value=10k', '!set RD2 value=10k']],
    ['CL 3pF', ['!set CL value=3p']], ['M1 w=40u l=2u', ['!set M1 w=40u l=2u']], ['delete CL', ['!del CL']], ["CL'yi sil", undefined], ['simulate', ['!sim']],
    ['M1 10u', undefined], ['Vplus 1.2', undefined], ['M1 vto=3', undefined], ['add a 10k resistor', undefined], ['why is RD1 10k', undefined], ['make the gain 100', undefined],
])('reads the plain request %j', (request, expected) => expect(quickCommand(request, ota())).toEqual(expected));
