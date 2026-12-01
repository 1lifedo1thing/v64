// The new-NAND transfer protocol, without proprietary firmware or large disks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { system_overlay, n94_volume_source } from "../../src/ios/n94_assemble.js";
import { initialize_n94_nand, n94_restore_buffer } from "../../src/ios/n94_restore.js";
import { N94_PPN, PPN_SLOT } from "../../src/apple/ppn_geometry.js";
import { n94_trust_kernel } from "../../src/ios/n94_trust.js";
import { HFSPlus } from "../../src/ios/hfsplus.js";
import { write_hfsx_data } from "../../src/ios/hfsx_data.js";
import { install_system_file, rename_system_entry, uncompress_system_file } from "../../src/ios/system_volume.js";
import { n94_data_source } from "../../src/ios/n94_data.js";
import { prepare_n94_firmware } from "../../src/ios/n94_firmware.js";
import { deflateSync } from "node:zlib";

test("materializing compressed system data preserves its inode, permissions and inactive resource", async () => {
    const disk = system_overlay(() => new Uint8Array(0), 0), resource = new Uint8Array([4, 5, 6]);
    const source = { lookup: async () => ({ type: "directory", mode: 0o40755 }),
        walk_tree: async (_, visit) => visit("/private/var/probe", { type: "file", uid: 501, gid: 501,
            mode: 0o100640, flags: 0x40, resource: { size: resource.length } }),
        contents: async () => new Uint8Array(0), read_fork: async () => resource };
    await write_hfsx_data(source, 8 << 20, disk.write, []);
    const volume = await new HFSPlus(disk.read).open(), file = await volume.lookup("/probe"), tree = volume.catalog;
    for(const [n, leaf] of tree.cache) for(const record of leaf.records)
    {
        const data = new DataView(record.data.buffer, record.data.byteOffset, record.data.length);
        if(data.getUint16(0) !== 2 || data.getUint32(8) !== file.id) continue;
        const node = await volume.read_fork(4, tree.fork, n * tree.node_size, tree.node_size);
        const index = leaf.records.indexOf(record), v = new DataView(node.buffer);
        const at = v.getUint16(tree.node_size - 2 * (index + 1)), flags = at + 2 + v.getUint16(at) + 40;
        assert.equal(tree.fork.extents.length, 1);
        disk.write(tree.fork.extents[0].start * volume.block_size + n * tree.node_size + flags, new Uint8Array([0, 0x60]));
    }
    tree.cache.clear();
    const payload = Uint8Array.from({ length: 70001 }, (_, i) => i % 251), packed = deflateSync(payload);
    const attribute = new Uint8Array(16 + packed.length), av = new DataView(attribute.buffer);
    attribute.set(new TextEncoder().encode("fpmc")); av.setUint32(4, 3, true); av.setBigUint64(8, BigInt(payload.length), true);
    attribute.set(packed, 16);
    volume.attribute = async (id, name) => { assert.equal(id, file.id); assert.equal(name, "com.apple.decmpfs"); return attribute; };
    assert.deepEqual(await uncompress_system_file(volume, disk.write, "/probe"), payload);
    const reopened = await new HFSPlus(disk.read).open(), actual = await reopened.lookup("/probe");
    assert.equal(actual.id, file.id); assert.equal(actual.uid, 501); assert.equal(actual.gid, 501);
    assert.equal(actual.mode, 0o100640); assert.equal(actual.flags, 0x40); assert.equal(actual.compressed, false);
    assert.deepEqual(await reopened.contents(actual), payload);
    assert.deepEqual(await reopened.read_fork(actual.id, actual.resource, 0, resource.length, 255), resource);
    await assert.rejects(uncompress_system_file(reopened, disk.write, "/probe"), /original compressed/);
});

