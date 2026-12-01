import { check_response_version } from "./buffer.js";
import { DISK_EXTENT_STATE, ensure_node_fs, node_disk_snapshot_identity } from "./disk_writeback.js";
import { WriteOverlay, OVERLAY_BLOCK_SIZE } from "./image/overlay.js";
import { SHA256 } from "./image/sha256.js";

export const RECORD_DISK_INDEX = 5;
export const RECORD_DISK_DATA = 6;
const DISK_VERSION = 1;
const ENTRY_BYTES = 24;
const DATA = 0, ZERO = 1;
const BASE_CHUNK = 1024 * 1024;
const STRONG_ETAG = /^"[^"\r\n]+"$/;
const blob_hashes = new WeakMap();

async function blob_hash(blob)
{
    if(blob_hashes.has(blob)) return blob_hashes.get(blob);
    const hash = new SHA256();
    try
    {
        for(let at = 0; at < blob.size; at += BASE_CHUNK)
            hash.update(new Uint8Array(await blob.slice(at, at + BASE_CHUNK).arrayBuffer()));
    }
    catch(_) { return null; }
    const digest = hash.hex();
    blob_hashes.set(blob, digest);
    return digest;
}

function fail(name, reason)
{
    throw new Error("The snapshot's disk " + name + ": " + reason);
}

function set_u64(view, at, value)
{
    view.setUint32(at, value >>> 0, true);
    view.setUint32(at + 4, Math.floor(value / 0x100000000), true);
}

function get_u64(view, at)
{
    return view.getUint32(at, true) + view.getUint32(at + 4, true) * 0x100000000;
}

// Each part is already in wire order. A long extent can cross arbitrarily
// many data records while keeping its index to one entry.
class ExtentIndex
{
    constructor(limit)
    {
        this.limit = limit - limit % ENTRY_BYTES;
        this.parts = [];
        this.count = 0;
        this.current = new Uint8Array(0);
        this.view = new DataView(this.current.buffer);
        this.used = 0;
        this.next = -1;
        this.kind = DATA;
    }

    add(start, count, kind)
    {
        if(start === this.next && kind === this.kind)
        {
            const at = this.used - ENTRY_BYTES;
            set_u64(this.view, at + 8, start + count - get_u64(this.view, at));
        }
        else
        {
            if(this.used === this.current.length)
            {
                this.current = new Uint8Array(this.limit);
                this.view = new DataView(this.current.buffer);
                this.parts.push(this.current);
                this.used = 0;
            }
            set_u64(this.view, this.used, start);
            set_u64(this.view, this.used + 8, count);
            this.view.setUint32(this.used + 16, kind, true);
            this.used += ENTRY_BYTES;
            this.count++;
        }
        this.next = start + count;
        this.kind = kind;
    }

    finish()
    {
        if(this.count) this.parts[this.parts.length - 1] = this.current.subarray(0, this.used);
        return this.parts;
    }
}

function* disk_extents(parts)
{
    for(const bytes of parts)
    {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        for(let at = 0; at < bytes.length; at += ENTRY_BYTES)
            yield [get_u64(view, at), get_u64(view, at + 8), view.getUint32(at + 16, true), view.getUint32(at + 20, true)];
    }
}

function equal_block(block, base, offset)
{
    if(!base) return false;
    for(let i = 0; i < block.length; i++) if(block[i] !== base[offset + i]) return false;
    return true;
}

