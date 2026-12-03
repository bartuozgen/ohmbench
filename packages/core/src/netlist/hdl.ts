import type { NetlistFormat } from '../types.ts';
export interface Port {
    label: string;
    direction: 'in' | 'out' | 'inout';
    type?: string;
}
function signal(label: string) {
    const m = /^(.*?)\[(-?\d+)(?::(-?\d+))?\]$/.exec(label);
    return m ? { name: m[1]!, first: Number(m[2]), last: Number(m[3] ?? m[2]) }
        : { name: label, first: undefined, last: undefined };
}
export function hdlNet(bits: string[], format: NetlistFormat): string {
    if (format === 'verilog')
        return bits.length === 1 ? bits[0]! : '{' + bits.join(', ') + '}';
    if (format === 'vhdl')
        return bits.map(b => b.replace(/\[(-?\d+)\]/g, '($1)')).join(' & ');
    return bits.join(' ');
}
export function hdlSection(format: 'verilog' | 'vhdl', name: string, ports: Port[], nets: string[], body: string[]): string {
    const pins = new Map(ports.map(p => [signal(p.label).name, p]));
    const signals = new Map<string, ReturnType<typeof signal>>();
    for (const label of [...ports.map(p => p.label), ...nets]) {
        for (const part of label.split(',')) {
            const s = signal(part.replace(/^#net/, 'net'));
            const prev = signals.get(s.name);
            if (!prev || prev.first === undefined)
                signals.set(s.name, s);
            else if (s.first !== undefined && s.last !== undefined && prev.last !== undefined) {
                const lo = Math.min(prev.first, prev.last, s.first, s.last), hi = Math.max(prev.first, prev.last, s.first, s.last);
                const ascending = prev.first < prev.last;
                prev.first = ascending ? lo : hi;
                prev.last = ascending ? hi : lo;
            }
        }
    }
    const declarations: string[] = [], internals: string[] = [];
    for (const s of signals.values()) {
        const port = pins.get(s.name);
        const vector = s.first !== undefined;
        if (format === 'verilog') {
            const type = port ? { in: 'input', out: 'output', inout: 'inout' }[port.direction] : 'wire';
            const range = vector ? ' [' + s.first + ':' + s.last + ']' : '';
            (port ? declarations : internals).push(type + range + ' ' + s.name + (port ? '' : ';'));
        }
        else {
            const range = vector ? '(' + s.first + (s.first! < s.last! ? ' to ' : ' downto ') + s.last + ')' : '';
            const type = port?.type || 'std_logic';
            const subtype = vector && type === 'std_logic' ? 'std_logic_vector' : type;
            if (port)
                declarations.push(s.name + ' : ' + port.direction + ' ' + subtype + range);
            else
                internals.push('signal ' + s.name + ' : ' + subtype + range + ';');
        }
    }
    if (format === 'verilog')
        return ['module ' + name + '(' + declarations.join(', ') + ');', ...internals, ...body, 'endmodule'].join('\n');
    return ['library ieee;', 'use ieee.std_logic_1164.all;', 'entity ' + name + ' is',
        ...(declarations.length ? ['port (' + declarations.join('; ') + ');'] : []), 'end entity;',
        'architecture schematic of ' + name + ' is', ...internals, 'begin', ...body, 'end architecture;'].join('\n');
}
