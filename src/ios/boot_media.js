// Prepared N94 media stores the original HFSX partition and the authenticated
// boot inputs together. Its layout is independent of the emulated NAND geometry.
import { SHA256 } from "../image/sha256.js";
import { dt_parse, dt_property, dt_strings } from "../apple/devicetree.js";
import { validate_install_state, install_hashes } from "./install_trust.js";
import { install_kernel_hashes } from "./install_target.js";

const HEADER_BYTES = 4096;
export const SYSTEM_OFFSET = 32 * 1024 * 1024;
const FORMAT = "v64-ios-boot-media-v1";
const INSTALL_FORMAT = "v86-ios-install-media-v2";
export const IOS_MEDIA_BANK_BYTES = SYSTEM_OFFSET / 2;
const digest = bytes => new SHA256().update(bytes).hex();

export function read_restore_tree(plain, profile)
{
    const root = dt_parse(plain);
    const compatible = dt_strings(dt_property(root, "compatible")?.value || new Uint8Array(0));
    const board = compatible.find(value => /^n\d+[a-z0-9]*ap$/i.test(value));
    if(board?.toLowerCase() !== profile.board)
        throw new Error(`DeviceTree: expected board ${profile.board}, found ${board || compatible.join(", ") || "no board"}`);
    if(!compatible.includes(profile.model))
        throw new Error(`DeviceTree: expected model ${profile.model}, found ${compatible.join(", ")}`);
    return { root, board: board.toLowerCase(), compatible };
}

export function ios_media_size(profile)
{
    return "nand_bytes" in profile ? profile.nand_bytes : SYSTEM_OFFSET + profile.system_bytes;
}

export function write_ios_media_header(media, profile, parts)
{
    read_restore_tree(parts.tree, profile);
    let offset = HEADER_BYTES;
    const files = {};
    for(const [name, bytes] of Object.entries(parts))
    {
        if(offset + bytes.length > SYSTEM_OFFSET) throw new Error(name + " does not fit the iPhone boot media");
        media.write(offset, bytes);
        files[name] = { offset, size: bytes.length, sha256: digest(bytes) };
        offset += bytes.length;
    }
    const header = new TextEncoder().encode(JSON.stringify({ format: FORMAT, model: profile.model, board: profile.board,
        build: profile.build, files, system: { offset: SYSTEM_OFFSET, size: profile.system_bytes } }));
    if(header.length >= HEADER_BYTES) throw new Error("The iPhone boot media header is too large");
    const bytes = new Uint8Array(HEADER_BYTES);
    bytes.set(header);
    media.write(0, bytes);
}

function check_install_kernel(kernel, state, profile)
{
    validate_install_state(state);
    if(state.model !== profile.model || state.build !== profile.build) throw new Error("iPhone boot installation target differs from its media");
    const actual = install_kernel_hashes(kernel, state).map(bytes => [...bytes].map(b => b.toString(16).padStart(2, "0")).join("")),
        expected = install_hashes(state);
    if(actual.length !== expected.length || actual.some((h, i) => h !== expected[i]))
        throw new Error("iPhone kernel code trust differs from its installation state");
}

