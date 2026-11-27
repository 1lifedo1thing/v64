import assert from "node:assert/strict";
import { AppleAE2 } from "../../src/apple/ae2.js";

let now = 0;
const ram = new Uint8Array(2 << 20), backing = new ArrayBuffer(0x30000), lines = [];
const cpu = { clock: { now: () => now }, wasm_memory: { buffer: backing }, device_regions: [{ backing: 0 }],
    wm: { exports: { a64_bus_map_device: () => true } }, io: { register_mmio() {} },
    mmio_ram_allocate: () => 0, mmio_ram_backing: () => 0,
    ram_offset: (a, n) => a >= 0x80000000 && a + n <= 0x80200000 ? a - 0x80000000 : -1,
    read_blob_physical: (a, n) => ram.slice(a - 0x80000000, a - 0x80000000 + n),
    write_blob_physical: (b, a) => ram.set(b, a - 0x80000000) };
const view = new DataView(ram.buffer), word = (a, v) => view.setUint32(a - 0x80000000, v, true);
const read = a => view.getUint32(a - 0x80000000, true);
const ae2 = new AppleAE2(cpu, level => lines.push(level));
const firmware = 0x80010000, config = firmware + 0x80, ring = 0x80012000, item = 0x80013000;
word(config, 0x636E6667); word(config + 0x10, ring + 0x40000000); word(config + 0x14, 2);
ae2.write(2, 0, 0x12345); assert.equal(ae2.read(2, 0), 0x2345, "power busy clears");
ae2.write(0, 8, firmware); ae2.write(0, 4, 0x3F0003);
assert.equal(ae2.running, true);
const post = (slot, op) => { word(item, op); word(item + 4, 0xDEAD); word(ring + slot * 64, item + 0x40000000); ae2.write(1, 0x20, 0x10); };
post(0, 0x6E6F7020);
assert.equal(read(item + 4), 0); assert.equal(read(ring) & 1, 1);
assert.equal(lines.at(-1), false, "doorbell does not synchronously raise its completion interrupt");
now = 0.05; ae2.timer(now); assert.equal(lines.at(-1), false);
const saved = ae2.get_state(); ae2.reset(); ae2.set_state(saved);
now = 0.1; ae2.timer(now); assert.equal(ae2.read(1, 0x24), 0x10); assert.equal(lines.at(-1), true);
ae2.write(1, 0x24, 0x10); assert.equal(lines.at(-1), false);
post(1, 0x6E6F7020); post(0, 0x736C6570);
assert.equal(ae2.running, false); assert.equal(ae2.rx[0], 1);
ae2.write(0, 4, 0); ae2.write(0, 4, 0x3F0003);
assert.equal(ae2.rx[0], 1, "sleep/wake preserves the AP's ring position");
post(1, 0x6E6F7020); assert.equal(read(item + 4), 0);
// Firmware can reconfigure a ring; search bounded slots when the old cursor is stale.
ae2.rx[0] = 0; post(1, 0x7273756D); assert.equal(read(ring + 64) & 1, 1);
post(0, 0xDEADBEEF); assert.equal(read(item + 4), 1); assert.equal(ae2.unsupported, 1);
word(config + 0x20, 0xC0014000); word(config + 0x24, 2);
word(0x80014000, item + 0x40000000); word(item + 4, 0xDEAD); ae2.write(1, 0x20, 0x10);
assert.equal(read(item + 4), 1, "unimplemented DSP endpoints explicitly fail");
const messages = ae2.messages;
word(config + 0x14, 1025); word(config + 0x24, 0); ae2.write(1, 0x20, 0x10);
assert.equal(ae2.messages, messages, "invalid ring bounds do not acknowledge work");
assert.equal(ae2.starts, 2);
console.log("PASS: AE2 native control rings, delayed IRQ/ack, snapshot, idle/wake cursor, bounds and explicit unsupported DSP requests");
