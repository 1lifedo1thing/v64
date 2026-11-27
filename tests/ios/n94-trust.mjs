import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { n94_trust_layout, n94_kernel_baseline, n94_kernel_hashes, n94_trust_kernel } from "../../src/ios/n94_trust.js";
import { macho_parse, macho_offset } from "../../src/apple/macho.js";

test("N94 trust layouts keep the two original kernels separate", () => {
    assert.equal(n94_trust_layout("10B329").capacity, 189);
    assert.equal(n94_trust_layout("13G37").capacity, 179);
    assert.throws(() => n94_trust_layout("other"), /Unsupported/);
    assert.throws(() => n94_trust_kernel(new Uint8Array(4096), [], "13G37"), /13G37/);
});

for(const [build, variable] of [["10B329", "N94_IOS6_TRUST_KERNEL"], ["13G37", "N94_IOS9_TRUST_KERNEL"]])
    test("local N94 " + build + ": reversible app trust authenticates the entire baseline", { skip: !process.env[variable] }, async () => {
        const original = await readFile(process.env[variable]), copy = Buffer.from(original);
        const first = Uint8Array.from({ length: 20 }, (_, i) => i + 1), second = new Uint8Array(20).fill(42);
        const patched = n94_trust_kernel(original, [second, first, second], build);
        assert.deepEqual(original, copy, "Buffer input remains immutable");
        assert.deepEqual(n94_kernel_hashes(patched, build), [first, second]);
        assert.deepEqual(n94_kernel_baseline(patched, build), new Uint8Array(original));
        const updated = n94_trust_kernel(patched, [second], build);
        assert.deepEqual(n94_kernel_hashes(updated, build), [second]);
        assert.deepEqual(n94_kernel_baseline(updated, build), new Uint8Array(original));
        assert.throws(() => n94_trust_kernel(patched, [new Uint8Array(19)], build), /hash/);
        const outside = patched.slice(); outside[outside.length - 1] ^= 1;
        assert.throws(() => n94_trust_kernel(outside, [first], build), /baseline/);
        const invalidHead = patched.slice(), image = macho_parse(invalidHead), layout = n94_trust_layout(build);
        new DataView(invalidHead.buffer).setUint32(macho_offset(image, layout.head), layout.address + 4, true);
        assert.throws(() => n94_trust_kernel(invalidHead, [first], build), /Unrecognized/);
        const overflow = Array.from({ length: layout.capacity + 1 }, (_, i) => {
            const bytes = new Uint8Array(20); new DataView(bytes.buffer).setUint32(0, i, true); return bytes;
        });
        assert.throws(() => n94_trust_kernel(original, overflow, build), /layout/);
        assert.throws(() => n94_kernel_baseline(patched, build === "13G37" ? "10B329" : "13G37"));
    });