async function http_base(buffer, fresh)
{
    const url = new URL(buffer.filename, globalThis.location?.href).href;
    const read = async (offset, length, etag = null) => {
        try
        {
            const range = `bytes=${offset}-${offset + length - 1}`;
            const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(2500) : undefined;
            const response = await fetch(url, { "headers": { "Range": range }, "signal": signal, "cache": "no-store" });
            if(response.status !== 206 || response.headers.get("Content-Range") !==
                `bytes ${offset}-${offset + length - 1}/${buffer.byteLength}`)
            {
                await response.body?.cancel(undefined);
                return null;
            }
            const actual = response.headers.get("ETag");
            if(!actual || !STRONG_ETAG.test(actual) || etag && actual !== etag)
            {
                await response.body?.cancel(undefined);
                return null;
            }
            const bytes = new Uint8Array(await response.arrayBuffer());
            return bytes.length === length ? { bytes, etag: actual } : null;
        }
        catch(_) { return null; }
    };
    const known = buffer.versions.get(buffer.filename)?.etag;
    const probe = await read(0, Math.min(buffer.byteLength, OVERLAY_BLOCK_SIZE));
    if(known && probe && known !== probe.etag) fail(buffer.disk_name || "RAW", "the base image changed during the session");
    const etag = probe?.etag || (!fresh && STRONG_ETAG.test(known || "") ? known : null);
    if(!etag) return {};
    if(probe)
        check_response_version(buffer.versions, buffer.filename, { getResponseHeader: name => name === "ETag" ? etag : null });
    return { identity: ["etag", url, etag], read: probe ? async (at, length) => (await read(at, length, etag))?.bytes : null,
        // Small remote writes remain in the snapshot to avoid a request per extent.
        minimum_read: 64 * 1024 };
}

async function raw_base(buffer, name, fresh)
{
    if(buffer.file)
    {
        const file = buffer.file;
        const digest = await blob_hash(file);
        const read = async (at, length) => new Uint8Array(await file.slice(at, at + length).arrayBuffer());
        return digest ? { identity: ["sha256", digest], read } : {};
    }
    if(!buffer.filename || buffer.basename || !buffer.byteLength) return {};
    if(typeof process === "undefined" || !process.versions?.node) return http_base(buffer, fresh);
    const fs = await ensure_node_fs();
    const filename = buffer.filename;
    function identity()
    {
        const current = node_disk_snapshot_identity(filename);
        if(current[5] !== buffer.byteLength) fail(name, "the base image changed size");
        return current;
    }
    let saved;
    try { saved = identity(); }
    catch(error) {
        if(error.code === "ENOENT" && !fresh) return { identity: JSON.parse(buffer.snapshot_local_identity || "null") };
        if(error.code === "ENOENT") return {};
        throw error;
    }
    if(buffer.snapshot_local_identity && JSON.stringify(saved) !== buffer.snapshot_local_identity)
        fail(name, "the base image changed during the session");
    buffer.snapshot_local_identity = JSON.stringify(saved);
    return { identity: saved, read: (at, length) => {
        const fd = fs["openSync"](filename, "r");
        try
        {
            const bytes = new Uint8Array(length);
            return fs["readSync"](fd, bytes, 0, length, at) === length ? bytes : null;
        }
        finally { fs["closeSync"](fd); }
    }, verify: () => {
        if(JSON.stringify(identity()) !== buffer.snapshot_local_identity) fail(name, "the base image changed while saving");
    } };
}

async function source_identity(source, fresh)
{
    if(source.inner)
    {
        const parent = await source_identity(source.inner, fresh);
        return source.offset === undefined || !parent ? parent : ["slice", source.offset, source.byteLength, parent];
    }
    if(source.bytes instanceof Uint8Array) return ["sha256", new SHA256().update(source.bytes).hex()];
    if(source.blob)
    {
        const digest = await blob_hash(source.blob);
        return digest ? ["sha256", digest] : null;
    }
    if(source.node && source.url)
    {
        await ensure_node_fs();
        try { return node_disk_snapshot_identity(source.url); }
        catch(_) { return null; }
    }
    const etag = source.version?.etag;
    if(source.url && typeof etag === "string" && STRONG_ETAG.test(etag))
    {
        const base = await http_base({ filename: source.url, byteLength: source.byteLength, disk_name: source.name,
            versions: new Map([[source.url, source.version]]) }, fresh);
        return base.identity || null;
    }
    return null;
}

