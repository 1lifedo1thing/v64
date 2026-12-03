import assert from "node:assert/strict";
import { test } from "node:test";
import { download_symbian_asset, SymbianDownloadError } from "../../src/app/symbian_archive.js";
import { SYBORG_COMPONENTS_FILE, SYBORG_N8_COMPONENTS_FILE } from "../../src/symbian/syborg_compose.js";

test("firmware downloads recover from interrupted responses and identify persistent failures", async t => {
    const worker = new URL("https://example.test/build/symbian-import-worker.js?0123456789abcdefabcd");
    globalThis.location = worker;
    t.after(() => { delete globalThis.location; });
    const calls = [];
    let reply;
    t.mock.method(globalThis, "fetch", async (url, { cache }) => {
        calls.push([url, cache]);
        return reply(calls.length);
    });
    for(const name of ["symbian-archive.wasm", SYBORG_COMPONENTS_FILE, SYBORG_N8_COMPONENTS_FILE])
    {
        const url = new URL(name + worker.search, worker).href;
        calls.length = 0;
        reply = count => count === 1 ? new Response(new globalThis.ReadableStream({
            start(controller) { controller.error(new TypeError("Failed to fetch")); },
        })) : new Response(new Uint8Array([1, 2, 3]));
        assert.deepEqual(await download_symbian_asset(name, 3), new Uint8Array([1, 2, 3]));
        assert.deepEqual(calls, [[url, "force-cache"], [url, "reload"]]);
    }
    for(const [response, message] of [
        [() => { throw new TypeError("Failed to fetch"); }, "Failed to fetch"],
        [() => new Response(null, { status: 404 }), "HTTP 404"],
        [() => new Response("<html>", { headers: { "Content-Type": "text/html" } }), "received an HTML page"],
    ])
    {
        calls.length = 0;
        reply = response;
        const url = new URL(SYBORG_N8_COMPONENTS_FILE + worker.search, worker).href;
        await assert.rejects(download_symbian_asset(SYBORG_N8_COMPONENTS_FILE), error =>
            error instanceof SymbianDownloadError && error.message.includes(url) && error.message.includes(message));
        assert.equal(calls.length, 2);
    }
    worker.search = "";
    calls.length = 0;
    reply = () => new Response(new Uint8Array(4));
    await assert.rejects(download_symbian_asset(SYBORG_COMPONENTS_FILE, 3), /exceeds the download size limit/);
    assert.deepEqual(calls, [[new URL(SYBORG_COMPONENTS_FILE, worker).href, "default"]]);
});
