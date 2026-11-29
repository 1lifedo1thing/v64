// LR is valid as every T32 register-shift operand. Exercise the low-byte
// shift rules at 0/31/32/33/255/256/257, all four shifts, S and IT.
    .syntax unified
    .macro entries name
    .irp amount,0,1,31,32,33,255,256,257
    .word \name\()_\amount-base+1,0,3
    .endr
    .endm
base:
    .word 194
    entries lsl_0_rd
    entries lsl_0_value
    entries lsl_0_amount
    entries lsl_1_rd
    entries lsl_1_value
    entries lsl_1_amount
    entries lsr_0_rd
    entries lsr_0_value
    entries lsr_0_amount
    entries lsr_1_rd
    entries lsr_1_value
    entries lsr_1_amount
    entries asr_0_rd
    entries asr_0_value
    entries asr_0_amount
    entries asr_1_rd
    entries asr_1_value
    entries asr_1_amount
    entries ror_0_rd
    entries ror_0_value
    entries ror_0_amount
    entries ror_1_rd
    entries ror_1_value
    entries ror_1_amount
    .word it_ne-base+1,0,3
    .word it_eq-base+1,0,3
    .thumb
    .balign 4096
    .macro shifts name, instruction, rd, rn, rm, initial
    .irp amount,0,1,31,32,33,255,256,257
\name\()_\amount:
    movw r1,#\amount
    movw r0,#0x0001
    movt r0,#0x8000
    mov lr,\initial
    movw r12,#128
1:
    \instruction\().w \rd,\rn,\rm
    mrs r11,apsr
    sub.w r12,r12,#1
    cmp r12,#0
    bne 1b
    svc #0
    .endr
    .endm
    shifts lsl_0_rd,lsl,lr,r0,r1,r1
    shifts lsl_0_value,lsl,r2,lr,r1,r0
    shifts lsl_0_amount,lsl,r2,r0,lr,r1
    shifts lsl_1_rd,lsls,lr,r0,r1,r1
    shifts lsl_1_value,lsls,r2,lr,r1,r0
    shifts lsl_1_amount,lsls,r2,r0,lr,r1
    shifts lsr_0_rd,lsr,lr,r0,r1,r1
    shifts lsr_0_value,lsr,r2,lr,r1,r0
    shifts lsr_0_amount,lsr,r2,r0,lr,r1
    shifts lsr_1_rd,lsrs,lr,r0,r1,r1
    shifts lsr_1_value,lsrs,r2,lr,r1,r0
    shifts lsr_1_amount,lsrs,r2,r0,lr,r1
    shifts asr_0_rd,asr,lr,r0,r1,r1
    shifts asr_0_value,asr,r2,lr,r1,r0
    shifts asr_0_amount,asr,r2,r0,lr,r1
    shifts asr_1_rd,asrs,lr,r0,r1,r1
    shifts asr_1_value,asrs,r2,lr,r1,r0
    shifts asr_1_amount,asrs,r2,r0,lr,r1
    shifts ror_0_rd,ror,lr,r0,r1,r1
    shifts ror_0_value,ror,r2,lr,r1,r0
    shifts ror_0_amount,ror,r2,r0,lr,r1
    shifts ror_1_rd,rors,lr,r0,r1,r1
    shifts ror_1_value,rors,r2,lr,r1,r0
    shifts ror_1_amount,rors,r2,r0,lr,r1
it_ne:
    movw r12,#128
    movw lr,#33
1:
    cmp r12,#0
    it ne
    lslne.w r2,r0,lr
    mrs r11,apsr
    sub.w r12,r12,#1
    cmp r12,#0
    bne 1b
    svc #0
it_eq:
    movw r12,#128
    movw lr,#33
1:
    cmp r12,#0
    it eq
    lsleq.w r2,r0,lr
    mrs r11,apsr
    sub.w r12,r12,#1
    cmp r12,#0
    bne 1b
    svc #0
