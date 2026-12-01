// D3D8 and DirectDraw go through the same D9WG device and resource tables.
// Keep their handle namespaces and current objects, with a single readback
// per backing texture. Frame encoders, transport writers and derived GPU
// caches are recreated as work arrives after restore.
(function(global) {
    "use strict";
    const codec = global.GLSnapshotCodec || require("../gl-webgpu/gl_snapshot_codec.js");
    const gpu = global.GLGPUArchive || require("../gl-webgpu/gl_gpu_snapshot.js");
    const stateFactory = global.D9WGState || require("./d9wg_state.js");
    const VERSION = 1;
    const cacheFields = new Set([
        "frame", "lastSwapTexture", "uploads", "lastDraws", "ddPaletteBuffers", "ddPaletteSerials",
        "uniformRingChunks", "uniformStaging", "uniformRingIndex", "uniformRingCursor",
        "lastProgram", "lastConstants", "colorPromotions", "frameReferenced", "variants", "translated",
        "gpuBuffer", "stripIndexBuffer", "srgbCopyTexture", "ddSampleViews", "targetViews", "blitViews",
        "view", "srgbView", "msaaView", "msaaSrgbView", "backBufferView", "backBufferSrgbView", "depthView",
        "backBufferMsaaView", "backBufferMsaaSrgbView", "gammaRampView", "pipeline", "sampler", "uniform", "bindGroupLayout",
        "pending", "metadata", "canvas", "context",
    ]);

    function gpuContext(executor) {
        return { device: executor.device, async awaitReadback(work, label) {
            let timer;
            try {
                return await Promise.race([work, new Promise((_, reject) => {
                    timer = global.setTimeout(() => reject(new Error(label + " timed out")), 30000);
                })]);
            } finally { global.clearTimeout(timer); }
        } };
    }

    function project(object) {
        const fields = {};
        for (const [key, value] of Object.entries(object)) {
            if (!cacheFields.has(key)) fields[key] = value;
        }
        return fields;
    }

    async function capture(executor, frontBuffers) {
        await executor.checkpointIdle();
        executor.saveActiveSessionState();
        const textures = [], images = [];
        const live = key => executor.sessionStates.has(key);
        const scopes = new Map();
        for (const [owner, keys] of executor.ownerSessionScopes) {
            const active = [...keys].filter(live);
            if (active.length) scopes.set(owner, new Set(active));
        }
        const state = codec.encodeParts({ sessions: executor.sessionStates, active: executor.sessionKey,
            ownerSessions: new Set([...executor.ownerSessions].filter(live)), scopes, frontBuffers,
            ownerCapabilities: new Map([...executor.hostCapabilitiesByOwner].filter(([owner]) => scopes.has(owner)).map(
                ([owner, capability]) => [owner, capability.publishedBits ?? null])),
            format: executor.format, features: executor.hostFeatureBits() }, {
            project,
            external(object) {
                if (typeof object.createView !== "function" || typeof object.destroy !== "function") return;
                return { texture: textures.push(object) - 1 };
            },
        });
        const context = gpuContext(executor);
        for (const texture of textures) {
            try {
                const image = await gpu.capture(context, texture);
                const formats = executor.textureViewFormats.get(texture);
                if (formats) image.descriptor.viewFormats = Array.from(formats);
                images.push(image);
            } catch (error) {
                throw new Error(`D3D graphics snapshot could not read ${texture.label || texture.format}: ${error.message}`);
            }
        }
        return [VERSION, state, codec.encodeParts(images)];
    }

    function inspect(archive) {
        if (!Array.isArray(archive) || archive.length !== 3 || archive[0] !== VERSION)
            throw new Error("Unsupported D3D resource checkpoint");
        const images = codec.decodeParts(archive[2]);
        if (!Array.isArray(images)) throw new Error("Invalid D3D texture directory");
        for (const image of images) {
            if (image.kind !== "texture") throw new Error("Invalid D3D resource image");
            gpu.validate(image);
        }
        const placeholders = images.map(() => ({}));
        const decodeState = textures => codec.decodeParts(archive[1], { external(reference) {
            if (!Number.isInteger(reference?.texture) || reference.texture < 0 || reference.texture >= textures.length)
                throw new Error("Invalid D3D texture reference");
            return textures[reference.texture];
        } });
        const state = decodeState(placeholders);
        if (!(state.sessions instanceof Map) || !(state.ownerSessions instanceof Set) || !(state.scopes instanceof Map) ||
                state.active !== null && !state.sessions.has(state.active) || !(state.frontBuffers instanceof Map) ||
                !(state.ownerCapabilities instanceof Map) || typeof state.format !== "string" || !Number.isInteger(state.features))
            throw new Error("Invalid D3D session directory");
        for (const [owner, keys] of state.scopes) {
            if (!Number.isInteger(owner) || owner < 0 || owner > 0xffffffff || !(keys instanceof Set) ||
                    [...keys].some(key => !state.sessions.has(key) || !state.ownerSessions.has(key)))
                throw new Error("Invalid D3D owner scope");
        }
        const objects = new Set(placeholders);
        for (const [key, texture] of state.frontBuffers) {
            if (typeof key !== "string" && !Number.isInteger(key) || !objects.has(texture))
                throw new Error("Invalid D3D front buffer reference");
        }
        for (const [key, session] of state.sessions) {
            if (typeof key !== "string" || session?.key !== key || !(session.devices instanceof Map) ||
                    !(session.resources instanceof Map) || !(session.palettes instanceof Map) || !session.cursor)
                throw new Error("Invalid D3D session state");
            for (const [handle, device] of session.devices) {
                if (!Number.isInteger(handle) || handle !== device?.handle || !(device.swapChains instanceof Map) || !(device.renderStates instanceof Map))
                    throw new Error("Invalid D3D device state");
            }
            for (const resource of session.resources.values()) {
                if (!resource || typeof resource !== "object" || resource.shadow &&
                        (!(resource.shadow instanceof Uint8Array) || !resource.shadow.length || resource.shadow.length % 4 ||
                        !Number.isInteger(resource.byteCount) || resource.byteCount < 0 || resource.byteCount > resource.shadow.length))
                    throw new Error("Invalid D3D resource state");
            }
        }
        return { images, decodeState, format: state.format, features: state.features };
    }

    function views(executor, device) {
        const srgb = executor.swapchainSrgbFormat;
        device.backBufferView = device.backBufferTexture?.createView() || null;
        device.backBufferSrgbView = srgb ? device.backBufferTexture?.createView({ format: srgb }) || null : device.backBufferView;
        device.backBufferMsaaView = device.backBufferMsaaTexture?.createView() || null;
        device.backBufferMsaaSrgbView = srgb ? device.backBufferMsaaTexture?.createView({ format: srgb }) || null : device.backBufferMsaaView;
        device.depthView = device.depthTexture?.createView() || null;
        device.gammaRampView = device.gammaRampTexture?.createView() || null;
    }

    async function prepare(executor, archive) {
        const { images, decodeState, format, features } = inspect(archive);
        await executor.initialize();
        if (format !== executor.format || (features & ~executor.hostFeatureBits()) !== 0)
            throw new Error("Saved D3D resources require a different WebGPU format or features");
        const textures = [], buffers = [], context = gpuContext(executor);
        const discard = () => { for (const object of [...textures, ...buffers]) object.destroy(); };
        executor.device.pushErrorScope("validation");
        let scopeOpen = true;
        try {
            for (const image of images) {
                const texture = await gpu.restore(context, image);
                if (image.descriptor.viewFormats) executor.textureViewFormats.set(texture, image.descriptor.viewFormats);
                textures.push(texture);
            }
            const state = decodeState(textures);
            for (const [key, contents] of state.sessions) {
                const session = Object.assign(executor.createSessionState(key), contents);
                for (const resource of session.resources.values()) {
                    if (resource.shadow) {
                        const descriptor = { size: resource.shadow.length, usage: (resource.kind === 2 ? 16 : 32) | 8 };
                        const buffer = executor.device.createBuffer(descriptor);
                        buffers.push(buffer);
                        executor.device.queue.writeBuffer(buffer, 0, resource.shadow);
                        resource.gpuBuffer = buffer;
                    }
                    if (resource.tokens) {
                        resource.translated = executor.shaderCache.compile(resource.tokens, resource.hashLow, resource.hashHigh);
                        resource.variants = new Map();
                    }
                    if (resource.gpuTexture) {
                        if (resource.isDepth)
                            resource.view = resource.sampleCount > 1 ? null : resource.gpuTexture.createView({ aspect: "depth-only" });
                        else resource.view = resource.gpuTexture.createView(resource.textureType === "2d" ? undefined : { dimension: resource.textureType });
                    }
                }
                for (const device of session.devices.values()) views(executor, device);
                const backBufferState = [...session.devices.values()].find(device => device.backBufferTexture === session.backBufferTexture);
                session.backBufferView = backBufferState?.backBufferView || null;
                session.backBufferSrgbView = backBufferState?.backBufferSrgbView || null;
                session.cursor.view = session.cursor.texture?.createView() || null;
                if (session.activeOcclusion) session.activeOcclusion.pending = Promise.resolve();
                state.sessions.set(key, session);
            }
            await context.awaitReadback(executor.device.queue.onSubmittedWorkDone(), "D3D resource upload");
            scopeOpen = false;
            const validation = await executor.device.popErrorScope();
            if (validation) throw new Error("Invalid D3D resource checkpoint: " + validation.message);
            return { state, discard };
        } catch (error) {
            discard();
            if (scopeOpen) await executor.device.popErrorScope();
            throw error;
        }
    }

    async function install(executor, prepared) {
        const { state } = prepared;
        await executor.resetForReplay();
        executor.sessionStates = state.sessions;
        executor.ownerSessions = state.ownerSessions;
        executor.ownerSessionScopes = state.scopes;
        executor.hostCapabilitiesByOwner = new Map([...state.ownerCapabilities].map(([owner, bits]) =>
            [owner, bits === null ? {} : { publishedBits: bits }]));
        for (const session of state.sessions.values())
            for (const device of session.devices.values())
                for (const chain of device.swapChains.values()) executor.attachSwapChainCanvas(chain);
        if (state.active !== null) {
            executor.sessionKey = state.active;
            stateFactory.activateSession(executor, state.sessions.get(state.active));
        }
        return state.frontBuffers;
    }

    const api = { capture, inspect, prepare, install };
    global.D9WGSnapshot = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