test("a packed final catalog leaf appends through the existing index and node map", async () => {
    const disk = system_overlay(() => new Uint8Array(0), 0), payload = new Uint8Array([17, 42]);
    const source = { lookup: async () => ({ type: "directory", mode: 0o40755 }), walk_tree: async () => {} };
    const files = [{ path: "/target/seed", bytes: payload, dir_mode: 0o755, mode: 0o644 }];
    for(let i = 0; i < 168; i++) files.push({ path: "/extra/" + String(i).padStart(4, "0") + "x".repeat(20),
        bytes: payload, dir_mode: 0o755, mode: 0o644 });
    await write_hfsx_data(source, 8 << 20, disk.write, files);
    const volume = await new HFSPlus(disk.read).open(), tree = volume.catalog;
    const header = async () => new DataView((await volume.read_fork(4, tree.fork, 0, tree.node_size)).buffer);
    const before = await header(), oldLast = before.getUint32(28);
    await install_system_file(volume, disk.write, "/target/newfile", payload, 0o755);
    const after = await header(), last = after.getUint32(28);
    assert.notEqual(last, oldLast);
    assert.equal(after.getUint32(40), before.getUint32(40) - 1);
    assert.equal(after.getUint32(20), before.getUint32(20) + 2);
    const map = after.getUint16(tree.node_size - 6);
    assert.ok(after.getUint8(map + (last >>> 3)) & (128 >>> (last & 7)));
    assert.equal((await volume.node(tree, oldLast)).next, last);
    const tail = await volume.read_fork(4, tree.fork, last * tree.node_size, tree.node_size);
    assert.equal(new DataView(tail.buffer).getUint32(4), oldLast);
    assert.equal((await volume.node(tree, last)).next, 0);
    const reopened = await new HFSPlus(disk.read).open();
    for(const file of [...files, { path: "/target/newfile" }])
        assert.deepEqual(await reopened.contents(await reopened.lookup(file.path)), payload);
    assert.equal((await reopened.lookup("/target/newfile")).mode, 0o100755);
    assert.equal((await reopened.list((await reopened.lookup("/extra")).id)).length, 168);
    assert.deepEqual((await reopened.list((await reopened.lookup("/target")).id)).map(f => f.name), ["newfile", "seed"]);
});

test("an interior catalog split retains index lookup and both sibling links after reopening", async () => {
    const disk = system_overlay(() => new Uint8Array(0), 0), payload = new Uint8Array([17, 42]);
    const source = { lookup: async () => ({ type: "directory", mode: 0o40755 }), walk_tree: async () => {} };
    const files = Array.from({ length: 170 }, (_, i) => ({ path: "/target/" + String(i).padStart(4, "0") + "x".repeat(20),
        bytes: payload, dir_mode: 0o755, mode: 0o644 }));
    await write_hfsx_data(source, 8 << 20, disk.write, files);
    const v = await new HFSPlus(disk.read).open(), tree = v.catalog;
    const header = async () => new DataView((await v.read_fork(4, tree.fork, 0, tree.node_size)).buffer);
    const before = await header(), path = "/target/0080" + "z".repeat(100);
    await install_system_file(v, disk.write, path, payload, 0o640);
    const after = await header();
    assert.ok(after.getUint32(40) < before.getUint32(40), "a free catalog node was allocated");
    assert.equal(after.getUint32(20), before.getUint32(20) + 2);
    const reopened = await new HFSPlus(disk.read).open();
    for(const file of [...files, { path }])
        assert.deepEqual(await reopened.contents(await reopened.lookup(file.path)), payload);
    assert.equal((await reopened.lookup(path)).mode, 0o100640);
    const actual = await reopened.list((await reopened.lookup("/target")).id);
    assert.equal(actual.length, 171);
    assert.deepEqual(actual.map(f => f.name), actual.map(f => f.name).sort());
    let previous = 0, count = 0;
    for(let n = after.getUint32(24); n;)
    {
        const bytes = await reopened.read_fork(4, reopened.catalog.fork, n * tree.node_size, tree.node_size), dv = new DataView(bytes.buffer);
        assert.equal(dv.getUint32(4), previous);
        const map = after.getUint16(tree.node_size - 6);
        assert.ok(after.getUint8(map + (n >>> 3)) & (128 >>> (n & 7)));
        count += dv.getUint16(10); previous = n; n = dv.getUint32(0);
    }
    assert.equal(previous, after.getUint32(28));
    assert.equal(count, after.getUint32(20));
});

