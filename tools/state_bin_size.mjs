#!/usr/bin/env node
// Measure x86 single-buffer state files without retaining their RAM or journal.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { PassThrough, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";

async function inspect(stream)
{
    const chunks = stream[Symbol.asyncIterator]();
    let chunk = Buffer.alloc(0), position = 0;

    async function read(length, keep)
    {
        const result = keep ? Buffer.alloc(length) : null;
        for(let offset = 0; offset < length;)
        {
            if(!chunk.length)
            {
                const next = await chunks.next();
                if(next.done) throw new Error("Truncated snapshot");
                chunk = next.value;
            }
            const count = Math.min(length - offset, chunk.length);
            if(keep) chunk.copy(result, offset, 0, count);
            chunk = chunk.subarray(count);
            offset += count;
            position += count;
        }
        return result;
    }

    const header = await read(16, true);
    const version = header.readUInt32LE(4);
    const total = header.readUInt32LE(8);
    const metadata = header.readUInt32LE(12);
    if(header.readUInt32LE(0) !== 0x86768676 || ![6, 8].includes(version) ||
        metadata > Math.min(32 * 1024 ** 2, total - 16))
        throw new Error("Expected an x86 v6 or v8 single-buffer snapshot");
    const { state, buffer_infos } = JSON.parse(await read(metadata, true));
    const buffersAt = Math.ceil(position / 4) * 4;

    function buffer(node)
    {
        if(node?.buffer_id === undefined) return { length: 0, offset: 0 };
        const info = buffer_infos[node.buffer_id];
        if(!info || !Number.isSafeInteger(info.offset) || !Number.isSafeInteger(info.length) ||
            info.offset < 0 || info.length < 0 || info.offset + info.length > total - buffersAt)
            throw new Error("Invalid buffer reference");
        return info;
    }

    function bufferBytes(node)
    {
        if(Array.isArray(node)) return node.reduce((sum, entry) => sum + bufferBytes(entry), 0);
        if(node?.__state_type__ === "Map") return bufferBytes(node.args);
        return buffer(node).length;
    }

    const adapter = state[52];
    const tagged = adapter?.[0] === "graphics_adapter";
    const displayDevice = tagged ? adapter[2] : adapter ? "bochs_vga" : "none";
    const display = tagged ? adapter[3] : adapter;
    const vga = displayDevice === "geforce_6800" ? display[2] : displayDevice === "bochs_vga" ? display : null;
    const drives = state[85] ?? [state[56] ?? state[57]];
    const ideMedia = Object.fromEntries(["hda", "hdb", "hdc", "hdd"].map((name, i) => [name,
        bufferBytes(drives[i >> 1]?.[i & 1]?.[28])]));
    const directory = state[92];
    const proxy = buffer(directory?.[0] === "virtio_devices" ?
        directory.find(entry => Array.isArray(entry) && entry[0] === "v86gl")?.[3] : directory?.[8]);
    let proxyFormat = null;
    if(proxy.length >= 8)
    {
        await read(buffersAt + proxy.offset - position, false);
        const prefix = await read(8, true);
        const magic = prefix.toString("ascii", 0, 4);
        proxyFormat = { magic, version: magic === "VGS2" ? prefix.readUInt16LE(4) : prefix.readUInt32LE(4) };
    }
    await read(total - position, false);
    if(chunk.length || !(await chunks.next()).done) throw new Error("Unexpected bytes after snapshot");

    return { version, total, metadata, ram: buffer(state[77]).length, ramBitmap: buffer(state[78]).length,
        displayDevice, displayBuffers: bufferBytes(display), vram: vga ? buffer(vga[39]).length : null,
        ideMedia, proxy: proxy.length, proxyFormat };
}

if(process.argv.length < 3)
    throw new Error("Usage: node tools/state_bin_size.mjs <x86-state.bin[.zst]> ...");

for(const file of process.argv.slice(2))
{
    const hash = createHash("sha256");
    let fileBytes = 0;
    const meter = new Transform({ transform(chunk, _, callback) {
        fileBytes += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
    } });
    const decoder = file.endsWith(".zst") ? createZstdDecompress() : new PassThrough();
    const [, report] = await Promise.all([pipeline(createReadStream(file), meter, decoder), inspect(decoder)]);
    console.log(JSON.stringify({ file, fileBytes, sha256: hash.digest("hex"), ...report }));
}
