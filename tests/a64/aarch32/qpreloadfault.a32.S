// These reserved preload encodings retain v86's existing UNDEF behavior.
// QEMU accepts some as hints; compare JIT with v86's interpreter only.
    .syntax unified
base:
    .word 4
    .word bad_sp-base+1,0,0
    .word bad_pc-base+1,0,0
    .word bad_writeback-base+1,0,0
    .word bad_postindex-base+1,0,0
    .thumb
    .balign 4096
bad_sp:
    .inst.w 0xF810F00D
    svc #0
bad_pc:
    .inst.w 0xF810F00F
    svc #0
bad_writeback:
    .inst.w 0xF810FD04
    svc #0
bad_postindex:
    .inst.w 0xF810F904
    svc #0
