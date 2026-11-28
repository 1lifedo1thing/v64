// The N94 SMP devices on a bare-metal guest, before connecting the iOS boot path.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { A5Smp } from "../../src/apple/a5_smp.js";
import { AppleAK8975B } from "../../src/apple/sensors.js";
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
    let iop_irq = false, iop_fiq = false;
    const smp = cpu.devices.apple_a5_smp = new A5Smp(cpu, {
        set_interrupts(irq, fiq) { iop_irq = irq; iop_fiq = fiq; },
    });
    const data = new DataView(cpu.mem8.buffer, cpu.mem8.byteOffset + 0x30000, 44);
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
    assert.equal(smp.read_aic(4), 0x200C0, "AIC reports the two APs, the IOP and 192 lines");
    cpu.io_core = 1;
    assert.equal(smp.read_aic(0x2000), 1, "a worker's local AIC register belongs to the requesting core");
    cpu.io_core = -1;
    assert.equal(smp.read_aic(0x2000), 0, "local execution still selects the current core");
    smp.write_aic(0x300C, 4);
    smp.write_aic(0x4180, 8);
    smp.write_aic(0x4000, 8);
    assert.equal(iop_irq, true, "IRQ3 is routed to the IOP");
    assert.deepEqual([smp.event(0), smp.event(1)], [0, 0]);
    core.a32_iop_select(true);
    try
    {
        assert.equal(smp.read_aic(0x2000), 2, "the IOP's local AIC register resolves to target 2");
        assert.equal(smp.read_aic(0x2004), 0x10003);
        assert.equal(iop_irq, false, "taking the event masks IRQ3");
        smp.write_aic(0x4080, 8);
        smp.write_aic(0x4180, 8);
        assert.equal(smp.read_aic(0x2004), 0, "clearing IRQ3 retires the doorbell");
    }
    finally { core.a32_iop_select(false); }
    smp.write_aic(0x511C, 1);
    assert.equal(iop_fiq, true, "the AP can assert the IOP NMI");
    core.a32_iop_select(true);
    try
    {
        assert.equal(smp.read_aic(0x2004), 0x70004);
        smp.write_aic(0x2020, 1);
        assert.equal(iop_fiq, false, "the IOP can acknowledge its NMI");
    }
    finally { core.a32_iop_select(false); }
    run();
    assert.deepEqual([mailbox(0), mailbox(4), mailbox(8), mailbox(12)], [0x410FC090, 0x80000900, 0x80000901, 1]);
    assert.deepEqual([mailbox(16), mailbox(20)], [0x40001, 0x40001], "both cores took the other's IPI");
    assert.equal(mailbox(36), 0x40002, "self IPI uses bit 31 for unmask and acknowledgement");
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
    assert.equal(mailbox(24), 1, "AP0's one-shot timer wakes its WFI and takes the FIQ");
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
    assert.equal(mailbox(24), 1, "the future AIC deadline survives restore");
    reset();
    assert.equal(reg(7, 1), 0, "machine reset powers off and clears AP1");
    run();
    assert.deepEqual([reg(7, 0), reg(7, 1), mailbox(12)], [0xA0, 0xB1, 1]);

    const iop_code = new Uint32Array(0x68 / 4);
    iop_code[0] = 0xEA00000E; // reset: b 0x40
    iop_code[0x18 / 4] = 0xEA000010; // IRQ vector: b 0x60
    iop_code.set([0xE320F003, 0xF1080080, 0xE320F003], 0x40 / 4); // wfi; cpsie i; wfi
    iop_code.set([0xE3A070C9, 0xEAFFFFFE], 0x60 / 4); // mov r7, #0xC9; b .
    cpu.write_blob_physical(new Uint8Array(iop_code.buffer), 0x40040000);
    assert.ok(core.a32_iop_remap(0x40040000, 4096));
    core.a32_iop_reset();
    assert.equal(core.a32_iop_slice(16, false, false), 0, "the IOP waits with IRQ masked");
    core.a32_iop_slice(16, true, false);
    core.a32_iop_select(true);
    try
    {
        assert.equal(iop_regs.getUint32(STATE_OFFSETS.x + 7 * 8, true), 0xC9,
            "a pending IRQ is taken immediately after the IOP unmasks it");
    }
    finally { core.a32_iop_select(false); }
    console.log("PASS: A5 PMGR release, AP0/AP1 IPI and timer wake, IOP interrupt routing and delivery, AP1 deep idle, snapshots and reset");

    data.setUint32(0, 0, true);
    data.setUint32(4, 0, true);
    const quantum_probe = mailbox(40);
    cpu.boot(quantum_probe, 0);
    assert.ok(core.a32_release_secondary(1, quantum_probe, 0));
    run();
    for(const pe of [0, 1])
    {
        assert.ok(mailbox(pe * 4) > 1000, `AP${pe} made progress`);
        assert.ok(reg(7, pe) < 350, `AP${pe} yielded before getting far ahead of the other core`);
    }
    console.log("PASS: cooperative A5 cores get frequent turns under contention");

    let compass_irqs = 0;
    const compass = cpu.devices.apple_compass = new AppleAK8975B(() => compass_irqs++, () => cpu.clock.now());
    cpu.clock.set_time(0);
    compass.write(0x0A, 1);
    cpu.clock.set_time(8);
    run();
    assert.equal(compass.read(2), 0, "the compass is still measuring before its deadline");
    cpu.clock.set_time(9);
    run();
    assert.equal(compass.read(2), 1, "the A5 scheduler finishes the compass measurement");
    assert.equal(compass_irqs, 1);
}
finally { await vm.destroy(); }
