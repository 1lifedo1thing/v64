#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const { GLStream, GL } = require("./gl_stream_builder.js");
const { createFakeHost } = require("./gl_fake_gpu.js");
const { GLWebGPUExecutor } = require("../../src/browser/glbridge/gl-webgpu/gl_executor.js");
const codec = require("../../src/browser/glbridge/gl-webgpu/gl_snapshot_codec.js");
require("../../src/browser/glbridge/v86_network_bridge.js");
const { V86WebGPUCompositor } = require("../../src/browser/glbridge/webgpu_compositor.js");

(async () => {
    const gl = new GLWebGPUExecutor(null, { host: createFakeHost().host });
    await gl.initialize();
    const bridge = globalThis.installV86GLNetworkBridge(null, null, {
        compositor: new V86WebGPUCompositor({ width: 64, height: 64 }), glExecutor: gl,
    });
    const authored = new GLStream().makeCurrent(1, 0, 0, 64, 64)
        .call("CLEAR_COLOR", 0.25, 0.5, 0.75, 1).call("CLEAR", GL.COLOR_BUFFER_BIT).bytes();
    bridge.pushPCIBatch({ bytes: authored });
    const summary = await bridge.prepareSaveState();
    const checkpoint = bridge.serializeCheckpoint();
    assert.equal(summary.entries, 0);
    assert.ok(summary.bytes > 0);
    assert.ok((await bridge.parseCheckpoint(checkpoint)).gl);
    assert.equal(bridge.graphicsJournal.count, 0);

    bridge.beginStateRestore();
    bridge.onPCIStateRestored(checkpoint);
    const queued = new GLStream().makeCurrent(2, 0, 0, 32, 32).bytes();
    bridge.pushPCIBatch({ bytes: queued, frameId: 2, submitCount: 2, commandCount: 1 });
    await bridge.finishStateRestore();
    assert.equal(gl.contexts.size, 2, "queued work executes after live resources are installed");
    assert.equal(bridge.glJournalBytes, 0);

    const version2 = new Uint8Array(32 + 32 + authored.length);
    const v2 = new DataView(version2.buffer);
    v2.setUint32(0, 0x32534756, true);
    v2.setUint16(4, 2, true);
    v2.setUint16(6, 32, true);
    v2.setUint32(8, version2.length, true);
    v2.setUint32(16, 1, true);
    v2.setUint32(32, authored.length, true);
    version2.set(authored, 64);
    await assert.rejects(bridge.restoreCheckpoint(version2), /old graphics command journal/);
    assert.equal(gl.contexts.size, 2, "a legacy journal leaves the installed renderer intact");

    const barrier = new Uint8Array(64), header = new DataView(barrier.buffer);
    header.setUint32(0, 0x32534756, true);
    header.setUint16(4, 2, true);
    header.setUint16(6, 32, true);
    header.setUint32(8, barrier.length, true);
    header.setUint32(16, 1, true);
    header.setUint32(56, 1, true);
    const renderer = await gl.saveSnapshot();
    const resourceOnly = codec.encode({ version: 4, renderer, history: barrier,
        activeOwner: "gl", glSurface: bridge.glSurface, d3d9Surface: bridge.d3d9Surface });
    await bridge.restoreCheckpoint(resourceOnly);
    assert.equal(gl.contexts.size, 2, "an independent legacy GL resource checkpoint remains readable");
    await bridge.restoreCheckpoint(barrier);
    assert.equal(gl.contexts.size, 0, "an old checkpoint containing only a barrier is empty");
    await bridge.graphicsJournal.destroy();
    console.log("v86_network_bridge_webgpu_state_test: resource restore, preflight, empty history and queued work passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
