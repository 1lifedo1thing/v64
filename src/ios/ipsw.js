// An iPhone's IPSW (docs/plan/iphone4-plan.md S0): a zip of the restore
// firmware. The user brings it and the keys (The Apple Wiki's key page, as
// the key file below); this decrypts and checks each image and takes out
// what the s5l8930 machine boots: the kernelcache (a Mach-O), the device
// tree, the restore ramdisk (HFS+) and the root filesystem's system
// partition (HFSX). The archive is read through read(offset, length), which
// returns bytes or a promise of them (a file in node, a File's slices).
//
// The key file (never in the repository: docs/plan/iphone4-plan.md "法律与分发"):
//   { "format": "v86-ios-keys", "version": 1, "device": "iPhone3,1", "build": "10B329", ...,
//     "images": { "<the key page's item>": { "file": "<name in the IPSW>", "iv": "<hex>", "key": "<hex>" } } }
// RootFileSystem has a 36-byte key and no IV.

import { zip_entries, zip_stream, zip_read } from "../android/zip.js";
import { latin1, u32be } from "../android/bytes.js";
import { plist_parse } from "./plist.js";
import { img3_payload } from "./img3.js";
import { complzss_decompress } from "./lzss.js";
import { vfdecrypt_stream } from "./vfdecrypt.js";
import { udif_trailer, udif_partitions, udif_partition_stream, inflate_zlib, CHUNK } from "./udif.js";
import { SHA1 } from "./crypto.js";
import { dt_parse, dt_property, dt_strings, dt_walk } from "../apple/devicetree.js";
import { macho_parse, CPU_TYPE_ARM } from "../apple/macho.js";
import { IOS_RESTORES, ios_restore_label } from "./catalog.js";

export const KEY_FORMAT = "v86-ios-keys";

// The Apple Wiki's JSON names each row after the firmware key page and image.
function wiki_keys(source, profile)
{
    const names = new Map([["kernelcache", "Kernelcache"], ["devicetree", "DeviceTree"],
        ["restoreramdisk", "RestoreRamdisk"], ["rootfs", "RootFileSystem"], ["applelogo", "AppleLogo"]]);
    const images = {};
    for(const [id, row] of Object.entries(source))
    {
        if(!id.startsWith(profile.wiki_keys_title + "#")) continue;
        const name = names.get(id.split("##").at(-1));
        if(!name) continue;
        if(Object.hasOwn(images, name)) throw new Error(`keys: more than one entry for ${name}`);
        images[name] = { file: row?.filename?.[0], key: row?.key?.[0], iv: row?.iv?.[0] };
    }
    return Object.keys(images).length ? { format: KEY_FORMAT, version: 1, device: profile.model, build: profile.build, images } : null;
}

/**
 * A key file, checked
 * @param {string|Object} source
 * @param {typeof IOS_RESTORES[number]} [profile]
 * @return {Object}
 */
export function keys_parse(source, profile)
{
    let keys;
    try { keys = typeof source === "string" ? JSON.parse(source) : source; }
    catch{ throw new Error("The keys file is not valid JSON. Save or paste the full response from JSON → Keys."); }
    const profiles = profile ? [profile] : IOS_RESTORES;
    if(keys && typeof keys === "object" && !keys.format)
    {
        const matches = profiles.map(p => wiki_keys(keys, p)).filter(Boolean);
        if(matches.length > 1) throw new Error("The keys JSON contains several firmware builds. Select a firmware build first.");
        keys = matches[0];
    }
    if(keys?.format !== KEY_FORMAT || keys.version !== 1)
        throw new Error(`Choose the keys JSON for ${profiles.map(p => `${p.model} (${p.build})`).join(", ")} from The Apple Wiki or a ${KEY_FORMAT} version 1 file.`);
    if(profile && (keys.device !== profile.model || keys.build !== profile.build))
        throw new Error(`The keys must be for ${profile.model} build ${profile.build}`);
    if(typeof keys.images !== "object" || !keys.images) throw new Error("keys: no images");
    for(const [name, image] of Object.entries(keys.images))
    {
        if(typeof image?.file !== "string") throw new Error(`keys: ${name} has no file`);
        if(name === "RootFileSystem")
        {
            if(!/^[0-9a-fA-F]{72}$/.test(image.key || "")) throw new Error("keys: RootFileSystem's key is not 36 bytes of hexadecimal");
        }
        else if(!/^[0-9a-fA-F]{32}$/.test(image.iv || "") || !/^([0-9a-fA-F]{32}|[0-9a-fA-F]{48}|[0-9a-fA-F]{64})$/.test(image.key || ""))
        {
            throw new Error(`keys: ${name} needs a 16-byte IV and a 16-, 24- or 32-byte key in hexadecimal`);
        }
    }
    return keys;
}

