// UQSUB8 is integer arithmetic, including when guest FP access is disabled.
// Exercise all byte positions, saturation, aliases, predicates and Q/GE.
    .syntax unified
base:
    .word 9
    .word arm_plain-base,0,0x100
    .word arm_left-base,0,0x100
    .word arm_right-base,0,0x100
    .word arm_skipped-base,0,0x100
    .word thumb_plain-base+1,0,0x100
    .word thumb_left-base+1,0,0x100
    .word thumb_right-base+1,0,0x100
    .word thumb_it_ne-base+1,0,0x100
    .word thumb_it_eq-base+1,0,0x100
    .macro setup name
\name:
    movw r1,#0x807f
    movt r1,#0x00ff
    movw r2,#0x8001
    movt r2,#0xff00
    movw r3,#0
    movt r3,#0xa80f
    msr apsr_nzcvqg,r3
    movw r8,#0x0101
    movt r8,#0x0101
    mov r12,#128
    b loop_\name
    .balign 4096
loop_\name:
    .endm
    .macro done result
    mrs r10,apsr
    eor r9,r9,\result
    ror r1,r1,#1
    add r2,r2,r8
    subs r12,r12,#1
    bne 1b
    svc #0
    .endm
    .macro plain name, result, left, right, condition=
    setup \name
1:  mrs r11,apsr
    uqsub8\condition \result,\left,\right
    done \result
    .endm
    .arm
    plain arm_plain,r0,r1,r2
    plain arm_left,r1,r1,r2
    plain arm_right,r2,r1,r2
arm_skipped:
    mov r12,#128
    b skipped_loop
    .balign 4096
skipped_loop:
1:  cmp r12,r12
    mrs r11,apsr
    uqsub8ne r0,r1,r2
    done r0
    .thumb
    plain thumb_plain,r0,r1,r2
    plain thumb_left,r1,r1,r2
    plain thumb_right,r2,r1,r2
    .macro predicated name, condition
    setup \name
1:  cmp r12,#64
    mrs r11,apsr
    it \condition
    uqsub8\condition r0,r1,r2
    done r0
    .endm
    predicated thumb_it_ne,ne
    predicated thumb_it_eq,eq
