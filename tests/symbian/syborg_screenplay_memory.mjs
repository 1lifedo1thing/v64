import assert from "node:assert/strict";
import { test } from "node:test";
import { screenplay_memory } from "../../src/symbian/syborg_screenplay.js";

const profile = { rofs_address: 0x60000000, rofs_window_size: 0x1000 };

function fixture()
{
    const size = 0x4000;
    const buffer = new ArrayBuffer(0x1000 + size + profile.rofs_window_size);
    const mem8 = new Uint8Array(buffer, 0x1000, size);
    const rofs = new Uint8Array(buffer, mem8.byteOffset + size, profile.rofs_window_size);
    const writes = [];
    const pages = new Map();
    const cpu = {
        wasm_memory: { buffer },
        mem8,
        memory_size: [size],
        ram_offset: (address, length) => address >= 0 && address + length <= size ? address : -1,
        translate_user(address, write)
        {
            const page = pages.get(address >>> 12);
            return !page || write && !page.writable ? -1 : page.physical + (address & 0xFFF);
        },
        write_blob_physical(bytes, address)
        {
            writes.push([address, bytes.length]);
            mem8.set(bytes, address);
        },
    };
    return { mem8, rofs, writes, pages,
        read: (address, bytes, virtual) => screenplay_memory(cpu, profile, address, bytes, virtual, false),
        write: (address, bytes, virtual) => screenplay_memory(cpu, profile, address, bytes, virtual, true) };
}

test("ScreenPlay resolves discontiguous user pages before reading or writing a result", () => {
    const { mem8, writes, pages, read, write } = fixture();
    pages.set(0xFF, { physical: 0x3000, writable: true });
    pages.set(0x100, { physical: 0x0000, writable: false });
    mem8[0x3FFF] = 0xAA;
    mem8[0] = 0xBB;
    const output = new Uint8Array(2);
    const data = Uint8Array.of(0x10, 0x20);
    assert.equal(read(0xFFFFF, output, true), true);
    assert.deepEqual(output, Uint8Array.of(0xAA, 0xBB));
    assert.equal(write(0xFFFFF, data, true), false);
    assert.deepEqual(writes, []);
    assert.equal(mem8[0x3FFF], 0xAA);
    pages.get(0x100).writable = true;
    assert.equal(write(0xFFFFF, data, true), true);
    assert.deepEqual(writes, [[0x3FFF, 1], [0, 1]]);
    assert.equal(mem8[0x3FFF], 0x10);
    assert.equal(mem8[0], 0x20);
});

test("ScreenPlay copies ROFS only for reads and rejects MMIO and wraparound", () => {
    const { rofs, writes, pages, read, write } = fixture();
    rofs.set([0x28, 0x98], rofs.length - 2);
    const output = new Uint8Array(2);
    const address = profile.rofs_address + rofs.length - 2;
    assert.equal(read(address, output, false), true);
    assert.deepEqual(output, Uint8Array.of(0x28, 0x98));
    assert.equal(write(address, output, false), false);
    assert.equal(read(address + 1, output, false), false);
    pages.set(6, { physical: 0xC000F000, writable: true });
    assert.equal(read(0x6000, output, true), false);
    assert.equal(write(0x6000, output, true), false);
    assert.equal(write(0xC000F000, output, false), false);
    assert.equal(read(0xFFFFFFFF, output, true), false);
    assert.equal(read(-1, output, false), false);
    assert.deepEqual(writes, []);
});