const MANIFEST_COMPONENTS = { Kernelcache: "KernelCache", DeviceTree: "DeviceTree", RestoreRamdisk: "RestoreRamDisk",
    RootFileSystem: "OS", AppleLogo: "AppleLogo" };

function identity_components(identity)
{
    return Object.fromEntries(Object.entries(MANIFEST_COMPONENTS).map(([name, key]) => [name, identity?.Manifest?.[key]?.Info?.Path ?? null]));
}

function erase_identity(identities)
{
    return identities.find(i => i.Info?.RestoreBehavior === "Erase" || /Erase/.test(i.Info?.Variant || ""));
}

/**
 * The archive's members and what its plists say
 * @param {function(number, number): (!Uint8Array|!Promise<!Uint8Array>)} read
 * @param {number} size
 * @return {!Promise<Object>}
 */
export async function ipsw_open(read, size)
{
    const entries = await zip_entries(read, size);
    const by_name = new Map(entries.map(e => [e.name, e]));
    const plist = async name => by_name.has(name) ? plist_parse(await zip_read(read, by_name.get(name))) : null;
    const manifest = await plist("BuildManifest.plist");
    const restore = await plist("Restore.plist");
    if(!manifest && !restore) throw new Error("IPSW: neither BuildManifest.plist nor Restore.plist: not an IPSW");
    const identities = manifest?.BuildIdentities || [];
    const components = identity_components(erase_identity(identities) || identities[0]);
    return {
        read, size, entries, identities,
        version: manifest?.ProductVersion ?? restore?.ProductVersion,
        build: manifest?.ProductBuildVersion ?? restore?.ProductBuildVersion,
        product_types: manifest?.SupportedProductTypes ?? (restore?.SupportedProductTypes || [restore?.ProductType]).filter(Boolean),
        boards: (restore?.DeviceMap || []).map(d => d.BoardConfig).filter(Boolean),
        kernelcache: components.Kernelcache,
        devicetree: components.DeviceTree,
        restore_ramdisk: components.RestoreRamdisk,
        system_image: components.RootFileSystem,
        /** @param {string} file @return {?Object} the member whose name ends in file */
        member(file)
        {
            return entries.find(e => e.name === file || e.name.endsWith("/" + file)) || null;
        },
    };
}

// Select the board before selecting its erase identity. Two different phones
// can share a build number, and an archive can name more than one board.
export function select_ipsw_restore(ipsw, expected)
{
    const profile = expected || IOS_RESTORES.find(p => p.build === ipsw.build && p.version === ipsw.version &&
        ipsw.product_types.includes(p.model) && ipsw.boards.some(board => board.toLowerCase() === p.board));
    if(!profile) throw new Error(`Unsupported IPSW: ${ipsw.product_types.join(", ")} (${ipsw.build || "unknown build"}), boards ${ipsw.boards.join(", ") || "unknown"}`);
    if(ipsw.build !== profile.build || ipsw.version !== profile.version || !ipsw.product_types.includes(profile.model))
        throw new Error(`The IPSW is not for ${ios_restore_label(profile)}. Found ${ipsw.product_types.join(", ")} (${ipsw.build || "unknown build"})`);
    if(!ipsw.boards.some(board => board.toLowerCase() === profile.board))
        throw new Error(`Restore.plist: expected board ${profile.board}, found ${ipsw.boards.join(", ") || "no board"}`);
    const boards = ipsw.identities.filter(i => i.Info?.DeviceClass?.toLowerCase() === profile.board);
    const identity = erase_identity(boards);
    if(!identity) throw new Error(`BuildManifest.plist: no erase identity for board ${profile.board}`);
    return { profile, identity, components: identity_components(identity) };
}

export async function inspect_ipsw_restore(read, size, expected, progress = () => {})
{
    if(expected?.size !== undefined && size !== expected.size)
        throw new Error(`Choose the original ${expected.file} (${expected.size} bytes)`);
    const ipsw = await ipsw_open(read, size);
    const restore = select_ipsw_restore(ipsw, expected);
    if(await ipsw_sha1(read, size, done => progress("Checking IPSW", done, size)) !== restore.profile.sha1)
        throw new Error(`The IPSW's SHA-1 does not match ${restore.profile.file}`);
    return { ...ipsw, ...restore, kernelcache: restore.components.Kernelcache, devicetree: restore.components.DeviceTree,
        restore_ramdisk: restore.components.RestoreRamdisk, system_image: restore.components.RootFileSystem };
}

export function ipsw_restore_key(ipsw, components, keys, name)
{
    const path = components[name];
    const image = keys.images[name];
    const entry = image && ipsw.member(image.file);
    if(!path || !entry || entry.name !== path) throw new Error(`${name}: missing key or wrong IPSW member for ${path || "the selected BuildIdentity"}`);
    return image;
}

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