async function disk_base(name, buffer, disk, fresh = false)
{
    if(disk.kind === "raw") return raw_base(buffer, name, fresh);
    if(disk.kind === "container")
    {
        const sources = new Set();
        for(let reader = buffer.reader; reader; reader = reader.parent)
        {
            sources.add(reader.source);
            for(const extent of reader.extents || []) if(extent.source) sources.add(extent.source);
        }
        const identities = [];
        for(const source of sources) identities.push(await source_identity(source, fresh));
        return { identity: [disk.identity, identities], read: identities.every(Boolean) ?
            (at, length) => new Promise(resolve => {
                const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(2500) : undefined;
                if(signal) signal.addEventListener("abort", () => resolve(undefined), { "once": true });
                disk.read_base(at, length, resolve, signal);
            }) : null,
        };
    }
    return {};
}

function matching_base(kind, saved, current)
{
    if(!current) return false;
    if(kind !== "container") return JSON.stringify(current) === saved;
    try
    {
        const identity = JSON.parse(saved);
        if(!Array.isArray(identity) || identity.length !== 2) return false;
        const [metadata, sources] = identity;
        return JSON.stringify(metadata) === JSON.stringify(current[0]) && Array.isArray(sources) &&
            sources.length === current[1].length && sources.every((source, i) =>
                source === null || JSON.stringify(source) === JSON.stringify(current[1][i]));
    }
    catch(_) { return false; }
}

export async function capture_disk_snapshot(name, buffer, limit)
{
    const disk = buffer.disk_snapshot();
    const { kind, block_size } = disk;
    const size = buffer.byteLength;
    const base = await disk_base(name, buffer, disk);
    const index = new ExtentIndex(limit);
    if(kind === "full")
    {
        if(size) index.add(0, size, DATA);
    }
    else
    {
        const blocks = Float64Array.from(disk.blocks.keys()).sort();
        for(let i = 0; i < blocks.length;)
        {
            const start = blocks[i];
            let end = i + 1;
            while(end < blocks.length && (blocks[end] - start + 1) * block_size <= BASE_CHUNK &&
                blocks[end] - blocks[end - 1] <= 16) end++;
            let original;
            if(base.read && (end - i) * block_size >= (base.minimum_read || 0))
            {
                try { original = await base.read(start * block_size, (blocks[end - 1] - start + 1) * block_size); }
                catch(_) {} // Keep the final bytes when the immutable base is temporarily unreadable.
            }
            for(; i < end; i++)
            {
                const block = disk.get_block(blocks[i]);
                if(equal_block(block, original, (blocks[i] - start) * block_size)) continue;
                index.add(blocks[i], 1, block.some(byte => byte) ? DATA : ZERO);
            }
        }
        base.verify?.();
    }
    return { entry: [name, DISK_VERSION, kind, size, block_size, base.identity ? JSON.stringify(base.identity) : null, index.count],
        parts: index.finish(), disk };
}

export function* disk_snapshot_records(snapshot, limit)
{
    // Always emit an index record, even for an empty overlay. A reader predating
    // this disk subformat rejects that record before it installs any guest state.
    const header = new Uint8Array(8);
    set_u64(new DataView(header.buffer), 0, snapshot.entry[6]);
    yield [RECORD_DISK_INDEX, 0, header];
    let offset = header.length;
    for(const bytes of snapshot.parts)
    {
        yield [RECORD_DISK_INDEX, offset, bytes];
        offset += bytes.length;
    }
    const { block_size, bytes, get_block } = snapshot.disk;
    const chunk_size = limit - limit % block_size;
    for(const [start, count, kind] of disk_extents(snapshot.parts))
    {
        if(kind === ZERO) continue;
        for(let at = 0; at < count * block_size; at += chunk_size)
        {
            const length = Math.min(chunk_size, count * block_size - at);
            const offset = start * block_size + at;
            if(bytes) yield [RECORD_DISK_DATA, offset, bytes.subarray(offset, offset + length)];
            else
            {
                const data = new Uint8Array(length);
                for(let i = 0; i < length; i += block_size) data.set(get_block((offset + i) / block_size), i);
                yield [RECORD_DISK_DATA, offset, data];
            }
        }
    }
}

