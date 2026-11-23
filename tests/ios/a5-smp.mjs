// The N94 SMP devices on a bare-metal guest, before connecting the iOS boot path.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { A5Smp } from "../../src/apple/a5_smp.js";
import { STATE_OFFSETS } from "../../src/arm/state_layout.js";
import { build32, root } from "../a32/runner.mjs";

const guest = build32("a5-smp", [root + "tests/ios/a5_smp.S"]);
const vm = new V86({ cpu_type: "arm32", machine_type: "virt", cpu_cores: 2, memory_size: 32 * 1024 * 1024,
    graphics_adapter: "none", autostart: false, log_level: 0, wasm_path: path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm") });

try
{
    await new Promise((resolve, reject) => {
        vm.add_listener("emulator-loaded", resolve);
        vm.add_listener("emulator-error", reject);
    });
    const cpu = vm.v86.cpu, core = cpu.wm.exports;
    cpu.set_profile("cortex-a9");
    assert.ok(core.a64_set_cores(2));
    const smp = cpu.devices.apple_a5_smp = new A5Smp(cpu);
    const data = new DataView(cpu.mem8.buffer, cpu.mem8.byteOffset + 0x30000, 36);
    const mailbox = offset => data.getUint32(offset, true);
    const reg = (n, pe) => cpu.each_core(() => new DataView(cpu.wasm_memory.buffer, cpu.state_base).getUint32(STATE_OFFSETS.x + n * 8, true), pe)[0];
    const run = () => { for(let i = 0; i < 4; i++) cpu.run_machine_core(); };
    const reset = () => {
        cpu.clock.set_time(0);
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength).fill(0);
        cpu.boot(0x40010000, 0);
        smp.reset();
    };
    cpu.clock.pause();
    cpu.write_blob_physical(new Uint8Array(fs.readFileSync(guest + "guest.bin")), 0x40010000);
    reset();
    assert.equal(reg(7, 1), 0, "secondary is held before the PMGR sequence");
    run();
    assert.deepEqual([mailbox(0), mailbox(4), mailbox(8), mailbox(12)], [0x410FC090, 0x80000900, 0x80000901, 1]);
    assert.deepEqual([mailbox(16), mailbox(20)], [0x40001, 0x40001], "both cores took the other's IPI");
    assert.deepEqual([reg(7, 0), reg(7, 1)], [0xA0, 0xB1], "AP register banks are independent");
    core.a64_switch_core(1);
    core.a32_iop_select(true);
    const iop_regs = new DataView(cpu.wasm_memory.buffer, cpu.state_base);
    iop_regs.setUint32(STATE_OFFSETS.x + 7 * 8, 0xC7, true);
    core.a32_iop_select(false);
    assert.equal(core.a64_current_core(), 1, "return from the IOP restores the previously running AP");
    assert.deepEqual([reg(7, 0), reg(7, 1)], [0xA0, 0xB1], "the IOP register write touched neither AP bank");
    const snapshot = cpu.get_state();
    cpu.clock.set_time(2);
    run();
    assert.equal(mailbox(24), 0x70001, "AP0's one-shot timer wakes its WFI and takes the IRQ");
    assert.equal(mailbox(28), 0, "the timer did not interrupt AP1");
    data.setUint32(32, 1, true);
    smp.write_aic(0x5008, 2);
    run();
    assert.equal(reg(7, 1), 0xD1, "AP1 reached its deep-idle WFI");
    data.setUint32(32, 0, true);
    smp.write_aic(0x5008, 2);
    run();
    assert.equal(mailbox(12), 2, "an IPI powers AP1 back on through the reset alias");
    assert.equal(reg(7, 1), 0xB1);
    cpu.set_state(snapshot);
    assert.deepEqual([reg(7, 0), reg(7, 1), mailbox(12), mailbox(24)], [0xA0, 0xB1, 1, 0]);
    cpu.clock.set_time(2);
    run();
    assert.equal(mailbox(24), 0x70001, "the future AIC deadline survives restore");
    reset();
    assert.equal(reg(7, 1), 0, "machine reset powers off and clears AP1");
    run();
    assert.deepEqual([reg(7, 0), reg(7, 1), mailbox(12)], [0xA0, 0xB1, 1]);
    console.log("PASS: A5 PMGR release, AP0/AP1 IPI exchange and timer wake, AP1 deep idle, snapshots and reset");
}
finally { await vm.destroy(); }