/**
 * The archive's SHA-1, in hexadecimal
 * @param {function(number, number): (!Uint8Array|!Promise<!Uint8Array>)} read
 * @param {number} size
 * @param {function(number)=} progress bytes done
 * @return {!Promise<string>}
 */
export async function ipsw_sha1(read, size, progress)
{
    const hash = new SHA1();
    for(let at = 0; at < size;)
    {
        const n = Math.min(8 << 20, size - at);
        hash.update(await read(at, n));
        at += n;
        if(progress) progress(at);
    }
    return hash.hex();
}

/** @param {!Uint8Array} b @param {string} text @return {number} */
function find_text(b, text)
{
    const first = text.charCodeAt(0);
    outer: for(let at = b.indexOf(first); at >= 0 && at + text.length <= b.length; at = b.indexOf(first, at + 1))
    {
        for(let i = 1; i < text.length; i++) if(b[at + i] !== text.charCodeAt(i)) continue outer;
        return at;
    }
    return -1;
}

/** @param {!Uint8Array} b @param {number} at @return {string} printable text from at */
function text_at(b, at)
{
    let end = at;
    while(end < b.length && b[end] >= 0x20 && b[end] < 0x7F) end++;
    return latin1(b, at, end);
}

/**
 * What a decrypted image's payload is, checked by its type: a summary, or
 * an exception when it is not what it should be (a wrong key)
 * @param {string} type the IMG3 type
 * @param {!Uint8Array} plain
 * @return {string}
 */
export function check_payload(type, plain)
{
    if(type === "krnl")
    {
        const kernel = complzss_decompress(plain);
        const m = macho_parse(kernel);
        if(m.cputype !== CPU_TYPE_ARM || m.is64) throw new Error("kernelcache: not a 32-bit ARM Mach-O");
        const at = find_text(kernel, "Darwin Kernel Version");
        return `ARM Mach-O, ${kernel.length} bytes; ` + (at >= 0 ? text_at(kernel, at) : "no version string");
    }
    if(type === "dtre")
    {
        const root = dt_parse(plain);
        let nodes = 0;
        dt_walk(root, () => { nodes++; });
        const compatible = dt_property(root, "compatible");
        return `${nodes} nodes, compatible ${compatible ? dt_strings(compatible.value).join(", ") : "?"}`;
    }
    if(type === "rdsk")
    {
        const signature = latin1(plain, 0x400, 0x402);
        if(signature !== "H+" && signature !== "HX") throw new Error("ramdisk: no HFS+ volume header at 0x400");
        return `HFS+ volume of ${Math.floor(u32be(plain, 0x428) * u32be(plain, 0x42C) / (1 << 20))} MiB`;
    }
    if(type === "ibot" || type === "ibss" || type === "ibec" || type === "illb")
    {
        const at = find_text(plain, "iBoot-");
        if(at < 0) throw new Error(`${type}: no iBoot version string`);
        return text_at(plain, at);
    }
    if(latin1(plain, 0, 8) !== "iBootIm\0") throw new Error(`${type}: no iBootIm header`);
    return "iBootIm image";
}

/**
 * A key file's image, decrypted out of the archive
 * @param {Object} ipsw ipsw_open's
 * @param {Object} image the key file's entry
 * @return {!Promise<{type: string, data: !Uint8Array, encrypted: boolean}>}
 */
export async function ipsw_image(ipsw, image)
{
    const entry = ipsw.member(image.file);
    if(!entry) throw new Error(`IPSW: no ${image.file}`);
    return img3_payload(await zip_read(ipsw.read, entry), image);
}

/**
 * The root filesystem's decrypted data, streamed: the head (first `head`
 * bytes) and the tail (last `tail` bytes) only
 * @param {Object} ipsw
 * @param {Object} image the key file's RootFileSystem
 * @param {number} head
 * @param {number} tail
 * @param {function(number)=} progress compressed bytes done
 * @return {!Promise<{head: !Uint8Array, tail: !Uint8Array, data_size: number}>}
 */
async function rootfs_ends(ipsw, image, head, tail, progress)
{
    const entry = ipsw.member(image.file);
    if(!entry) throw new Error(`IPSW: no ${image.file}`);
    let data_size = 0, head_bytes = null, tail_bytes = null, tail_from = 0;
    const stream = vfdecrypt_stream(image.key, (bytes, offset) =>
    {
        if(!data_size)
        {
            data_size = stream.header().data_size;
            head_bytes = new Uint8Array(Math.min(head, data_size));
            tail_from = Math.max(0, data_size - tail);
            tail_bytes = new Uint8Array(data_size - tail_from);
        }
        if(offset < head_bytes.length) head_bytes.set(bytes.subarray(0, head_bytes.length - offset), offset);
        if(offset + bytes.length > tail_from)
        {
            const skip = Math.max(0, tail_from - offset);
            tail_bytes.set(bytes.subarray(skip), offset + skip - tail_from);
        }
    }, { want: (offset, length) =>
    {
        const size = stream.header().data_size;
        return offset < head || offset + length > size - tail;
    } });
    let done = 0;
    await zip_stream(ipsw.read, entry, async bytes =>
    {
        await stream.write(bytes);
        done += bytes.length;
        if(progress) progress(done);
    });
    await stream.end();
    return { head: head_bytes, tail: tail_bytes, data_size };
}

