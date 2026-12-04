# ohmbench

ohmbench is a local schematic editor for xschem schematic and symbol files. It draws circuits, generates netlists, runs ngspice and displays RAW waveforms and operating points. The four examples use built-in ngspice models. A PDK is optional. This is an early prototype: keep copies of important designs.

## Run a Linux release

Download `ohmbench.tar.gz` from the [releases page](https://github.com/bartuozgen/ohmbench/releases) and extract it in a writable directory. The launcher needs Node 18.19 or later on PATH. Install ngspice for simulation and Tcl 8.6 for PDK setup, expressions and supported symbol generators. On Debian-based systems the simulation packages are `ngspice` and `tcl`.

```sh
tar -xzf ohmbench.tar.gz
cp -R ohmbench/examples my-circuits
ohmbench/bin/ohmbench my-circuits/rc_lowpass.sch
```

The launcher opens the session URL in a browser. Use `--no-open` to print it instead. Open the RC example, choose **Simulate**, then select **Waveforms** or **Run log**. Select M1 in the common-source example after simulation to inspect the bias point. Double-click a component to edit its value. Saving checks the version on disk.

Inside an iic-osic-tools Linux desktop, extract the same release and run the launcher from a terminal in the container. Use the browser in that desktop to reach the loopback server. Keep designs in a writable mounted directory for persistence. For an installed kit, use `--pdk "$PDK"` or select one from the header when `PDK_ROOT` is set. The server searches configured xschem libraries, the kit, original bundled symbols and a detected system xschem library. Set `XSCHEM_LIBRARY_PATH` in the launcher environment for extra trusted library directories.

## Editing shortcuts

Bindkeys are case-sensitive. Press Shift for uppercase letters. Select an object before invoking an edit, or invoke the edit and point at the object. Placement and transfer commands stay armed. Escape backs up the active gesture or point, ends the command, then clears selection.

| Action | Bindkey |
|---|---|
| Create instance, wire, wide wire | `i`, `w`, `W` |
| Wire name, pin, note | `l`, `p`, `n` |
| Copy, stretch with connected wires, move | `c`, `m`, `M` |
| Rotate, flip sideways, flip upside down | `r`, `R`, Ctrl+`r` |
| Properties, delete | `q`, Delete or Backspace |
| Undo, redo | `u`, `U` or ⌘+`z`, ⌘+Shift+`z` |
| Fit, box zoom, zoom in, zoom out | `f`, `z`, `]` or Ctrl+`z`, `[` or `Z` |
| Pan, descend, return to parent | Arrow keys, `e`, Ctrl+`e` |
| Check, check and save, save | `x`, `X`, Ctrl/⌘+`s` |
| Select all, deselect | Ctrl/⌘+`a`, Ctrl/⌘+`d` |
| Toggle net highlight under pointer, clear highlights | `9`, `0` |
| Command options, repeat | F3, Space or Enter |
| Search commands, list bindkeys, compare proposal | Ctrl/⌘+`k`, `?`, `b` |

Click to select, Shift-click to add, Ctrl/⌘-click to remove, and click again to cycle overlapping objects. Drag on empty space left to right to enclose objects or right to left to include objects the box touches. Drag an object to stretch it. Double-click an instance for properties or Shift-double-click to descend.

While wiring, click vertices and finish at a pin, at a wire, or with a double-click. Right-click changes the elbow in wire mode and rotates a placement preview. Right-click elsewhere for a context menu. Right-drag zooms to a box. Middle-drag or Space-drag pans. By default the wheel zooms at the pointer, trackpad scrolling pans, and a pinch zooms. Set scroll behaviour, grid, snap, gravity and colours under **Options → Editor Options**.

## ChatGPT through Codex

Install the Codex CLI separately and make `codex` available on PATH. Open **Assistant** and use **Browser sign-in** or **Device code** to sign in with ChatGPT through the CLI. The panel shows the account plan and usage when the CLI supplies them. Sign-in and live chat need access to the account service. Editor and simulator operations work offline.

Plain requests such as `RD1 10k`, `set RL and CL to 5k`, `M1 w=40u l=2u`, `delete CL` or `simulate` are carried out in the editor without a model. Everything else goes to the model, which answers with short edit commands (`!add capa CC(right,out) value=1p`). The editor finds positions and connections and draws each command as it arrives. An answer's edits are one undo step. **Review edits first** holds them until you accept or discard. **Think longer** trades speed for more careful answers.

Sending a message shares the circuit, selection, operating point, measurements and the log of a failed run with Codex. Save explicitly to write the file. The assistant uses `gpt-6.2-sol` with the priority service tier, which is faster and uses more of the plan's allowance. Set `"model"` in `.ohmbench/config.json` to use another model.

## Security and limits

The HTTP and WebSocket services bind to loopback and check the session token, Host and browser Origin. Keep the printed URL private. Editor writes use temporary files and atomic replacement inside the workspace. Library access is read-only and follows links within configured roots, including the real PDK root. The optional command port is unauthenticated and disabled by default.

Use trusted simulation decks, startup files, models and external tool inputs. Native EDA programs run with your OS permissions. Custom tool commands require review and use separate executable and argument fields. Codex manages its credentials. The assistant bridge requests a read-only session and validates proposed schematic edits. [Server details](packages/server/README.md)

SPICE coverage, fixture omissions and PDK measurements are recorded in the compatibility report. HDL, Spectre and tEDAx have format tests. Full reference parity for those formats and external GUI and LVS flows is unverified. [Compatibility report](docs/COMPATIBILITY.md)

## Build and test from this checkout

Use the installed development dependencies with Node 22.12 or later supported by the locked tools. The packaged server targets Node 18.19.

```sh
node_modules/.bin/tsc -b packages/core packages/server packages/web
node_modules/.bin/vitest run
node scripts/build.mjs
node --test e2e/routes.mjs
node --test e2e/editor.mjs
python3 scripts/pdk-smoke.py
```

The browser test uses Playwright's bundled Chromium when available and falls back to installed Google Chrome or Chromium on PATH. Set `CHROMIUM_PATH` to choose a specific executable. End-to-end tests start the packaged server in a temporary examples workspace. Assistant tests use a local app-server double. The smoke script needs installed kits under `PDK_ROOT` and prints one Markdown row per bench.

## License

[Apache License 2.0](LICENSE)
