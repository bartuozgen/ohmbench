# ohmbench plan

ohmbench is a schematic editor for analog IC design. It reads and writes the xschem `.sch`/`.sym` file format, simulates with ngspice, and has a Codex assistant that proposes changes on the schematic. Linux first (developed against the iic-osic-tools container). macOS and Windows later.

## Rules
1. Never damage a user's file. Open + save with no edits is byte-identical. An edit changes only the records it touches. Unknown records survive.
2. Clean-room: do not read or copy xschem source code or its GPL symbol files into this repository. The file format documentation and the observed output of the xschem program are the references. `symbols/` is original work: same file names, pin names and pin coordinates as needed for compatibility, own drawings.
3. No invented data in the UI. Every number shown comes from a file or a simulation. Missing data shows as missing.
4. The server listens on 127.0.0.1 only, needs a session token, checks Origin and Host, and writes only inside the workspace. Tool launches use argument arrays, never a shell string.
5. Credentials belong to the Codex CLI. ohmbench never reads, stores or logs tokens.
6. Runtime: Node >= 18.19 and nothing else. The release is one folder with bundled JS.

## Packages
- `packages/core`: no Node or DOM APIs. Parser, writer, attributes, symbols, geometry, connectivity, edit ops, netlisters, raw waveform parser. Contracts in `types.ts`.
- `packages/server`: files, library search path (`xschemrc` `XSCHEM_LIBRARY_PATH`), Tcl evaluation, ngspice/Xyce runs, external tools, command port, Codex app-server bridge. Contracts in `protocol.ts`.
- `packages/web`: React shell and canvas editor.

## External connections (what xschem can talk to)
Simulators: ngspice, Xyce. Netlists: SPICE, Spectre, Verilog, VHDL, tEDAx. Digital: Icarus Verilog, GHDL. Waves: built-in viewer, gaw, GTKWave. Layout and verification: magic, KLayout, netgen LVS. Text editor. Local TCP command port. Reference netlister: xschem itself when installed.

## Acceptance
- Byte-identical round trip on every `.sch`/`.sym` in the xschem, SKY130 and IHP SG13G2 libraries.
- SPICE netlists equal to xschem's after normalising whitespace, comments and line continuations; the pass rate is published, failures listed.
- Draw, netlist, simulate and plot an RC and a MOS circuit end to end in a real browser on Linux.
- Assistant: sign in with ChatGPT, ask, see each edit drawn on the schematic as it arrives, undo in one step or review first.

The optional workspace response field `pdks` lists installed kits. The optional `POST /api/workspace/pdk` route selects a listed kit for subsequent server work.
