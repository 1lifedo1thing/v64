import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { check_symbian_pages, symbian_pages_assets } from "../../tools/symbian/check-pages.mjs";

test("Pages requires both stock Nokia components before upload and at their public URLs", async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "v86-symbian-pages-"));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const build = path.join(directory, "build");
    await fs.mkdir(build);
    for(const name of ["symbian-import-worker.js", "symbian-archive.js", "symbian-archive.wasm"])
        await fs.writeFile(path.join(build, name), name);
    const assets = await symbian_pages_assets(build);
    for(const [name, bytes] of assets) await fs.writeFile(path.join(directory, name), bytes);
    await check_symbian_pages(directory, assets);

    const target = "https://example.test/";
    const version = "a1234567890123456789";
    let broken, status;
    t.mock.method(globalThis, "fetch", async url => {
        if(url === target) return new Response(`<a id="version" href="commit">${version}</a>`);
        const name = url.pathname.slice(1);
        assert.equal(url.search, "?" + version);
        if(name === broken) return new Response("<!doctype html><title>Home</title>", { status });
        return new Response(assets.get(name));
    });
    await check_symbian_pages(target, assets);
    for(const name of ["build/syborg-5800-components.bin", "build/syborg-n8-belle-components.bin"])
    {
        const file = path.join(directory, name);
        await fs.unlink(file);
        await assert.rejects(check_symbian_pages(directory, assets), { code: "ENOENT" });
        await fs.writeFile(file, assets.get(name));
        broken = name;
        status = 404;
        await assert.rejects(check_symbian_pages(target, assets), { message: name + "?" + version + ": HTTP 404" });
        status = 200;
        await assert.rejects(check_symbian_pages(target, assets), { message: name + "?" + version + ": content differs from the verified build/release" });
    }
});
