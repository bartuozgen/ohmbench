v {xschem version=3.4.6 file_version=1.2}
G {}
K {}
V {}
S {}
E {}
T {Two-stage differential OTA} 0 -90 0 0 0.48 0.48 {}
C {devices/vsource.sym} 15 15 0 0 {name=VDD1 value="5"}
N 15 -15 15 -30 {}
C {devices/vdd.sym} 15 -30 0 0 {name=p1 lab=VDD}
N 15 45 15 60 {}
C {devices/gnd.sym} 15 60 0 0 {name=p2 lab=0}
C {devices/vsource.sym} 15 140 0 0 {name=Vplus value="dc 1.5 ac 0.5"}
N 15 110 15 95 {}
C {devices/lab_pin.sym} 15 95 0 0 {name=p3 lab=plus}
N 15 170 15 185 {}
C {devices/gnd.sym} 15 185 0 0 {name=p4 lab=0}
C {devices/vsource.sym} 15 265 0 0 {name=Vminus value="dc 1.5 ac 0.5 180"}
N 15 235 15 220 {}
C {devices/lab_pin.sym} 15 220 0 0 {name=p5 lab=minus}
N 15 295 15 310 {}
C {devices/gnd.sym} 15 310 0 0 {name=p6 lab=0}
C {devices/res.sym} 200 -10 0 0 {name=RD1 value=20k}
C {devices/vdd.sym} 200 -40 0 0 {name=p7 lab=VDD}
C {devices/nmos4.sym} 180 120 0 0 {name=M1 model=NDEV w=20u l=1u}
N 200 20 200 90 {}
C {devices/lab_pin.sym} 200 55 0 0 {name=p8 lab=left}
N 115 120 160 120 {}
C {devices/lab_pin.sym} 115 120 0 0 {name=p9 lab=plus}
N 200 120 260 120 {}
N 260 120 260 160 {}
C {devices/gnd.sym} 260 160 0 0 {name=p10 lab=0}
N 200 150 200 210 {}
N 200 210 320 210 {}
C {devices/res.sym} 440 -10 0 0 {name=RD2 value=20k}
C {devices/vdd.sym} 440 -40 0 0 {name=p11 lab=VDD}
C {devices/nmos4.sym} 460 120 0 1 {name=M2 model=NDEV w=20u l=1u}
N 440 20 440 90 {}
C {devices/lab_pin.sym} 440 55 0 0 {name=p12 lab=right}
N 525 120 480 120 {}
C {devices/lab_pin.sym} 525 120 0 0 {name=p13 lab=minus}
N 440 120 380 120 {}
N 380 120 380 160 {}
C {devices/gnd.sym} 380 160 0 0 {name=p14 lab=0}
N 440 150 440 210 {}
N 440 210 320 210 {}
C {devices/isource.sym} 320 265 0 0 {name=Itail value=100u}
N 320 210 320 235 {}
C {devices/gnd.sym} 320 295 0 0 {name=p15 lab=0}
C {devices/pmos4.sym} 600 85 0 0 {name=M3 model=PDEV w=20u l=1u}
C {devices/vdd.sym} 620 55 0 0 {name=p16 lab=VDD}
N 620 85 710 85 {}
N 710 85 710 25 {}
C {devices/vdd.sym} 710 25 0 0 {name=p17 lab=VDD}
N 440 55 550 55 {}
N 550 55 550 85 {}
N 550 85 580 85 {}
C {devices/res.sym} 620 205 0 0 {name=RL value=24k}
N 620 115 620 175 {}
C {devices/lab_pin.sym} 620 145 0 0 {name=p18 lab=out}
C {devices/gnd.sym} 620 235 0 0 {name=p19 lab=0}
C {devices/capa.sym} 710 205 0 0 {name=CL value=2p}
C {devices/lab_pin.sym} 710 175 0 0 {name=p20 lab=out}
C {devices/gnd.sym} 710 235 0 0 {name=p21 lab=0}
C {devices/code_shown.sym} 120 325 0 0 {name=Analysis value=".model NDEV NMOS (level=1 vto=0.6 kp=100u lambda=0.02)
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
