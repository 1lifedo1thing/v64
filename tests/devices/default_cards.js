#!/usr/bin/env node

// The NE2000 and the SB16 as plugins (docs/plan/modern-pc-devices-plan.md M1): a
// PC machine that names no cards gets them (src/net_adapters/ne2k/,
// src/audio_devices/sb16/; with TEST_RELEASE_BUILD=1 the built
// build/v86-ne2k.js and build/v86-sb16.js beside build/libv86.mjs), a plugin
// file that cannot be loaded fails the start naming it, a snapshot has format
// 11 and the cards' tagged slots, and a snapshot of the form before M1 (format
// 6, the cards' own states untagged in state[59] and state[61]) restores into
// the plugins as they are; slots of other cards are refused. The site's real
// saves: tests/api/site_states.mjs.

import assert from "assert/strict";
import url from "node:url";
import { zstdDecompressSync as zstd_decompress_sync } from "node:zlib";

const __dirname = url.fileURLToPath(new URL(".", import.meta.url));
process.on("unhandledRejection", exn => { throw exn; });

const TEST_RELEASE_BUILD = +process.env.TEST_RELEASE_BUILD;
const { V86 } = await import(TEST_RELEASE_BUILD ? "../../build/libv86.mjs" : "../../src/main.js");

const ROOT = __dirname + "/../../";
const BASE = {
    wasm_path: ROOT + "build/" + (TEST_RELEASE_BUILD ? "v86.wasm" : "v86-debug.wasm"),
    bios: { url: ROOT + "bios/seabios.bin" },
    vga_bios: { url: ROOT + "bios/vgabios.bin" },
    graphics_adapter: "bochs_vga",
    memory_size: 32 << 20,
    disable_keyboard: true,
    disable_mouse: true,
    disable_speaker: true,
    log_level: 0,
};

/** @return {!Promise<V86>} a machine up to SeaBIOS's "No bootable device", stopped */
async function boot(options = {})
{
    const emulator = new V86({ ...BASE, autostart: true, ...options });
    await new Promise((resolve, reject) => {
        emulator.add_listener("emulator-loaded", resolve);
        emulator.add_listener("emulator-error", reject);
    });
    await emulator.wait_until_vga_screen_contains("No bootable device.", { timeout_msec: 60000 });
    await emulator.stop();
    return emulator;
}

/** The snapshot's header and info (its state array, buffers by reference) */
function parse(snapshot)
{
    const header = Buffer.from(snapshot, 0, 32);
    const manifest_end = 32 + header.readUInt32LE(12);
    return { header, info: JSON.parse(Buffer.from(snapshot, 32, manifest_end - 32)), manifest_end };
}

/** The snapshot rewritten as before M1: format 6, the cards' slots untagged */
function as_before_m1(snapshot)
{
    const { header, info, manifest_end } = parse(snapshot);
    const bytes = Buffer.from(snapshot);
    const buffers = info.buffers.map(length => Buffer.alloc(length));
    const bitmaps = new Map(info.sparse_buffers.map(([id]) => [id, Buffer.alloc(Math.ceil(buffers[id].length / 32768))]));
    const ram = Buffer.alloc(header.readUInt32LE(24));
    const display_page = new Map();
    for(let at = manifest_end; at < bytes.length - 32;)
    {
        const [kind, id, offset, encoded, codec] = [0, 4, 8, 20, 24].map(field => bytes.readUInt32LE(at + field));
        let data = bytes.subarray(at + 32, at + 32 + encoded);
        if(codec) data = zstd_decompress_sync(data);
        if(kind === 4) data.copy(bitmaps.get(id), offset);
        else if(kind === 2) data.copy(ram, offset);
        else if(bitmaps.has(id))
        {
            const bitmap = bitmaps.get(id);
            let page = display_page.get(id) || 0;
            for(let next = 0; next < data.length; next += 4096)
            {
                while(!(bitmap[page >> 3] & (1 << (page & 7)))) page++;
                data.copy(buffers[id], page++ * 4096, next, next + 4096);
            }
            display_page.set(id, page);
        }
        else buffers[id].set(data, offset);
        at += 32 + encoded;
    }
    for(const slot of [59, 61]) info.state[slot] = info.state[slot][3];
    info.state[77] = { __state_type__: "Uint8Array", buffer_id: buffers.push(ram) - 1 };
    let buffer_size = 0;
    const buffer_infos = buffers.map(({ length }) => {
        const offset = buffer_size;
        buffer_size += length + 3 & ~3;
        return { offset, length };
    });
    const json = Buffer.from(JSON.stringify({ state: info.state, buffer_infos }));
    const start = 16 + (json.length + 3 & ~3);
    const out = new ArrayBuffer(start + buffer_size);
    const legacy = Buffer.from(out);
    [header.readUInt32LE(0), 6, legacy.length, json.length].forEach((value, index) => legacy.writeUInt32LE(value, 4 * index));
    json.copy(legacy, 16);
    buffers.forEach((buffer, id) => buffer.copy(legacy, start + buffer_infos[id].offset));
    return out;
}

