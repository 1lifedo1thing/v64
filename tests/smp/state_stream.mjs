#!/usr/bin/env node
// v11 writes to a real file, including its independently decoded records.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setImmediate as set_immediate } from "node:timers";
import { createHash as create_hash } from "node:crypto";
import { crc32, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { save_state_stream } from "../../src/state.js";
import { MessageChannel } from "node:worker_threads";
import { begin_state_io } from "../../src/state_io.js";
import { state_stream_client, state_stream_server } from "../../src/browser/state_stream_transport.js";
const { V86 } = await import(process.env.V86_LIB_PATH || (+process.env.TEST_RELEASE_BUILD ? "../../build/libv86.mjs" : "../../src/main.js"));
const directory = await fs.mkdtemp(path.join(os.tmpdir(), "v86-state-stream-"));
const file = await fs.open(path.join(directory, "state.v11"), "w+");
const emulator = new V86({ graphics_adapter: "bochs_vga", wasm_path: process.env.WASM_PATH, memory_size: 16 << 20,
    cpu_cores: 2, acpi: true, disable_jit: true, autostart: false, log_level: 0,
    extended_memory_size: 2 << 20, extended_memory_cache: 1 << 20, net_device: { type: "none" } });
await new Promise(resolve => emulator.add_listener("emulator-loaded", resolve));
try
{
    const cpu = emulator.v86.cpu, e = cpu.wm.exports, HIGH = 8 * 2 ** 32;
    const hash_ram = () => create_hash("sha256").update(cpu.mem8.subarray(0)).digest("hex");
    cpu.mem8.fill(0);
    for(let page = 0; page < cpu.mem8.length / 4096; page += 2)
        cpu.mem8.fill(page & 255 || 0xA5, page * 4096, (page + 1) * 4096);
    // Several whole packed blocks are incompressible, with repeated and
    // alternating zero pages before and after the random range.
    let random = 0xa7b5fe82;
    const words = new Uint32Array(cpu.mem8.buffer, cpu.mem8.byteOffset, cpu.mem8.length / 4);
    for(let i = (8 << 20) / 4; i < (14 << 20) / 4; i++)
    {
        random ^= random << 13; random ^= random >>> 17; random ^= random << 5;
        words[i] = random;
    }
    const vram_end = cpu.devices.vga.svga_memory.length - 1;
    cpu.devices.vga.svga_memory.fill(0);
    cpu.devices.vga.svga_memory[vram_end] = 0x6E;
    assert.equal(e.x64_phys_set_window(0, 0, HIGH / 2 ** 32, 0x200000, 0x10000, 1), 1);
    cpu.write32_physical(HIGH + 0x5000, 0x1234ABCD);
    const ext = cpu.extended_base + 0x18000;
    cpu.write32_physical(ext, 0x89ABCDEF);
    const windows = cpu.get_physical_windows();
    cpu.reg32[0] = 0xABCD;
    cpu.switch_core(1); cpu.reg32[0] = 0x9876; cpu.switch_core(0);
    const original_pack = cpu.pack_memory;
    cpu.pack_memory = () => { throw new Error("v11 must never pack whole RAM"); };
    let position = 0, maximum = 0, active = 0, peak = 0, writes = 0, input_received = 0;
    cpu.bus.register("stream-test-input", () => { input_received++; }, null);
    let expected_ram;
    const complete_io = begin_state_io(cpu);
    setTimeout(() => { cpu.mem8[0x1010] = 0x77; complete_io(); }, 5);
    await emulator.save_state_stream(async bytes => {
        active++; peak = Math.max(peak, active);
        assert.ok(bytes instanceof Uint8Array && bytes.length <= 1024 * 1024);
        maximum = Math.max(maximum, bytes.length);
        if(!writes++)
        {
            assert.equal(cpu.mem8[0x1010], 0x77, "all DMA completed before bitmap capture");
            expected_ram = hash_ram();
            emulator.bus.send("stream-test-input", 1);
            assert.equal(input_received, 0, "external input held until the transaction completes");
        }
        await new Promise(resolve => set_immediate(resolve));
        const result = await file.write(bytes, 0, bytes.length, position);
        assert.equal(result.bytesWritten, bytes.length);
        position += bytes.length;
        active--;
    });
    cpu.pack_memory = original_pack;
    assert.equal(peak, 1, "writer backpressure permits one outstanding chunk");
    assert.equal(input_received, 1);
    const header = Buffer.alloc(32); await file.read(header, 0, header.length, 0);
    assert.equal(header.readUInt32LE(4), 11);
    const manifest = Buffer.alloc(header.readUInt32LE(12));
    await file.read(manifest, 0, manifest.length, header.length);
    assert.equal(header.readUInt32LE(28), crc32(manifest), "manifest checksum");
    const records = [];
    const footer_at = position - 32;
    let digest = crc32(header);
    for(let at = header.length + manifest.length; at < footer_at;)
    {
        const record = Buffer.alloc(32);
        await file.read(record, 0, record.length, at);
        const [kind, raw, encoded, codec] = [0, 16, 20, 24].map(field => record.readUInt32LE(field));
        const payload = Buffer.alloc(encoded);
        await file.read(payload, 0, encoded, at + record.length);
        const original = codec ? zstdDecompressSync(payload) : payload;
        assert.equal(original.length, raw);
        assert.equal(record.readUInt32LE(28), crc32(original), "CRC-32 covers the decoded record");
        records.push({ at, kind, raw, encoded, codec });
        digest = crc32(record, digest);
        at += record.length + encoded;
    }
    const footer = Buffer.alloc(32);
    await file.read(footer, 0, footer.length, footer_at);
    assert.equal(footer.toString("ascii", 0, 4), "CMIT");
    assert.equal(footer.readBigUInt64LE(8), BigInt(records.length));
    assert.equal(footer.readBigUInt64LE(16), BigInt(position));
    assert.equal(footer.readUInt32LE(24), digest);
    assert.equal(footer.readUInt32LE(28), crc32(footer.subarray(0, 28)));
    const repeated_record = records.find(r => r.kind === 2);
    assert.equal(repeated_record.codec, 1);
    assert.ok(repeated_record.encoded + 32 <= repeated_record.raw / 2);
    assert.ok(records.some(r => r.kind === 2 && r.codec === 0));
    const random_records = records.filter(r => r.kind === 2 && r.codec === 0);
    assert.ok(random_records.every(r => r.encoded === r.raw && r.encoded + 32 < r.raw * 1.01));
    assert.ok(records.some(r => r.kind === 3 && r.codec === 1));
    assert.ok(records.some(r => r.kind === 4));
    const reads = [];
    const source = { size: position, async read(offset, length) {
        assert.ok(length <= 1024 * 1024); reads.push(offset);
        const bytes = new Uint8Array(length);
        assert.equal((await file.read(bytes, 0, length, offset)).bytesRead, length);
        return bytes;
    } };
    assert.equal(e.x64_phys_set_window(0, 0, 0, 0, 0, 0), 1);
    cpu.mem8.fill(0xEE); cpu.reg32[0] = 0;
    cpu.devices.vga.svga_memory.fill(0xEE);
    cpu.write32_physical(ext + 4096, 0x55667788);
    await emulator.restore_state_stream(source);
    assert.deepEqual(cpu.get_physical_windows(), windows);
    assert.equal(cpu.read32_physical(HIGH + 0x5000), 0x1234ABCD);
    assert.equal(cpu.read32_physical(ext) >>> 0, 0x89ABCDEF);
    assert.equal(cpu.read32_physical(ext + 4096), 0);
    assert.equal(cpu.mem8[0x1010], 0x77);
    assert.equal(cpu.mem8[0x1000], 0);
    assert.equal(cpu.mem8[0x2000], 2);
    assert.equal(cpu.reg32[0], 0xABCD);
    cpu.switch_core(1); assert.equal(cpu.reg32[0], 0x9876); cpu.switch_core(0);
    assert.equal(hash_ram(), expected_ram);
    assert.equal(cpu.devices.vga.svga_memory[vram_end], 0x6E, "offscreen VRAM survives");
    assert.equal(cpu.devices.vga.svga_memory[0], 0, "zero VRAM clears the target");
    const ram_start = records.find(r => r.kind === 2).at;
    const rewind = reads.lastIndexOf(ram_start);
    assert.ok(rewind >= 0, "RAM is read again from the start");
    console.log(`PASS v11 file roundtrip: ${position} bytes, ${writes} writes/${reads.length} reads, max chunk ${maximum}, two cores/high RAM/VRAM/DMA drain/backpressure`);

    const epoch = cpu.execution_epoch, untouched = hash_ram();
    for(const [offset, bad, pattern] of [
        [footer_at + 24, 1, /commit footer/],
        [random_records[0].at + 32, 1, /record checksum/],
        [records.find(r => r.kind === 2 && r.codec === 1).at + 32, 1, /Zstandard frame/],
        [ram_start + 24, 128, /record\/codec\/length/],
        [ram_start + 18, 128, /record\/codec\/length/],
    ])
    {
        const byte = Buffer.alloc(1);
        await file.read(byte, 0, 1, offset);
        await file.write(Buffer.of(byte[0] ^ bad), 0, 1, offset);
        await assert.rejects(emulator.restore_state_stream(source), pattern);
        await file.write(byte, 0, 1, offset);
        assert.equal(cpu.execution_epoch, epoch);
        assert.equal(hash_ram(), untouched);
    }
    await assert.rejects(emulator.restore_state_stream({ ...source, size: position - 1 }), /truncated record/);
    await assert.rejects(emulator.restore_state_stream({ ...source, read: async () => new Uint8Array(1) }), /short read/);
    assert.equal(hash_ram(), untouched);
    console.log("PASS v11 corruption, unknown codec, decode bound, short reads and missing commit rejected before RAM mutation");

    let read_count = 0;
    const failing = { size: position, async read(offset, length) {
        if(read_count++ === rewind)
        {
            assert.equal(offset, ram_start);
            throw new Error("second-pass I/O failure");
        }
        return source.read(offset, length);
    } };
    await assert.rejects(emulator.restore_state_stream(failing), /second-pass I\/O failure/);
    assert.equal(emulator.is_running(), false);
    assert.equal(cpu.clock.paused, true);
    await emulator.restore_state_stream(source);
    console.log("PASS v11 second-pass I/O failure keeps CPU/clock stopped; a fresh restore recovers");

    const save_channel = new MessageChannel();
    let transport_position = 0, transport_max = 0;
    const save_server = state_stream_server(save_channel.port1, "save", async bytes => {
        transport_max = Math.max(transport_max, bytes.length);
        transport_position += bytes.length;
        await new Promise(resolve => set_immediate(resolve));
    });
    const save_client = state_stream_client(save_channel.port2);
    try { await emulator.save_state_stream(save_client.write); }
    finally { save_client.close(); save_server.close(); }
    assert.equal(transport_position, position);
    assert.ok(transport_max <= 1024 * 1024);
    const restore_channel = new MessageChannel();
    const restore_server = state_stream_server(restore_channel.port1, "restore", source);
    const restore_client = state_stream_client(restore_channel.port2);
    try { await emulator.restore_state_stream({ size: restore_server.size, read: restore_client.read }); }
    finally { restore_client.close(); restore_server.close(); }
    assert.equal(cpu.read32_physical(HIGH + 0x5000), 0x1234ABCD);
    console.log("PASS real MessagePort stream transport preserves bounded chunks and request/reply backpressure");

    const same_format = await emulator.save_state();
    assert.equal(new DataView(same_format).getUint32(4, true), 11);
    cpu.write32_physical(HIGH + 0x5000, 0);
    await emulator.restore_state(same_format);
    assert.equal(cpu.read32_physical(HIGH + 0x5000), 0x1234ABCD);
    const outer = zstdCompressSync(new Uint8Array(same_format));
    await emulator.restore_state(Uint8Array.from(outer).buffer);
    assert.equal(hash_ram(), expected_ram);

    cpu.mem8.fill(0xA7);
    const repeated = await emulator.save_state();
    assert.ok(repeated.byteLength <= cpu.mem8.length / 2);
    cpu.mem8.fill(0);
    const zero = await emulator.save_state();
    assert.equal(new DataView(zero).getUint32(24, true), 0, "all-zero RAM has no payload records");
    cpu.mem8.fill(0xEE);
    await emulator.restore_state(zero);
    assert.ok(cpu.mem8.every(byte => !byte));

    await assert.rejects(emulator.save_state_stream(async () => { throw new Error("sink cancelled"); }), /sink cancelled/);
    assert.equal(emulator.v86.state_busy, null);
    assert.equal(new DataView(await emulator.save_state()).getUint32(4, true), 11);
    console.log("PASS v11 single-buffer/outer zstd, repeated and zero RAM, and cancellation/retry");

    if(process.env.V86_LARGE_STATE_TEST)
    {
        // Count bytes as they are written. A disk's state can reference its
        // existing chunks without keeping a second 2 GiB allocation.
        const backing = new Uint8Array(16 * 1024 * 1024);
        let length = 0, tail;
        await save_state_stream({
            memory_size: [0], mem8: new Uint8Array(0), wm: { exports: {} },
            get_state: () => [0, Array(129).fill(backing)],
        }, chunk => {
            assert.ok(chunk.length <= 1024 * 1024);
            length += chunk.length;
            tail = chunk;
        });
        assert.ok(length > 2 ** 31);
        assert.equal(new DataView(tail.buffer).getBigUint64(16, true), BigInt(length));
        console.log(`PASS v11 stream above 2 GiB: ${length} bytes with bounded chunks`);
    }
}
finally
{
    await emulator.destroy();
    await file.close();
    await fs.rm(directory, { recursive: true, force: true });
}
