    .syntax unified
    .arm
    .text
    .equ MAILBOX, 0x40030000
    .equ PMGR, 0x3F100000
    .equ AIC_LOCAL, 0x3F202000

    .global main
main:
    ldr r4, =MAILBOX
    ldr r1, =quantum_probe
    str r1, [r4, #40]
    mov r7, #0xA0
    mrc p15, 0, r0, c0, c0, 0
    str r0, [r4]
    mrc p15, 0, r0, c0, c0, 5
    str r0, [r4, #4]
    ldr r0, =vectors
    mcr p15, 0, r0, c12, c0, 0
    isb
    ldr r0, =0x40000000
    ldr r1, =0xE51FF004  @ ldr pc, [pc, #-4] at the reset alias
    str r1, [r0]
    ldr r1, =secondary
    str r1, [r0, #4]
    ldr r0, =AIC_LOCAL
    mov r1, #1
    str r1, [r0, #0x28]  @ unmask other-core IPI
    str r1, [r0, #0x10]  @ enable the one-shot timer
    ldr r1, =24000
    str r1, [r0, #0x14]
    mov r1, #0x80000000
    str r1, [r0, #8]     @ request a self IPI while it is masked
    cpsie if
    str r1, [r0, #0x28]  @ unmask the self IPI by bit 31
    ldr r0, =PMGR + 0x1000
    mov r1, #2
    str r1, [r0, #0x214]
    str r1, [r0, #0x220]
0:  wfi
    b 0b

secondary:
    ldr r4, =MAILBOX
    mov r7, #0xB1
    mrc p15, 0, r0, c0, c0, 5
    str r0, [r4, #8]
    ldr r0, [r4, #12]
    add r0, r0, #1
    str r0, [r4, #12]
    ldr r0, =vectors
    mcr p15, 0, r0, c12, c0, 0
    isb
    ldr r0, =AIC_LOCAL
    mov r1, #1
    str r1, [r0, #0x28]
    cpsie i
    str r1, [r0, #8]  @ send AP0 the shared mailbox notification
1:  wfe
    ldr r0, [r4, #32]
    cmp r0, #0
    beq 1b
    mov r7, #0xD1
    wfi
    b 1b

    .balign 32
vectors:
    b .
    b .
    b .
    b .
    b .
    b .
    b irq
    b timer

irq:
    ldr r0, =AIC_LOCAL
    ldr r1, [r0, #4]
    ldr r2, [r0]
    tst r1, #2
    bne self_ipi
    add r3, r4, r2, lsl #2
    str r1, [r3, #16]
    mov r1, #1
    str r1, [r0, #0xC]
    str r1, [r0, #0x28]
    cmp r2, #0
    moveq r1, #2
    streq r1, [r0, #8]  @ AP0 acknowledges the notification with an IPI
    sev
    subs pc, lr, #4

self_ipi:
    str r1, [r4, #36]
    mov r1, #0x80000000
    str r1, [r0, #0xC]
    str r1, [r0, #0x28]
    subs pc, lr, #4

timer:
    ldr r0, =AIC_LOCAL
    ldr r1, [r0, #0x18]
    ldr r2, [r0]
    add r3, r4, r2, lsl #2
    str r1, [r3, #24]
    mov r1, #1
    str r1, [r0, #0x18]
    subs pc, lr, #4

    @ Both APs publish progress and retain their maximum lead over the other.
quantum_probe:
    mrc p15, 0, r0, c0, c0, 5
    and r0, r0, #1
    eor r1, r0, #1
    ldr r2, =MAILBOX
    add r4, r2, r0, lsl #2
    add r5, r2, r1, lsl #2
    mov r6, #0
    mov r7, #0
2:  add r6, r6, #1
    str r6, [r4]
    ldr r8, [r5]
    sub r8, r6, r8
    cmp r8, r7
    movgt r7, r8
    b 2b
