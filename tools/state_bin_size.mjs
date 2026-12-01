#!/usr/bin/env node
// Measure x86 snapshots without retaining their RAM or journal.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { PassThrough, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createZstdDecompress, zstdDecompressSync } from "node:zlib";

async function inspect(stream)
{
    const chunks = stream[Symbol.asyncIterator]();
    let chunk = Buffer.alloc(0), position = 0;

    async function read(length, keep)
    {
        if(!Number.isSafeInteger(length) || length < 0) throw new Error("Invalid read length");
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
    const metadata = header.readUInt32LE(12);
    if(header.readUInt32LE(0) !== 0x86768676 || metadata > 32 * 1024 ** 2)
        throw new Error("Invalid x86 snapshot header");
    if(version === 11) return inspect_stream(header, read, () => position, finish);
    if(![6, 8].includes(version)) throw new Error("Expected an x86 v6, v8 or v11 snapshot");
    const total = header.readUInt32LE(8);
    if(metadata > total - 16) throw new Error("Invalid snapshot metadata length");
    const { state, buffer_infos } = JSON.parse(await read(metadata, true));
    const buffersAt = Math.ceil(position / 4) * 4;
    const layout = describe(state, buffer_infos.map(buffer => buffer.length), null);
    let proxyFormat = null;
    if(layout.proxy >= 8)
    {
        const { offset, length } = buffer_infos[layout.proxyId];
        if(!Number.isSafeInteger(offset) || offset < 0 || offset + length > total - buffersAt)
            throw new Error("Invalid proxy buffer range");
        await read(buffersAt + offset - position, false);
        proxyFormat = proxy_format(await read(8, true));
    }
    await read(total - position, false);
    await finish();
    return { version, total, metadata, ...layout.report, proxy: layout.proxy, proxyFormat };

    async function finish()
    {
        if(chunk.length || !(await chunks.next()).done) throw new Error("Unexpected bytes after snapshot");
    }
}

function proxy_format(prefix)
{
    const magic = prefix.toString("ascii", 0, 4);
    return { magic, version: magic === "VGS2" ? prefix.readUInt16LE(4) : prefix.readUInt32LE(4) };
}

function ids(node)
{
    if(Array.isArray(node)) return node.flatMap(ids);
    if(node?.__state_type__ === "Map") return ids(node.args);
    return node?.buffer_id === undefined ? [] : [node.buffer_id];
}

function describe(state, lengths, ram)
{
    const sum = indexes => indexes.reduce((size, id) => {
        const length = lengths[id];
        if(!Number.isSafeInteger(length) || length < 0) throw new Error("Invalid buffer reference");
        return size + length;
    }, 0);
    const adapter = state[52];
    const tagged = adapter?.[0] === "graphics_adapter";
    const displayDevice = tagged ? adapter[2] : adapter ? "bochs_vga" : "none";
    const display = tagged ? adapter[3] : adapter;
    const vga = displayDevice === "geforce_6800" ? display[2] :
        displayDevice === "bochs_vga" ? display : display?.[3];
    const drives = state[85] ?? [state[56] ?? state[57]];
    const media = Object.fromEntries(["hda", "hdb", "hdc", "hdd"].map((name, i) => [name,
        ids(drives[i >> 1]?.[i & 1]?.[28])]));
    const directory = state[92];
    const checkpoint = directory?.[0] === "virtio_devices" ?
        directory.find(entry => Array.isArray(entry) && entry[0] === "v86gl")?.[3] : directory?.[8];
    const proxyIds = ids(checkpoint), proxyId = checkpoint?.buffer_id;
    const report = {
        ram: ram ?? sum(ids(state[77])), ramBitmap: sum(ids(state[78])),
        displayDevice, displayBuffers: sum(ids(display)), vram: vga ? sum(ids(vga[39])) : null,
        ideMedia: Object.fromEntries(Object.entries(media).map(([name, indexes]) => [name, sum(indexes)])),
    };
    return { report, displayIds: ids(display), vramId: vga?.[39]?.buffer_id, media, proxyId, proxyIds,
        proxyFormat: checkpoint?.[0] === "v86gl-resources" ? { magic: checkpoint[0], version: checkpoint[1] } : null,
        proxy: sum(proxyIds) };
}

async function inspect_stream(prefix, read, position, finish)
{
    const header = Buffer.concat([prefix, await read(16, true)]);
    const metadata = header.readUInt32LE(12);
    const manifest = await read(metadata, true);
    if(crc32(manifest) !== header.readUInt32LE(28)) throw new Error("Invalid manifest checksum");
    const { state, buffers, extended_pages, disks = [] } = JSON.parse(manifest);
    const layout = describe(state, buffers, header.readUInt32LE(24));
    const diskExtents = Object.fromEntries(disks.map(([name, , kind, capacity, blockSize, , extents]) =>
        [name, { kind, capacity, blockSize, extents, indexBytes: 0, encodedIndexBytes: 0, logicalData: 0, encodedData: 0, zeroBytes: 0 }]));
    const byId = new Map();
    let ram = 0, extendedRam = 0, displayBitmaps = 0, payloadBytes = 0, records = 0, proxyFormat = layout.proxyFormat;
    let digest = crc32(header);
    while(true)
    {
        const info = await read(32, true);
        const kind = info.readUInt32LE(0);
        if(kind === 0x54494D43)
        {
            if(info.readUInt32LE(4) !== 11 || info.readBigUInt64LE(8) !== BigInt(records) ||
                info.readBigUInt64LE(16) !== BigInt(position()) || info.readUInt32LE(24) !== digest ||
                info.readUInt32LE(28) !== crc32(info.subarray(0, 28))) throw new Error("Invalid commit record");
            break;
        }
        const id = info.readUInt32LE(4);
        const raw = info.readUInt32LE(16), encoded = info.readUInt32LE(20), codec = info.readUInt32LE(24);
        if(kind < 1 || kind > 6 || raw > 1024 * 1024 - 32 || !encoded || encoded > raw || codec > 1)
            throw new Error("Invalid snapshot record");
        records++;
        payloadBytes += encoded;
        digest = crc32(info, digest);
        if(kind === 1) byId.set(id, (byId.get(id) ?? 0) + encoded);
        if(kind === 2) ram += encoded;
        if(kind === 3) extendedRam += encoded;
        if(kind === 4) displayBitmaps += encoded;
        const disk = kind >= 5 ? diskExtents[disks[id]?.[0]] : null;
        if(kind >= 5 && !disk) throw new Error("Unknown disk extent id");
        if(kind === 5) { disk.indexBytes += raw; disk.encodedIndexBytes += encoded; }
        if(kind === 6) { disk.logicalData += raw; disk.encodedData += encoded; }
        const peek = kind === 1 && id === layout.proxyId && info.readBigUInt64LE(8) === 0n && raw >= 8;
        const payload = await read(encoded, peek || kind === 5);
        if(peek) proxyFormat = proxy_format(codec ? zstdDecompressSync(payload, { maxOutputLength: raw }) : payload);
        if(kind === 5 && info.readBigUInt64LE(8) !== 0n)
        {
            const index = codec ? zstdDecompressSync(payload, { maxOutputLength: raw }) : payload;
            if(index.length !== raw || raw % 24) throw new Error("Invalid disk extent index");
            for(let at = 0; at < raw; at += 24)
            {
                if(index.readUInt32LE(at + 16) === 1)
                    disk.zeroBytes += Number(index.readBigUInt64LE(at + 8)) * disk.blockSize;
            }
        }
    }
    await finish();
    const size_of = indexes => indexes.reduce((sum, id) => sum + (byId.get(id) ?? 0), 0);
    const ide = { hdc: "cdrom", hdd: "secondary_slave" };
    const ide_bytes = encoded => Object.fromEntries(Object.entries(layout.media).map(([name, ids]) => {
        const disk = diskExtents[ide[name] || name];
        return [name, disk ? (encoded ? disk.encodedData + disk.encodedIndexBytes : disk.logicalData + disk.zeroBytes) :
            (encoded ? size_of(ids) : layout.report.ideMedia[name])];
    }));
    return { version: 11, total: position(), metadata, ...layout.report, ideMedia: ide_bytes(false), diskExtents,
        proxy: layout.proxy, proxyFormat,
        extendedRam: (extended_pages || 0) * 4096, records, framing: position() - metadata - payloadBytes,
        encoded: { ram, extendedRam, displayBuffers: size_of(layout.displayIds), displayBitmaps,
            vram: byId.get(layout.vramId) ?? 0, proxy: size_of(layout.proxyIds),
            ideMedia: ide_bytes(true) } };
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
