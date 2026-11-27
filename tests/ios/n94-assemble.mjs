// The new-NAND transfer protocol, without proprietary firmware or large disks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { system_overlay, n94_volume_source } from "../../src/ios/n94_assemble.js";
import { initialize_n94_nand, n94_restore_buffer } from "../../src/ios/n94_restore.js";
import { N94_PPN, PPN_SLOT } from "../../src/apple/ppn_geometry.js";
import { n94_trust_kernel } from "../../src/ios/n94_trust.js";
import { HFSPlus } from "../../src/ios/hfsplus.js";
import { write_hfsx_data } from "../../src/ios/hfsx_data.js";
import { rename_system_entry } from "../../src/ios/system_volume.js";

test("N94 HAL compatibility rename preserves bundle contents, threads and catalog order", async () => {
    const disk = system_overlay(() => new Uint8Array(0), 0), payload = new Uint8Array([17, 42]);
    const source = { lookup: async () => ({ type: "directory", mode: 0o40755 }), walk_tree: async () => {} };
    const files = ["AirPlay.plugin", "VirtualAudio.plugin", "Zeta.plugin"].map(name => ({
        path: "/HAL/" + name + "/Info.plist", bytes: payload, dir_mode: 0o755, mode: 0o644 }));
    for(let i = 0; i < 150; i++) files.push({ path: "/extra/" + String(i).padStart(4, "0"), bytes: payload, dir_mode: 0o755, mode: 0o644 });
    await write_hfsx_data(source, 8 << 20, disk.write, files);
    const volume = await new HFSPlus(disk.read).open();
    assert.equal((await volume.node(volume.catalog, volume.catalog.root)).kind, 0, "exercise an indexed catalog");
    const original = await volume.lookup("/HAL/VirtualAudio.plugin");
    await rename_system_entry(volume, disk.write, "/HAL/VirtualAudio.plugin", "VirtualAudio.v86off");
    const reopened = await new HFSPlus(disk.read).open();
    assert.equal(await reopened.lookup("/HAL/VirtualAudio.plugin"), null);
    assert.equal((await reopened.lookup("/HAL/VirtualAudio.v86off")).id, original.id);
    assert.deepEqual(await reopened.contents(await reopened.lookup("/HAL/VirtualAudio.v86off/Info.plist")), payload);
    assert.deepEqual((await reopened.list((await reopened.lookup("/HAL")).id)).map(x => x.name),
        ["AirPlay.plugin", "VirtualAudio.v86off", "Zeta.plugin"]);
    await assert.rejects(rename_system_entry(reopened, disk.write, "/HAL/VirtualAudio.v86off", "A".repeat("VirtualAudio.v86off".length)), /reorder/);
});

test("N94 system overlay preserves the source, crosses sectors and grows into zero space", () => {
    const original = Uint8Array.from({ length: 5000 }, (_, i) => i % 251);
    const saved = original.slice(), overlay = system_overlay((at, n) => original.subarray(at, at + n), original.length);
    overlay.write(4094, new Uint8Array([1, 2, 3, 4]));
    overlay.write(8191, new Uint8Array([5, 6]));
    assert.deepEqual(overlay.read(4092, 8), new Uint8Array([saved[4092], saved[4093], 1, 2, 3, 4, saved[4098], saved[4099]]));
    assert.deepEqual(overlay.read(8189, 5), new Uint8Array([0, 0, 5, 6, 0]));
    assert.deepEqual(original, saved);
});

test("N94 blank NAND seeds only four complemented native partition-table slots", () => {
    const writes = new Map();
    initialize_n94_nand({ write(at, bytes) { writes.set(at, bytes.slice()); } });
    assert.equal(writes.size, 4);
    for(const bus of [0, 1]) for(const row of [0, 1]) {
        const bytes = writes.get(N94_PPN.offset(bus, 0, row));
        assert.equal(bytes.length, PPN_SLOT);
        assert.equal(new TextDecoder().decode(bytes.subarray(0, 4).map(b => ~b)), "ndrG");
    }
    assert.throws(() => n94_trust_kernel(new Uint8Array(4096), []), /original iPhone 4s/);
});

test("N94 packed disk reports load and defers native IOP completions beyond the caller's stack", async () => {
    const bytes = new Uint8Array(32), buffer = n94_restore_buffer({ size: bytes.length,
        read: (at, n) => bytes.slice(at, at + n), write: (at, data) => bytes.set(data, at) });
    let loaded = false, completed = false;
    buffer.onload = () => { loaded = true; }; buffer.load(); assert.ok(loaded);
    buffer.set(7, new Uint8Array([4, 5]), () => { completed = true; });
    assert.equal(completed, false); await Promise.resolve(); assert.equal(completed, true);
    let read;
    buffer.get(7, 2, b => { read = b; });
    assert.equal(read, undefined); await Promise.resolve(); assert.deepEqual(read, new Uint8Array([4, 5]));
});

test("N94 native transfer retains zero pages, fragments records, writes LwVM last and waits for native close", async () => {
    const bytes = new Uint8Array(32768); bytes[1] = 17;
    const root = { type: "directory", uid: 0, gid: 0, mode: 0o40755 };
    const system = { lookup: async () => root, walk_tree: async () => {}, read: (at, n) => bytes.slice(at, at + n) };
    const source = n94_volume_source(system, bytes.length, [], () => {});
    source.close(); assert.equal(source.complete, false);
    const geometry = new Uint8Array(12), v = new DataView(geometry.buffer);
    v.setUint32(0, 4096, true); v.setBigUint64(4, 4096n, true);
    source.write(geometry);
    assert.throws(() => source.write(geometry), /geometry response/);
    while(!source.available()) await new Promise(resolve => setImmediate(resolve));
    const read = n => {
        const out = new Uint8Array(n);
        for(let done = 0; done < n;) {
            const part = source.read(Math.min(7, n - done));
            assert.ok(part?.length); out.set(part, done); done += part.length;
        }
        return out;
    };
    const records = [];
    for(;;) {
        const header = new DataView(read(12).buffer), at = Number(header.getBigUint64(0, true)), n = header.getUint32(8, true);
        if(!n) break;
        records.push({ at, bytes: read(n) });
    }
    assert.equal(records[0].at, 16384);
    assert.deepEqual(records[0].bytes, bytes.slice(0, 16384));
    assert.equal(records[1].at, 32768);
    assert.ok(records[1].bytes.every(b => b === 0), "zero system pages also need native FTL mappings");
    assert.equal(records.at(-1).at, 0, "publish partition header after both volumes");
    const header = records.at(-1).bytes, view = new DataView(header.buffer);
    assert.equal(new TextDecoder().decode(header.subarray(16, 23)), "N94LwVM");
    assert.equal(view.getBigUint64(32, true), 16777216n);
    assert.equal(view.getBigUint64(544, true), 16384n);
    assert.equal(view.getBigUint64(552, true), 49152n);
    assert.equal(source.complete, false);
    source.close(); assert.equal(source.complete, true);
});
