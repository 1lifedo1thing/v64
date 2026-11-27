// Execute the ordinary-data wrappers, including their untouched native tails.
// Neither firmware nor an activation record is needed for these ABI checks.
import assert from "node:assert/strict";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { STATE_OFFSETS as O } from "../../src/arm/state_layout.js";
import { N94_CELLULAR_ROUTES, n94_cellular_commcenter } from "../../src/ios/n94_cellular.js";

assert.throws(() => n94_cellular_commcenter(new Uint8Array(4096)), /original.*10B329 CommCenter/);
const vm = new V86({ cpu_type: "arm32", memory_size: 16 << 20, graphics_adapter: "none", autostart: false,
    log_level: 0, wasm_path: path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm") });
try
{
    await new Promise((resolve, reject) => { vm.add_listener("emulator-loaded", resolve); vm.add_listener("emulator-error", reject); });
    const cpu = vm.v86.cpu, ram = 0x40000000, frame = ram + 0xE0000, args = ram + 0xE1000, sp = ram + 0xF0000;
    const state = () => new DataView(cpu.wasm_memory.buffer, cpu.state_base);
    const memory = new DataView(cpu.mem8.buffer, cpu.mem8.byteOffset, cpu.mem8.length);
    let cases = 0;
    for(const slide of [0, 0x100000, 0x500000]) for(const [index, route] of N94_CELLULAR_ROUTES.entries())
    {
        const base = ram + slide, inputs = [];
        cpu.mem8.set(route.bytes, slide + route.stub);
        cpu.mem8.set(route.call, slide + route.address);
        if(index < 2)
            for(const type of [0, 1, 2, 16, 32, 0x200, 0x201, 0x1000]) inputs.push({ type, ordinary: type === 1 });
        else if(index === 2)
            for(const profile of [0, 1, 3, 0xFFFFFFFF])
                for(const flags of [[0,0,0,0], [1,0,0,0], [0,1,0,0], [0,0,0x200,0], [0,0,0,1], [0,0,0x2000,0]])
                    inputs.push({ profile, flags, ordinary: profile === 0 && flags.every(v => v === 0) });
        else
            for(const profile of [0, 1, 3, 0xFFFFFFFF]) for(const available of [0, 1, 2, 0xFFFFFFFF])
                inputs.push({ profile, available, ordinary: profile === 0 && available === 1 });
        for(const input of inputs)
        {
            const s = state(), expected = Array.from({ length: 15 }, (_, r) => 0xA00 + r);
            expected[6] = frame; expected[7] = args; expected[13] = sp;
            s.setBigUint64(O.pc, BigInt(base + route.address), true);
            s.setUint32(O.pstate, 0xF0, true); s.setUint32(O.nzcv, 0, true); s.setBigUint64(O.sctlr_el1, 0n, true);
            for(let r = 0; r < 15; r++) s.setBigUint64(O.x + r * 8, BigInt(expected[r]), true);
            if(index < 2) memory.setUint32(sp - ram + 32, input.type, true);
            else if(index === 2)
            {
                memory.setUint32(frame - ram + 0x28, input.profile, true);
                input.flags.forEach((v, i) => memory.setUint32(args - ram + 0xC + i * 4, v, true));
            }
            else
            {
                memory.setUint32(sp - ram + 0x10, input.profile, true);
                memory.setUint32(sp - ram + 0xC, input.available, true);
            }
            const end = base + (input.ordinary ? route.address + 4 : route.target);
            let steps = 0;
            for(; steps < 40 && state().getUint32(O.pc, true) !== end; steps++) cpu.wm.exports.a64_step();
            assert.ok(steps > 0 && steps < 40, "wrapper reached its intended native continuation");
            const after = state();
            for(let r = 0; r < 15; r++) if(r !== 12)
                assert.equal(after.getUint32(O.x + r * 8, true),
                    r === 0 && input.ordinary ? index === 1 ? 0 : 1 : r === 14 ? base + route.address + 5 : expected[r],
                    `route ${index}, ${JSON.stringify(input)}, r${r}`);
            cases++;
        }
    }
    console.log(`PASS: ${cases} relocated N94 ordinary-data cases preserve special-purpose policy, arguments, SP and LR`);
}
finally { await vm.destroy(); }
