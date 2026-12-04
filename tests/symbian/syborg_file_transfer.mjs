import assert from "node:assert/strict";
import { test } from "node:test";
import { send_belle_file } from "../../src/symbian/syborg_file_transfer.js";

test("a Belle transfer retains the Unicode name and streams data in order", async () => {
    const data = Uint8Array.from({ length: 65537 }, (_, i) => 255 - i % 251);
    const file = new File([data], "测试.sisx");
    let at = 0, finished = false, busy = true;
    const path = await send_belle_file(file, async bytes => {
        if(busy) { busy = false; return -18; }
        const v = new DataView(bytes.buffer);
        assert.equal(bytes.length, 512);
        assert.equal(v.getUint16(0, true), 65535);
        const count = v.getUint16(8, true);
        switch(bytes[2])
        {
            case 1:
                assert.equal(bytes[3], 1);
                assert.equal(v.getUint32(4, true), file.size);
                assert.equal(new TextDecoder("utf-16le").decode(bytes.slice(10, 10 + count * 2)), file.name);
                break;
            case 2:
                assert.equal(v.getUint32(4, true), at);
                assert.deepEqual(bytes.slice(10, 10 + count), data.slice(at, at + count));
                at += count;
                break;
            case 3: finished = true; break;
            default: assert.fail("unexpected transfer operation");
        }
        return 0;
    });
    assert.equal(at, file.size);
    assert.equal(finished, true);
    assert.equal(path, "E:\\INSTALL\\测试.sisx");
});

test("cancel discards staging and a conflicting name never commits", async () => {
    const file = new File([new Uint8Array(700)], "marker.txt");
    const controller = new AbortController();
    const ops = [];
    await assert.rejects(send_belle_file(file, async bytes => {
        ops.push(bytes[2]);
        if(bytes[2] === 2) controller.abort();
        return 0;
    }, controller.signal), { name: "AbortError" });
    assert.deepEqual(ops, [1, 2, 4]);
    const conflict = [];
    await assert.rejects(send_belle_file(file, async bytes => {
        conflict.push(bytes[2]);
        return bytes[2] === 2 ? -11 : 0;
    }), /already contains a different file/);
    assert.deepEqual(conflict, [1, 2, 4]);
    let called = false;
    await assert.rejects(send_belle_file(new File([], "../bad"), () => { called = true; }), /filename/);
    assert.equal(called, false);
});

test("a negotiated Belle transfer reports acknowledged bytes and preserves the final partial block", async () => {
    const size = 256 * 1024;
    const data = Uint8Array.from({ length: size + 97 }, (_, i) => i % 251);
    const steps = [], written = [];
    await send_belle_file(new File([data], "movie.sisx"), packet => {
        const v = new DataView(packet.buffer);
        steps.push(packet[2]);
        if(packet[2] === 1)
        {
            assert.deepEqual([...packet.subarray(508)], [86, 56, 54, 66]);
            return size;
        }
        if(packet[2] === 5)
        {
            const at = v.getUint32(4, true);
            const count = v.getUint32(8, true);
            assert.equal(at, steps.length === 2 ? 0 : size);
            assert.equal(count, Math.min(data.length - at, size));
            assert.deepEqual(packet.subarray(512), data.subarray(at, at + count));
        }
        return 0;
    }, undefined, position => written.push(position));
    assert.deepEqual(steps, [1, 5, 5, 3]);
    assert.deepEqual(written, [0, size, data.length]);
});
