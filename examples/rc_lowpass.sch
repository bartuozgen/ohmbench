v {xschem version=3.4.6 file_version=1.2}
G {}
K {}
V {}
S {}
E {}
T {RC low-pass filter} 0 -100 0 0 0.48 0.48 {}
C {devices/vsource.sym} 0 120 0 0 {name=Vdrive value="dc 0 ac 1"}
C {devices/res.sym} 120 40 1 0 {name=R1 value=10k}
C {devices/capa.sym} 260 120 0 0 {name=C1 value=1n}
N 0 90 0 40 {}
N 0 40 90 40 {}
N 150 40 260 40 {}
N 260 40 260 90 {}
C {devices/lab_pin.sym} 260 40 0 0 {name=p1 lab=out}
N 0 150 0 210 {}
N 0 210 260 210 {}
N 260 210 260 150 {}
C {devices/gnd.sym} 0 210 0 0 {name=p2 lab=0}
C {devices/code_shown.sym} 400 20 0 0 {name=Analysis value=".control
ac dec 100 10 10Meg
let magnitude = mag(v(out))
meas ac corner when magnitude=0.70710678
write rc_lowpass.raw all
quit 0
.endc"}
