import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { write_ios_install_boot, read_ios_media, SYSTEM_OFFSET, IOS_MEDIA_BANK_BYTES } from "../../src/ios/boot_media.js";
import { N94_IOS6_RESTORE, N94_IOS9_RESTORE } from "../../src/ios/catalog.js";
import { n94_trust_kernel } from "../../src/ios/n94_trust.js";
import { initial_install_state, stage_install_trust } from "../../src/ios/install_trust.js";
import { dt_serialize } from "../../src/apple/devicetree.js";

test("invalid N94 installation metadata fails before any boot write", async () => {
    let writes = 0;
    await assert.rejects(write_ios_install_boot({ write: () => writes++ }, N94_IOS9_RESTORE,
        { kernel: new Uint8Array(1), tree: new Uint8Array(1), install: {} }), /state/);
    assert.equal(writes, 0);
});

for(const [profile, variable] of [[N94_IOS6_RESTORE, "N94_IOS6_TRUST_KERNEL"], [N94_IOS9_RESTORE, "N94_IOS9_TRUST_KERNEL"]])
    test("local N94 " + profile.build + ": compressed boot banks preserve the previous commit on power loss", { skip: !process.env[variable] }, async () => {
        const original = await readFile(process.env[variable]);
        const kernel = n94_trust_kernel(original, [new Uint8Array(20).fill(1)], profile.build);
        const tree = dt_serialize({ properties: [{ name: "compatible", value: new TextEncoder().encode("N94AP\0iPhone4,1\0"), placeholder: false }], children: [] });
        const install = initial_install_state(kernel, true, profile), disk = new Uint8Array(SYSTEM_OFFSET), writes = [];
        const media = { write: (at, bytes) => { assert.ok(at + bytes.length <= SYSTEM_OFFSET); writes.push(at); disk.set(bytes, at); } };
        const read = (at, length) => disk.slice(at, at + length);
        await write_ios_install_boot(media, profile, { kernel, tree, install });
        assert.equal(writes.at(-1), 0, "commit header is written last");
        assert.deepEqual((await read_ios_media(read, profile)).kernel, kernel);
        assert.equal((await read_ios_media(read, profile)).install.generation, 1);
        const manifest = { format: "v86-ios-install", format_version: 1, architecture: "armv7", bundle_id: "org.v86.Test", version: "1",
            prepared_sha256: "a".repeat(64), trusted: [{ cdhashes: ["02".repeat(20)] }] };
        const staged = stage_install_trust(kernel, install, manifest, "test-1"), boot = { ...staged, install: staged.state, tree };
        let count = 0;
        await assert.rejects(write_ios_install_boot({ write: (at, bytes) => { if(++count === 2) throw Error("power loss"); media.write(at, bytes); } }, profile, boot), /power loss/);
        assert.equal((await read_ios_media(read, profile)).install.generation, 1);
        await write_ios_install_boot(media, profile, boot);
        assert.equal(writes.at(-1), IOS_MEDIA_BANK_BYTES);
        const saved = await read_ios_media(read, profile);
        assert.equal(saved.install.generation, 2); assert.deepEqual(saved.kernel, staged.kernel);
        disk[IOS_MEDIA_BANK_BYTES + 4096] ^= 1;
        assert.equal((await read_ios_media(read, profile)).install.generation, 1, "damaged payload falls back to the old bank");
        await write_ios_install_boot(media, profile, boot);
        disk[IOS_MEDIA_BANK_BYTES + 100] ^= 1;
        assert.equal((await read_ios_media(read, profile)).install.generation, 1, "damaged commit falls back to the old bank");
    });
