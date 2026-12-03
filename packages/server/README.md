# Local server

Run `bin/ohmbench [directory|file.sch] [--port N] [--no-open] [--pdk NAME]` from a release. The default HTTP port is assigned by the OS. Open the printed token URL. API callers send the token in `x-ohmbench-token`. Browser clients connect to `/ws?token=…` on the same origin. Workspace file lists and change events use workspace-relative paths. Library files outside the workspace use absolute paths.

## Tools

The server looks up executables on PATH. A workspace can override individual actions in `.ohmbench/tools.json`. For example:

```json
{"editor":{"open":{"command":"gedit","args":["{path}"]}}}
```

Each argument expands independently. The available substitutions are `{path}`, `{dir}` (job directory), and for netgen LVS, `{lvs}`, `{extracted}`, `{setup}`, and `{report}`. POST the schematic path and extracted netlist path in the `path` and `extracted` fields for netgen, plus an optional `setup` path. Tool and simulator processes run as the local user. Use trusted simulation decks, model libraries and tool inputs.

Open `/tools/review` in the authenticated browser to review and confirm commands. An API client can display the commands from a 428 response and retry with the returned hash in `confirmHash` after explicit confirmation. Approval binds the workspace path and exact configuration bytes. Approval records live in `~/.config/ohmbench`. Configure the assistant model with `{"model":"…"}` in `.ohmbench/config.json`. Omitting the model uses the CLI default.

## Simulation

Runs write their decks, initialization file and outputs in separate directories under `simulation/`. The raw endpoint accepts `?file=NAME` for an individual file listed by `sim.done`. Operating-point device names use ngspice's expanded instance names, including subcircuit paths.

## Command port

`--command-port N` enables an **unauthenticated** loopback TCP listener. It is disabled by default. Any local process can issue editor commands when enabled. Send one UTF-8 command per line and read one reply line. Use braces or double quotes around a path or value containing spaces.

Supported commands are `xschem netlist`, `xschem simulate`, `xschem save`, `xschem load FILE`, `xschem getprop instance NAME KEY`, `xschem setprop instance NAME KEY VALUE`, `xschem select instance NAME`, `xschem zoom_full`, and `xschem get current_name`. Editor clients receive `remote.command` with the arguments after `xschem` and reply on the same WebSocket with `{"type":"remote.result","id":"…","result":"…"}` or an `error` field. A command times out after ten seconds.
