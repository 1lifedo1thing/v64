import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { check_pages_assets } from "../../tools/check-pages-assets.mjs";
import { symbian_pages_assets } from "../../tools/symbian/check-pages.mjs";

test("Pages requires both stock Nokia components before upload and at their public URLs", async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "v86-symbian-pages-"));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const build = path.join(directory, "build");
    await fs.mkdir(build);
    for(const name of ["symbian-import-worker.js", "symbian-archive.js", "symbian-archive.wasm"])
        await fs.writeFile(path.join(build, name), name);
    const assets = await symbian_pages_assets(build);
    for(const [name, bytes] of assets) await fs.writeFile(path.join(directory, name), bytes);
    await check_pages_assets(directory, assets);

    const target = "https://example.test/";
    let broken, status;
    t.mock.method(globalThis, "fetch", async url => {
        const name = url.pathname.slice(1);
        if(name === broken) return new Response("<!doctype html><title>Home</title>", { status });
        return new Response(assets.get(name));
    });
    await check_pages_assets(target, assets);
    for(const name of ["build/syborg-5800-components.bin", "build/syborg-n8-belle-components.bin"])
    {
        const file = path.join(directory, name);
        await fs.unlink(file);
        await assert.rejects(check_pages_assets(directory, assets), { code: "ENOENT" });
        await fs.writeFile(file, assets.get(name));
        broken = name;
        status = 404;
        await assert.rejects(check_pages_assets(target, assets), { message: name + ": HTTP 404" });
        status = 200;
        await assert.rejects(check_pages_assets(target, assets), { message: name + ": content differs from the verified build/release" });
    }
});
