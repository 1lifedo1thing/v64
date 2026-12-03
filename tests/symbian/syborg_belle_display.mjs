import assert from "node:assert/strict";
import { test } from "node:test";
import { V86 } from "../../src/browser/starter.js";
import { CPUWorkerController } from "../../src/browser/cpu_worker.js";
import "../../src/browser/glbridge/webgpu_host.js";
import "../../src/browser/glbridge/webgpu_compositor.js";

test("Belle releases its WebGPU host and opens a new device on the same canvas", async () => {
    let configured = null, requests = 0, unconfigured = 0;
    const context = {
        configure({ device }) { configured = device; },
        unconfigure() { configured = null; unconfigured++; },
    };
    const canvas = { getContext: () => context };
    const gpu = {
        async requestAdapter() {
            return {
                async requestDevice() {
                    requests++;
                    const { promise: lost, resolve: lose } = Promise.withResolvers();
                    return {
                        lost,
                        destroy: () => lose({ reason: "destroyed" }),
                        createShaderModule() {},
                        createRenderPipeline() {},
                        createSampler() {},
                        addEventListener() {},
                    };
                },
            };
        },
    };
    const original_gpu = Object.getOwnPropertyDescriptor(navigator, "gpu");
    Object.defineProperty(navigator, "gpu", { configurable: true, value: gpu });
    function emulator()
    {
        const vm = Object.create(V86.prototype);
        vm.device_plugins = [];
        vm.screen_adapter = { claim_canvas: () => canvas, set_backend() {}, pause() {}, destroy() {} };
        const { promise: event, resolve } = Promise.withResolvers();
        vm.emulator_bus = { send: (name, error) => resolve([name, error]) };
        return { vm, event };
    }
    const { vm: first, event } = emulator();
    const { vm: second } = emulator();
    try
    {
        await first.attach_belle_display(true);
        const old_host = globalThis.V86GPUHost.acquire(canvas);
        const old_device = old_host.device;
        assert.equal(configured, old_device);
        old_device.destroy();
        const [name, error] = await event;
        assert.equal(name, "emulator-error");
        assert.match(error.message, /graphics device lost/);
        await assert.rejects(() => first.run(), /Reopen the machine/);
        await first.destroy();
        assert.equal(configured, null);
        assert.equal(unconfigured, 1);
        assert.equal(old_host.deviceLostHandlers.size, 0);
        await second.attach_belle_display(true);
        const new_host = globalThis.V86GPUHost.acquire(canvas);
        assert.notEqual(new_host, old_host);
        assert.notEqual(configured, old_device);
        assert.equal(configured, new_host.device);
        assert.equal(requests, 2);
    }
    finally
    {
        await first.destroy();
        await second.destroy();
        if(original_gpu) Object.defineProperty(navigator, "gpu", original_gpu);
        else delete navigator.gpu;
    }
});

test("a queued CPU Worker run checks Belle graphics immediately before the run RPC", () => {
    const controller = Object.create(CPUWorkerController.prototype);
    controller.emulator = Object.create(V86.prototype);
    let runs = 0;
    controller.rpc = method => {
        assert.equal(method, "run");
        runs++;
    };
    controller.run();
    controller.emulator.belle_graphics_lost = true;
    assert.throws(() => controller.run(), /Reopen the machine/);
    assert.equal(runs, 1);
});
