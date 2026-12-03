import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { SCREENPLAY_RESET, screenplay_journal, screenplay_page_data, screenplay_replay, valid_screenplay_pages }
    from "../../src/symbian/syborg_screenplay_journal.js";

test("ScreenPlay replay retains ordered DMA inputs and returns recorded access results", async () => {
    const journal = screenplay_journal();
    const table = 0x100002000n;
    assert.equal(journal.begin(28, 0x80AB0400, true, table), true);
    const input = Uint8Array.of(21, 22, 23);
    journal.access(0x80AB0400, input, true, false, true);
    journal.access(0x90003400, Uint8Array.of(24, 25), false, true, true);
    journal.access(0x80AB8000, input, true, false, false);
    journal.end();
    input.fill(0);

    // A restored journal keeps its original prefix when continuing to record.
    const saved = journal.get_state();
    const resumed = screenplay_journal(saved);
    resumed.begin(SCREENPLAY_RESET, 0, false, 0n);
    resumed.end();
    resumed.begin(40, 7, false, 0n);
    resumed.end();

    const [first, second] = resumed.get_state();
    const replay = screenplay_replay(await screenplay_page_data(first));
    assert.deepEqual(replay.next(), [28, 0x80AB0400, true, table]);
    assert.equal(replay.access(0x80AB0400, input, true, false), true);
    assert.deepEqual([...input], [21, 22, 23]);
    assert.equal(replay.access(0x90003400, Uint8Array.of(1, 2), false, true), true);
    assert.equal(replay.access(0x80AB8000, input, true, false), false);
    assert.equal(replay.next(), null);
    const tail = screenplay_replay(await screenplay_page_data(second));
    assert.deepEqual(tail.next(), [SCREENPLAY_RESET, 0, false, 0n]);
    assert.deepEqual(tail.next(), [40, 7, false, 0n]);
    assert.equal(tail.next(), null);
});

test("A truncated journal or different DMA trace is rejected", async () => {
    const journal = screenplay_journal();
    journal.begin(28, 0x80000000, true, 0n);
    journal.access(0x80000000, Uint8Array.of(4), true, false, true);
    journal.end();
    const bytes = await screenplay_page_data(journal.get_state()[0]);
    assert.throws(() => screenplay_replay(bytes.subarray(0, -1)).next(), /invalid.*journal/i);

    const replay = screenplay_replay(bytes);
    replay.next();
    assert.equal(replay.access(0x80000001, new Uint8Array(1), true, false), false);
    assert.throws(() => replay.next(), /did not match its DMA history/);

    const unread = screenplay_replay(bytes);
    unread.next();
    assert.throws(() => unread.next(), /did not match its DMA history/);
});

test("ScreenPlay pages can grow past the budget of an individual command", () => {
    const journal = screenplay_journal([], 32, 32);
    for(let n = 1; n <= 20; n++)
    {
        assert.equal(journal.begin(40, n, false, 0n), true);
        journal.end();
    }
    const pages = journal.get_state();
    assert.equal(journal.size(), 400);
    assert.equal(pages.length, 20);
    assert.equal(valid_screenplay_pages(pages), true);
    journal.begin(28, 1, true, 0n);
    journal.access(1, Uint8Array.of(4), true, false, true);
    journal.end();
    assert.equal(journal.size(), null);
    assert.throws(() => journal.get_state(), /exceeded.*per-command limit/);
    assert.equal(journal.begin(4, 2, false, 0n), false);
});

test("Compressed ScreenPlay pages must decode to their declared bounded length", async () => {
    const bytes = new Uint8Array(4096).fill(0x53);
    const compressed = gzipSync(bytes);
    assert.equal(valid_screenplay_pages([[1, bytes.length, compressed]]), true);
    assert.deepEqual(await screenplay_page_data([1, bytes.length, compressed]), bytes);
    const workspace = new Uint8Array(8192);
    const reused = await screenplay_page_data([1, bytes.length, compressed], workspace);
    assert.equal(reused.buffer, workspace.buffer);
    assert.deepEqual(reused, bytes);
    await assert.rejects(screenplay_page_data([1, bytes.length - 1, compressed]), /invalid.*journal/i);
    await assert.rejects(screenplay_page_data([1, bytes.length + 1, compressed]), /invalid.*journal/i);
});
