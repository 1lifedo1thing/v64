// Fast barriers preserve all registers/flags; IT barriers retain the helper.
    .syntax unified
base:
    .word 4
    .word arm_barriers-base,0,3
    .word thumb_barriers-base+1,0,3
    .word thumb_it-base+1,0,3
    .word arm_cp15-base,0,3
    .macro setup
    movw r12,#128
1:  cmp r12,#64
    .endm
    .macro done
    mrs r11,apsr
    subs r12,r12,#1
    bne 1b
    svc #0
    .endm
    .arm
    .balign 4096
arm_barriers:
    setup
    dmb ish
    dsb sy
    isb sy
    done
    .thumb
    .balign 4096
thumb_barriers:
    setup
    dmb ish
    dsb sy
    isb sy
    done
    .balign 4096
thumb_it:
    setup
    it ne
    dmbne sy
    it eq
    dsbeq sy
    done
    .arm
    .balign 4096
arm_cp15:
    // EL0 trapping must still come from the interpreter's CP15 checks.
    setup
    mcr p15,0,r0,c7,c10,4
    done
