// v86 PCI DMA graphics router.
//
// OpenGL records are executed directly by gl-webgpu/gl_executor.js. D3D9
// (which d3d8.dll and ddraw.dll also speak) keeps its tagged envelope on the
// same v86gl.sys transport, but there is deliberately no GL4ES/WebGL decoder
// or fallback in this file.

(function(global) {
    "use strict";

    const GraphicsJournal = global.V86GraphicsJournal ||
        (typeof require === "function" ? require("./graphics_journal.js").GraphicsJournal : null);
    const snapshotCodec = global.GLSnapshotCodec ||
        (typeof require === "function" ? require("./gl-webgpu/gl_snapshot_codec.js") : null);
    const rendererSnapshot = global.GLRendererSnapshot ||
        (typeof require === "function" ? require("./gl-webgpu/gl_renderer_snapshot.js") : null);
    const d3dSnapshot = global.D9WGSnapshot ||
        (typeof require === "function" ? require("./d3d9-webgpu/d9wg_snapshot.js") : null);
    const checkpointFormat = global.V86GraphicsCheckpointFormat ||
        (typeof require === "function" ? require("./graphics_checkpoint_format.js") : null);
    const V86GL_BRIDGE_VERSION = "gl-webgpu-only-v1-20260824";
    // The retired D8WG renderer's envelope: a d3d8.dll from before D3D8 was
    // translated onto D9WG. Refused, with a message.
    const CTRL_D3D8_BATCH = 0xFFE0;
    const CTRL_D3D9_BATCH = 0xFFE1;
    // Not from the guest: v86gl_device.js saw the arena's owner release it,
    // so every session submitted since the previous release is over. A
    // record like a batch's so the journal replays it in order.
    const CTRL_OWNER_RELEASED = 0xFFE2;
    const EXTENDED_RECORD_SIZE = 0xFFFF;
    const JOURNAL_ENTRY_BYTES = 32;
    const DEFAULT_JOURNAL_MEMORY_BYTES = 64 * 1024 * 1024;

    function u16(bytes, offset) {
        return bytes[offset] | bytes[offset + 1] << 8;
    }

    function u32(bytes, offset) {
        return (bytes[offset] | bytes[offset + 1] << 8 |
            bytes[offset + 2] << 16 | bytes[offset + 3] << 24) >>> 0;
    }

    function asBytes(value) {
        if (value instanceof Uint8Array) return value;
        if (ArrayBuffer.isView(value))
            return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        if (value instanceof ArrayBuffer) return new Uint8Array(value);
        return new Uint8Array(value || []);
    }

    function ownerReleasedRecord(ownerToken) {
        const scoped = ownerToken !== undefined;
        if (scoped && (!Number.isInteger(ownerToken) || ownerToken < 0 || ownerToken > 0xffffffff))
            throw new Error("invalid graphics owner token");
        const bytes = new Uint8Array(scoped ? 12 : 8);
        const view = new DataView(bytes.buffer);
        view.setUint16(0, CTRL_OWNER_RELEASED, true);
        view.setUint16(2, EXTENDED_RECORD_SIZE, true);
        if (scoped) { view.setUint32(4, 4, true);view.setUint32(8, ownerToken, true); }
        return bytes;
    }

    class V86GLNetworkBridge {
        constructor(emulator, canvas, options) {
            this.emulator = emulator;
            this.options = options || {};
            // Each API draws into a window layer of the one screen canvas,
            // which the compositor (webgpu_compositor.js) shows over the guest
            // desktop where the guest has its window
            this.compositor = this.options.compositor;
            if (!this.compositor)
                throw new Error("the graphics bridge needs a compositor (webgpu_compositor.js)");
            const layer = name => this.compositor.createLayer(name).canvas;
            this.glCanvas = this.options.glCanvas || layer("gl");
            this.d3d9Canvas = this.options.d3d9Canvas || layer("d3d9");
            this.screenCanvas = this.options.screenCanvas || this.compositor.canvas || null;
            this.destroyed = false;
            this.memoryGeneration = 0;

            this.glExecutor = null;
            this.d3d9Executor = null;
            this.glSurface = this.emptySurface();
            this.d3d9Surface = this.emptySurface();
            this.activeOwner = null;
            this.d3d9OwnerSessionKey = null;
            this.d3d9SwapChainCanvases = new Map();
            this.d3d9SwapChainSurfaces = new Map();
            this.transportOwnerCount = 0;

            this.recordDebugJournal = this.options.recordGraphicsJournal === true;
            this.journalBudget = this.options.graphicsJournalMemoryBytes ??
                this.options.maxGraphicsJournalBytes ?? this.options.maxGLJournalBytes ?? DEFAULT_JOURNAL_MEMORY_BYTES;
            this.graphicsJournal = new GraphicsJournal({ budget: this.journalBudget });
            this.preparedCheckpoint = null;
            this.graphicsJournalBytes = 0;
            this.glJournalBytes = 0;
            this.restoringState = false;
            this.restorePrepared = false;
            this.restoreSeen = false;
            this.restoreHadCheckpoint = false;
            this.pendingRestore = Promise.resolve();
            this.pendingBatches = [];

            // Batches arrive through graphics_proxy.js
            this.installGLExecutor();
            this.installD3D9Executor();
        }

        /* The host an executor draws through when its canvas is a compositor layer */
        layerHost(canvas) {
            return canvas && canvas.layer ? canvas.layer.host : null;
        }

        emptySurface() {
            return { hwnd: 0, x: 0, y: 0, width: 0, height: 0,
                     displayWidth: 0, displayHeight: 0, visible: false };
        }

        installGLExecutor() {
            if (this.options.glExecutor) {
                // (one made elsewhere still answers into guest memory through this bridge)
                this.glExecutor = this.options.glExecutor;
                if (this.glExecutor.options && !this.glExecutor.options.writeGuestMemory)
                    this.glExecutor.options.writeGuestMemory = (offset, data, metadata, inline) =>
                        this.writeGLGuestMemory(offset, data, metadata, inline);
                return;
            }
            const install = this.options.installGLWebGPUExecutor ||
                global.installGLWebGPUExecutor;
            if (!this.glCanvas || typeof install !== "function") {
                console.error("[gl-webgpu] executor unavailable; load " +
                    "gl_executor.js and provide the shared graphics canvas");
                return;
            }
            const executorOptions = { ...(this.options.gl || {}) };
            if (!executorOptions.host && this.layerHost(this.glCanvas))
                executorOptions.host = this.layerHost(this.glCanvas);
            const userSurface = executorOptions.onSurface;
            executorOptions.onSurface = (surface, reason) => {
                this.glSurface = { ...this.glSurface, ...surface };
                if (reason === "hide" || surface.visible === false) {
                    if (this.activeOwner === "gl") this.hideLayers();
                } else if (reason === "window-state") {
                    // Where the window is and what of it shows: it does not
                    // make OpenGL the one on screen, SwapBuffers does
                    if (this.activeOwner === "gl") this.placeOwner("gl", true);
                } else {
                    this.showOwner("gl");
                }
                if (typeof userSurface === "function") userSurface(surface, reason);
            };
            executorOptions.writeGuestMemory = (offsetInBatch, data, metadata, inline) =>
                this.writeGLGuestMemory(offsetInBatch, data, metadata, inline);
            this.glExecutor = install(this.glCanvas, executorOptions);
        }

        // An answer the GL executor writes into the batch's record in guest memory
        writeGLGuestMemory(offsetInBatch, data, metadata, inline = true) {
            if (this.destroyed || this.suspended || this.restoringState) return;
            if (metadata && metadata.graphicsGeneration !== undefined &&
                metadata.graphicsGeneration !== this.memoryGeneration) return;
            if (!metadata || metadata.batchAddress === undefined) return;
            if (typeof metadata.writeGuestMemory === "function")
                return metadata.writeGuestMemory(32 + offsetInBatch, asBytes(data), inline);
            if (!this.emulator ||
                    typeof this.emulator.write_memory !== "function") return;
            this.emulator.write_memory(asBytes(data),
                (metadata.batchAddress + offsetInBatch) >>> 0);
        }

        installD3D9Executor() {
            if (this.options.d3d9Executor) {
                this.d3d9Executor = this.options.d3d9Executor;
                return;
            }
            const install = this.options.installD3D9WebGPUExecutor ||
                global.installD3D9WebGPUExecutor;
            if (!this.d3d9Canvas || typeof install !== "function") return;
            const opts = { ...(this.options.d3d9 || {}) };
            if (!opts.host && this.layerHost(this.d3d9Canvas))
                opts.host = this.layerHost(this.d3d9Canvas);
            const userSurface = opts.onSurface;
            const userPresent = opts.onPresent;
            const userDestroy = opts.onDestroy;
            opts.onSurface = (surface, reason) => {
                const session = surface.sessionKey || null;
                if (reason === "hide" || surface.visible === false) {
                    if (!session || session === this.d3d9OwnerSessionKey) {
                        this.d3d9Surface = { ...this.d3d9Surface, ...surface };
                        if (this.activeOwner === "d3d9")
                            this.hideLayers();
                        else
                            this.placeLayer(this.d3d9Canvas,
                                0, 0, 0, 0, false);
                    }
                } else {
                    /* A CREATE/RESET only declares where a process would
                     * present; it does not make that process the visible
                     * owner. Capability helpers interleave their batches with
                     * games and dxdiag, so stealing ownership here made the
                     * live canvas disappear until the helper's (often absent)
                     * Present. Ownership changes only after a successful
                     * onPresent below. */
                    const hasOwner = this.d3d9OwnerSessionKey !== null;
                    const belongsToOwner = hasOwner &&
                        session === this.d3d9OwnerSessionKey;
                    const legacyOwner = !hasOwner && !session &&
                        this.activeOwner === "d3d9";
                    if (!hasOwner || belongsToOwner) {
                        this.d3d9Surface = { ...this.d3d9Surface, ...surface };
                        // Only a successful Present may put the shared canvas
                        // on screen.  In particular, DirectDraw sends a
                        // display-mode report while tearing down 3DMark 2000;
                        // treating that geometry report as visibility showed
                        // the retained (black) canvas after the primary had
                        // already told us to hide it.
                        this.placeOwner("d3d9",
                            this.activeOwner === "d3d9" &&
                            (belongsToOwner || legacyOwner));
                    }
                }
                if (typeof userSurface === "function") userSurface(surface, reason);
            };
            opts.onPresent = (surface, stats) => {
                this.d3d9OwnerSessionKey = surface.sessionKey || null;
                this.d3d9Surface = { ...this.d3d9Surface, ...surface };
                if (surface.visible === false) this.hideLayers();
                else this.showOwner("d3d9");
                if (typeof userPresent === "function") userPresent(surface, stats);
            };
            opts.onDestroy = (surface, reason) => {
                const session = surface.sessionKey || null;
                // The session check stops a helper process -- dxdiag, a
                // capability probe -- from tearing down a running game's
                // canvas, and that has to keep working.
                //
                // What it cannot answer is the orphaned case: the canvas is
                // still showing frames while no session claims it any more,
                // which is where an earlier destroy in the same session has
                // already cleared the owner. Nothing can take it down after
                // that, so an exiting process leaves a picture of itself over
                // the guest's desktop with nothing left running to remove it.
                // A session ending is a safe moment to reclaim that: there is
                // no owner left to protect.
                const orphaned = this.d3d9OwnerSessionKey === null &&
                    this.activeOwner === "d3d9";
                if (!session || session === this.d3d9OwnerSessionKey ||
                        (reason === "session-end" && orphaned)) {
                    this.d3d9OwnerSessionKey = null;
                    this.d3d9Surface = { ...this.d3d9Surface, ...surface,
                        visible: false };
                    if (this.activeOwner === "d3d9")
                        this.hideLayers();
                    else
                        this.placeLayer(this.d3d9Canvas,
                            0, 0, 0, 0, false);
                }
                if (typeof userDestroy === "function") userDestroy(surface, reason);
            };
            const userCreateSwapChainCanvas = opts.createSwapChainCanvas;
            opts.createSwapChainCanvas = surface => {
                if (this.destroyed || this.suspended) return null;
                if (typeof userCreateSwapChainCanvas === "function")
                    return userCreateSwapChainCanvas(surface);
                const layer = this.compositor.createLayer("d3d9 swap chain " + surface.swapChain);
                layer.canvas.width = Math.max(1, surface.width || 1);
                layer.canvas.height = Math.max(1, surface.height || 1);
                this.d3d9SwapChainCanvases.set(this.d3d9SwapChainKey(surface), layer.canvas);
                return layer.canvas;
            };
            const userSwapChainSurface = opts.onSwapChainSurface;
            opts.onSwapChainSurface = (surface, reason) => {
                if (reason === "destroy") this.removeD3D9SwapChain(surface);
                else this.placeD3D9SwapChain(surface);
                if (typeof userSwapChainSurface === "function")
                    userSwapChainSurface(surface, reason);
            };
            this.d3d9Executor = install(this.d3d9Canvas, opts);
        }

        pushPCIBatch(event) {
            if (this.destroyed || this.failed) return;
            event.handled = true;
            const bytes = asBytes(event && event.bytes);
            if (this.isEnvelope(bytes, CTRL_D3D8_BATCH)) {
                if (!this.d8wgReported) console.error("[v86gl] a D8WG batch from a d3d8.dll that predates the " +
                    "D3D9 translation layer; this host no longer renders D8WG, replace the guest's d3d8.dll");
                this.d8wgReported = true;
                return;
            }
            if (this.restoringState) {
                this.pendingBatches.push({ ...event, bytes: bytes.slice() });
                return;
            }
            this.recordGraphicsBatch(event, bytes);
            return this.executePCIBatch(event, bytes);
        }

        executePCIBatch(event, bytes) {
            if (this.isEnvelope(bytes, CTRL_OWNER_RELEASED)) {
                const size = u32(bytes, 4);
                if ((size !== 0 && size !== 4) || bytes.length !== 8 + size)
                    throw new Error("invalid graphics owner release");
                const ownerToken = size ? u32(bytes, 8) : undefined;
                if (!ownerToken && this.glExecutor) this.glExecutor.endOwnerSessions();
                const executor = this.d3d9Executor;
                const journal = this.graphicsJournal;
                const records = journal.count;
                const retire = () => {
                    if (executor) executor.endOwnerSessions(ownerToken);
                    // A later accepted batch may already be in the journal even
                    // though it hasn't reached the executor yet.
                    if (!this.restoringState && journal === this.graphicsJournal &&
                        records === journal.count && !this.hasLiveGraphics())
                        return this.discardHistory();
                };
                if (!executor) return retire();
                // submit() is asynchronous even with a ready local device.
                // Queue retirement on the same chain so accepted batches can
                // never recreate a session after its owner was released.
                executor.work = Promise.resolve(executor.work).then(retire);
                return executor.work;
            }
            if (this.isEnvelope(bytes, CTRL_D3D9_BATCH))
                return this.pushD3D9PCIBatch(event, bytes);
            this.pushGLPCIBatch(event, bytes);
        }

        isEnvelope(bytes, opcode) {
            return bytes.byteLength >= 8 && u16(bytes, 0) === opcode &&
                u16(bytes, 2) === EXTENDED_RECORD_SIZE;
        }

        pushGLPCIBatch(event, bytes) {
            if (!this.glExecutor || typeof this.glExecutor.submit !== "function") {
                console.error("[gl-webgpu] executor unavailable");
                return;
            }
            this.glExecutor.submit(bytes, {
                ...(event.replay ? { replay: true } : {}),
                ...(event.ownerToken ? { ownerToken: event.ownerToken } : {}),
                pciFrameId: event.frameId >>> 0,
                submitCount: event.submitCount >>> 0,
                descriptorCommandCount: event.commandCount >>> 0,
                batchAddress: event.batchAddr === undefined ? undefined :
                    event.batchAddr >>> 0,
                responseBase: event.responseBase,
                writeGuestMemory: event.writeGuestMemory,
                onVertexCapture: event.onVertexCapture,
                onProgramLink: event.onProgramLink,
                isMemoryValid: event.isMemoryValid,
                isInlineMemoryValid: event.isInlineMemoryValid,
                graphicsGeneration: this.memoryGeneration,
            });
            if (event.flags & 1) {
                this.glExecutor.onSwapBuffers();
                this.showOwner("gl");
            }
        }

        pushD3D9PCIBatch(event, bytes) {
            if (!this.d3d9Executor ||
                    typeof this.d3d9Executor.submit !== "function") {
                console.error("[d3d9-webgpu] executor unavailable");
                return;
            }
            const payloadBytes = u32(bytes, 4);
            if (payloadBytes !== bytes.byteLength - 8) {
                console.error("[d3d9-webgpu] malformed D9WG envelope");
                return;
            }
            const descriptorBase = event.descAddr >>> 0;
            const generation = this.memoryGeneration;
            const writeGuestMemory = (dmaOffset, data) => {
                if (this.destroyed || this.suspended || this.restoringState ||
                    generation !== this.memoryGeneration) return;
                const source = asBytes(data);
                if (typeof event.writeGuestMemory === "function")
                    return event.writeGuestMemory(dmaOffset, source);
                const offset = dmaOffset >>> 0;
                const end = offset + source.byteLength;
                if (end < offset || end > 16 * 1024 * 1024)
                    throw new RangeError("D9WG response write is outside DMA memory");
                if (!this.emulator ||
                        typeof this.emulator.write_memory !== "function")
                    throw new Error("v86 physical-memory writer is unavailable");
                this.emulator.write_memory(source,
                    (descriptorBase + offset) >>> 0);
            };
            return this.d3d9Executor.submit(bytes.subarray(8), {
                ...(event.replay ? { replay: true } : {}),
                ...(event.ownerToken ? { ownerToken: event.ownerToken } : {}),
                pciFrameId: event.frameId >>> 0,
                submitCount: event.submitCount >>> 0,
                descriptorCommandCount: event.commandCount >>> 0,
                descriptorBase,
                writeGuestMemory,
            });
        }

        recordGraphicsBatch(event, bytes) {
            this.preparedCheckpoint = null;
            if (!this.recordDebugJournal) return;
            this.graphicsJournal.append(event, bytes);
            this.graphicsJournalBytes += JOURNAL_ENTRY_BYTES + bytes.byteLength;
            if (!event.barrier && !this.isEnvelope(bytes, CTRL_D3D9_BATCH))
                this.glJournalBytes += bytes.byteLength;
        }

        async resetJournal() {
            const retired = this.graphicsJournal;
            this.graphicsJournal = new GraphicsJournal({ budget: this.journalBudget });
            this.graphicsJournalBytes = 0;
            this.preparedCheckpoint = null;
            await retired.destroy();
        }

        hasLiveGraphics() {
            return this.transportOwnerCount > 0 || this.glSurface.visible || this.d3d9Surface.visible ||
                this.d3d9SwapChainSurfaces.size > 0 || [this.glExecutor, this.d3d9Executor].some(executor =>
                    executor && (executor.hasCheckpointState ? executor.hasCheckpointState() :
                        this.graphicsJournal.count > 0));
        }

        async discardHistory() {
            this.glJournalBytes = 0;
            if (this.graphicsJournal.count) await this.resetJournal();
        }

        serializeCheckpoint() {
            if (this.restoringState)
                throw new Error("graphics state is being restored");
            if (!this.preparedCheckpoint)
                throw new Error("Graphics checkpoint is not prepared; await emulator.save_state()");
            return this.preparedCheckpoint;
        }

        releaseCheckpoint() { this.preparedCheckpoint = null; }

        parseCheckpoint(checkpoint) {
            return checkpointFormat.inspect(checkpoint);
        }

        async waitForIdle(flush, allowFailure = false) {
            const executors = [this.glExecutor, this.d3d9Executor].filter(Boolean);
            for (const executor of executors) {
                try {
                    if (executor.readyPromise) await executor.readyPromise;
                    if (executor.idle) await executor.idle();
                    else if (executor.work) await executor.work;
                } catch (error) {
                    if (!allowFailure) throw error;
                }
            }
            if (flush) {
                if (this.glExecutor && this.glExecutor.flushFrame) this.glExecutor.flushFrame();
                if (this.d3d9Executor && this.d3d9Executor.flushForCheckpoint)
                    this.d3d9Executor.flushForCheckpoint();
            }
            for (const executor of executors) {
                try {
                    if (executor.checkpointIdle) await executor.checkpointIdle();
                    else if (executor.idle) await executor.idle();
                    const queue = executor.device && executor.device.queue;
                    if (queue && queue.onSubmittedWorkDone) await queue.onSubmittedWorkDone();
                } catch (error) {
                    if (!allowFailure) throw error;
                }
            }
        }

        async waitForSubmittedBatches() {
            // Drain JS continuations/readbacks without inserting a GPU fence for
            // every transport batch. Checkpoint barriers still fence the GPU.
            for (const executor of [this.glExecutor, this.d3d9Executor]) {
                if (!executor) continue;
                if (executor.checkpointIdle) await executor.checkpointIdle();
                else if (executor.idle) await executor.idle();
                else if (executor.work) await executor.work;
            }
            await this.graphicsJournal.waitForSpace();
        }

        // The checkpoint travels in the snapshot as the device's host state
        // (graphics_proxy.js prepare_save/after_restore)
        async prepareSaveState() {
            const emptyWithoutGPU = !!this.failed && !this.hasLiveGraphics();
            await this.waitForIdle(!emptyWithoutGPU, emptyWithoutGPU);
            if (!this.hasLiveGraphics()) {
                await this.discardHistory();
                this.preparedCheckpoint = new Uint8Array(0);
                return { entries: 0, bytes: 0 };
            }
            if (this.failed) throw this.failed;
            const gl = this.glExecutor?.hasCheckpointState?.() ? await rendererSnapshot.capture(this.glExecutor, true) : null;
            const fronts = new Map();
            const add = (key, canvas) => { if (canvas?.layer?.texture) fronts.set(key, canvas.layer.texture); };
            add("gl", this.glCanvas);
            add("d3d9", this.d3d9Canvas);
            for (const [key, canvas] of this.d3d9SwapChainCanvases) add(key, canvas);
            const d3d = this.d3d9Executor?.saveActiveSessionState ? await d3dSnapshot.capture(this.d3d9Executor, fronts) : null;
            if (!gl && !d3d) throw new Error("Live graphics resources cannot be saved by this renderer");
            const display = snapshotCodec.encodeParts({ activeOwner: this.activeOwner, glSurface: this.glSurface,
                d3d9Surface: this.d3d9Surface, d3d9OwnerSessionKey: this.d3d9OwnerSessionKey });
            this.preparedCheckpoint = [checkpointFormat.TAG, checkpointFormat.VERSION, gl, d3d, display];
            const bytes = value => Array.isArray(value) ? value.reduce((sum, child) => sum + bytes(child), 0) :
                value instanceof Uint8Array ? value.byteLength : 0;
            return { entries: 0, bytes: bytes(this.preparedCheckpoint) };
        }

        beginStateRestore() {
            this.restorePrepared = true;
            this.restoreSeen = false;
            this.restoreHadCheckpoint = false;
            this.restoringState = true;
            this.pendingRestore = Promise.resolve();
            this.placeLayers();
        }

        onPCIStateRestored(checkpoint, prepared) {
            ++this.memoryGeneration;
            this.restoreSeen = true;
            this.restoreHadCheckpoint = !!checkpoint?.length;
            this.restoringState = true;
            this.pendingRestore = Promise.resolve().then(() =>
                this.restoreCheckpoint(checkpoint, prepared));
            this.pendingRestore.catch(error =>
                console.error("[v86gl] graphics state restore failed", error));
        }

        async prepareCheckpoint(checkpoint) {
            const parsed = await this.parseCheckpoint(checkpoint);
            if (!parsed) return null;
            if (this.failed || parsed.d3d && !this.d3d9Executor || parsed.gl && !this.glExecutor)
                throw new Error("The graphics resource checkpoint requires WebGPU");
            if (parsed.gl) await this.glExecutor.initialize();
            const gl = parsed.gl ? await rendererSnapshot.prepare(this.glExecutor, parsed.gl) : null;
            try {
                const d3d = parsed.d3d ? await d3dSnapshot.prepare(this.d3d9Executor, parsed.d3d) : null;
                return { gl, d3d, display: parsed.bridge, discard() { gl?.discard(); d3d?.discard(); } };
            } catch (error) { gl?.discard(); throw error; }
        }

        installFrontBuffers(fronts) {
            for (const [key, texture] of fronts) {
                const canvas = key === "gl" ? this.glCanvas : key === "d3d9" ? this.d3d9Canvas : this.d3d9SwapChainCanvases.get(key);
                const layer = canvas?.layer;
                if (!layer) { texture.destroy(); continue; }
                layer.texture?.destroy();
                canvas.width = texture.width;
                canvas.height = texture.height;
                layer.texture = texture;
                layer.textureDevice = this.d3d9Executor.device;
                layer.bindGroup = null;
            }
        }

        async restoreCheckpoint(checkpoint, prepared) {
            const next = prepared === undefined ? await this.prepareCheckpoint(checkpoint) : prepared;
            await this.waitForIdle(false, true);
            let complete = false;
            try {
                if (!next) {
                    this.restoreHadCheckpoint = false;
                    if (this.glExecutor?.hasCheckpointState?.()) this.glExecutor.endOwnerSessions();
                    if (this.d3d9Executor?.resetForReplay) await this.d3d9Executor.resetForReplay();
                    this.hideLayers(true);
                    for (const key of this.d3d9SwapChainCanvases.keys()) this.removeD3D9SwapChain(key);
                    this.d3d9SwapChainSurfaces.clear();
                    this.d3d9OwnerSessionKey = null;
                    this.glSurface = this.emptySurface();
                    this.d3d9Surface = this.emptySurface();
                } else {
                    this.hideLayers(true);
                    if (next.gl) await rendererSnapshot.install(this.glExecutor, next.gl);
                    else if (this.glExecutor?.hasCheckpointState?.()) this.glExecutor.endOwnerSessions();
                    const fronts = next.d3d ? await d3dSnapshot.install(this.d3d9Executor, next.d3d) : new Map();
                    if (!next.d3d) await this.d3d9Executor?.resetForReplay();
                    this.installFrontBuffers(fronts);
                    if (next.gl && !fronts.has("gl")) {
                        this.glExecutor.restorePresentedFrame();
                        this.glExecutor.flushFrame();
                    }
                    const display = next.display;
                    this.activeOwner = display.activeOwner;
                    this.glSurface = display.glSurface;
                    this.d3d9Surface = display.d3d9Surface;
                    this.d3d9OwnerSessionKey = display.d3d9OwnerSessionKey;
                }
                await this.discardHistory();
                await this.waitForIdle(false);
                complete = true;
            } finally {
                this.restoringState = false;
                if (complete) {
                    this.placeLayers();
                    this.compositor.scheduleCompose();
                    this.drainPendingBatches();
                } else {
                    next?.discard();
                    this.hideLayers(true);
                    this.pendingBatches = [];
                }
            }
        }

        async finishStateRestore() {
            if (!this.restoreSeen) this.onPCIStateRestored(null);
            await this.pendingRestore;
            this.restorePrepared = false;
            return { hasGLState: this.restoreHadCheckpoint };
        }

        cancelStateRestore() {
            this.restorePrepared = false;
            this.restoreSeen = false;
            this.restoreHadCheckpoint = false;
            this.restoringState = false;
            this.pendingRestore = Promise.resolve();
            this.placeLayers();
            this.drainPendingBatches();
        }

        drainPendingBatches() {
            const pending = this.pendingBatches.splice(0);
            for (const event of pending) this.pushPCIBatch(event);
        }

        ownerCanvas(owner) {
            if (owner === "d3d9") return this.d3d9Canvas;
            return this.glCanvas;
        }

        ownerSurface(owner) {
            if (owner === "d3d9") return this.d3d9Surface;
            return this.glSurface;
        }

        /* Put a window layer where the guest has its window, in guest desktop
         * pixels, which are the screen canvas's pixels. Nothing shows while
         * state is being restored or the guest shows text. */
        placeLayer(canvas, left, top, width, height, visible) {
            if (!canvas || !canvas.layer) return;
            if (this.destroyed || this.suspended || this.restoringState ||
                    this.options.isGraphical && !this.options.isGraphical())
                visible = false;
            canvas.layer.place(left, top, width, height, visible);
            canvas.layer.setClip(null);
            canvas.layer.setVisibleRegion(null);
        }

        ownerRect(owner) {
            const canvas = this.ownerCanvas(owner);
            const surface = this.ownerSurface(owner);
            // DDSCL_NORMAL exposes the desktop primary. Its Present HWND is
            // merely the application asking for scanout; using that HWND's
            // client rectangle to place the layer shrinks the entire desktop
            // texture into a splash window and makes its logo fill the window.
            // Keep the layer coincident with the v86 desktop and let clipRect
            // reveal only the primary pixels this application actually wrote.
            const desktopPrimary = !!surface.ddDesktopPrimary;
            return {
                left: desktopPrimary ? 0 : (surface.x || 0),
                top: desktopPrimary ? 0 : (surface.y || 0),
                width: surface.displayWidth || surface.width || canvas.width || 1,
                height: surface.displayHeight || surface.height || canvas.height || 1,
            };
        }

        /* The parts of the layer other guest windows leave showing
         * (surface.visibleRegion, from the guest's window-state reports), as
         * fractions of the layer placed at `rect`; null for all of it */
        layerRegion(surface, rect) {
            const region = surface && surface.visibleRegion;
            if (!region || !region.baseWidth || !region.baseHeight || !rect.width || !rect.height)
                return null;
            // The layer is the window's client area, perhaps scaled -- or, for
            // a DirectDraw desktop primary, the whole desktop
            const x = surface.ddDesktopPrimary ?
                v => (region.originX + v - rect.left) / rect.width : v => v / region.baseWidth;
            const y = surface.ddDesktopPrimary ?
                v => (region.originY + v - rect.top) / rect.height : v => v / region.baseHeight;
            return region.rects.map(r => ({ left: x(r.left), top: y(r.top), right: x(r.right), bottom: y(r.bottom) }));
        }

        placeOwner(owner, visible, targetCanvas) {
            const canvas = targetCanvas || this.ownerCanvas(owner);
            if (!canvas) return;
            const surface = this.ownerSurface(owner);
            const rect = this.ownerRect(owner);
            // Covered by other guest windows: shown again when the guest says
            // it is uncovered, whatever is presented meanwhile
            this.placeLayer(canvas, rect.left, rect.top, rect.width, rect.height,
                (visible === undefined ? this.activeOwner === owner : visible) &&
                !(surface && surface.occluded));
            let clip = surface && surface.clipRect;
            // Clip windowed rendering to the guest desktop, preserving any
            // DirectDraw primary clip region as well.
            if (this.screenCanvas && this.screenCanvas.width && this.screenCanvas.height) {
                const w = rect.width, h = rect.height, x = rect.left, y = rect.top;
                const source = clip && clip.baseWidth > 0 && clip.baseHeight > 0 ? clip :
                    { left: 0, top: 0, right: w, bottom: h, baseWidth: w, baseHeight: h };
                clip = {
                    baseWidth: w, baseHeight: h,
                    left: Math.min(w, Math.max(0, -x, source.left / source.baseWidth * w)),
                    top: Math.min(h, Math.max(0, -y, source.top / source.baseHeight * h)),
                    right: Math.max(0, Math.min(w, this.screenCanvas.width - x, source.right / source.baseWidth * w)),
                    bottom: Math.max(0, Math.min(h, this.screenCanvas.height - y, source.bottom / source.baseHeight * h)),
                };
            }
            if (clip && clip.baseWidth > 0 && clip.baseHeight > 0) {
                canvas.layer.setClip({
                    left: Math.max(0, clip.left) / clip.baseWidth,
                    top: Math.max(0, clip.top) / clip.baseHeight,
                    right: Math.min(clip.baseWidth, clip.right) / clip.baseWidth,
                    bottom: Math.min(clip.baseHeight, clip.bottom) / clip.baseHeight,
                });
            }
            canvas.layer.setVisibleRegion(this.layerRegion(surface, rect));
        }

        showOwner(owner) {
            if (this.destroyed || this.suspended) return;
            this.activeOwner = owner;
            const active = this.ownerCanvas(owner);
            for (const canvas of [this.glCanvas, this.d3d9Canvas]) {
                if (canvas && canvas !== active)
                    this.placeLayer(canvas, 0, 0, 0, 0, false);
            }
            this.placeOwner(owner, true);
        }

        placeLayers() {
            if (this.activeOwner) this.placeOwner(this.activeOwner, true);
            for (const surface of this.d3d9SwapChainSurfaces.values())
                this.placeD3D9SwapChain(surface);
        }

        hideLayers(includeSwapChains) {
            for (const canvas of [this.glCanvas, this.d3d9Canvas])
                if (canvas) this.placeLayer(canvas, 0, 0, 0, 0, false);
            this.activeOwner = null;
            if (includeSwapChains) {
                for (const canvas of this.d3d9SwapChainCanvases.values())
                    this.placeLayer(canvas, 0, 0, 0, 0, false);
            }
        }

        d3d9SwapChainKey(surface) {
            return surface.sessionKey || surface.deviceHandle
                ? JSON.stringify([surface.sessionKey || "", surface.deviceHandle || 0, surface.swapChain])
                : surface.swapChain;
        }

        placeD3D9SwapChain(surface) {
            const key = this.d3d9SwapChainKey(surface);
            this.d3d9SwapChainSurfaces.set(key, surface);
            const canvas = this.d3d9SwapChainCanvases.get(key);
            if (!canvas) return;
            // Placed by its own surface alone: the primary window's size,
            // clip and desktop-primary flag are not this window's
            const saved = this.d3d9Surface;
            this.d3d9Surface = { ...this.emptySurface(), ...surface };
            this.placeOwner("d3d9", surface.visible !== false, canvas);
            this.d3d9Surface = saved;
        }

        removeD3D9SwapChain(surface) {
            const handle = typeof surface === "object" ? this.d3d9SwapChainKey(surface) : surface;
            const canvas = this.d3d9SwapChainCanvases.get(handle);
            if (!canvas) return;
            this.d3d9SwapChainCanvases.delete(handle);
            this.d3d9SwapChainSurfaces.delete(handle);
            canvas.layer.destroy();
        }
    }
    global.V86GL_BRIDGE_VERSION = V86GL_BRIDGE_VERSION;
    global.V86GLNetworkBridge = { ownerReleasedRecord };
    global.installV86GLNetworkBridge = function(emulator, canvas, options) {
        return new V86GLNetworkBridge(emulator, canvas, options);
    };
})(typeof window !== "undefined" ? window : globalThis);
