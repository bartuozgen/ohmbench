import { it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, normalize } from 'node:path';
import { spawnSync } from 'node:child_process';
import { netlist, parse, parseSymbol, type SymbolDef } from '../index.ts';
function walk(path: string): string[] { return readdirSync(path, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(path, e.name)) : [join(path, e.name)]); }
function normalized(s: string) {
    return s.replace(/\r/g, '').replace(/\n\s*\+\s*/g, ' ').split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(l => l && !l.startsWith('*') && !/^(?:\.lib|\.include|pre_osdi)\s+["']?\//i.test(l));
}
const cache = new Map<string, string>();
function evalTcl(script: string) {
    const cached = cache.get(script);
    if (cached !== undefined)
        return cached;
    const source = `set i [interp create -safe]
interp eval $i {
  proc sim_is_ngspice {} {return 1}
  proc sim_is_Xyce {} {return 0}
  proc sim_is_xyce {} {return 0}
  proc ev {s} {expr $s}
  proc ev7 {s} {format %.7g [expr $s]}
  set ::SKYWATER_MODELS /models
  set ::PDK_ROOT /pdks
  set ::PDK generic
  set USER_CONF_DIR /user
}
if {[catch {interp eval $i [encoding convertfrom utf-8 [binary format H* ${Buffer.from(script).toString('hex')}]]} result]} {puts stderr $result;exit 1}
puts -nonewline $result`;
    const r = spawnSync('tclsh', [], { input: source, encoding: 'utf8', timeout: 2000 });
    if (r.status !== 0)
        throw Error(r.stderr || String(r.error));
    cache.set(script, r.stdout);
    return r.stdout;
}
it.skipIf(!existsSync('fixtures')).each(['reference', 'bundled'])('compares every SPICE reference deck with %s devices', (library) => {
    const paths = walk('fixtures'), syms = new Map<string, SymbolDef>();
    const golden = paths.filter(p => /golden\/(spice|sky130A|ihp-sg13g2)\/.*\.spice$/.test(p));
    const failures: string[] = [];
    for (const g of golden) {
        const expected = readFileSync(g, 'utf8'), hint = expected.match(/^\*\* sch_path: (.*)/m)?.[1] ?? '';
        const family = basename(dirname(g)), root = 'fixtures/pdk/' + family + '/xschem';
        const candidates = paths.filter(p => p.endsWith('/' + basename(g, '.spice') + '.sch') && (family === 'spice' || p.startsWith(root + '/')));
        const top = paths.find(p => hint.endsWith(p.slice('fixtures'.length)) && p.endsWith('.sch')) ?? candidates[0];
        if (!top) {
            failures.push(g + ' missing source');
            continue;
        }
        function locate(ref: string, from: string) { return [join(dirname(from), ref), join(root, ref), join(root, 'xschem', ref), join('fixtures/lib', ref), join('fixtures/lib/devices', ref)].map(normalize).find(existsSync); }
        const result = netlist(parse(readFileSync(top, 'utf8')), (ref, from) => {
            let p = locate(ref, from);
            if (!p)
                return null;
            const bundled = join('symbols/devices', basename(p));
            if (library === 'bundled' && p.startsWith('fixtures/lib/devices/') && existsSync(bundled))
                p = bundled;
            if (!syms.has(p))
                syms.set(p, parseSymbol(ref, p, readFileSync(p, 'utf8')));
            return syms.get(p)!;
        }, (ref, from) => { const p = locate(ref, from); return p ? { path: p, doc: parse(readFileSync(p, 'utf8')) } : null; }, { topPath: top, topName: basename(top, '.sch'), format: 'spice', evalTcl });
        const a = normalized(expected), b = normalized(result.text);
        const i = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => i).find(i => a[i] !== b[i]);
        if (i !== undefined)
            failures.push(g + ' line ' + (i + 1) + ' expected ' + a[i]?.slice(0, 160) + ' | got ' + b[i]?.slice(0, 160));
    }
    const rate = (golden.length - failures.length) / golden.length;
    process.stdout.write('SPICE parity (' + library + ') ' + (100 * rate).toFixed(2) + '% (' + (golden.length - failures.length) + '/' + golden.length + ')\n' + failures.join('\n') + '\n');
    const missingCellSchematics=['IHP130_stdcells','digitest','start_page','tran_inv'];
    expect(failures.filter(f=>!missingCellSchematics.some(name=>f.startsWith('fixtures/golden/ihp-sg13g2/'+name+'.spice line ')))).toEqual([]);
    expect(rate).toBeGreaterThanOrEqual(161 / 165);
}, 120000);
