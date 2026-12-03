.syntax unified
.cpu arm1176jzf-s
.fpu vfpv2
.text
.arm
.global _start

_start:
    b start
    b undefined
    b svc_handler
    b unexpected
    b data_abort
    b unexpected
    b irq_handler
    b unexpected

start:
    mov r10, #0x800
    str r2, [r10, #4]
    mrs r0, cpsr
    str r0, [r10, #8]
    mrc p15, 0, r0, c0, c0, 0
    str r0, [r10, #12]
    mrc p15, 0, r0, c0, c0, 1
    str r0, [r10, #16]
    mrc p15, 0, r0, c1, c0, 0
    str r0, [r10, #20]
    mrc p15, 0, r0, c1, c0, 1
    str r0, [r10, #24]
    ldr r0, [r2]
    str r0, [r10, #28]
    ldr r0, =_start
    mcr p15, 0, r0, c12, c0, 0

    mrc p15, 0, r0, c1, c0, 2
    str r0, [r10, #32]
    orr r0, r0, #0x00f00000
    mcr p15, 0, r0, c1, c0, 2
    vmrs r0, fpsid
    str r0, [r10, #36]
    mov r0, #0x40000000
    vmsr fpexc, r0
    ldr r0, =0x40000000
    vmov s0, r0
    vadd.f32 s1, s0, s0
    vmov r0, s1
    str r0, [r10, #40]

    mov r0, #1
    mcr p15, 0, r0, c13, c0, 2
    mov r0, #2
    mcr p15, 0, r0, c13, c0, 3
    mov r0, #3
    mcr p15, 0, r0, c13, c0, 4
    mrc p15, 0, r0, c13, c0, 4
    str r0, [r10, #44]
    mov r7, #0
    cps #0x10
    mrc p15, 0, r0, c13, c0, 2
    str r0, [r10, #48]
    mrc p15, 0, r0, c13, c0, 3
    str r0, [r10, #52]
    mrc p15, 0, r0, c13, c0, 4  @ privileged TPIDR access must fault
    mcr p15, 0, r0, c13, c0, 3  @ User mode cannot overwrite TPIDRURO
    str r7, [r10, #56]
    mov r0, #4
    mcr p15, 0, r0, c13, c0, 2
    adr r1, thumb_user
    orr r1, r1, #1
    bx r1

privileged_again:
    mrc p15, 0, r0, c13, c0, 2
    str r0, [r10, #68]
    mrc p15, 0, r0, c13, c0, 3
    str r0, [r10, #72]

    @ Use independent short descriptor tables for two address spaces.
    mov r4, #0x4000
    mov r5, #0x8000
    ldr r0, =0x00000c0a
    str r0, [r4]
    str r0, [r5]
    orr r0, r0, #(1 << 17)  @ the aliases are non-global and tagged by ASID
    orr r1, r0, #0x00100000
    str r1, [r4, #16]
    orr r1, r0, #0x00200000
    str r1, [r5, #16]
    ldr r0, =0xc0000c06
    add r2, r4, #0x3000
    str r0, [r2]
    add r2, r5, #0x3000
    str r0, [r2]
    mov r0, #0x00100000
    mov r1, #0x11
    str r1, [r0]
    mov r0, #0x00200000
    mov r1, #0x22
    str r1, [r0]
    mcr p15, 0, r4, c2, c0, 0
    mov r0, #1
    mcr p15, 0, r0, c3, c0, 0
    mcr p15, 0, r0, c13, c0, 1
    mrc p15, 0, r0, c1, c0, 0
    orr r0, r0, #(1 << 23)
    orr r0, r0, #1
    mcr p15, 0, r0, c1, c0, 0
    mcr p15, 0, r0, c7, c5, 4

    mov r6, #0x00400000
    ldr r0, [r6]
    str r0, [r10, #76]
    mcr p15, 0, r5, c2, c0, 0
    mov r0, #2
    mcr p15, 0, r0, c13, c0, 1
    mcr p15, 0, r0, c7, c5, 4
    ldr r0, [r6]
    str r0, [r10, #80]
    mrc p15, 0, r0, c13, c0, 1
    str r0, [r10, #84]
    mov r0, #0x00500000
    ldr r1, [r0]  @ unmapped address, recover through the relocated vector table

    mov r1, #0x2000
    mov r0, #0
hot_loop:
    add r0, r0, #1
    subs r1, r1, #1
    bne hot_loop
    str r0, [r10, #96]

    @ Read the Belle mass-memory capacity and trigger the board timer IRQ.
    ldr r0, =0xc000d060
    ldr r0, [r0]
    str r0, [r10, #100]
    ldr r4, =0xc0000000
    ldr r5, =0xc0002000
    mov r0, #1
    str r0, [r4, #20]
    str r0, [r5, #8]
    str r0, [r5, #20]
    mov r1, #1000
    str r1, [r5, #12]
    str r0, [r5, #4]
    cpsie i
wait_irq:
    ldr r1, [r10, #104]
    cmp r1, #1
    beq done
    mcr p15, 0, r0, c7, c0, 4
    b wait_irq
done:
    mov r0, #0xaa
    str r0, [r10]
    b .

svc_handler:
    cmp r0, #73
    bne resume_kernel
    mrs r1, spsr
    str r1, [r10, #60]
    movs pc, lr
resume_kernel:
    str r0, [r10, #64]
    ldr r1, =0x1d3
    msr spsr_cxsf, r1
    adr lr, privileged_again
    movs pc, lr

undefined:
    add r7, r7, #1
    movs pc, lr

data_abort:
    mrc p15, 0, r1, c5, c0, 0
    str r1, [r10, #88]
    mrc p15, 0, r1, c6, c0, 0
    str r1, [r10, #92]
    subs pc, lr, #4

irq_handler:
    ldr r0, [r4, #8]
    str r0, [r10, #108]
    mov r0, #1
    str r0, [r5, #24]
    str r0, [r10, #104]
    subs pc, lr, #4

unexpected:
    mov r0, #0xee
    str r0, [r10]
    b .

.ltorg
.thumb
.balign 4
thumb_user:
    movs r0, #73
    svc #1
    movs r0, #75
    svc #2
    b .
