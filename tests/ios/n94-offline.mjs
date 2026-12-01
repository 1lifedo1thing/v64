// Execute the local wrappers without proprietary firmware. Verify their ABI,
// PC-relative data references and native opt-out across relocation addresses.
import assert from "node:assert/strict";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { STATE_OFFSETS as O } from "../../src/arm/state_layout.js";
import { N94_OFFLINE_ROUTES, n94_offline_lockdown } from "../../src/ios/n94_offline.js";

assert.throws(() => n94_offline_lockdown(new Uint8Array(4096)), /original.*13G37/);
const vm = new V86({ cpu_type: "arm32", memory_size: 16 << 20, graphics_adapter: "none", autostart: false,
    log_level: 0, wasm_path: path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm") });
try
{
    await new Promise((resolve, reject) => { vm.add_listener("emulator-loaded", resolve); vm.add_listener("emulator-error", reject); });
    const cpu = vm.v86.cpu, ram = 0x40000000, halt = ram + 0xE0000, sp = ram + 0xF0000;
    for(const slide of [0, 0x100000, 0x500000])
        for(const opted_out of [false, true])
            for(const route of N94_OFFLINE_ROUTES)
            {
                const base = ram + slide;
                cpu.mem8.set(route.bytes, slide + route.address);
                // The stock file probe and native fallback tails are external
                // calls. Their stubs preserve the documented calling ABI.
                cpu.mem8.set([opted_out ? 1 : 0, 0x20, 0x70, 0x47], slide + 0x20404);
                cpu.mem8.set([0x55, 0x20, route.address === 0x228E0 ? 0xb0 : 0x80, 0xbd], slide + route.fallback);
                const view = new DataView(cpu.mem8.buffer, cpu.mem8.byteOffset, cpu.mem8.length);
                view.setUint32(slide + 0x7C75C, base + 0x80000, true);
                view.setUint32(slide + 0x80000, 0x12345678, true);
                const state = () => new DataView(cpu.wasm_memory.buffer, cpu.state_base), s = state();
                s.setBigUint64(O.pc, BigInt(base + route.address), true); s.setUint32(O.pstate, 0xF0, true);
                s.setBigUint64(O.sctlr_el1, 0n, true);
                for(let r = 0; r < 15; r++) s.setBigUint64(O.x + r * 8, BigInt(0xA00 + r), true);
                s.setBigUint64(O.x + 13 * 8, BigInt(sp), true); s.setBigUint64(O.x + 14 * 8, BigInt(halt | 1), true);
                let n = 0;
                for(; n < 100 && state().getUint32(O.pc, true) !== halt; n++) cpu.wm.exports.a64_step();
                assert.ok(n < 100, "wrapper returns through LR");
                assert.equal(state().getUint32(O.x, true), opted_out ? 0x55 : route.address === 0x228E0 ? 0x12345678 : base + 0x7FBC8);
                assert.equal(state().getUint32(O.x + 13 * 8, true), sp);
                for(let r = 4; r <= 11; r++) assert.equal(state().getUint32(O.x + r * 8, true), 0xA00 + r);
            }
    console.log("PASS: N94 offline UI wrappers preserve relocation, registers, stack and the native opt-out");
}
finally { await vm.destroy(); }
