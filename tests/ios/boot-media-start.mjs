// Starter must preserve component byte ranges returned by a disk backend.
// The whole media allocation is deliberately shared by all get() results.
import assert from "node:assert/strict";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { write_ios_media_header, ios_media_size } from "../../src/ios/boot_media.js";
import { N94_IOS6_RESTORE } from "../../src/ios/catalog.js";
import { N94_PPN } from "../../src/apple/ppn_geometry.js";
import { dt_serialize } from "../../src/apple/devicetree.js";

const kernel = new Uint8Array(4096), words = new DataView(kernel.buffer);
const set = (at, ...values) => values.forEach((v, i) => words.setUint32(at + i * 4, v, true));
set(0, 0xfeedface, 12, 9, 2, 2, 140, 0);
set(28, 1, 56);
kernel.set(new TextEncoder().encode("__TEXT"), 36);
set(52, 0x80001000, 4096, 0, 4096, 7, 5, 0, 0);
set(84, 5, 84, 1, 17);
set(160, 0x80001800, 0x13);
const ascii = s => new TextEncoder().encode(s + "\0");
const node = (name, properties = {}, children = []) => ({
    properties: Object.entries({ name: ascii(name), ...properties }).map(([name, value]) => ({ name, value, placeholder: false })), children,
});
const tree = dt_serialize(node("device-tree", { compatible: ascii("N94AP\0iPhone4,1") }, [
    node("chosen", {}, [node("memory-map")]), node("cpus", {}, [node("cpu0"), node("cpu1")]),
    node("memory"), node("vram"), node("pram"), node("arm-io", {}, [
        node("flash-controller0", {}, [node("disk")]),
        node("usb-complex", {}, [node("usb-ehci", {}, [node("wlan")])]),
    ]),
]));
const disk = new Uint8Array(64 << 10);
const logo = new Uint8Array(67), l = new DataView(logo.buffer);
l.setUint32(0, 0x69426F6F); l.setUint32(4, 0x74496D00);
l.setUint32(12, 0x6C7A7373, true); l.setUint32(16, 0x67726579, true);
l.setUint16(20, 1, true); l.setUint16(22, 1, true); l.setUint32(28, 3, true);
logo.set([3, 240, 0], 64); // two literal LZSS bytes: gray, transparency
write_ios_media_header({ write: (at, bytes) => disk.set(bytes, at) }, N94_IOS6_RESTORE, { kernel, tree, logo });
function backend(byteLength, read)
{
    return { byteLength, load() { this.onload({}); }, get(at, length, callback) { callback(read(at, length)); },
        set() { throw Error("The boot fixture is read only"); }, get_state() { return []; } };
}
const vm = new V86({ machine_type: "s5l8940", apple_model: "iPhone4,1", apple_build: "10B329",
    cpu_type: "arm32", cpu_cores: 2, memory_size: 512 << 20, graphics_adapter: "none", autostart: false, log_level: 0,
    wasm_path: path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm"),
    ios: { boot_media: backend(ios_media_size(N94_IOS6_RESTORE), (at, length) => disk.subarray(at, at + length)),
        nand: backend(N94_PPN.bytes, (at, length) => new Uint8Array(length).fill(255)) } });
try
{
    await new Promise((r, j) => { vm.add_listener("emulator-loaded", r); vm.add_listener("emulator-error", j); });
    assert.equal(vm.v86.cpu.read_pc(), "0x80001800");
    assert.deepEqual(vm.v86.cpu.read_blob_physical(0x80001000, 4096), kernel);
    assert.deepEqual(new Uint8Array(vm.v86.cpu.boot_files.logo), logo);
    console.log("PASS: starter boots authenticated N94 components returned as shared-buffer subarrays");
}
finally { await vm.destroy(); }