export async function read_snapshot_disks(directory, attached, reader, limit, detached)
{
    const names = new Set();
    const expected = [];
    for(const [id, entry] of directory.entries())
    {
        if(!Array.isArray(entry) || entry.length !== 7) fail("directory", "invalid extent descriptor");
        const [name, version, kind, size, block_size, identity, count] = entry;
        const buffer = attached.get(name);
        const expected_block_size = kind === "full" ? 1 : kind === "raw" || kind === "container" ? OVERLAY_BLOCK_SIZE : 0;
        if(typeof name !== "string" || names.has(name) || version !== DISK_VERSION ||
            !expected_block_size || block_size !== expected_block_size || !Number.isSafeInteger(size) || size < 0 ||
            !Number.isSafeInteger(count) || count < 0 || count > Number.MAX_SAFE_INTEGER / ENTRY_BYTES ||
            count > (kind === "full" ? Number(size > 0) : Math.floor(size / block_size)) ||
            (identity !== null && typeof identity !== "string")) fail(name, "invalid extent descriptor");
        names.add(name);
        if(detached.has(id))
        {
            expected.push({ name, kind, size, block_size, count, budget: size });
            continue;
        }
        if(buffer?.writeback) fail(name, "has its changes in memory and they are not written into a persistent image");
        if(!buffer?.disk_snapshot) fail(name, "requires a matching in-memory disk backend");
        const disk = buffer.disk_snapshot();
        if(kind === "container" && disk.kind !== kind)
            fail(name, "is a disk image in a container format, this machine's is RAW");
        if(kind !== "container" && disk.kind === "container")
            fail(name, "is a RAW image, this machine's is a container format");
        if(kind !== disk.kind || block_size !== disk.block_size || size !== buffer.byteLength)
            fail(name, "disk format, capacity or block size differs");
        const base = identity === null ? {} : await disk_base(name, buffer, disk, true);
        if(identity !== null && !matching_base(kind, identity, base.identity) ||
            kind === "container" && identity === null) fail(name, "is of another image (base or parent identity differs)");
        expected.push({ name, buffer, kind, size, block_size, count, budget: disk.limit ?? size, verify: base.verify });
    }
    const result = [];
    for(const [id, disk] of expected.entries())
    {
        const { name, buffer, kind, size, block_size, count, budget } = disk;
        const header = (await reader.record(RECORD_DISK_INDEX, id, 0, 8)).data;
        if(get_u64(new DataView(header.buffer, header.byteOffset, header.byteLength), 0) !== count)
            fail(name, "extent count differs");
        const parts = [], index_chunk = limit - limit % ENTRY_BYTES;
        for(let at = 0; at < count * ENTRY_BYTES; at += index_chunk)
        {
            const length = Math.min(index_chunk, count * ENTRY_BYTES - at);
            const { data } = await reader.record(RECORD_DISK_INDEX, id, 8 + at, length);
            parts.push(data.slice());
        }
        let previous_end = 0, total = 0;
        for(const [start, blocks, type, reserved] of disk_extents(parts))
        {
            if(!Number.isSafeInteger(start) || !Number.isSafeInteger(blocks) || start < previous_end || !blocks ||
                blocks > Math.floor(size / block_size) - start || reserved || type > ZERO ||
                kind === "full" && (start !== 0 || blocks !== size || type !== DATA)) fail(name, "invalid extent range");
            previous_end = start + blocks;
            total += blocks * block_size;
        }
        if(total > budget || kind === "full" && total !== size) fail(name, "extent coverage exceeds the disk budget or is incomplete");
        const staged = !buffer ? null : kind === "full" ? new Uint8Array(size) : new WriteOverlay(size, budget, name);
        const chunk_size = limit - limit % block_size;
        for(const [start, blocks, type] of disk_extents(parts))
        {
            const offset = start * block_size, length = blocks * block_size;
            if(type === ZERO) staged?.append_snapshot(offset, length, null);
            else for(let at = 0; at < length; at += chunk_size)
            {
                const size = Math.min(chunk_size, length - at);
                const { data } = await reader.record(RECORD_DISK_DATA, id, offset + at, size);
                if(!staged) continue;
                if(kind === "full") staged.set(data, offset + at);
                else staged.append_snapshot(offset + at, size, data);
            }
        }
        disk.verify?.();
        result.push(staged ? [DISK_EXTENT_STATE, buffer, staged] : null);
    }
    return result;
}
