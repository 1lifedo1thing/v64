// Prepared N94 media stores the original HFSX partition and the authenticated
// boot inputs together. Its layout is independent of the emulated NAND geometry.
import { SHA256 } from "../image/sha256.js";
import { dt_parse, dt_property, dt_strings } from "../apple/devicetree.js";

const HEADER_BYTES = 4096;
export const SYSTEM_OFFSET = 32 * 1024 * 1024;
const FORMAT = "v64-ios-boot-media-v1";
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

export async function read_ios_media(read, profile)
{
    const bytes = await read(0, HEADER_BYTES);
    let header;
    try { header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0)))); }
    catch { throw new Error("Invalid iPhone boot media header"); }
    if(header?.format !== FORMAT || header.model !== profile.model || header.board !== profile.board || header.build !== profile.build ||
        header.system?.offset !== SYSTEM_OFFSET || header.system.size !== profile.system_bytes)
        throw new Error(`The boot media does not match ${profile.model} (${profile.build})`);
    const files = {};
    for(const name of ["kernel", "tree", "logo"])
    {
        const entry = header.files?.[name];
        if(name === "logo" && !entry) continue;
        if(!entry || !Number.isInteger(entry.offset) || !Number.isInteger(entry.size) ||
            entry.offset < HEADER_BYTES || entry.size <= 0 || entry.offset + entry.size > SYSTEM_OFFSET)
            throw new Error(`Invalid iPhone boot media file: ${name}`);
        const file = await read(entry.offset, entry.size);
        if(file.length !== entry.size || digest(file) !== entry.sha256) throw new Error(`Corrupt iPhone boot media file: ${name}`);
        files[name] = file;
    }
    read_restore_tree(files.tree, profile);
    return { ...files, system: header.system };
}