// Each generation writes an inactive bank. No system-volume bytes are changed;
// the final 4 KiB header commits only after all authenticated inputs are stored.
export async function write_ios_install_boot(media, profile, boot)
{
    const array = value => value instanceof Uint8Array ? value : new Uint8Array(value || 0);
    const kernel = array(boot.kernel), tree = array(boot.tree);
    check_install_kernel(kernel, boot.install, profile); read_restore_tree(tree, profile);
    // The 13G37 kernel is larger than one bank uncompressed. Compression
    // preserves its exact authenticated bytes and leaves two complete banks.
    const packed = new Uint8Array(await new Response(new Blob([kernel]).stream()
        .pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    const compressed = packed.length < kernel.length;
    const parts = { kernel: compressed ? packed : kernel, tree, ...(boot.logo?.byteLength ? { logo: array(boot.logo) } : {}),
        ...(boot.library?.byteLength ? { library: array(boot.library) } : {}),
        install: new TextEncoder().encode(JSON.stringify(boot.install)) };
    if(parts.install.length > (128 << 10)) throw new Error("iPhone installation metadata exceeds its boot archive limit");
    const base = (boot.install.generation - 1) % 2 * IOS_MEDIA_BANK_BYTES;
    let offset = base + HEADER_BYTES;
    const files = {}, writes = [];
    for(const [name, bytes] of Object.entries(parts))
    {
        if(!bytes.length || offset + bytes.length > base + IOS_MEDIA_BANK_BYTES) throw new Error(name + " does not fit the iPhone boot bank");
        files[name] = { offset, size: bytes.length, sha256: digest(bytes),
            ...(name === "kernel" && compressed ? { encoding: "deflate", uncompressed_size: kernel.length } : {}) };
        writes.push([offset, bytes]); offset += bytes.length;
    }
    const header = { format: INSTALL_FORMAT, model: profile.model, board: profile.board, build: profile.build,
        generation: boot.install.generation, files, system: { offset: SYSTEM_OFFSET, size: profile.system_bytes } };
    const commit = new TextEncoder().encode(JSON.stringify(header));
    const encoded = new TextEncoder().encode(JSON.stringify({ ...header, commit_sha256: digest(commit) }));
    if(encoded.length >= HEADER_BYTES) throw new Error("The iPhone boot bank header is too large");
    const bytes = new Uint8Array(HEADER_BYTES); bytes.set(encoded);
    for(const [at, data] of writes) media.write(at, data);
    media.write(base, bytes);
}

async function read_media_bank(read, profile, base)
{
    const bytes = await read(base, HEADER_BYTES);
    let header;
    try { header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0)))); }
    catch { throw new Error("Invalid iPhone boot media header"); }
    const modern = header?.format === INSTALL_FORMAT;
    if((header?.format !== FORMAT && !modern || base && !modern) ||
        header.model !== profile.model || header.board !== profile.board || header.build !== profile.build ||
        header.system?.offset !== SYSTEM_OFFSET || header.system.size !== profile.system_bytes)
        throw new Error(`The boot media does not match ${profile.model} (${profile.build})`);
    if(modern)
    {
        const { commit_sha256, ...committed } = header;
        if(!Number.isSafeInteger(header.generation) || header.generation < 1 || header.generation > 0xFFFFFFFF ||
            (header.generation - 1) % 2 * IOS_MEDIA_BANK_BYTES !== base ||
            digest(new TextEncoder().encode(JSON.stringify(committed))) !== commit_sha256)
            throw new Error("Corrupt iPhone boot bank commit header");
    }
    const files = {};
    const spans = [];
    for(const name of ["kernel", "tree", "logo", ...(modern ? ["library", "install"] : [])])
    {
        const entry = header.files?.[name];
        if(["logo", "library"].includes(name) && !entry) continue;
        if(!entry || !Number.isInteger(entry.offset) || !Number.isInteger(entry.size) ||
            entry.offset < base + HEADER_BYTES || entry.size <= 0 || entry.offset + entry.size > base + (modern ? IOS_MEDIA_BANK_BYTES : SYSTEM_OFFSET) ||
            name === "install" && entry.size > (128 << 10) || spans.some(([at, end]) => entry.offset < end && entry.offset + entry.size > at))
            throw new Error(`Invalid iPhone boot media file: ${name}`);
        spans.push([entry.offset, entry.offset + entry.size]);
        const file = await read(entry.offset, entry.size);
        if(file.length !== entry.size || digest(file) !== entry.sha256) throw new Error(`Corrupt iPhone boot media file: ${name}`);
        if(entry.encoding !== undefined)
        {
            if(!modern || name !== "kernel" || entry.encoding !== "deflate" || !Number.isInteger(entry.uncompressed_size) ||
                entry.uncompressed_size < 1 || entry.uncompressed_size > SYSTEM_OFFSET)
                throw new Error("Invalid compressed iPhone boot file");
            const stream = new Blob([file]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
            const parts = []; let length = 0;
            for(;;)
            {
                const { value, done } = await stream.read(); if(done) break;
                length += value.length;
                if(length > entry.uncompressed_size) { await stream.cancel(); throw new Error("Oversized compressed iPhone boot file"); }
                parts.push(value);
            }
            if(length !== entry.uncompressed_size) throw new Error("Short compressed iPhone boot file");
            const plain = new Uint8Array(length); let offset = 0;
            for(const part of parts) { plain.set(part, offset); offset += part.length; }
            files[name] = plain;
        }
        else files[name] = file;
    }
    read_restore_tree(files.tree, profile);
    if(modern)
    {
        files.install = JSON.parse(new TextDecoder().decode(files.install));
        check_install_kernel(files.kernel, files.install, profile);
        if(files.install.generation !== header.generation) throw new Error("iPhone boot generation differs from its installation state");
    }
    return { ...files, system: header.system };
}

export async function read_ios_media(read, profile)
{
    const candidates = [], errors = [];
    for(const base of [0, IOS_MEDIA_BANK_BYTES])
        try { candidates.push(await read_media_bank(read, profile, base)); }
        catch(error) { errors.push(error); }
    if(!candidates.length) throw errors[0];
    candidates.sort((a, b) => (b.install?.generation || 0) - (a.install?.generation || 0));
    return candidates[0];
}
