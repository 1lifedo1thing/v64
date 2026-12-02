import { h } from "./lib.js";
import { STATE_MAX_SINGLE_BUFFER } from "./const.js";
import { dbg_assert } from "./log.js";
import { CPU } from "./cpu.js";
import { check_no_disk_holds } from "./block_backend.js";
import { STATE_MAGIC, is_state_stream } from "./state_format.js";
import { resolve_virtio_devices_state } from "./virtio_devices.js";
import { DISK_EXTENT_STATE, disk_buffers } from "./disk_writeback.js";
import { capture_disk_snapshot, disk_snapshot_records, read_snapshot_disks } from "./disk_snapshot.js";

// Version 8 (and the stream's 9): the NE2000 and the SB16 are plugins
// (docs/plan/modern-pc-devices-plan.md M1), their slots tagged. Versions 6 and 7,
// from before, are read too: their untagged state[59] and state[61] are the
// NE2000's and the SB16's own states, which their plugins read as they are
// (src/device_plugin.js). An older v86 refuses 8 and 9 ("Version mismatch")
// rather than read the tagged slots as registers. Formats 6 and 8 are the
// legacy single-buffer files. Odd versions use the same reader for a file or a buffer.
const LEGACY_VERSIONS_READ = [6, 8];
const STATE_INDEX_MAGIC = 0;
const STATE_INDEX_VERSION = 1;
const STATE_INDEX_TOTAL_LEN = 2;
const STATE_INDEX_INFO_LEN = 3;
const STATE_INFO_BLOCK_START = 16;

const ZSTD_MAGIC = 0xFD2FB528;

/** @constructor */
function StateLoadError(msg)
{
    this.message = msg;
}
StateLoadError.prototype = new Error;

const CONSTRUCTOR_TABLE = {
    "Map": Map,
    "Uint8Array": Uint8Array,
    "Int8Array": Int8Array,
    "Uint16Array": Uint16Array,
    "Int16Array": Int16Array,
    "Uint32Array": Uint32Array,
    "Int32Array": Int32Array,
    "Float32Array": Float32Array,
    "Float64Array": Float64Array,
};

function save_object(obj, saved_buffers, save_disk)
{
    if(typeof obj !== "object" || obj === null)
    {
        dbg_assert(typeof obj !== "function");
        return obj;
    }

    if(Array.isArray(obj))
    {
        return obj.map(x => save_object(x, saved_buffers, save_disk));
    }

    if(obj instanceof Map)
    {
        return {
            "__state_type__": "Map",
            "args": Array.from(obj.entries()).map(([k, v]) => [
                save_object(k, saved_buffers, save_disk),
                save_object(v, saved_buffers, save_disk),
            ]),
        };
    }

    if(obj.constructor === Object)
    {
        console.log(obj);
        dbg_assert(obj.constructor !== Object, "Expected non-object");
    }

    if(obj.BYTES_PER_ELEMENT)
    {
        // Uint8Array, etc.
        var buffer = new Uint8Array(obj.buffer, obj.byteOffset, obj.length * obj.BYTES_PER_ELEMENT);

        const constructor = obj.constructor.name.replace("bound ", "");

        dbg_assert(CONSTRUCTOR_TABLE[constructor]);

        return {
            "__state_type__": constructor,
            "buffer_id": saved_buffers.push(buffer) - 1,
        };
    }

    if(DEBUG && !obj.get_state)
    {
        console.log("Object without get_state: ", obj);
    }

    const disk = save_disk(obj);
    if(disk) return disk;
    var state = obj.get_state();
    var result = [];

    for(var i = 0; i < state.length; i++)
    {
        var value = state[i];

        dbg_assert(typeof value !== "function");

        result[i] = save_object(value, saved_buffers, save_disk);
    }

    return result;
}

function restore_buffers(obj, buffers, disks = [])
{
    if(typeof obj !== "object" || obj === null)
    {
        dbg_assert(typeof obj !== "function");
        return obj;
    }

    if(Array.isArray(obj))
    {
        if(obj[0] === DISK_EXTENT_STATE) return disks[obj[1]];
        for(let i = 0; i < obj.length; i++)
        {
            obj[i] = restore_buffers(obj[i], buffers, disks);
        }

        return obj;
    }

    const type = obj["__state_type__"];
    dbg_assert(type !== undefined);

    const constructor = CONSTRUCTOR_TABLE[type];
    dbg_assert(constructor, "Unkown type: " + type);

    if(obj["args"] !== undefined) {
        return new constructor(restore_buffers(obj["args"], buffers, disks));
    }

    const buffer = buffers[obj["buffer_id"]];
    return new constructor(buffer);
}

