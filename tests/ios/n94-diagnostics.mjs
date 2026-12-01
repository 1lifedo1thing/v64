import assert from "node:assert/strict";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { STATE_OFFSETS as O } from "../../src/arm/state_layout.js";
import { N94_DIAGNOSTIC_GUARD as guard, configure_n94_diagnostics } from "../../src/apple/n94_diagnostics.js";

const ram = 0x40000000, offset = address => address - 0x80000000;
const vm = new V86({ cpu_type: "arm32", memory_size: 32 << 20, graphics_adapter: "none", autostart: false,
    log_level: 0, wasm_path: path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm") });
try
{
    await new Promise((resolve, reject) => { vm.add_listener("emulator-loaded", resolve); vm.add_listener("emulator-error", reject); });
    const cpu = vm.v86.cpu;
    cpu.mem8.set(guard.bytes, offset(guard.address));
    cpu.mem8.set(guard.redirect, offset(guard.site));
    for(const size of [0, 8192, 1, 0x10000])
        for(const cached of [0, ram + 0x90000])
        {
            const memory = new DataView(cpu.mem8.buffer, cpu.mem8.byteOffset, cpu.mem8.length);
            const state = () => new DataView(cpu.wasm_memory.buffer, cpu.state_base), s = state();
            const entry = ram + offset(guard.site), resume = ram + offset(guard.resume), absent = ram + offset(guard.absent);
            memory.setUint32(0x80008, size, true);
            s.setBigUint64(O.pc, BigInt(entry), true); s.setUint32(O.pstate, 0xF0, true);
            s.setBigUint64(O.sctlr_el1, 0n, true);
            for(let r = 0; r < 15; r++) s.setBigUint64(O.x + r * 8, BigInt(0xA00 + r), true);
            s.setBigUint64(O.x, BigInt(cached), true);
            s.setBigUint64(O.x + 5 * 8, 0n, true);
            s.setBigUint64(O.x + 10 * 8, BigInt(ram + 0x80000), true);
            let n = 0;
            for(; n < 20; n++)
            {
                const pc = state().getUint32(O.pc, true);
                if(pc === resume || pc === absent) break;
                cpu.wm.exports.a64_step();
            }
            assert.ok(n < 20, "guard reaches the original continuation");
            assert.equal(state().getUint32(O.pc, true), size ? resume : absent);
            assert.equal(state().getUint32(O.x, true), cached, "cached OSData pointer preserved");
            assert.equal(state().getUint32(O.x + 8 * 8, true), size);
            for(const r of [4, 6, 7, 9, 11, 12, 13, 14])
                assert.equal(state().getUint32(O.x + r * 8, true), 0xA00 + r, "preserved register " + r);
            assert.equal(state().getUint32(O.x + 5 * 8, true), 0, "absent region returns the existing null result");
        }
    const image = { uuid: "unrelated", segments: [] }, bytes = new Uint8Array(64), unchanged = cpu.mem8.slice();
    configure_n94_diagnostics(cpu.mem8, bytes, image);
    assert.equal(Buffer.compare(Buffer.from(cpu.mem8), Buffer.from(unchanged)), 0, "other kernels remain untouched");
    assert.throws(() => configure_n94_diagnostics(cpu.mem8, bytes,
        { uuid: "955c1a97d83f37e0a8e677bc374baded", segments: [] }), /driver baseline/);
    console.log("PASS: N94 optional diagnostics skip zero-capacity reads and preserve nonempty regions, cached data and ABI");
}
finally { await vm.destroy(); }