test("Trek firmware preparation rejects a wrong build or archive before writing", async () => {
    let writes = 0;
    const volume = { lookup: async () => ({ type: "file" }), contents: async () => new Uint8Array(64) };
    const write = () => { writes++; };
    await assert.rejects(prepare_n94_firmware(volume, write, "unknown"), /Unsupported/);
    for(const build of ["10B329", "13G37"])
        await assert.rejects(prepare_n94_firmware(volume, write, build), /Unexpected original/);
    assert.equal(writes, 0);
});

test("iOS 9 Data commands preserve native copy operations, ownership and fragmented file bytes", () => {
    const payload = Uint8Array.from({ length: 17001 }, (_, i) => i % 251);
    const source = n94_data_source(["mobile", "root"], [{ path: "/mobile/Library/Preferences/local.plist",
        bytes: payload, uid: 501, gid: 501, mode: 0o600 }]);
    const read = n => {
        const out = new Uint8Array(n);
        for(let done = 0; done < n;) { const part = source.read(Math.min(13, n - done)); assert.ok(part?.length); out.set(part, done); done += part.length; }
        return out;
    };
    const commands = [];
    for(;;)
    {
        const header = new DataView(read(24).buffer), op = header.getUint32(0, true);
        if(!op) break;
        commands.push({ op, path: new TextDecoder().decode(read(header.getUint32(4, true))),
            bytes: read(header.getUint32(8, true)), uid: header.getUint32(12, true), gid: header.getUint32(16, true), mode: header.getUint32(20, true) });
    }
    assert.deepEqual(commands.filter(c => c.op === 1).map(c => c.path), ["/mobile", "/root"]);
    const file = commands.find(c => c.op === 3);
    assert.deepEqual(file, { op: 3, path: "/mobile/Library/Preferences/local.plist", bytes: payload, uid: 501, gid: 501, mode: 0o600 });
    assert.equal(source.complete, false); source.close(); assert.equal(source.complete, true);
    assert.throws(() => n94_data_source(["../root"], []), /Invalid/);
    assert.throws(() => n94_data_source([], [{ path: "/mobile/../root/file", bytes: payload }]), /Invalid/);
    assert.throws(() => n94_trust_kernel(new Uint8Array(4096), [], "13G37"), /13G37/);
});

test("iOS 9 system transfer leaves Data to the original native formatter", async () => {
    const source = n94_volume_source({ read: (_, n) => new Uint8Array(n) }, 16384, [], () => {}, true);
    const bytes = new Uint8Array(12), v = new DataView(bytes.buffer);
    v.setUint32(0, 4096, true); v.setBigUint64(4, 4096n, true); source.write(bytes);
    assert.ok(source.available());
    const offsets = [];
    for(;;) {
        const h = source.read(12), header = new DataView(h.buffer, h.byteOffset, h.byteLength), n = header.getUint32(8, true);
        if(!n) break;
        offsets.push(Number(header.getBigUint64(0, true)));
        assert.equal(source.read(n).length, n);
    }
    assert.deepEqual(offsets, [16384, 0]);
    source.close(); assert.ok(source.complete);
});

test("iOS 9 bounded bulk writes retain the final aligned partial transfer", () => {
    const source = n94_volume_source({ read: (at, n) => new Uint8Array(n).fill(at ? 7 : 0) }, (128 << 10) + 4096, [], () => {}, true);
    const geometry = new Uint8Array(12), v = new DataView(geometry.buffer);
    v.setUint32(0, 4096, true); v.setBigUint64(4, 4096n, true); source.write(geometry);
    const records = [];
    for(;;) {
        const h = source.read(12), header = new DataView(h.buffer, h.byteOffset, h.byteLength), n = header.getUint32(8, true);
        if(!n) break;
        records.push([Number(header.getBigUint64(0, true)), n, source.read(n)]);
    }
    assert.deepEqual(records.slice(0, 2).map(([at, n]) => [at, n]), [[16384, 128 << 10], [16384 + (128 << 10), 4096]]);
    assert.ok(records[0][2].every(b => b === 0)); assert.ok(records[1][2].every(b => b === 7));
    assert.equal(records.at(-1)[0], 0); source.close(); assert.ok(source.complete);
});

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
