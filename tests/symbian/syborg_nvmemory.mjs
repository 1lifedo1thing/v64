import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { OVERLAY_BLOCK_SIZE, WriteOverlay } from "../../src/image/overlay.js";
import { blank_syborg_card } from "../../src/symbian/syborg_nvmemory.js";
import { SYBORG_N8_PROFILE } from "../../src/symbian/syborg_profile.js";
import { n8_mass_memory_extents } from "../../src/symbian/n8_mass_memory.js";

const boundary = 0x100000000;
const start = boundary - 512;
const end = SYBORG_N8_PROFILE.default_card_size;
const open = () => blank_syborg_card(end);
const read = (disk, at, length) => new Promise(resolve => disk.get(at, length, resolve));
const write = (disk, at, data) => new Promise((resolve, reject) => disk.set(at, data, error => error ? reject(error) : resolve()));

test("the sparse factory E: matches the saved VM seed identity", () => {
    const hash = createHash("sha256"), zeros = new Uint8Array(1024 * 1024);
    let offset = 0;
    function zero_until(end)
    {
        while(offset < end)
        {
            const size = Math.min(zeros.length, end - offset);
            hash.update(zeros.subarray(0, size));
            offset += size;
        }
    }
    for(const { at, bytes } of n8_mass_memory_extents())
    {
        assert.ok(at >= offset && at + bytes.length <= end);
        zero_until(at);
        hash.update(bytes);
        offset += bytes.length;
    }
    zero_until(end);
    assert.equal(hash.digest("hex"), SYBORG_N8_PROFILE.formatted_mass_sha256);
});

test("blank Syborg E: is sparse across 4 GiB and zero writes still clear existing data", async () => {
    const disk = open();
    const zeros = new Uint8Array(1024);
    assert.equal(disk.byteLength, 8 * 1024 ** 3);
    await write(disk, start, zeros);
    await write(disk, end - zeros.length, zeros);
    assert.deepEqual(disk.get_state(), [new Float64Array(), []]);

    const data = zeros.slice();
    data[1] = 0x4A;
    data[768] = 0x9C;
    await write(disk, start, data);
    assert.deepEqual(await read(disk, start, data.length), data);
    const [indices, chunks] = disk.get_state();
    assert.deepEqual([...indices], [start / OVERLAY_BLOCK_SIZE, (start + 768) / OVERLAY_BLOCK_SIZE]);
    assert.equal(chunks[0].length, OVERLAY_BLOCK_SIZE * 2);
    const restored = open();
    const snapshot = structuredClone([indices, chunks]);
    restored.check_state(snapshot);
    restored.set_state(snapshot);

    await write(disk, boundary, new Uint8Array(512));
    data[768] = 0;
    assert.deepEqual(await read(disk, start, data.length), data);
    assert.equal(disk.get_state()[0].length, indices.length, "clearing a sparse range never adds blocks");
    assert.equal((await read(restored, boundary + 256, 1))[0], 0x9C);
    await assert.rejects(write(disk, end - 512, zeros), /not in whole blocks of the disk/);
});

test("blank Syborg E: restores legacy zero-inclusive snapshots, and overlays on other disks still save zeros", async () => {
    const classic = new WriteOverlay(end);
    const original = new Uint8Array(1024);
    original[514] = 0xA6;
    assert.equal(classic.write(start, original), undefined);
    assert.equal(classic.get_state()[0].length, 4);
    const disk = open();
    disk.set_state(classic.get_state());
    assert.deepEqual(await read(disk, start, original.length), original);
    const overwrite = new Uint8Array(1024);
    await write(disk, start - 512, overwrite);
    assert.equal(disk.get_state()[0].length, 4);
    assert.deepEqual(await read(disk, start, original.length), original);
    await write(disk, boundary, new Uint8Array(512));
    assert.deepEqual(await read(disk, start, original.length), overwrite);
});
