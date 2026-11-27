// Execute the shipped SDK-free receive routine. A write-permission model
// represents the parent's pages after fork; guest stores break COW before
// the backdoor is allowed to deliver any payload. No Apple firmware needed.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { BackdoorA32 } from "../../src/arm/backdoor_a32.js";
import { STATE_OFFSETS as O } from "../../src/arm/state_layout.js";
import { macho_parse, macho_symbols } from "../../src/apple/macho.js";

const binary = fs.readFileSync("bios/ios-install/v86-n94-data-ios9"), image = macho_parse(binary);
const receive = macho_symbols(binary, image).find(s => s.name === "_restore_receive");
assert.ok(receive, "shipped receive routine is inspectable");
const vm = new V86({ cpu_type: "arm32", memory_size: 16 << 20, graphics_adapter: "none", autostart: false,
    log_level: 0, wasm_path: path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm") });
try
{
    await new Promise((resolve, reject) => { vm.add_listener("emulator-loaded", resolve); vm.add_listener("emulator-error", reject); });
    const cpu = vm.v86.cpu, ram = 0x40000000, buffer = ram + 0x300FF7, length = 9000, halt = ram + 0xE0000;
    for(const segment of image.segments)
        if(segment.filesize) cpu.mem8.set(binary.subarray(segment.fileoff, segment.fileoff + segment.filesize), segment.vmaddr);
    const payload = Uint8Array.from({ length }, (_, i) => (i * 17 + 1) % 251);
    for(const denied of [false, true])
    {
        cpu.mem8.fill(0xA5, buffer - ram, buffer - ram + length);
        const writable = new Set(); let reads = 0;
        cpu.translate_user = (address, write) => {
            if(write)
            {
                const page = Math.floor(address / 4096) * 4096, marker = Math.max(page, buffer);
                if(!writable.has(page) && cpu.mem8[marker - ram] === 0 && !denied) writable.add(page);
                if(!writable.has(page)) return -1;
            }
            return address >>> 0;
        };
        const backdoor = cpu.devices.backdoor = new BackdoorA32(cpu, () => null);
        backdoor.connections.set(1, { name: "restore-receive-test", service: {
            available: () => true, read: n => { reads++; assert.equal(n, length); return payload; }, close() {},
        } });
        const state = () => new DataView(cpu.wasm_memory.buffer, cpu.state_base);
        const s = state();
        s.setBigUint64(O.pc, BigInt(ram + receive.value), true); s.setUint32(O.pstate, 0xD0, true);
        s.setBigUint64(O.sctlr_el1, 0n, true);
        const registers = [1, buffer, length];
        for(let r = 0; r < 15; r++) s.setBigUint64(O.x + r * 8, BigInt(registers[r] || 0), true);
        s.setBigUint64(O.x + 13 * 8, BigInt(ram + 0x1F0000), true);
        s.setBigUint64(O.x + 14 * 8, BigInt(halt), true);
        let steps = 0;
        for(; steps < 2000 && state().getUint32(O.pc, true) !== halt; steps++) cpu.wm.exports.a64_step();
        assert.ok(steps < 2000, "native receive returns");
        assert.equal(state().getUint32(O.x, true), denied ? 0 : 1);
        assert.equal(reads, denied ? 0 : 1, "denied buffers consume no host payload");
        if(!denied)
        {
            assert.equal(writable.size, 4, "unaligned buffer touches every spanned page");
            assert.deepEqual(cpu.mem8.slice(buffer - ram, buffer - ram + length), payload);
        }
    }
    console.log("PASS: shipped ARM receive prepares all COW pages and never consumes data for denied buffers");
}
finally { await vm.destroy(); }
