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
