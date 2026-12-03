import { expect, it } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { parse, parseSymbol, netlist, parseRaw } from '../index.ts';
for (const [name, limits] of Object.entries({
    rc_lowpass: { corner: [15800, 16000] },
    common_source: { gain: [8, 15], sat_margin: [0.5, 4] },
    diff_pair_tb: { gain: [7, 12], sat1: [1, 5], sat2: [1, 5] },
    two_stage_ota: { gain: [20, 90], sat1: [1, 5], sat2: [1, 5], sat3: [0.1, 4] },
})) {
    it('simulates ' + name + ' in ngspice', () => {
        const path = 'examples/' + name + '.sch';
        const r = netlist(parse(readFileSync(path, 'utf8')), ref => parseSymbol(ref, ref, readFileSync(join('symbols', ref), 'utf8')), () => null, { format: 'spice', topPath: path, topName: name });
        expect(r.diagnostics).toEqual([]);
        const cwd = mkdtempSync(join(tmpdir(), 'ohmbench-example-'));
        try {
            writeFileSync(join(cwd, 'circuit.spice'), r.text);
            const sim = spawnSync('ngspice', ['-b', 'circuit.spice'], { encoding: 'utf8', cwd, timeout: 10000 });
            expect(sim.status, sim.stderr + '\n' + r.text).toBe(0);
            const [wave] = parseRaw(readFileSync(join(cwd, name + '.raw')));
            expect(wave?.complex).toBe(true);
            expect(wave!.variables.some(v => v.name === 'frequency')).toBe(true);
            for (const [key, [lo, hi]] of Object.entries(limits)) {
                const v = Number(sim.stdout.match(new RegExp('^' + key + '\\s*=\\s*([^\\s]+)', 'mi'))?.[1]);
                console.log(name, key, v);
                expect(v, sim.stdout).toBeGreaterThan(lo);
                expect(v).toBeLessThan(hi);
            }
        }
        finally {
            rmSync(cwd, { recursive: true, force: true });
        }
    });
}
