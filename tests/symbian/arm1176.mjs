// Run after building build/v86-arm64.wasm. No stock firmware is required.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { V86 } from "../../src/main.js";
import { check_machine_options } from "../../src/machine_options.js";
import { SYBORG_DIAGNOSTIC, SYBORG_MACHINE, SYBORG_N8_PROFILE, SYBORG_PROFILE } from "../../src/symbian/syborg_profile.js";

const source = fileURLToPath(new URL("./arm1176.S", import.meta.url));
const wasm = fileURLToPath(new URL("../../build/v86-arm64.wasm", import.meta.url));
const profile = SYBORG_N8_PROFILE;

function run(command, args)
{
    const result = spawnSync(command, args, { encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    return result.stdout.trim();
}

assert.deepEqual(check_machine_options({ cpu_profile: profile.cpu }), {
    cpu_type: "arm32", cpu_profile: profile.cpu, machine_type: SYBORG_MACHINE,
});
assert.throws(() => check_machine_options({ cpu_profile: profile.cpu, memory_size: 172 * 1048576 }), /300 MiB RAM/);

const directory = mkdtempSync(join(tmpdir(), "v86-arm1176-"));
try
{
    const object = join(directory, "guest.o"), binary = join(directory, "guest.bin");
    run(process.env.CLANG || "clang", ["--target=arm-none-eabi", "-mcpu=arm1176jzf-s", "-c", "-o", object, source]);
    const sysroot = run("rustc", ["--print", "sysroot"]);
    const host = run("rustc", ["-vV"]).match(/^host: (.*)$/m)[1];
    const lld = process.env.LD_LLD || join(sysroot, "lib", "rustlib", host, "bin", "rust-lld");
    run(lld, ["-flavor", "gnu", "-m", "armelf", "--image-base=0", "-Ttext=0x10000", "--oformat=binary", "-o", binary, object]);

    for(const disable_jit of [true, false])
    {
        const mode = disable_jit ? "interpreter" : "JIT";
        const emulator = new V86({ cpu_profile: profile.cpu, graphics_adapter: "none", disable_jit, autostart: false,
            jit_switches: { a64_page_hot: 8 }, ir_sync_publication: true, wasm_path: wasm, log_level: 0,
            symbian: { [SYBORG_DIAGNOSTIC]: true, rom: { url: binary },
                devicetree: { buffer: Uint8Array.of(0xD0, 0x0D, 0xFE, 0xED).buffer } } });
        try
        {
            await new Promise((resolve, reject) => {
                emulator.add_listener("emulator-loaded", resolve);
                emulator.add_listener("emulator-error", reject);
            });
            const cpu = emulator.v86.cpu;
            assert.equal(cpu.profile, profile.cpu);
            assert.equal(cpu.memory_size[0], profile.ram_size);
            const result = () => new DataView(cpu.wasm_memory.buffer, cpu.mem8.byteOffset + 0x800, 160);
            const word = index => result().getUint32(index * 4, true);
            const deadline = Date.now() + 10000;
            await emulator.run();
            while(word(0) === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
            await emulator.stop();
            assert.equal(word(0), 0xaa,
                `${mode}: PC ${cpu.read_pc()}, report ${Array.from({ length: 28 }, (_, index) => word(index).toString(16))}`);
            assert.deepEqual(Array.from({ length: 14 }, (_, index) => word(index + 1)), [
                0x08000000, 0x400001d3, 0x410fb767, 0x1d992992, 0x50078, 7, 0xedfe0dd0,
                0xc0000000, 0x410120b5, 0x40800000, 3, 1, 2, 2,
            ]);
            assert.equal(word(15) & 0x3f, 0x30, "SVC came from Thumb User mode");
            assert.deepEqual(Array.from({ length: 12 }, (_, index) => word(index + 16)), [
                75, 4, 2, 0x11, 0x22, 2, 5, 0x00500000, 0x2000, 0x01000000, 1, 1,
            ]);
            assert.equal(cpu.page_tier_stats().compiled > 0, !disable_jit);
            const float = index => result().getFloat32(index * 4, true);
            assert.deepEqual([28, 29, 30, 31].map(float), [-14, -16, -2, -4]);
            assert.equal(word(32), 0x30010);
            assert.deepEqual([33, 34, 35].map(float), [5, 7, 9]);
            assert.deepEqual([144, 152].map(offset => result().getFloat64(offset, true)), [6, 4]);
            const wrong_profile = cpu.get_state(true);
            wrong_profile[103][2] = SYBORG_PROFILE.cpu;
            assert.throws(() => cpu.validate_state(wrong_profile), /CPU profile arm1136-r2/);
            console.log(`PASS: ARM1176 handoff, CP15 TLS, Thumb exception return, VFPv2, address-space switch, data abort and timer IRQ (${mode})`);
        }
        finally { await emulator.destroy(); }
    }
}
finally { rmSync(directory, { recursive: true, force: true }); }