/** @param {CPU} cpu */
export async function save_state(cpu)
{
    const chunks = [];
    let size = 0;
    for await (const chunk of create_state_stream(cpu))
    {
        size += chunk.byteLength;
        if(size > STATE_MAX_SINGLE_BUFFER)
            throw new RangeError("The snapshot is larger than a single-buffer snapshot can be (2 GiB): use save_state_stream");
        chunks.push(chunk);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for(const chunk of chunks)
    {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes.buffer;
}

function legacy_info_size(header, total = undefined)
{
    if(header.length < STATE_INFO_BLOCK_START) throw new StateLoadError("Invalid snapshot header length");
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    const magic = view.getUint32(4 * STATE_INDEX_MAGIC, true);
    const version = view.getUint32(4 * STATE_INDEX_VERSION, true);
    if(magic !== STATE_MAGIC) throw new StateLoadError("Invalid header: " + h(magic));
    if(!LEGACY_VERSIONS_READ.includes(version)) throw new StateLoadError("Version mismatch: dump=" + version + " we=" + STREAM_VERSION);
    const stored = view.getUint32(4 * STATE_INDEX_TOTAL_LEN, true);
    if(total !== undefined && stored !== total) throw new StateLoadError("Length doesn't match header: real=" + total + " header=" + stored);
    const length = view.getUint32(4 * STATE_INDEX_INFO_LEN, true);
    if(length > stored - STATE_INFO_BLOCK_START) throw new StateLoadError("Invalid info block length: " + length);
    return length;
}

function zstd_state_source(cpu, bytes)
{
    let context = 0, position = 0;
    function open()
    {
        if(context) cpu.zstd_free_ctx(context);
        context = cpu.zstd_create_ctx(bytes.length);
        if(!context) throw new StateLoadError("Could not allocate compressed snapshot reader");
        new Uint8Array(cpu.wasm_memory.buffer, cpu.zstd_get_src_ptr(context) >>> 0, bytes.length).set(bytes);
        position = 0;
    }
    function take(length, keep)
    {
        if(!length) return new Uint8Array(0);
        const pointer = cpu.zstd_read(context, length) >>> 0;
        if(!pointer) throw new StateLoadError("Invalid or truncated compressed snapshot");
        position += length;
        try { return keep ? new Uint8Array(cpu.wasm_memory.buffer, pointer, length).slice() : null; }
        finally { cpu.zstd_read_free(pointer, length); }
    }
    open();
    return {
        take,
        read(offset, length)
        {
            if(offset < position) open();
            while(position < offset) take(Math.min(offset - position, STATE_STREAM_CHUNK_SIZE), false);
            return take(length, true);
        },
        size() { return cpu.wm.exports["zstd_content_size"]?.(context) >>> 0; },
        close() { if(context) cpu.zstd_free_ctx(context); },
    };
}

async function preflight_host_state(cpu, state)
{
    const devices = cpu.devices.virtio_devices || [];
    const entries = resolve_virtio_devices_state(devices, state[92]);
    const host_states = Object.create(null);
    for(const device of devices)
    {
        const value = entries.get(device.name)?.[3];
        const validate = device.descriptor["validate_host_state"];
        if(validate) await validate(value);
        if(value !== undefined) host_states[device.name] = value;
    }
    if(cpu.snapshot_host_preflight) await cpu.snapshot_host_preflight(host_states);
}

async function install_legacy_state(cpu, state)
{
    cpu.validate_state(state);
    const release = await cpu.prepare_device_state?.(state);
    try
    {
        await preflight_host_state(cpu, state);
        cpu.set_state(state);
    }
    finally { release?.(); }
}

/** @param {CPU} cpu @param {!ArrayBuffer} input */
export async function restore_state(cpu, input)
{
    const bytes = new Uint8Array(input);
    if(bytes.length < 4) throw new StateLoadError("Invalid snapshot length: " + bytes.length);
    if(is_state_stream(bytes))
        return restore_state_stream(cpu, { "size": bytes.length, "read": (offset, length) => bytes.subarray(offset, offset + length) });
    const read_info = data => JSON.parse(new TextDecoder().decode(data));
    const align = size => Math.ceil(size / 4) * 4;
    if(new DataView(bytes.buffer).getUint32(0, true) === ZSTD_MAGIC)
    {
        const decoder = zstd_state_source(cpu, bytes);
        try
        {
            const header = decoder.take(STATE_INFO_BLOCK_START, true);
            if(is_state_stream(header))
            {
                const size = decoder.size();
                if(size < STREAM_HEADER_SIZE || size > STATE_MAX_SINGLE_BUFFER)
                    stream_error("outer Zstandard frame needs a known decoded size within the single-buffer limit");
                return await restore_state_stream(cpu, { "size": size, "read": decoder.read });
            }
            const length = legacy_info_size(header);
            const info = read_info(decoder.take(length, true));
            const buffers = [];
            let position = STATE_INFO_BLOCK_START + length;
            for(const buffer_info of info["buffer_infos"])
            {
                const start = align(position);
                decoder.take(start - position, false);
                const buffer = new Uint8Array(buffer_info.length);
                for(let at = 0; at < buffer.length; at += STATE_STREAM_CHUNK_SIZE)
                    buffer.set(decoder.take(Math.min(STATE_STREAM_CHUNK_SIZE, buffer.length - at), true), at);
                buffers.push(buffer.buffer);
                position = start + buffer.length;
            }
            await install_legacy_state(cpu, restore_buffers(info["state"], buffers));
        }
        finally { decoder.close(); }
    }
    else
    {
        const length = legacy_info_size(bytes, bytes.length);
        const info = read_info(bytes.subarray(STATE_INFO_BLOCK_START, STATE_INFO_BLOCK_START + length));
        const start = align(STATE_INFO_BLOCK_START + length);
        const buffers = info["buffer_infos"].map(buffer_info => {
            const offset = start + buffer_info.offset;
            return bytes.buffer.slice(offset, offset + buffer_info.length);
        });
        await install_legacy_state(cpu, restore_buffers(info["state"], buffers));
    }
}

// Versions 7/9 used fixed-size raw records. Version 11 bounds each record's
// encoded and decoded lengths, supports Zstandard, and requires a commit footer.
export const STATE_STREAM_CHUNK_SIZE = 1024 * 1024;
const STREAM_VERSION = 11;
const STREAM_VERSIONS_READ = [7, 9, STREAM_VERSION];
const STREAM_HEADER_SIZE = 32;
const LEGACY_RECORD_SIZE = 20;
const STREAM_RECORD_SIZE = 32;
const STREAM_RAM_CHUNK = STATE_STREAM_CHUNK_SIZE - 4096;
const STREAM_INFO_LIMIT = 16 * 1024 * 1024;

const RECORD_BUFFER = 1, RECORD_RAM = 2, RECORD_EXTENDED = 3, RECORD_BITMAP = 4;
const CODEC_RAW = 0, CODEC_ZSTD = 1;
const STREAM_COMMIT = 0x54494D43; // CMIT
const STREAM_FOOTER_SIZE = 32;
const PAGE_SIZE = 4096;

function stream_error(message)
{
    throw new StateLoadError("Invalid snapshot stream: " + message);
}

// CRC-32 (IEEE, as zlib's), slicing-by-16: 16 tables, 16 bytes a step read as
// four little-endian words, five times as fast as a byte a step (which made
// about half the time of saving a snapshot of gigabytes)
const STREAM_CRC_TABLE = new Int32Array(16 * 256);
for(let i = 0; i < 256; i++)
{
    let value = i;
    for(let bit = 0; bit < 8; bit++) value = value >>> 1 ^ (value & 1 ? 0xEDB88320 : 0);
    STREAM_CRC_TABLE[i] = value;
}
for(let i = 256; i < 16 * 256; i++)
{
    const previous = STREAM_CRC_TABLE[i - 256];
    STREAM_CRC_TABLE[i] = previous >>> 8 ^ STREAM_CRC_TABLE[previous & 255];
}
function stream_crc(bytes, seed = 0)
{
    const table = STREAM_CRC_TABLE, length = bytes.length;
    let crc = ~seed, i = 0;
    // byte by byte up to a word boundary, then 16 bytes a step, then the rest
    for(const head = Math.min(length, -bytes.byteOffset & 3); i < head; i++) crc = crc >>> 8 ^ table[(crc ^ bytes[i]) & 255];
    const count = (length - i) >> 4 << 2;
    if(count)
    {
        const words = new Int32Array(bytes.buffer, bytes.byteOffset + i, count);
        for(let w = 0; w < count; w += 4)
        {
            const a = crc ^ words[w], b = words[w + 1], c = words[w + 2], d = words[w + 3];
            crc = table[3840 + (a & 255)] ^ table[3584 + (a >>> 8 & 255)] ^ table[3328 + (a >>> 16 & 255)] ^ table[3072 + (a >>> 24)] ^
                table[2816 + (b & 255)] ^ table[2560 + (b >>> 8 & 255)] ^ table[2304 + (b >>> 16 & 255)] ^ table[2048 + (b >>> 24)] ^
                table[1792 + (c & 255)] ^ table[1536 + (c >>> 8 & 255)] ^ table[1280 + (c >>> 16 & 255)] ^ table[1024 + (c >>> 24)] ^
                table[768 + (d & 255)] ^ table[512 + (d >>> 8 & 255)] ^ table[256 + (d >>> 16 & 255)] ^ table[d >>> 24];
        }
        i += count * 4;
    }
    for(; i < length; i++) crc = crc >>> 8 ^ table[(crc ^ bytes[i]) & 255];
    return (crc ^ -1) >>> 0;
}

function snapshot_codec(cpu, encode)
{
    const wasm = cpu.wm.exports;
    // A caller can supply its own older core. It can still write raw records.
    if(!wasm["snapshot_zstd_create"]) return null;
    const context = wasm["snapshot_zstd_create"](+encode);
    if(!context) throw new Error("Could not allocate snapshot compression workspace");
    const input = wasm["snapshot_zstd_input"](context) >>> 0;
    const output = wasm["snapshot_zstd_output"](context) >>> 0;
    return {
        transform(bytes, raw_length)
        {
            new Uint8Array(cpu.wasm_memory.buffer, input, bytes.length).set(bytes);
            const length = encode ? wasm["snapshot_zstd_encode"](context, bytes.length) :
                wasm["snapshot_zstd_decode"](context, bytes.length, raw_length);
            if(!length) stream_error(encode ? "Zstandard encoding" : "Zstandard frame/decoded length");
            return new Uint8Array(cpu.wasm_memory.buffer, output, length);
        },
        close() { wasm["snapshot_zstd_destroy"](context); },
    };
}

function set_stream_u64(view, at, value)
{
    view.setUint32(at, value >>> 0, true);
    view.setUint32(at + 4, Math.floor(value / 0x100000000), true);
}

function stream_u64(view, at)
{
    const value = view.getUint32(at + 4, true) * 0x100000000 + view.getUint32(at, true);
    if(!Number.isSafeInteger(value)) stream_error("64-bit value exceeds safe index range");
    return value;
}

function stream_record(kind, id, offset, data, codec)
{
    const compressed = codec ? codec.transform(data, data.length) : data;
    const use_zstd = compressed.length < data.length;
    const payload = use_zstd ? compressed : data;
    const bytes = new Uint8Array(STREAM_RECORD_SIZE + payload.length);
    const words = new DataView(bytes.buffer);
    words.setUint32(0, kind, true);
    words.setUint32(4, id, true);
    set_stream_u64(words, 8, offset);
    words.setUint32(16, data.length, true);
    words.setUint32(20, payload.length, true);
    words.setUint32(24, use_zstd ? CODEC_ZSTD : CODEC_RAW, true);
    words.setUint32(28, stream_crc(data), true);
    bytes.set(payload, STREAM_RECORD_SIZE);
    return bytes;
}

function make_page_bitmap(pages, is_zero)
{
    const bitmap = new Uint8Array(Math.ceil(pages / 8));
    let packed = 0;
    for(let page = 0; page < pages; page++)
    {
        if(!is_zero(page))
        {
            bitmap[page >> 3] |= 1 << (page & 7);
            packed += PAGE_SIZE;
        }
    }
    return { bitmap, packed };
}

function page_is_present(bitmap, page)
{
    return bitmap[page >> 3] & 1 << (page & 7);
}

// Locate the saved scanout backing through the tagged graphics device
// schemas. Resource contents remain independent of their guest backing.
function display_buffers(state)
{
    const result = new Set();
    const display = [state[52], state[12]].find(slot => Array.isArray(slot) && slot[0] === "graphics_adapter");
    if(!display) return result;
    const name = display[2], device = display[3];
    const add = node => { if(Number.isInteger(node?.["buffer_id"])) result.add(node["buffer_id"]); };
    if(name === "bochs_vga") add(device[39]);
    else if(name === "geforce_6800") add(device[2]?.[39]);
    else if(name === "vmware_svga" || name === "virtio_gpu") add(device[3]?.[39]);
    if(name === "virtio_gpu")
    {
        for(const resource of device[5]) add(resource[4]);
    }
    return result;
}

function graphics_proxy_buffers(state)
{
    const devices = state[92];
    const checkpoint = Array.isArray(devices) && devices[0] === "virtio_devices" ?
        devices.find(entry => Array.isArray(entry) && entry[0] === "v86gl")?.[3] : null;
    const ids = new Set();
    const add = node => {
        if(Array.isArray(node)) node.forEach(add);
        else if(Number.isInteger(node?.["buffer_id"])) ids.add(node["buffer_id"]);
    };
    if(Array.isArray(checkpoint) && checkpoint[0] === "v86gl-resources") add(checkpoint);
    return ids;
}

function capture_sparse_buffer(bytes)
{
    if(!bytes.length || bytes.length % PAGE_SIZE || bytes.byteOffset % 4) return null;
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    return make_page_bitmap(bytes.length / PAGE_SIZE, page => {
        const end = (page + 1) * (PAGE_SIZE / 4);
        for(let at = end - PAGE_SIZE / 4; at < end; at++) if(words[at]) return false;
        return true;
    });
}

function* packed_chunks(bitmap, packed, read_page)
{
    let page = 0;
    for(let offset = 0; offset < packed; offset += STREAM_RAM_CHUNK)
    {
        const data = new Uint8Array(Math.min(STREAM_RAM_CHUNK, packed - offset));
        for(let at = 0; at < data.length; at += PAGE_SIZE)
        {
            while(!page_is_present(bitmap, page)) page++;
            data.set(read_page(page++), at);
        }
        yield data;
    }
}

// A generator supplies the same records to the stream and single-buffer
// APIs. An awaited sink (including the CPU Worker) owns only one record at a time.
async function* create_state_stream(cpu)
{
    check_no_disk_holds(cpu);
    const codec = snapshot_codec(cpu, true);
    try
    {
        const memory_size = cpu.memory_size[0] >>> 0;
        if(memory_size > cpu.mem8.length || memory_size % PAGE_SIZE) stream_error("RAM size");
        const ram = make_page_bitmap(memory_size / PAGE_SIZE, page => cpu.is_memory_zeroed(page * PAGE_SIZE, PAGE_SIZE));
        const extended = cpu.extended_store;
        if(extended) cpu.flush_extended_memory();
        const high = extended ? make_page_bitmap(extended.pages, page => extended.is_zero(page)) : null;
        const state = cpu.get_state(true);
        state[77] = null;
        state[78] = ram.bitmap;
        state[99] = high ? high.bitmap : null;
        const buffers = [], disks = [], ids = new Map();
        const names = new Map(disk_buffers(cpu).map(([name, buffer]) => [buffer, name]));
        const tree = save_object(state, buffers, buffer => {
            if(!names.has(buffer) || !buffer.disk_snapshot || buffer.writeback) return null;
            if(!ids.has(buffer)) ids.set(buffer, disks.push([names.get(buffer), buffer]) - 1);
            return [DISK_EXTENT_STATE, ids.get(buffer)];
        });
        const payload_limit = STATE_STREAM_CHUNK_SIZE - STREAM_RECORD_SIZE;
        const snapshots = [];
        for(const [name, buffer] of disks) snapshots.push(await capture_disk_snapshot(name, buffer, payload_limit));
        const display = display_buffers(tree);
        const proxy = graphics_proxy_buffers(tree);
        const sparse = new Map();
        for(const id of display)
        {
            const pages = capture_sparse_buffer(buffers[id]);
            if(pages) sparse.set(id, pages);
        }
        const manifest = new TextEncoder().encode(JSON.stringify({
            "state": tree,
            "buffers": buffers.map(buffer => buffer.length),
            "extended_pages": high ? high.packed / PAGE_SIZE : 0,
            "sparse_buffers": Array.from(sparse, ([id, pages]) => [id, pages.packed]),
            "disks": snapshots.length ? snapshots.map(snapshot => snapshot.entry) : undefined,
        }));
        if(manifest.length > STREAM_INFO_LIMIT || buffers.length > 65536) stream_error("manifest too large");
        const header = new Uint8Array(STREAM_HEADER_SIZE);
        const words = new DataView(header.buffer);
        [STATE_MAGIC, STREAM_VERSION, STATE_STREAM_CHUNK_SIZE, manifest.length, buffers.length,
            memory_size, ram.packed, stream_crc(manifest)].forEach((value, index) => words.setUint32(index * 4, value, true));
        let total = STREAM_HEADER_SIZE + manifest.length, count = 0, digest = stream_crc(header);
        yield header;
        for(let offset = 0; offset < manifest.length; offset += STATE_STREAM_CHUNK_SIZE)
            yield manifest.slice(offset, offset + STATE_STREAM_CHUNK_SIZE);

        const record = (kind, id, offset, data, compress = false) => {
            const bytes = stream_record(kind, id, offset, data, compress ? codec : null);
            total += bytes.length;
            count++;
            digest = stream_crc(bytes.subarray(0, STREAM_RECORD_SIZE), digest);
            return bytes;
        };
        for(const [id, snapshot] of snapshots.entries())
            for(const [kind, offset, bytes] of disk_snapshot_records(snapshot, payload_limit))
                yield record(kind, id, offset, bytes, true);
        for(const [id, pages] of sparse)
            for(let offset = 0; offset < pages.bitmap.length; offset += payload_limit)
                yield record(RECORD_BITMAP, id, offset, pages.bitmap.subarray(offset, offset + payload_limit), true);
        for(let id = 0; id < buffers.length; id++)
        {
            const buffer = buffers[id], pages = sparse.get(id);
            if(pages)
            {
                let offset = 0;
                for(const data of packed_chunks(pages.bitmap, pages.packed, page => buffer.subarray(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)))
                {
                    yield record(RECORD_BUFFER, id, offset, data, true);
                    offset += data.length;
                }
            }
            else
            {
                for(let offset = 0; offset < buffer.length; offset += payload_limit)
                    yield record(RECORD_BUFFER, id, offset, buffer.subarray(offset, offset + payload_limit), display.has(id) || proxy.has(id));
            }
        }
        let offset = 0;
        for(const data of packed_chunks(ram.bitmap, ram.packed, page => cpu.mem8.subarray(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)))
        {
            yield record(RECORD_RAM, 0, offset, data, true);
            offset += data.length;
        }
        if(high)
        {
            offset = 0;
            for(const data of packed_chunks(high.bitmap, high.packed, page => extended.page(page)))
            {
                yield record(RECORD_EXTENDED, 0, offset, data, true);
                offset += data.length;
            }
        }
        const footer = new Uint8Array(STREAM_FOOTER_SIZE);
        const commit = new DataView(footer.buffer);
        commit.setUint32(0, STREAM_COMMIT, true);
        commit.setUint32(4, STREAM_VERSION, true);
        set_stream_u64(commit, 8, count);
        set_stream_u64(commit, 16, total + footer.length);
        commit.setUint32(24, digest, true);
        commit.setUint32(28, stream_crc(footer.subarray(0, 28)), true);
        yield footer;
    }
    finally { codec?.close(); }
}

export async function save_state_stream(cpu, write)
{
    if(typeof write !== "function") throw new TypeError("Snapshot writer must be a function");
    for await (const chunk of create_state_stream(cpu)) await write(chunk);
}

export function state_stream_source(source)
{
    if(typeof Blob !== "undefined" && source instanceof Blob)
    {
        return { "size": source.size,
            "read": async (offset, length) => new Uint8Array(await source.slice(offset, offset + length).arrayBuffer()) };
    }
    if(!source || !Number.isSafeInteger(source["size"]) || source["size"] < STREAM_HEADER_SIZE ||
        typeof source["read"] !== "function") throw new TypeError("Snapshot source requires size and read(offset, length)");
    return source;
}

async function stream_read(source, offset, length)
{
    if(length < 0 || offset < 0 || length > STATE_STREAM_CHUNK_SIZE || offset + length > source["size"]) stream_error("truncated record");
    const bytes = await source["read"](offset, length);
    if(!(bytes instanceof Uint8Array) || bytes.length !== length) stream_error("short read");
    return bytes;
}

function validate_stream_tree(obj, buffers, disks, disk_refs, depth = 0)
{
    if(depth > 256) stream_error("state nesting");
    if(obj === null || typeof obj !== "object") return;
    if(Array.isArray(obj))
    {
        if(obj[0] === DISK_EXTENT_STATE)
        {
            const id = obj[1];
            if(obj.length !== 2 || !Number.isInteger(id) || id < 0 || id >= disks) stream_error("disk extent reference");
            disk_refs.set(id, disk_refs.has(id) ? null : obj);
            return;
        }
        for(const child of obj) validate_stream_tree(child, buffers, disks, disk_refs, depth + 1);
        return;
    }
    const type = obj["__state_type__"];
    if(type === "Map" && Array.isArray(obj["args"]))
    {
        validate_stream_tree(obj["args"], buffers, disks, disk_refs, depth + 1);
        return;
    }
    const constructor = CONSTRUCTOR_TABLE[type], id = obj["buffer_id"];
    if(!Object.prototype.hasOwnProperty.call(CONSTRUCTOR_TABLE, type) || type === "Map" ||
        !Number.isInteger(id) || id < 0 || id >= buffers.length ||
        buffers[id] % constructor.BYTES_PER_ELEMENT) stream_error("typed buffer reference");
}

// AHCI and USB report a removed drive to the restored guest. If its saved
// extent is used only by that drive, check the records without installing it.
function detached_snapshot_disks(cpu, state, references)
{
    const detached = new Set();
    const discard = ref => {
        if(Array.isArray(ref) && ref[0] === DISK_EXTENT_STATE && references.get(ref[1]) === ref)
            detached.add(ref[1]);
    };
    for(const port of cpu.devices.ahci?.ports || [])
    {
        if(!port.device) discard(state[101]?.[3]?.[port.number]?.[17]?.[28]);
    }
    if(cpu.devices.usb && Array.isArray(state[108]))
    {
        for(const disk of state[108])
        {
            if(Array.isArray(disk) && !cpu.usb_disks?.has(disk[0])) discard(disk[1]);
        }
    }
    return detached;
}

function validate_bitmap(bitmap, pages, packed, section)
{
    if(!(bitmap instanceof Uint8Array) || bitmap.length !== Math.ceil(pages / 8))
        stream_error(section + " bitmap size");
    let count = 0;
    for(let page = 0; page < bitmap.length * 8; page++)
    {
        if(!page_is_present(bitmap, page)) continue;
        if(page >= pages) stream_error(section + " bitmap beyond limit");
        count++;
    }
    if(count * PAGE_SIZE !== packed) stream_error(section + " bitmap count");
}

function stream_reader(source, position, header, modern, codec)
{
    let digest = stream_crc(header), count = 0;
    // Small compressed records share a bounded read window. Its contents
    // are discarded on rewind so the second pass can detect source changes.
    let window_at = 0, window = new Uint8Array(0);
    const read = async (offset, length) => {
        if(!modern) return stream_read(source, offset, length);
        if(offset < window_at || offset + length > window_at + window.length)
        {
            window_at = offset;
            window = await stream_read(source, offset, Math.min(STATE_STREAM_CHUNK_SIZE, source["size"] - offset));
        }
        if(offset + length > window_at + window.length) stream_error("truncated record");
        return window.subarray(offset - window_at, offset - window_at + length);
    };
    return {
        get position() { return position; },
        rewind(to)
        {
            position = to;
            window = new Uint8Array(0);
        },
        async record(kind, id, offset, length)
        {
            if(!modern)
            {
                const bytes = await read(position, LEGACY_RECORD_SIZE + length);
                const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                const high_offset = kind === RECORD_EXTENDED ? Math.floor(offset / 0x100000000) : id;
                const checksum = view.getUint32(16 + length, true);
                if(view.getUint32(0, true) !== kind || view.getUint32(4, true) !== high_offset ||
                    view.getUint32(8, true) !== (offset >>> 0) || view.getUint32(12, true) !== length ||
                    checksum !== stream_crc(bytes.subarray(0, 16 + length))) stream_error("record/checksum");
                position += bytes.length;
                return { data: bytes.subarray(16, 16 + length), checksum };
            }
            const bytes = await read(position, STREAM_RECORD_SIZE);
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const encoded = view.getUint32(20, true);
            const encoding = view.getUint32(24, true);
            const crc = view.getUint32(28, true);
            if(view.getUint32(0, true) !== kind || view.getUint32(4, true) !== id || stream_u64(view, 8) !== offset ||
                view.getUint32(16, true) !== length || !encoded || encoded > length ||
                (encoding === CODEC_RAW ? encoded !== length : encoding !== CODEC_ZSTD || encoded === length))
                stream_error("record/codec/length");
            digest = stream_crc(bytes, digest);
            const checksum = stream_crc(bytes);
            const payload = await read(position + STREAM_RECORD_SIZE, encoded);
            if(encoding === CODEC_ZSTD && !codec) stream_error("Zstandard decoder unavailable");
            const data = encoding === CODEC_ZSTD ? codec.transform(payload, length) : payload;
            if(stream_crc(data) !== crc) stream_error("record checksum");
            position += STREAM_RECORD_SIZE + encoded;
            count++;
            return { data, checksum };
        },
        async check_commit()
        {
            if(!modern) return;
            const bytes = await read(position, STREAM_FOOTER_SIZE);
            const footer = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            if(footer.getUint32(0, true) !== STREAM_COMMIT || footer.getUint32(4, true) !== STREAM_VERSION ||
                stream_u64(footer, 8) !== count || stream_u64(footer, 16) !== source["size"] ||
                position + bytes.length !== source["size"] || footer.getUint32(24, true) !== digest ||
                footer.getUint32(28, true) !== stream_crc(bytes.subarray(0, 28))) stream_error("commit footer");
        },
    };
}

async function read_buffer_records(reader, kind, id, buffer, limit)
{
    for(let offset = 0; offset < buffer.length; offset += limit)
    {
        const length = Math.min(limit, buffer.length - offset);
        const { data } = await reader.record(kind, id, offset, length);
        buffer.set(data, offset);
    }
}

async function read_packed_pages(reader, kind, id, packed, bitmap, write_page, checksums = null, record_index = 0)
{
    let page = 0;
    for(let offset = 0; offset < packed; offset += STREAM_RAM_CHUNK)
    {
        const length = Math.min(STREAM_RAM_CHUNK, packed - offset);
        const { data, checksum } = await reader.record(kind, id, offset, length);
        if(checksums && !write_page) checksums.push(checksum);
        if(!write_page) continue;
        if(checksums && checksum !== checksums[record_index++]) stream_error("source changed between passes");
        for(let at = 0; at < length; at += PAGE_SIZE)
        {
            while(!page_is_present(bitmap, page)) page++;
            write_page(page++, data.subarray(at, at + PAGE_SIZE));
        }
    }
    return record_index;
}

// Random-access sources must remain immutable for both passes. Device data
// is staged and RAM is scanned before any guest state is changed. A late I/O
// failure during installation leaves the VM stopped.
export async function restore_state_stream(cpu, input)
{
    const source = state_stream_source(input);
    const header = await stream_read(source, 0, STREAM_HEADER_SIZE);
    const words = new DataView(header.buffer, header.byteOffset, header.byteLength);
    const version = words.getUint32(4, true);
    if(words.getUint32(0, true) !== STATE_MAGIC || !STREAM_VERSIONS_READ.includes(version) ||
        words.getUint32(8, true) !== STATE_STREAM_CHUNK_SIZE) stream_error("header/version");
    const modern = version === STREAM_VERSION;
    const info_size = words.getUint32(12, true), buffer_count = words.getUint32(16, true);
    const memory_size = words.getUint32(20, true), packed_size = words.getUint32(24, true);
    if(!info_size || info_size > STREAM_INFO_LIMIT || memory_size > cpu.mem8.length || memory_size % PAGE_SIZE ||
        packed_size > memory_size || packed_size % PAGE_SIZE) stream_error("manifest/RAM size");
    const start = STREAM_HEADER_SIZE + info_size;
    const manifest = new Uint8Array(info_size);
    for(let offset = 0; offset < info_size; offset += STATE_STREAM_CHUNK_SIZE)
        manifest.set(await stream_read(source, STREAM_HEADER_SIZE + offset, Math.min(STATE_STREAM_CHUNK_SIZE, info_size - offset)), offset);
    if(stream_crc(manifest) !== words.getUint32(28, true)) stream_error("manifest checksum");
    let info;
    try { info = JSON.parse(new TextDecoder("utf-8", { "fatal": true }).decode(manifest)); }
    catch(_) { stream_error("manifest JSON"); }
    if(!info || typeof info !== "object" || !Array.isArray(info["state"])) stream_error("manifest shape");
    const lengths = info["buffers"];
    if(!Array.isArray(lengths) || lengths.length !== buffer_count || buffer_count > 65536 ||
        lengths.some(length => !Number.isSafeInteger(length) || length < 0 || length > 0xFFFFFFFF)) stream_error("buffer lengths");
    const extended_packed = info["extended_pages"] === undefined ? 0 : info["extended_pages"];
    if(!Number.isSafeInteger(extended_packed) || extended_packed < 0 || extended_packed > cpu.extended_pages) stream_error("extended RAM size");
    const extended_size = extended_packed * PAGE_SIZE;
    const limit = STATE_STREAM_CHUNK_SIZE - (modern ? STREAM_RECORD_SIZE : LEGACY_RECORD_SIZE);
    if(!modern)
    {
        let total = start;
        for(const length of lengths) total += length + Math.ceil(length / limit) * LEGACY_RECORD_SIZE;
        total += packed_size + Math.ceil(packed_size / STREAM_RAM_CHUNK) * LEGACY_RECORD_SIZE;
        total += extended_size + Math.ceil(extended_size / STREAM_RAM_CHUNK) * LEGACY_RECORD_SIZE;
        if(total !== source["size"]) stream_error("total length");
    }
    const directory = modern && info["disks"] !== undefined ? info["disks"] : [];
    if(!Array.isArray(directory) || directory.length > 65536) stream_error("disk extent directory");
    const disk_refs = new Map();
    validate_stream_tree(info["state"], lengths, directory.length, disk_refs);
    if(disk_refs.size !== directory.length) stream_error("unreferenced disk extent entry");
    const codec = modern ? snapshot_codec(cpu, false) : null;
    try
    {
        const reader = stream_reader(source, start, header, modern, codec);
        const disks = directory.length ? await read_snapshot_disks(directory, new Map(disk_buffers(cpu)), reader, limit,
            detached_snapshot_disks(cpu, info["state"], disk_refs)) : [];
        const sparse = new Map();
        const display = modern ? display_buffers(info["state"]) : new Set();
        const proxy = modern ? graphics_proxy_buffers(info["state"]) : new Set();
        if(modern)
        {
            const entries = info["sparse_buffers"];
            if(!Array.isArray(entries) || entries.length > display.size) stream_error("sparse buffer directory");
            for(const entry of entries)
            {
                if(!Array.isArray(entry) || entry.length !== 2) stream_error("sparse buffer entry");
                const [id, packed] = entry;
                const length = lengths[id];
                if(!display.has(id) || sparse.has(id) || !length || length % PAGE_SIZE ||
                    !Number.isSafeInteger(packed) || packed < 0 || packed > length || packed % PAGE_SIZE)
                    stream_error("sparse buffer range");
                const pages = length / PAGE_SIZE;
                const bitmap = new Uint8Array(Math.ceil(pages / 8));
                await read_buffer_records(reader, RECORD_BITMAP, id, bitmap, limit);
                validate_bitmap(bitmap, pages, packed, "display");
                sparse.set(id, { bitmap, packed });
            }
        }
        const buffers = [];
        for(let id = 0; id < lengths.length; id++)
        {
            if(!display.has(id) && !proxy.has(id) && lengths[id] > source["size"] - reader.position) stream_error("truncated device buffer");
            const buffer = new Uint8Array(lengths[id]);
            const pages = sparse.get(id);
            if(pages)
                await read_packed_pages(reader, RECORD_BUFFER, id, pages.packed, pages.bitmap,
                    (page, bytes) => buffer.set(bytes, page * PAGE_SIZE));
            else
                await read_buffer_records(reader, RECORD_BUFFER, id, buffer, limit);
            buffers.push(buffer.buffer);
        }
        const state = restore_buffers(info["state"], buffers, disks);
        if(state[0] !== memory_size || state[77] !== null) stream_error("RAM layout");
        const bitmap = state[78];
        validate_bitmap(bitmap, memory_size / PAGE_SIZE, packed_size, "RAM");
        const extended_bitmap = state[99] || null;
        if(extended_packed || extended_bitmap)
            validate_bitmap(extended_bitmap, cpu.extended_pages, extended_size, "extended RAM");
        cpu.validate_state(state);

        const ram_start = reader.position, checksums = [];
        await read_packed_pages(reader, RECORD_RAM, 0, packed_size, bitmap, null, checksums);
        await read_packed_pages(reader, RECORD_EXTENDED, 0, extended_size, extended_bitmap, null, checksums);
        await reader.check_commit();
        const release = await cpu.prepare_device_state?.(state);
        try
        {
            await preflight_host_state(cpu, state);

            cpu.zero_memory(0, memory_size);
            reader.rewind(ram_start);
            const record_index = await read_packed_pages(reader, RECORD_RAM, 0, packed_size, bitmap,
                (page, bytes) => cpu.mem8.set(bytes, page * PAGE_SIZE), checksums, 0);
            cpu.clear_extended_memory();
            await read_packed_pages(reader, RECORD_EXTENDED, 0, extended_size, extended_bitmap,
                (page, bytes) => cpu.extended_store.write(page, bytes), checksums, record_index);
            cpu.set_state(state, true);
        }
        finally { release?.(); }
    }
    finally { codec?.close(); }
}
