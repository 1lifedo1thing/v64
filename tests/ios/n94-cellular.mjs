// Execute the ordinary-data wrappers, including their untouched native tails.
// Neither firmware nor an activation record is needed for these ABI checks.
import assert from "node:assert/strict";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { STATE_OFFSETS as O } from "../../src/arm/state_layout.js";
import { N94_CELLULAR_ROUTES, N94_IOS9_CELLULAR_INTERFACE, N94_IOS9_CELLULAR_INTERNET,
    N94_IOS9_CELLULAR_CONTEXT, n94_cellular_commcenter } from "../../src/ios/n94_cellular.js";

assert.throws(() => n94_cellular_commcenter(new Uint8Array(4096)), /original.*10B329 CommCenter/);
assert.throws(() => n94_cellular_commcenter(new Uint8Array(4096), "13G37"), /original.*13G37 CommCenter/);
assert.throws(() => n94_cellular_commcenter(new Uint8Array(4096), "unknown"), /original.*unknown CommCenter/);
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
    const route = N94_IOS9_CELLULAR_INTERFACE;
    let ios9_cases = 0;
    for(const slide of [0, 0x100000, 0x500000])
        for(const profile of [0, 1, 2, 3, 0xFFFFFFFF])
            for(const source of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0xFFFFFFFF])
                for(const available of [0, 1, 2, 0xFFFFFFFF])
                {
                    const base = ram + slide, s = state();
                    cpu.mem8.set(route.bytes, slide + route.stub);
                    cpu.mem8.set(route.call, slide + route.address);
                    const expected = Array.from({ length: 15 }, (_, r) => 0xB00 + r);
                    expected[0] = frame; expected[1] = available; expected[2] = source; expected[13] = sp;
                    s.setBigUint64(O.pc, BigInt(base + route.address), true);
                    s.setUint32(O.pstate, 0xF0, true); s.setUint32(O.nzcv, 0, true); s.setBigUint64(O.sctlr_el1, 0n, true);
                    for(let r = 0; r < 15; r++) s.setBigUint64(O.x + r * 8, BigInt(expected[r]), true);
                    memory.setUint32(frame - ram + 0x14, profile, true);
                    let steps = 0;
                    for(; steps < 24 && state().getUint32(O.pc, true) !== base + route.address + 4; steps++) cpu.wm.exports.a64_step();
                    assert.ok(steps > 0 && steps < 24, "iOS 9 wrapper replayed the original prologue");
                    const after = state();
                    for(let r = 0; r < 15; r++) if(r !== 12)
                        assert.equal(after.getUint32(O.x + r * 8, true),
                            r === 1 && profile === 0 && source === 1 ? 1 : r === 13 ? sp - 20 : r === 7 ? sp - 8 : expected[r],
                            `iOS 9 interface ${profile}, source ${source}, available ${available}, r${r}`);
                    for(const [i, r] of [4, 5, 6, 7, 14].entries())
                        assert.equal(memory.getUint32(sp - ram - 20 + 4 * i, true), expected[r], "original callee save frame");
                    ios9_cases++;
                }
    let internet_cases = 0;
    for(const slide of [0, 0x100000, 0x500000])
        for(const mask of [0, 1, 2, 3, 0x200, 0x1000, 0x10001, 0xFFFFFFFF])
            for(const native_result of [0, 1])
            {
                const route = N94_IOS9_CELLULAR_INTERNET, base = ram + slide, target = base + 0x7000, s = state();
                cpu.mem8.set(route.bytes, slide + route.stub);
                cpu.mem8.set(route.call, slide + route.address);
                // The native predicate observes its original object and
                // returns a known result. The wrapper may save its own LR.
                cpu.mem8.set([native_result,0x20,0x70,0x47], slide + 0x7000);
                const expected = Array.from({ length: 15 }, (_, r) => 0xC00 + r);
                expected[0] = frame; expected[1] = target + 1; expected[5] = 0xFFFFFFFF; expected[13] = sp;
                s.setBigUint64(O.pc, BigInt(base + route.address), true);
                s.setUint32(O.pstate, 0xF0, true); s.setUint32(O.nzcv, 0, true); s.setBigUint64(O.sctlr_el1, 0n, true);
                for(let r = 0; r < 15; r++) s.setBigUint64(O.x + r * 8, BigInt(expected[r]), true);
                // The caller's input can differ from the mask collected
                // from current connections (Internet uses input 0 on iOS 9).
                memory.setUint32(sp - ram + 0x1C, mask === 1 ? 0 : 1, true);
                memory.setUint32(sp - ram + 0x2C, mask, true);
                memory.setUint32(sp - ram + 0x3F0, 0x12345678, true);
                let steps = 0, called = false;
                for(; steps < 32 && state().getUint32(O.pc, true) !== base + route.address + 4; steps++)
                {
                    if(state().getUint32(O.pc, true) === target)
                    {
                        called = true;
                        assert.equal(state().getUint32(O.x, true), frame, "native predicate receives its original object");
                        assert.equal(state().getUint32(O.x + 13 * 8, true) % 8, 0, "native predicate stack stays aligned");
                    }
                    cpu.wm.exports.a64_step();
                }
                assert.ok(steps > 0 && steps < 32, "Internet wrapper reached the native comparison");
                assert.equal(called, mask !== 1, "only a plain Internet mask bypasses the native predicate");
                const after = state();
                for(let r = 0; r < 15; r++) if(r !== 12)
                    assert.equal(after.getUint32(O.x + r * 8, true),
                        r === 0 ? mask === 1 ? 1 : native_result : r === 14 ? base + route.address + 5 : expected[r],
                        `iOS 9 Internet mask ${mask}, native ${native_result}, r${r}`);
                assert.equal(memory.getUint32(sp - ram + 0x3F0, true), 0xFFFFFFFF, "original exception-state store");
                internet_cases++;
            }
    let context_cases = 0;
    for(const slide of [0, 0x100000, 0x500000])
        for(const context of [-2, -1, 0, 1, 3])
        {
            const route = N94_IOS9_CELLULAR_CONTEXT, base = ram + slide, end = base + 0x7000, s = state();
            cpu.mem8.set(route.bytes, slide + route.stub);
            cpu.mem8.set(route.call, slide + route.address);
            const expected = Array.from({ length: 15 }, (_, r) => 0xD00 + r);
            expected[0] = frame; expected[1] = args; expected[13] = sp; expected[14] = end + 1;
            s.setBigUint64(O.pc, BigInt(base + route.address), true);
            s.setUint32(O.pstate, 0xF0, true); s.setUint32(O.nzcv, 0, true); s.setBigUint64(O.sctlr_el1, 0n, true);
            for(let r = 0; r < 15; r++) s.setBigUint64(O.x + r * 8, BigInt(expected[r]), true);
            memory.setInt32(args - ram, context, true);
            let steps = 0;
            for(; steps < 8 && state().getUint32(O.pc, true) !== end; steps++) cpu.wm.exports.a64_step();
            assert.ok(steps > 0 && steps < 8, "ordinary Internet returns to its native context lookup");
            const after = state();
            assert.equal(after.getUint32(O.pstate, true) & 0x20, 0x20, "native Thumb return state");
            for(let r = 0; r < 15; r++)
                assert.equal(after.getUint32(O.x + r * 8, true), r === 0 ? 0 : expected[r], `context override r${r}`);
            assert.equal(memory.getInt32(args - ram, true), context, "native caller retains ownership of the context ID");
            context_cases++;
        }
    console.log(`PASS: ${cases} relocated N94 ordinary-data cases preserve special-purpose policy, arguments, SP and LR`);
    console.log(`PASS: ${ios9_cases} relocated iOS 9 interface cases preserve other policy sources and native prologue`);
    console.log(`PASS: ${internet_cases} relocated iOS 9 Internet cases preserve other masks and native predicate calls`);
    console.log(`PASS: ${context_cases} relocated iOS 9 ordinary Internet cases leave native PDP selection and ABI intact`);
}
finally { await vm.destroy(); }