const plain = state => JSON.stringify(state, (key, value) => ArrayBuffer.isView(value) ? Array.from(value) : value);
const cards = emulator => [emulator.v86.cpu.devices.net.device["card"], emulator.v86.cpu.devices.audio.device["card"]];

// a plugin file that cannot be loaded: the start fails naming it (first, and
// without the other card: a plugin already registered in the process is not
// loaded again)
for(const [options, file] of [
    [{ net_device: { type: "ne2k", plugin_path: ROOT + "build/no-such-ne2k.js" }, audio_device: "none" }, /net_device "ne2k": cannot load .*no-such-ne2k\.js/],
    [{ net_device: { type: "none" }, audio_device: "sb16", audio_device_path: ROOT + "build/no-such-sb16.js" }, /audio_device "sb16": cannot load .*no-such-sb16\.js/],
])
{
    const emulator = new V86({ ...BASE, autostart: false, ...options });
    const error = await new Promise(resolve => emulator.add_listener("emulator-error", resolve));
    assert.match(String(error && error.message), file);
    await emulator.destroy();
}
console.log("PASS: a plugin file that cannot be loaded fails the start, named");

// the defaults: an NE2000 and an SB16, plugins
const first = await boot();
const [ne2k, sb16] = cards(first);
assert.ok(ne2k && sb16);
assert.equal(first.v86.cpu.devices.net.name, "ne2k");
assert.equal(first.v86.cpu.devices.audio.name, "sb16");
assert.equal(first.v86.cpu.devices.sb16, undefined, "no core SB16");
// (the NE2000 at its I/O BAR: a read of its reset port sets ISR.RST; the SB16's DSP version)
const io = first.v86.cpu.io;
const port = first.v86.cpu.devices.pci.config_read(first.v86.cpu.devices.net.pci_id, 0x10, 4) & 0xFFFC;
io.port_write8(port, 0x21);
io.port_read8(port + 0x1F);
assert.equal(io.port_read8(port + 0x07) & 0x80, 0x80, "the NE2000's reset in ISR");
io.port_write8(0x226, 1);
io.port_write8(0x226, 0);
assert.equal(io.port_read8(0x22A), 0xAA, "the DSP's reset answer");
io.port_write8(0x22C, 0xE1);
assert.deepEqual([io.port_read8(0x22A), io.port_read8(0x22A)], [4, 5], "DSP version 4.05");
console.log("PASS: a PC machine without net_device and audio_device has the NE2000 and the SB16 plugins");

// a snapshot: format 11, the cards' slots tagged
const snapshot = await first.save_state();
const { header, info } = parse(snapshot);
assert.equal(header.readUInt32LE(4), 11, "format 11");
assert.deepEqual([info.state[59][0], info.state[59][2], info.state[61][0], info.state[61][2]], ["net_adapter", "ne2k", "audio_device", "sb16"]);
const saved = [plain(ne2k.get_state()), plain(sb16.get_state())];
await first.destroy();
console.log("PASS: a snapshot has format 11 and the cards' tagged slots");

// as before M1 (format 6, untagged): the plugins read the cards' own states
// (the saved address too: a new NE2000 has a random one, and keeps it unless told otherwise)
const legacy = as_before_m1(snapshot);
for(const [label, state] of [["format 11", snapshot], ["before M1", legacy]])
{
    const machine = await boot({ preserve_mac_from_state_image: true });
    await machine.restore_state(state);
    assert.deepEqual(cards(machine).map(card => plain(card.get_state())), saved, label + ": the cards as saved");
    await machine.destroy();
}
console.log("PASS: a snapshot of the form before M1 (format 6, untagged slots) restores into the plugins as it is");

// other cards: refused before anything changes
for(const [options, message] of [
    [{ net_device: { type: "e1000" } }, /with net_device: "ne2k", this one has "e1000"/],
    [{ net_device: { type: "none" } }, /with net_device: "ne2k", this one has "none"/],
    [{ audio_device: "hd_audio" }, /with audio_device: "sb16", this one has "hd_audio"/],
    [{ audio_device: "none" }, /with audio_device: "sb16", this one has "none"/],
])
{
    for(const state of [snapshot, legacy])
    {
        const machine = await boot(options);
        await assert.rejects(machine.restore_state(state), message);
        await machine.destroy();
    }
}
console.log("PASS: the slots of other cards are refused, tagged or not");
