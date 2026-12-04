# Compatibility

## File and SPICE fixtures

The parser and writer preserved all 1,407 reference schematics and symbols byte for byte in the unedited round-trip test. The server accepts UTF-8 editor files and rejects invalid UTF-8 before opening a text document.

| SPICE reference family | Matching decks | Total |
|---|---:|---:|
| Base library | 2 | 2 |
| SKY130A | 95 | 95 |
| IHP SG13G2 | 64 | 68 |
| **All** | **161 (97.58%)** | **165** |

The previous measurement was 152/165. Both the reference-device and bundled-device runs now match 161. The comparison removes whitespace differences, comments, continuation boundaries and machine-specific absolute model includes. It compares generated text. It does not establish electrical equivalence, model availability or successful execution. The golden harness resolves static fixture symbols. The server can also run standalone Tcl symbol generators in a restricted interpreter.

The four mismatches are `IHP130_stdcells`, `digitest`, `start_page` and `tran_inv`. Each reaches a missing transistor-level standard-cell subcircuit. The fixture provides standard-cell symbols. The referenced standard-cell schematics are absent. At runtime the search path includes installed cell libraries under the kit's `libs.ref`.

When the optional `fixtures/parity` corpus is present, the server's golden test also compares GF180MCU, IHP SG13CMOS5L, IHP SG13G2 and SKY130A decks. It uses the server's symbol lookup, Tcl configuration and generators with a temporary PDK layout, including the supplied IHP standard-cell schematics. The test prints each kit's result and the first differing line in each mismatched deck.

## Included examples

All four examples ran locally with ngspice 47. The RC corner is 15.916 kHz. The common-source example sweeps 10 Hz through 1 GHz at 20 points per decade with a 2 pF output load. Its RAW file contains 161 complex samples. M1 carries 95.56 µA at the bias point with 637.1 µS transconductance. The displayed region is an estimate from the measured voltages.

## Installed PDKs on Linux

Measured in the iic-osic-tools container (Node 18.19, ngspice 47) with the kits installed there.

| Kit | Netlist equals xschem 3.4.8RC | Benches that simulate |
|---|---:|---:|
| gf180mcuD | 59/59 | 40/40 |
| ihp-sg13g2 | 107/107 | 35/40 |
| ihp-sg13cmos5l | 12/12 | 31/34 |
| sky130A | 94/96 | 27/40 |
| **All** | **272/274** | **133/154** |

The netlist column covers every schematic in each kit's xschem directory. It compares text after removing comments, whitespace differences and continuation boundaries. The two differences, `test_generators` and `top`, are nets attached to generated symbols: xschem wrote `net2 net1` where ohmbench writes `VDD VSS`.

The simulation column runs up to 40 of the smallest benches per kit with a 60-second limit. It counts runs that finish with RAW data. It does not compare waveforms with an xschem run. The 21 benches that do not finish:

- Ten ask for a file that is not there, mostly a `.save` file.
- Four ask for a model section that the installed kit does not define.
- Three exceed 60 seconds: `sky130_mismatch`, `montecarlo_mismatch_sim` and `tb_charge_pump`.
- Four fail for other reasons: `cap_test_sparam`, `tb_diff_amp`, `lvnand` and `test_vpp_cap`.

With installed model trees, run `python3 scripts/pdk-smoke.py` after building. It selects up to eight small schematics containing analyses under each kit's xschem directory, ordered by file size and path, and copies each into a separate temporary workspace. Each row records the input, elapsed time and result. A failed server startup is recorded for that bench, and the run continues. A pass requires a completed run and nonempty RAW data. Selection can differ across PDK releases. Use `--timeout` to bound server startup and distinguish long simulations from simulator errors.

## Device references

The following device filenames appear in schematic instances under the library and PDK fixtures. Extensionless references are counted with their corresponding symbol filename. All are present in the original bundled library.

- `devices/ammeter.sym`
- `devices/architecture.sym`
- `devices/bsource.sym`
- `devices/bus_tap.sym`
- `devices/capa-2.sym`
- `devices/capa.sym`
- `devices/cccs.sym`
- `devices/code.sym`
- `devices/code_shown.sym`
- `devices/gnd.sym`
- `devices/ind.sym`
- `devices/intuitive_interface_cheatsheet.sym`
- `devices/iopin.sym`
- `devices/ipin.sym`
- `devices/isource.sym`
- `devices/lab_pin.sym`
- `devices/lab_show.sym`
- `devices/lab_wire.sym`
- `devices/launcher.sym`
- `devices/ngspice_get_expr.sym`
- `devices/ngspice_get_value.sym`
- `devices/ngspice_probe.sym`
- `devices/njfet.sym`
- `devices/noconn.sym`
- `devices/opin.sym`
- `devices/parax_cap.sym`
- `devices/pjfet.sym`
- `devices/res.sym`
- `devices/short.sym`
- `devices/simulator_commands.sym`
- `devices/simulator_commands_shown.sym`
- `devices/spice_probe.sym`
- `devices/spice_probe_vdiff.sym`
- `devices/sqwsource.sym`
- `devices/title.sym`
- `devices/vcvs.sym`
- `devices/vdd.sym`
- `devices/verilog_preprocessor.sym`
- `devices/vsource.sym`
- `devices/vsource_arith.sym`
