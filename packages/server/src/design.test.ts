import { it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Files } from './files.ts';
import { Tcl } from './tcl.ts';
import { design } from './design.ts';

it('keeps simulator expressions with engineering suffixes while evaluating numeric fields', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ohm-expr-'));
  try {
    const files = new Files(root);
    const tcl = new Tcl(root, root, undefined, 'tclsh', { HOME: root });
    files.save('device.sym', String.raw`K {type=transistor format="tcleval(@name cell a=[ev7 \{ @w * @l \}] p=[ev \{ ( @w + @l ) * 2 \}] n=[ev7 {2.0 / 3}])"}`, null);
    const result = design(files, tcl, 'test.sch', 'C {device.sym} 0 0 0 0 {name=X1 w=1.0u l=2.0u}', 'spice');
    expect(result.diagnostics).toEqual([]);
    expect(result.text).toContain('X1 cell a={ 1.0u * 2.0u } p={ ( 1.0u + 2.0u ) * 2 } n=0.6666667\n');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it('expands the default user configuration path in Tcl model definitions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ohm-user-rc-'));
  try {
    const files = new Files(root);
    files.save('xschemrc', [
      'if {[file isdir $env(HOME)]} {set modeldir [file join $USER_CONF_DIR models]}',
    ].join('\n'), null);
    const tcl = new Tcl(root, root, undefined, 'tclsh', { HOME: root });
    files.save('cell.sym', 'K {type=opamp format="@name model" device_model="tcleval(.subckt model\npre_osdi $modeldir/model.osdi\n.ends)"}', null);
    const result = design(files, tcl, 'test.sch', 'C {cell.sym} 0 0 0 0 {name=X1}', 'spice');
    expect(result.diagnostics).toEqual([]);
    const file = path.join(root, '.xschem', 'models', 'model.osdi');
    expect(result.text).toContain(`.subckt model\npre_osdi ${file}\n.ends\n`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it('reports an unresolved child symbol at its instance in the source schematic', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ohm-missing-'));
  try {
    const files = new Files(root);
    const tcl = new Tcl(root, root, undefined, 'tclsh', { HOME: root });
    const result = design(files, tcl, 'test.sch', 'C {tests/missing.sym} 0 0 0 0 {name=X1}', 'spice');
    expect(result.diagnostics).toEqual([{
      severity:'error',code:'missing-symbol',message:'Missing symbol tests/missing.sym',
      recordIds:['r1'],path:files.destination('test.sch'),
    }]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it('uses floating division before truncation for every diffusion expression', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ohm-diffusion-'));
  try {
    const files = new Files(root);
    const tcl = new Tcl(root, root, undefined, 'tclsh', { HOME: root });
    files.save('device.sym', String.raw`K {type=transistor
format="@name cell W='@W * @nf ' nf=@nf ad=@ad as=@as pd=@pd ps=@ps nrd=@nrd nrs=@nrs"
template="ad=\\"expr('int((@nf + 1)/2) * @W / @nf * 0.29')\\"
as=\\"expr('int((@nf + 2)/2) * @W / @nf * 0.29')\\"
pd=\\"expr('2*int((@nf + 1)/2) * (@W / @nf + 0.29)')\\"
ps=\\"expr('2*int((@nf + 2)/2) * (@W / @nf + 0.29)')\\"
nrd=\\"expr('0.29 / @W')\\" nrs=\\"expr('0.29 / @W')\\""}`, null);
    const result = design(files, tcl, 'test.sch', [
      'C {device.sym} 0 0 0 0 {name=X1 nf=2 W=1}',
      'C {device.sym} 20 0 0 0 {name=X2 W=5e-1 nf=2}',
    ].join('\n'), 'spice');
    expect(result.diagnostics).toEqual([]);
    expect(result.text).toContain("X1 cell W='1 * 2 ' nf=2 ad=0.145 as=0.29 pd=1.58 ps=3.16 nrd=0.29 nrs=0.29\n");
    expect(result.text).toContain("X2 cell W='5e-1 * 2 ' nf=2 ad=0.0725 as=0.145 pd=1.08 ps=2.16 nrd=0.58 nrs=0.58\n");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
