// A native finish's renderer completion must follow actual GPU completion.
import assert from "node:assert/strict";
import { GLESExecutor } from "../../src/gles/page/gles_executor.js";
import { GXWriter, GLES, GLES_MAGIC } from "../../src/graphics_adapters/renderer_protocol.js";
import { encode_command } from "../../src/gles/gles_wire.js";
let complete, submits = 0, fences = 0;
const gpu = new Promise(resolve => complete = resolve);
const executor = Object.assign(Object.create(GLESExecutor.prototype), {
    device: { createCommandEncoder: () => ({ finish: () => ({}) }), queue: {
        submit: () => submits++, onSubmittedWorkDone: () => { fences++; return gpu; },
    } },
    naga: {}, conns: new Map([[1, { context: 1 }]]), stats: { batches: 0, records: 0, errors: [] },
    shadow: { contexts: new Map(), context: () => ({}), call: () => ({ keep: true }) },
    end_pass() {}, batch_end3() {}, command3() { return false; },
});
const batch = name => {
    const bytes = encode_command("gles2:" + name, []), writer = new GXWriter(GLES_MAGIC);
    writer.command(GLES.COMMAND, [1, 0, bytes.length], bytes);
    return writer.finish();
};
let done = false;
const pending = executor.submit(batch("glFinish"), {}).then(() => { done = true; });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(submits, 1); assert.equal(fences, 1); assert.equal(done, false);
complete(); await pending; assert.equal(done, true);
await executor.submit(batch("glFlush"), {});
assert.equal(submits, 2); assert.equal(fences, 1, "ordinary batches keep asynchronous submission");
executor.device.queue.onSubmittedWorkDone = () => Promise.reject(Error("GPU fence failed"));
await assert.rejects(executor.submit(batch("glFinish"), {}), /GPU fence failed/);
console.log("PASS: native glFinish waits for GPU completion, propagates loss, and leaves ordinary batches asynchronous");