/**
 * The root filesystem's DMG checked: its trailer, partitions and the
 * system partition's volume header
 * @param {Object} ipsw
 * @param {Object} image
 * @param {function(number)=} progress
 * @return {!Promise<{summary: string, format: string, partitions: !Array<Object>, system: Object, trailer: Object}>}
 */
export async function check_rootfs(ipsw, image, progress)
{
    const { head, tail, data_size } = await rootfs_ends(ipsw, image, 4 << 20, 8 << 20, progress);
    const tail_start = data_size - tail.length;
    const trailer = udif_trailer(tail.subarray(tail.length - 512));
    if(trailer.xml_offset < tail_start) throw new Error("root filesystem: the DMG's plist is outside the last 8 MiB");
    const partitions = udif_partitions(tail.subarray(trailer.xml_offset - tail_start, trailer.xml_offset - tail_start + trailer.xml_length));
    const system = partitions.find(p => /Apple_HFS/.test(p.name));
    if(!system) throw new Error("root filesystem: no Apple_HFS partition");
    const first = system.chunks.find(c => c.sector === 0 && (c.type === CHUNK.ZLIB || c.type === CHUNK.RAW));
    const start = trailer.data_fork_offset + system.data_offset + (first ? first.offset : 0);
    if(!first || start + first.length > head.length) throw new Error("root filesystem: the system partition's first chunk is not in the first 4 MiB");
    const raw = head.subarray(start, start + first.length);
    const sector0 = first.type === CHUNK.ZLIB ? await inflate_zlib(raw) : raw;
    const summary = check_payload("rdsk", sector0).replace("HFS+ volume", "system partition: HFS+ volume");
    return {
        summary: `DMG of ${Math.floor(trailer.sectors / 2048)} MiB, ${partitions.length} partitions; ${system.name}; ${summary}`,
        format: latin1(sector0, 0x400, 0x402) === "HX" ? "HFSX" : "HFS+", partitions, system, trailer,
    };
}

/**
 * Every image of the key file checked, in order: report(name, ok, text)
 * @param {Object} ipsw
 * @param {Object} keys keys_parse's
 * @param {function(string, boolean, string)} report
 * @param {function(string, number)=} progress
 * @param {typeof IOS_RESTORES[number]} [profile]
 * @return {!Promise<number>} the failures
 */
export async function ipsw_check(ipsw, keys, report, progress, profile)
{
    let failures = 0;
    for(const [name, image] of Object.entries(keys.images))
    {
        try
        {
            let text;
            if(name === "RootFileSystem")
            {
                text = (await check_rootfs(ipsw, image, progress && (n => progress(name, n)))).summary;
            }
            else
            {
                const payload = await ipsw_image(ipsw, image);
                if(name === "DeviceTree" && profile) read_restore_tree(payload.data, profile);
                text = `[${payload.type}] ` + check_payload(payload.type, payload.data);
            }
            report(name, true, text);
        }
        catch(e)
        {
            failures++;
            report(name, false, e.message);
        }
    }
    return failures;
}

/**
 * The root filesystem's system partition, written out: out(offset, bytes)
 * in order (awaited); the zero-filled stretches are left out
 * @param {Object} ipsw
 * @param {Object} image the key file's RootFileSystem
 * @param {function(number, !Uint8Array): (Promise|undefined)} out
 * @param {function(string, number)=} progress
 * @return {!Promise<{size: number, name: string, format: string}>} the partition's
 */
export async function extract_system_partition(ipsw, image, out, progress)
{
    const { system, trailer, format } = await check_rootfs(ipsw, image, progress && (n => progress("check", n)));
    const entry = ipsw.member(image.file);
    const partition = udif_partition_stream(system, out, trailer.data_fork_offset);
    const stream = vfdecrypt_stream(image.key, bytes => partition.write(bytes));
    let done = 0;
    await zip_stream(ipsw.read, entry, async bytes =>
    {
        await stream.write(bytes);
        done += bytes.length;
        if(progress) progress("extract", done);
    });
    await stream.end();
    await partition.end();
    return { size: system.sectors * 512, name: system.name, format };
}
