// Replacement for the inlined PixelFormatCode in qembian's pinned GCE backend.
// Input R0 is TUidPixelFormat. Output R1 is the SYGL composition format.
.syntax unified
.arm
.text
    ldr     r1, uyvy
    cmp     r0, r1
    moveq   r1, #7
    beq     done
    ldr     r1, xrgb
    sub     r0, r0, r1
    cmp     r0, #8
    moveq   r1, #3                  // RGB565
    beq     done
    tst     r0, #1
    mvnne   r1, #0
    bne     done
    cmp     r0, #4
    movls   r1, r0, lsr #1          // XRGB, ARGB or premultiplied ARGB
    mvnhi   r1, #0                  // unsupported
    b       done
xrgb: .word 0x10275496
uyvy: .word 0x10273769
.org 0x4c
done:
