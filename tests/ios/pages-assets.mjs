import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { test } from "node:test";
import { IOS_RESTORES } from "../../src/ios/catalog.js";
import { ios_import_assets } from "../../src/ios/import_assets.js";
import { IOS_PAGES_RUNTIME, ios_pages_release_assets, check_ios_pages } from "../../tools/ios/check-pages.mjs";
import { check_pages_assets } from "../../tools/check-pages-assets.mjs";

async function fixture(t)
{
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "v86-ios-pages-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    for(const [name, bytes] of [...ios_pages_release_assets(), ...IOS_PAGES_RUNTIME.map(name => [name, Buffer.from(name)])])
    {
        await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
        await fs.writeFile(path.join(root, name), bytes);
    }
    await fs.writeFile(path.join(root, "build/glbridge/manifest.json"), JSON.stringify({ files: ["libv86-webgpu.js"] }));
    await fs.writeFile(path.join(root, "build/glbridge/libv86-webgpu.js"), "graphics runtime");
    return root;
}

test("all three firmware profiles select their own released helpers", () => {
    const [n90, n94, ios9] = IOS_RESTORES.map(ios_import_assets);
    assert.equal(n90.library, "ios-guest/libv86gles.dylib");
    assert.equal(n90.restore, undefined);
    assert.equal(n94.platform, "ios-install-fixtures/v86-n94-platform-ios6");
    assert.equal(n94.restore, "ios-install-fixtures/v86-n94-restore");
    assert.equal(ios9.library, "ios-guest/13G37/libv86gles.dylib");
    assert.equal(ios9.agent, "ios-install-fixtures/v86-app-agent-ios9");
    assert.equal(ios9.policy, "ios-install-fixtures/libv86install-ios9.dylib");
    assert.equal(ios9.data, "ios-install-fixtures/v86-n94-data-ios9");
});

test("Pages includes every import helper and the correct signed graphics releases", async t => {
    const root = await fixture(t);
    assert.equal((await check_ios_pages(root, root)).length, 3);
    for(const name of ["v86-n94-platform-ios6", "v86-app-agent-ios9", "libv86install-ios9.dylib"])
    {
        const file = path.join(root, "build/ios-install-fixtures", name), bytes = await fs.readFile(file);
        await fs.unlink(file);
        await assert.rejects(check_ios_pages(root, root), /ENOENT/);
        await fs.writeFile(file, bytes);
    }
    await fs.copyFile(path.join(root, "build/ios-guest/libv86gles.dylib"), path.join(root, "build/ios-guest/13G37/libv86gles.dylib"));
    await assert.rejects(check_ios_pages(root, root), /13G37.*content differs/);
});

test("a healthy home page cannot hide a 404 or HTML fallback at a helper URL", async t => {
    const root = await fixture(t), missing = "/build/ios-install-fixtures/v86-n94-platform-ios6";
    let mode = "good";
    const server = http.createServer(async (req, res) => {
        res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
        res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
        if(req.url === missing && mode !== "good")
        {
            res.writeHead(mode === "404" ? 404 : 200, { "Content-Type": "text/html" });
            res.end("<!doctype html><title>Home</title>");
        }
        else
        {
            try { res.end(await fs.readFile(path.join(root, req.url))); }
            catch{ res.writeHead(404); res.end(); }
        }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
    const url = "http://127.0.0.1:" + server.address().port;
    assert.equal((await check_ios_pages(url, root)).length, 3);
    mode = "404";
    await assert.rejects(check_ios_pages(url, root), /v86-n94-platform-ios6: HTTP 404/);
    mode = "html";
    await assert.rejects(check_ios_pages(url, root), /v86-n94-platform-ios6: content differs/);
});

test("Pages retries HTTP 500 at the iOS 9 helper URL and still requires the release bytes", async t => {
    const name = "build/ios-install-fixtures/libv86install-ios9.dylib";
    const expected = ios_pages_release_assets().get(name);
    const assets = new Map([[name, expected]]);
    const base = "https://example.test/";
    let replies;
    t.mock.method(globalThis, "fetch", async url => {
        assert.equal(url.href, base + name);
        assert.ok(replies.length, "unexpected extra download");
        return replies.shift();
    });
    const unavailable = () => new Response(null, { status: 500 });
    replies = [unavailable(), new Response(expected)];
    await check_pages_assets(base, assets);
    assert.equal(replies.length, 0);

    replies = [unavailable(), new Response("<html>")];
    await assert.rejects(check_pages_assets(base, assets), /content differs/);
    assert.equal(replies.length, 0);

    replies = [unavailable(), unavailable(), unavailable(), new Response(expected)];
    await assert.rejects(check_pages_assets(base, assets), { message: name + ": HTTP 500" });
    assert.equal(replies.length, 1);
});
