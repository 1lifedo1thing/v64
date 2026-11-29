// Both A9 cores contend on SWP/SWPB and Thumb LDREX/STREX locks in host threads.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { default_worker_url } from "../../src/parallel/machine.js";
import { build32, root } from "../a32/runner.mjs";

const out = path.join(root, "build/ios/parallel-swp");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "guest.S"), `
.syntax unified
.arm
.text
.global main
main:
 ldr r0,=0x40040000
 mcr p15,0,r0,c2,c0,0
 mov r0,#1
 mcr p15,0,r0,c3,c0,0
 mrc p15,0,r0,c1,c0,0
 orr r0,r0,#0x400
 orr r0,r0,#1
 mcr p15,0,r0,c1,c0,0
 isb
 mrc p15,0,r7,c0,c0,5
 and r7,r7,#1
#ifdef TEST_EXCLUSIVE
 adr r0,9f
 orr r0,r0,#1
 bx r0
.thumb
9:
#endif
 ldr r4,=0x40050000
 add r6,r4,#16
 mov r0,#1
 str r0,[r6,r7,lsl #2]
1: ldr r0,[r6]
 ldr r1,[r6,#4]
 ands r0,r0,r1
 beq 1b
 ldr r8,=30000
2: mov r5,#1
3:
#ifdef TEST_EXCLUSIVE
 ldrex r0,[r4]
 cmp r0,#0
 bne 3b
 strex r0,r5,[r4]
#elif defined(TEST_BYTE)
 .inst 0xe1440095 // swpb r0,r5,[r4]
#else
 .inst 0xe1040095 // swp r0,r5,[r4]
#endif
 cmp r0,#0
 bne 3b
#ifdef TEST_EXCLUSIVE
 dmb ish
#endif
 ldr r0,[r4,#4]
 add r0,r0,#1
 str r0,[r4,#4]
 // A few instructions widen the overlap of broken load/store swaps.
 mov r1,#16
4: subs r1,r1,#1
 bne 4b
 mov r5,#0
#ifdef TEST_EXCLUSIVE
 dmb ish
#endif
#ifdef TEST_BYTE
 strb r5,[r4]
#else
 str r5,[r4]
#endif
 subs r8,r8,#1
 bne 2b
 add r6,r4,#24
 mov r0,#1
 str r0,[r6,r7,lsl #2]
5: wfi
 b 5b
`);
const wasm_path = path.join(root, "build/v86-arm64-parallel.wasm"), wasm = fs.readFileSync(wasm_path);
function main_address(file)
{
    const elf = fs.readFileSync(file), sections = elf.readUInt32LE(32), size = elf.readUInt16LE(46);
    for(let i = 0; i < elf.readUInt16LE(48); i++)
    {
        const at = sections + i * size;
        if(elf.readUInt32LE(at + 4) !== 2) continue;
        const strings = elf.readUInt32LE(sections + elf.readUInt32LE(at + 24) * size + 16);
        for(let p = elf.readUInt32LE(at + 16), end = p + elf.readUInt32LE(at + 20); p < end; p += 16)
        {
            const start = strings + elf.readUInt32LE(p);
            if(elf.toString("utf8", start, elf.indexOf(0, start)) === "main") return elf.readUInt32LE(p + 4);
        }
    }
    throw Error("Missing main symbol");
}
for(const kind of ["SWP", "SWPB", "Thumb-exclusive"])
for(const jit of [false, true])
{
    const byte = kind === "SWPB";
    const guest = build32("parallel-swp-" + kind, [path.join(out, "guest.S")], {
        cflags: byte ? ["-DTEST_BYTE"] : kind === "Thumb-exclusive" ? ["-DTEST_EXCLUSIVE"] : [],
    });
    // The bare-metal runtime enters main on AP0. AP1 enters the same main.
    const entry = main_address(guest + "guest.elf");
    const vm = new V86({ cpu_type: "arm32", machine_type: "virt", cpu_cores: 2, memory_size: 32 << 20,
        graphics_adapter: "none", autostart: false, log_level: 0, wasm_path,
        jit_switches: { a64_page: +jit, a64_page_hot: 1, a64_page_aarch32: 1 } });
    try
    {
        await new Promise((r, j) => { vm.add_listener("emulator-loaded", r); vm.add_listener("emulator-error", j); });
        const cpu = vm.v86.cpu, ex = cpu.wm.exports;
        cpu.set_profile("cortex-a9");
        const table = new Uint32Array(4096);
        for(let i = 0x400; i < 0x420; i++) table[i] = i << 20 | 0xC0E;
        cpu.write_blob_physical(new Uint8Array(table.buffer), 0x40040000);
        cpu.write_blob_physical(new Uint8Array(fs.readFileSync(guest + "guest.bin")), 0x40010000);
        if(byte) cpu.write_blob_physical(Uint8Array.of(0, 0xAA, 0xBB, 0xCC), 0x40050000);
        cpu.boot(entry, 0);
        await cpu.start_parallel({ bytes: wasm, settings: { cpu_type: "arm32", disable_jit: !jit,
            jit_switches: { a64_page: +jit, a64_page_hot: 1, a64_page_aarch32: 1 } }, worker_url: await default_worker_url() });
        assert.ok(ex.a32_release_secondary(1, entry, 0));
        vm.run();
        const words = () => new Uint32Array(cpu.read_blob_physical(0x40050000, 32).slice().buffer);
        const deadline = Date.now() + 60000;
        while(words()[6] !== 1 || words()[7] !== 1)
        {
            if(cpu.parallel.failure) throw cpu.parallel.failure;
            if(Date.now() > deadline) throw Error("SWP contention timed out: " + JSON.stringify([...words()]));
            await new Promise(r => setTimeout(r, 10));
        }
        await vm.stop();
        assert.equal(words()[1], 60000, "both cores retain every increment under the lock");
        assert.equal(words()[0], byte ? 0xCCBBAA00 : 0, "SWPB preserves adjacent bytes");
        if(jit) assert.ok(cpu.page_tier_stats().compiled > 0);
        console.log(`PASS: parallel A9 ${kind} ${jit ? "JIT" : "interpreter"}, 60000 protected increments`);
    }
    finally { await vm.destroy(); }
}
