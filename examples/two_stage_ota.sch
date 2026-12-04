v {xschem version=3.4.6 file_version=1.2}
G {}
K {}
V {}
S {}
E {}
T {Two-stage differential OTA} 0 -100 0 0 0.48 0.48 {}
C {devices/vsource.sym} 0 120 0 0 {name=VDD1 value="5"}
N 0 90 0 50 {}
C {devices/vdd.sym} 0 50 0 0 {name=p1 lab=VDD}
N 0 150 0 190 {}
C {devices/gnd.sym} 0 190 0 0 {name=p2 lab=0}
C {devices/vsource.sym} 0 350 0 0 {name=Vplus value="dc 1.5 ac 0.5"}
N 0 320 0 280 {}
C {devices/lab_pin.sym} 0 280 0 0 {name=p3 lab=plus}
N 0 380 0 420 {}
C {devices/gnd.sym} 0 420 0 0 {name=p4 lab=0}
C {devices/vsource.sym} 170 350 0 0 {name=Vminus value="dc 1.5 ac 0.5 180"}
N 170 320 170 280 {}
C {devices/lab_pin.sym} 170 280 0 0 {name=p5 lab=minus}
N 170 380 170 420 {}
C {devices/gnd.sym} 170 420 0 0 {name=p6 lab=0}
C {devices/res.sym} 400 30 0 0 {name=RD1 value=20k}
C {devices/vdd.sym} 400 0 0 0 {name=p7 lab=VDD}
C {devices/nmos4.sym} 380 200 0 0 {name=M1 model=NDEV w=20u l=1u}
N 400 60 400 170 {}
C {devices/lab_pin.sym} 400 100 0 0 {name=p8 lab=left}
N 300 200 360 200 {}
C {devices/lab_pin.sym} 300 200 0 0 {name=p9 lab=plus}
N 400 200 470 200 {}
N 470 200 470 240 {}
C {devices/gnd.sym} 470 240 0 0 {name=p10 lab=0}
N 400 230 400 300 {}
N 400 300 570 300 {}
C {devices/res.sym} 740 30 0 0 {name=RD2 value=20k}
C {devices/vdd.sym} 740 0 0 0 {name=p11 lab=VDD}
C {devices/nmos4.sym} 760 200 0 1 {name=M2 model=NDEV w=20u l=1u}
N 740 60 740 170 {}
C {devices/lab_pin.sym} 740 100 0 0 {name=p12 lab=right}
N 840 200 780 200 {}
C {devices/lab_pin.sym} 840 200 0 0 {name=p13 lab=minus}
N 740 200 670 200 {}
N 670 200 670 240 {}
C {devices/gnd.sym} 670 240 0 0 {name=p14 lab=0}
N 740 230 740 300 {}
N 740 300 570 300 {}
C {devices/isource.sym} 570 370 0 0 {name=Itail value=100u}
N 570 300 570 340 {}
C {devices/gnd.sym} 570 400 0 0 {name=p15 lab=0}
C {devices/pmos4.sym} 980 180 0 0 {name=M3 model=PDEV w=20u l=1u}
C {devices/vdd.sym} 1000 150 0 0 {name=p16 lab=VDD}
N 1000 180 1100 180 {}
N 1100 180 1100 120 {}
C {devices/vdd.sym} 1100 120 0 0 {name=p17 lab=VDD}
N 740 100 880 100 {}
N 880 100 880 180 {}
N 880 180 960 180 {}
C {devices/res.sym} 1000 310 0 0 {name=RL value=24k}
N 1000 210 1000 280 {}
C {devices/lab_pin.sym} 1000 240 0 0 {name=p18 lab=out}
C {devices/gnd.sym} 1000 340 0 0 {name=p19 lab=0}
C {devices/capa.sym} 1100 310 0 0 {name=CL value=2p}
C {devices/lab_pin.sym} 1100 280 0 0 {name=p20 lab=out}
C {devices/gnd.sym} 1100 340 0 0 {name=p21 lab=0}
C {devices/code_shown.sym} 1220 0 0 0 {name=Analysis value=".model NDEV NMOS (level=1 vto=0.6 kp=100u lambda=0.02)
.model PDEV PMOS (level=1 vto=-0.6 kp=50u lambda=0.02)
.control
op
let sat1 = abs(@m1[vds]) - abs(@m1[vdsat])
print sat1
let sat2 = abs(@m2[vds]) - abs(@m2[vdsat])
print sat2
let sat3 = abs(@m3[vds]) - abs(@m3[vdsat])
print sat3
ac dec 20 10 1G
let gain = mag(v(out)[0])
print gain
write two_stage_ota.raw all
quit 0
.endc"}
