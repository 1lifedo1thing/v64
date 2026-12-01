import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";

const { V86 } = await import(+process.env.TEST_RELEASE_BUILD ? "../../build/libv86.mjs" : "../../src/main.js");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "v86-disk-extents-"));
const raw = path.join(dir, "base.img");
const size = 1024 * 1024, last = size - 512;
const base = Buffer.alloc(size, 0x5A);
await fs.writeFile(raw, base);

const vms = [];
async function boot(filename = raw)
{
    const vm = new V86({ memory_size: 16 << 20, graphics_adapter: "bochs_vga", net_device: { type: "none" },
        hda: { url: filename, async: true }, hdb: { buffer: new ArrayBuffer(size) }, autostart: false, log_level: 0 });
    vms.push(vm);
    await new Promise((resolve, reject) => {
        vm.add_listener("emulator-loaded", resolve);
        vm.add_listener("emulator-error", reject);
    });
    const cpu = vm.v86.cpu;
    return { vm, cpu, a: cpu.devices.ide.primary.master.buffer, b: cpu.devices.ide.primary.slave.buffer };
}

const write = (disk, offset, data) => new Promise(resolve => disk.set(offset, data, resolve));
const read = (disk, offset, size) => new Promise((resolve, reject) => disk.get(offset, size, (data, error) =>
    data ? resolve(Buffer.from(data)) : reject(error)));

try
{
    const first = await boot();
    await write(first.a, last, Buffer.alloc(512, 7));
    await write(first.a, 512, Buffer.alloc(512, 0));
    await write(first.a, 0, base.subarray(0, 512));
    for(let generation = 0; generation < 10; generation++)
        await write(first.a, last, Buffer.alloc(512, 0xA0 + generation));
    await write(first.b, last, Buffer.alloc(512, 0xEE));

    const saved = await first.vm.save_state();
    const bytes = Buffer.from(saved);
    const start = 32 + bytes.readUInt32LE(12);
    const { disks } = JSON.parse(bytes.subarray(32, start));
    assert.deepEqual(disks.map(([name, version, kind, capacity, , , extents]) => [name, version, kind, capacity, extents]),
        [["hda", 1, "raw", size, 2], ["hdb", 1, "full", size, 1]]);
    let at = start, damaged_at = -1, ranges = [];
    while(at < bytes.length - 32)
    {
        const kind = bytes.readUInt32LE(at), id = bytes.readUInt32LE(at + 4);
        const raw_length = bytes.readUInt32LE(at + 16), length = bytes.readUInt32LE(at + 20);
        if(kind === 5 && id === 0 && bytes.readBigUInt64LE(at + 8) === 8n)
        {
            let index = bytes.subarray(at + 32, at + 32 + length);
            if(bytes.readUInt32LE(at + 24)) index = zstdDecompressSync(index, { maxOutputLength: raw_length });
            for(let row = 0; row < index.length; row += 24)
                ranges.push([Number(index.readBigUInt64LE(row)), Number(index.readBigUInt64LE(row + 8)), index.readUInt32LE(row + 16)]);
        }
        if(kind === 6 && id === 0) damaged_at = at + 32;
        at += 32 + length;
    }
    assert.deepEqual(ranges, [[2, 2, 1], [last / 256, 2, 0]], "only the clear range and last writes are stored");
    assert.notEqual(damaged_at, -1);

    const target = await boot();
    await write(target.a, 512, Buffer.alloc(512, 0x33));
    await write(target.b, last, Buffer.alloc(512, 0x44));
    target.cpu.mem8[0x1000] = 0x44;
    const damaged = saved.slice(0);
    new Uint8Array(damaged)[damaged_at] ^= 0x80;
    await assert.rejects(target.vm.restore_state(damaged), /checksum|Zstandard frame/);
    assert.equal(target.cpu.mem8[0x1000], 0x44, "disk integrity is checked before RAM installation");
    assert.deepEqual(await read(target.a, 512, 512), Buffer.alloc(512, 0x33));
    assert.deepEqual(await read(target.b, last, 512), Buffer.alloc(512, 0x44));
    await target.vm.restore_state_stream(new Blob([saved]));
    const expected = base.slice();
    expected.fill(0, 512, 1024);
    expected.fill(0xA9, last);
    assert.deepEqual(await read(target.a, 0, size), expected);
    assert.deepEqual(await read(target.b, last, 512), Buffer.alloc(512, 0xEE));
    await write(target.a, 2048, Buffer.alloc(512, 0x24));
    await target.vm.restore_state(saved);
    assert.deepEqual(await read(target.a, 0, size), expected, "restore removes later overlay writes");

    // Same path and capacity after an in-place base write. The saved identity
    // must prevent the delta from changing a fresh VM's RAM or disks.
    const changed = await fs.open(raw, "r+");
    try { await changed.write(Buffer.alloc(512, 0x66), 0, 512, 2048); }
    finally { await changed.close(); }
    const newer = await boot();
    newer.cpu.mem8[0x1000] = 0x77;
    await assert.rejects(newer.vm.restore_state(saved), /disk hda.*another image/);
    assert.equal(newer.cpu.mem8[0x1000], 0x77);
    assert.deepEqual(await read(newer.a, 2048, 512), Buffer.alloc(512, 0x66));
    console.log("PASS disk extent ordering, no-op elision, explicit zeroes, final sector, full fallback, corruption and changed base");
}
finally
{
    await Promise.all(vms.map(vm => vm.destroy()));
    await fs.rm(dir, { recursive: true, force: true });
}
