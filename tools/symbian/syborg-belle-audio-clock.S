.syntax unified
.arch armv5t
.arm
.text

// Nokia Belle MdaifDriver clock controls are 7 (valid), 8 (capture) and
// 9 (read). The pinned stand-in's other controls keep their original ABI.
// r0 = DThread*, r1 = control, r2/r3 = a1/a2, [sp] = copied request words.

    cmp r1, #8
    beq set_clock
    cmp r1, #7
    beq get_valid
    cmp r1, #9
    beq get_clock
    mov ip, sp
    ldr pc, driver_continue

set_clock:
    ldr ip, [sp]
    ldr r1, [ip, #4]           // Native nanokernel tick at this sample.
    ldr ip, clock_regs
    str r1, [ip, #4]           // Latch both guest and emulated DSP timestamps.
    mov r0, #0
    bx lr

get_valid:
    push {r4-r6, lr}
    sub sp, sp, #8
    mov r4, r0
    mov r5, r2
    ldr r6, clock_regs
    ldr r12, [r6, #12]           // Has a sync sampled the clocks in the last 40 ms?
    cmp r12, #0
    bne valid_word
    // Helix starts its A/V clock before it requests any periodic DSP sync.
    // Refresh a missing or stale pair, as control 8 does on a sync event.
    ldr r12, nkern_tick_count
    blx r12
    str r0, [r6, #4]
    ldr r12, [r6, #8]
valid_word:
    mov r0, r4
    mov r1, r5
    b copy_word

get_clock:
    push {r4-r6, lr}
    sub sp, sp, #8
    mov r4, r0
    mov r5, r3
    mov r1, r2
    ldr r6, clock_regs
    ldr r12, [r6]
    adr lr, .Lfirst_word
    b .Lwrite_word
.Lfirst_word:
    cmp r0, #0
    bne finish
    mov r0, r4
    mov r1, r5
    ldr r12, [r6, #4]

copy_word:
    adr lr, finish
    b .Lwrite_word
finish:
    add sp, sp, #8
    pop {r4-r6, pc}

.Lwrite_word:
    str r12, [sp, #4]
    mov r12, #0
    str r12, [sp]
    add r2, sp, #4
    mov r3, #4
    ldr pc, thread_raw_write

clock_regs:       .word 0xC600E024
driver_continue:  .word 0x81FCF898
thread_raw_write: .word 0x81FD0EBC
nkern_tick_count: .word 0x81E41DC4  // ekern.exe ordinal 452, NKern::TickCount()
