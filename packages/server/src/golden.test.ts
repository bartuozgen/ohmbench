import { expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { design } from './design.ts';
import { Files, walk } from './files.ts';
import { Tcl } from './tcl.ts';

const fixtureRoot = path.resolve('fixtures/parity');
const referenceLibrary = path.resolve('fixtures/lib');

function normalized(deck: string) {
  return deck.replace(/\r/g, '').replace(/\n[ \t]*\+[ \t]*/g, ' ')
    .split('\n').map(line => line.trim().replace(/\s+/g, ' '))
    .filter(line => line && !line.startsWith('*'))
    .map(line => line.replace(/(?:\/[^/\s"']+)+\/(?=[^/\s]+\/libs\.(?:tech|ref)\/|\.xschem\/)/g, '<root>/'));
}

function linkSymbols(source: string, target: string, rename = (name: string) => name) {
  fs.mkdirSync(target, { recursive: true });
  for (const file of fs.readdirSync(source).filter(name => name.endsWith('.sym'))) {
    const link = path.join(target, rename(file));
    if (!fs.existsSync(link)) fs.symlinkSync(path.join(source, file), link);
  }
}

function restoreCmos5lLinks(tech: string, pdkRoot: string) {
  // The portable fixture omits symlinks from the installed kit. Recreate the
  // kit's shared G2 and reference-cell paths in the temporary installation.
  const g2 = path.join(fixtureRoot, 'ihp-sg13g2');
  for (const dir of ['sg13g2_pr', 'sg13g2_io', 'sg13g2_tests_xyce']) {
    fs.cpSync(path.join(g2, dir), path.join(tech, dir), { recursive: true });
  }
  linkSymbols(path.join(tech, 'sg13g2_pr'), path.join(tech, 'sg13cmos5l_pr'));
  linkSymbols(path.join(tech, 'sg13g2_io'), path.join(tech, 'sg13cmos5l_io'),
    name => name.replace(/^sg13g2_/, 'sg13cmos5l_'));
  linkSymbols(path.join(pdkRoot, 'ihp-sg13cmos5l', 'libs.ref', 'sg13cmos5l_stdcell', 'sym', 'xschem'),
    path.join(tech, 'sg13cmos5l_stdcells'));
}

for (const [pdk, minimum, total] of [
  ['gf180mcuD', 46, 59],
  ['ihp-sg13cmos5l', 9, 12],
  ['ihp-sg13g2', 102, 107],
  ['sky130A', 93, 96],
] as const) {
  const source = path.join(fixtureRoot, pdk);
  const gold = path.join(fixtureRoot, 'gold-' + pdk);
  const refs = path.join(fixtureRoot, 'ref', pdk, 'libs.ref');
  const required = [source, gold, referenceLibrary];
  if (pdk.startsWith('ihp-')) required.push(refs);
  if (pdk === 'ihp-sg13cmos5l') required.push(path.join(fixtureRoot, 'ihp-sg13g2'));
  const available = required.every(dir => fs.existsSync(dir));

  it.skipIf(!available)(`compares all ${pdk} SPICE reference decks`, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ohm-parity-'));
    try {
      const pdkRoot = path.join(root, 'pdks');
      const tech = path.join(pdkRoot, pdk, 'libs.tech', 'xschem');
      fs.cpSync(source, tech, { recursive: true });
      if (fs.existsSync(refs)) fs.cpSync(refs, path.join(pdkRoot, pdk, 'libs.ref'), { recursive: true });
      if (pdk === 'ihp-sg13cmos5l') restoreCmos5lLinks(tech, pdkRoot);
      const tcl = new Tcl(root, referenceLibrary, pdk, 'tclsh', {
        HOME: root, PDK_ROOT: pdkRoot, XSCHEM_LIBRARY_PATH: referenceLibrary,
      });
      const files = new Files(root, tcl.paths, pdkRoot);
      const schematics = new Map([...walk(tech)].filter(file => file.endsWith('.sch'))
        .map(file => [file.split(path.sep).join('__'), path.join(tech, file)]));
      const decks = fs.readdirSync(gold).filter(file => file.endsWith('.spice'));
      const differences: string[] = [];
      for (const deck of decks) {
        const top = schematics.get(deck.replace(/\.spice$/, '.sch'));
        expect(top, deck + ' has a corresponding schematic').toBeDefined();
        try {
          const result = design(files, tcl, top!, undefined, 'spice');
          const expected = normalized(fs.readFileSync(path.join(gold, deck), 'utf8'));
          const actual = normalized(result.text);
          const count = Math.max(expected.length, actual.length);
          for (let i = 0; i < count; i++) {
            if (expected[i] === actual[i]) continue;
            const missing = [...new Set(result.diagnostics.filter(d=>d.code==='missing-symbol').map(d=>d.message))];
            differences.push(`${deck} line ${i + 1}: expected ${expected[i]} | got ${actual[i]}` +
              (missing.length ? '\n  ' + missing.join('; ') : ''));
            break;
          }
        } catch (error) {
          differences.push(`${deck}: ${(error as Error).message}`);
        }
      }
      const matched = decks.length - differences.length;
      process.stdout.write(`${pdk} SPICE parity ${matched}/${decks.length}\n${differences.join('\n')}\n`);
      expect(decks).toHaveLength(total);
      expect(matched).toBeGreaterThanOrEqual(minimum);
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  }, 120000);
}
