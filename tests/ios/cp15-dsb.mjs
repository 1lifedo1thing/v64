// Hold AP0's TLB acknowledgement while AP1 executes the privileged CP15 DSB.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { default_worker_url } from "../../src/parallel/machine.js";

const wasm_path = path.resolve("build/v86-arm64-parallel.wasm");
for(const encoding of ["cp15", "native"])
for(const jit of [false, true])
{
    const vm = new V86({ cpu_type: "arm32", machine_type: "virt", cpu_cores: 2, memory_size: 32 << 20,
        graphics_adapter: "none", autostart: false, log_level: 0, wasm_path,
        jit_switches: { a64_page: +jit, a64_page_hot: 1, a64_page_aarch32: 1 } });
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    try
    {
        await new Promise((r, j) => { vm.add_listener("emulator-loaded", r); vm.add_listener("emulator-error", j); });
        const cpu = vm.v86.cpu, ex = cpu.wm.exports;
        cpu.set_profile("cortex-a9");
        const table = new Uint32Array(4096);
        for(let i = 0x400; i < 0x420; i++) table[i] = i << 20 | 0xC0E;
        cpu.write_blob_physical(new Uint8Array(table.buffer), 0x40040000);
        cpu.write_blob_physical(new Uint8Array(new Uint32Array([
            0xE59F0064, 0xEE020F10, 0xE3A00001, 0xEE030F10, // TTBR0, DACR
            0xEE110F10, 0xE3800001, 0xEE010F10, 0xF57FF06F, // enable MMU, ISB
            0xE3A0C080, 0xE25CC001, 0x1AFFFFFD, // heat the page
            0xE59F403C, 0xE5940004, 0xE3500000, 0x0AFFFFFC, // wait for host gate
            0xE3A00001, 0xEE080F13, 0xE5840000, // TLBIALLIS, then publish 1
            0xE5941008, 0xE3510000, 0x0AFFFFFC, // wait until AP0 has taken the full flush
            0xEE080F33, // TLBIMVAIS for a subsequent page-table change
            encoding === "cp15" ? 0xEE070F9A : 0xF57FF04F, // CP15 DSB or DSB SY
            0xE3A00002, 0xE5840000, 0xE320F003, 0xEAFFFFFD, 0x40040000, 0x40050000,
        ]).buffer), 0x40010000);
        cpu.write_blob_physical(new Uint8Array(new Uint32Array([0xEAFFFFFE]).buffer), 0x40008000);
        cpu.boot(0x40008000, 0);
        await cpu.start_parallel({ bytes: fs.readFileSync(wasm_path), settings: { cpu_type: "arm32", disable_jit: !jit,
            jit_switches: { a64_page: +jit, a64_page_hot: 1, a64_page_aarch32: 1 } },
            worker_url: await default_worker_url() });
        ex.parallel_idle(false);
        assert.ok(ex.a32_release_secondary(1, 0x40010000, 0));
        const mailbox = () => new Uint32Array(cpu.read_blob_physical(0x40050000, 4).slice().buffer)[0];
        const deadline = Date.now() + 10000;
        if(jit)
        {
            // AP0 must acknowledge code publication before we withhold TLBI ACKs.
            while(!cpu.parallel.core_counters(1).jit)
            {
                assert.ok(Date.now() < deadline, "AP1 compiled its gated loop");
                cpu.run_machine_core();
                await sleep(1);
            }
        }
        cpu.write_blob_physical(Uint8Array.of(1, 0, 0, 0), 0x40050004);
        while(!mailbox()) { assert.ok(Date.now() < deadline, "AP1 started"); await sleep(1); }
        const taken = ex.a64_tlb_ring_stat(2);
        cpu.run_machine_core();
        assert.ok(ex.a64_tlb_ring_stat(2) > taken, "AP0 consumed the first invalidation");
        const waits = cpu.parallel.core_counters(1).dsb_waits;
        cpu.write_blob_physical(Uint8Array.of(1, 0, 0, 0), 0x40050008);
        while(mailbox() === 1 && cpu.parallel.core_counters(1).dsb_waits === waits)
        {
            assert.ok(Date.now() < deadline, "AP1 reached the barrier after the second TLBI");
            await sleep(1);
        }
        assert.equal(mailbox(), 1, "The first acknowledgement cannot complete the second TLBI");
        vm.run();
        while(mailbox() !== 2) { assert.ok(Date.now() < deadline, "DSB completes after AP0 acknowledges"); await sleep(1); }
        await vm.stop();
        const stats = cpu.parallel.core_counters(1);
        assert.ok(stats.tlbi_posted >= 2 && stats.dsb_waits > waits);
        assert.ok(stats.dsb_wait_ms > 0 && stats.dsb_wait_intervals > 0);
        if(jit) assert.ok(stats.jit > 0, "AP1 really ran compiled code");
        console.log(`PASS: ${encoding} DSB ${jit ? "JIT" : "interpreter"} waits for remote TLBI; measured ${stats.dsb_wait_ms} ms`);
    }
    finally { await vm.destroy(); }
}
