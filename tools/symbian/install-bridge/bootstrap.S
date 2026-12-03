// SPDX-License-Identifier: BSD-2-Clause
// EStart's RHandleBase::Close veneer branches here. Start the companion
// after EStart released its SYSSTART/SYSSTATEMGR process handle.
#ifdef V86_BELLE
#define AFTER_START 0x80a91203
#define CLOSE 0x8046a039
#define CREATE 0x80a8f1c8
#define RESUME 0x80a8f0e0
#else
#define AFTER_START 0x8078e68f
#define CLOSE 0x80299829
#define CREATE 0x8078ee4c
#define RESUME 0x8078ee5c
#endif
.syntax unified
.arm
.text
.global _start
_start:
    ldr     ip, =AFTER_START
    cmp     lr, ip
    ldrne   pc, =CLOSE
    push    {r4, lr}
    ldr     ip, =CLOSE
    blx     ip
    sub     sp, sp, #8
    mov     r0, #0
    str     r0, [sp]
    mov     r0, sp
    adr     r1, name
    adr     r2, args
    mov     r3, #0
    ldr     ip, =CREATE
    blx     ip
    cmp     r0, #0
    bne     done
    mov     r0, sp
    ldr     ip, =RESUME
    blx     ip
    mov     r0, sp
    ldr     ip, =CLOSE
    blx     ip
done:
    add     sp, sp, #8
    pop     {r4, pc}
.balign 4
name:
    .long (name_end - name_text) / 2
name_text:
    .short 'Z', ':', 92, 's', 'y', 's', 92, 'b', 'i', 'n', 92
    .short 'v', '8', '6', '_', 'i', 'n', 's', 't', 'a', 'l', 'l', '.', 'e', 'x', 'e'
name_end:
.balign 4
args:
    .long 0
.ltorg
