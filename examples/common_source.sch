v {xschem version=3.4.6 file_version=1.2}
G {}
K {}
V {}
S {}
E {}
T {Common-source amplifier} 0 -100 0 0 0.48 0.48 {}
C {devices/vsource.sym} 0 130 0 0 {name=Vsupply value="5"}
N 0 100 0 60 {}
C {devices/vdd.sym} 0 60 0 0 {name=p1 lab=VDD}
N 0 160 0 200 {}
C {devices/gnd.sym} 0 200 0 0 {name=p2 lab=0}
C {devices/vsource.sym} 170 130 0 0 {name=Vgate value="dc 0.9 ac 1"}
N 170 100 170 60 {}
C {devices/lab_pin.sym} 170 60 0 0 {name=p3 lab=in}
N 170 160 170 200 {}
C {devices/gnd.sym} 170 200 0 0 {name=p4 lab=0}
C {devices/res.sym} 400 40 0 0 {name=RD value=20k}
C {devices/vdd.sym} 400 10 0 0 {name=p5 lab=VDD}
C {devices/nmos4.sym} 380 190 0 0 {name=M1 model=NDEV w=20u l=1u}
N 400 70 400 160 {}
C {devices/lab_pin.sym} 400 100 0 0 {name=p6 lab=out}
N 300 190 360 190 {}
C {devices/lab_pin.sym} 300 190 0 0 {name=p7 lab=in}
N 400 190 500 190 {}
N 500 190 500 270 {}
N 500 270 400 270 {}
N 400 270 400 220 {}
C {devices/gnd.sym} 400 270 0 0 {name=p8 lab=0}
C {devices/capa.sym} 570 160 0 0 {name=CL value=2p}
C {devices/lab_pin.sym} 570 130 0 0 {name=p9 lab=out}
C {devices/gnd.sym} 570 190 0 0 {name=p10 lab=0}
C {devices/code.sym} 610 10 0 0 {name=Analysis value=".model NDEV NMOS (level=1 vto=0.6 kp=100u lambda=0.02)
.control
op
let sat_margin = @m1[vds] - @m1[vdsat]
print sat_margin
ac dec 20 10 1G
let gain_db = db(v(out))
let gain = mag(v(out)[0])
print gain
write common_source.raw all
quit 0
.endc"}
