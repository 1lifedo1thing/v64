// Shared by the CPU-side virtio device and the page. An old journal must
// be refused before guest RAM or the destination renderer changes.
(function(global) {
    "use strict";
    const codec = global.GLSnapshotCodec || require("./gl-webgpu/gl_snapshot_codec.js");
    const Journal = global.V86GraphicsJournal || require("./graphics_journal.js").GraphicsJournal;
    const TAG = "v86gl-resources", VERSION = 1;
    const VGS2 = 0x32534756, GLS1 = 0x31534C47;

    function legacyError() {
        const error = new Error("This snapshot depends on an old graphics command journal. Boot the game from its original disks and save it again.");
        error.name = "GraphicsCheckpointPreflightError";
        return error;
    }

    async function verifyEmptyHistory(bytes) {
        if (!bytes.length) return;
        if (bytes.length < 32) throw new Error("Graphics checkpoint is truncated");
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (view.getUint32(0, true) !== VGS2 || view.getUint16(6, true) !== 32 || view.getUint32(8, true) !== bytes.length)
            throw new Error("Invalid graphics checkpoint header");
        switch (view.getUint16(4, true)) {
        case 1: {
            const gl = view.getUint32(12, true), d3d8 = view.getUint32(16, true);
            if (32 + gl + d3d8 !== bytes.length) throw new Error("Invalid graphics checkpoint length");
            if (gl || d3d8) throw legacyError();
            return;
        }
        case 2: {
            const legacy = view.getUint32(12, true), count = view.getUint32(16, true);
            if (legacy > bytes.length - 32) throw new Error("Invalid graphics checkpoint legacy length");
            if (legacy) {
                if (legacy < 32 || view.getUint16(36, true) !== 1) throw new Error("Invalid nested graphics checkpoint version");
                await verifyEmptyHistory(bytes.subarray(32, 32 + legacy));
            }
            let at = 32 + legacy;
            for (let i = 0; i < count; ++i) {
                if (at + 32 > bytes.length) throw new Error("Graphics checkpoint record is truncated");
                if (view.getUint32(at, true) || view.getUint32(at + 24, true) !== 1) throw legacyError();
                at += 32;
            }
            if (at !== bytes.length) throw new Error("Trailing bytes in graphics checkpoint");
            return;
        }
        case 3: case 4: {
            const parsed = Journal.parse(bytes);
            if (parsed.legacy.length) {
                if (parsed.legacy[4] !== 1 || parsed.legacy[5]) throw new Error("Invalid nested graphics checkpoint version");
                await verifyEmptyHistory(parsed.legacy);
            }
            for await (const record of Journal.records(parsed)) if (!record.barrier) throw legacyError();
            return;
        }
        default: throw new Error("Unsupported graphics checkpoint version");
        }
    }

    async function inspect(saved) {
        if (saved === null || saved === undefined || saved instanceof Uint8Array && !saved.length) return null;
        if (Array.isArray(saved)) {
            if (saved.length !== 5 || saved[0] !== TAG || saved[1] !== VERSION ||
                    saved[2] !== null && !Array.isArray(saved[2]) || saved[3] !== null && !Array.isArray(saved[3]) ||
                    saved[2] === null && saved[3] === null)
                throw new Error("Unsupported graphics resource checkpoint");
            const bridge = codec.decodeParts(saved[4]);
            if (!bridge || ![null, "gl", "d3d9"].includes(bridge.activeOwner) || !bridge.glSurface || !bridge.d3d9Surface)
                throw new Error("Invalid graphics display checkpoint");
            return { gl: saved[2], d3d: saved[3], bridge };
        }
        if (!(saved instanceof Uint8Array)) throw new Error("Invalid graphics checkpoint type");
        if (saved.length >= 4 && new DataView(saved.buffer, saved.byteOffset, 4).getUint32(0, true) === GLS1) {
            const wrapper = codec.inspectLegacyWrapper(saved);
            await verifyEmptyHistory(wrapper.history);
            const legacy = codec.decode(saved);
            return { gl: legacy.renderer, d3d: null, bridge: legacy };
        }
        await verifyEmptyHistory(saved);
        return null;
    }

    async function validate(saved) {
        try { await inspect(saved); }
        catch (error) {
            error.name = "GraphicsCheckpointPreflightError";
            throw error;
        }
    }

    const api = { TAG, VERSION, inspect, validate };
    global.V86GraphicsCheckpointFormat = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
