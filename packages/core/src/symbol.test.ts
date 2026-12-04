import { expect, it } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseSymbol, simulationPins } from './symbol.ts';
it('separates box order and simulation order from physical package numbers', () => {
    const s = parseSymbol('q', 'q', 'G {template="name=X1" type=legacy}\nK {type=bjt}\nB 5 0 0 2 2 {name=E dir=inout pinnumber=1 sim_pinnumber=3}\nB 5 8 8 12 12 {name=C dir=inout pinnumber=3 sim_pinnumber=1}\nB 5 2 2 4 4 {name=B dir=in pinnumber=2 sim_pinnumber=2}');
    expect(s.type).toBe('bjt');
    expect(s.template.name).toBe('X1');
    expect(s.pins.map(p => p.name)).toEqual(['E', 'C', 'B']);
    expect(simulationPins(s).map(p => p.name)).toEqual(['C', 'B', 'E']);
    expect(s.pins[1]).toMatchObject({ x: 10, y: 10, index: 1, attrs: { pinnumber: '3' } });
});
it.skipIf(!existsSync('fixtures/lib/devices'))('matches the electrical interfaces of the original device drawings', () => {
    for (const file of readdirSync('symbols/devices').filter(f => f.endsWith('.sym'))) {
        const ref = join('fixtures/lib/devices', file === 'sw.sym' ? 'switch_ngspice.sym' : file);
        function pins(path: string) {
            return parseSymbol(file, path, readFileSync(path, 'utf8')).pins.map(p => [p.name, p.dir, p.x, p.y, p.attrs.pinnumber]).sort();
        }
        expect(pins(join('symbols/devices', file)), file).toEqual(pins(ref));
    }
});
it.skipIf(!existsSync('fixtures/lib'))('ships every device referenced by PDK and library schematics',()=>{
    function inventory(dir:string):string[] {
        return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
            const file=join(dir,entry.name);
            if(entry.isDirectory()) return inventory(file);
            return file.endsWith('.sch')?[file]:[];
        });
    }
    const refs=new Set<string>();
    for(const file of [...inventory('fixtures/lib'),...inventory('fixtures/pdk')])
        for(const [,ref] of readFileSync(file,'utf8').matchAll(/^C \{(devices\/[^}/]+)\}/gm))
            refs.add(ref!.replace(/(?:\.sym)?$/,'.sym'));
    expect([...refs].filter(ref=>!existsSync(join('symbols',ref)))).toEqual([]);
});
