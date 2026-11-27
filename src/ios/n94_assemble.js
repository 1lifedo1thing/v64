// Prepare the local N94 iOS 6 installation. Only changed system sectors
// need an overlay; the immutable boot medium retains the owner's source.
import { restore_keys, restore_boot_files } from "./assemble.js";
import { select_ipsw_restore, extract_system_partition } from "./ipsw.js";
import { N94_IOS6_RESTORE } from "./catalog.js";
import { ios_media_size, SYSTEM_OFFSET, write_ios_media_header } from "./boot_media.js";
import { prepare_system_volume, rename_system_entry } from "./system_volume.js";
import { check_guest_library, cdhashes } from "./guest_load.js";
import { n94_trust_kernel } from "./n94_trust.js";
import { restore_n94_native } from "./n94_restore.js";
import { dt_parse, dt_find, dt_set, dt_serialize } from "../apple/devicetree.js";
import { PPN_DATA } from "../apple/ppn_geometry.js";
import { write_hfsx_data } from "./hfsx_data.js";
import { lwvm_header } from "./nand_volumes.js";
import { offline_setup_file, offline_radio_file, cellular_apn_file, cellular_roaming_file, systembag } from "./provision.js";

const SECTOR = 4096;

export function system_overlay(read, original_size)
{
    const blocks = new Map();
    const original = (at, size) => {
        const bytes = new Uint8Array(size), count = Math.max(0, Math.min(size, original_size - at));
        if(count) bytes.set(read(at, count));
        return bytes;
    };
    return {
        read(at, size)
        {
            const bytes = original(at, size);
            for(let done = 0; done < size;)
            {
                const offset = (at + done) % SECTOR, start = at + done - offset;
                const n = Math.min(size - done, SECTOR - offset), block = blocks.get(start);
                if(block) bytes.set(block.subarray(offset, offset + n), done);
                done += n;
            }
            return bytes;
        },
        write(at, bytes)
        {
            for(let done = 0; done < bytes.length;)
            {
                const offset = (at + done) % SECTOR, start = at + done - offset;
                const n = Math.min(bytes.length - done, SECTOR - offset);
                if(!blocks.has(start)) blocks.set(start, original(start, SECTOR));
                blocks.get(start).set(bytes.subarray(done, done + n), offset);
                done += n;
            }
        },
    };
}

export function n94_volume_source(system, size, files, progress)
{
    let records, pending, error, preparing = false, terminated = false;
    const result = {
        complete: false,
        available() { if(error) throw error; return !!records; },
        write(bytes)
        {
            const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            if(bytes.length === 4) throw new Error("iPhone 4s storage write failed: " + v.getInt32(0, true));
            if(bytes.length !== 12 || preparing) throw new Error("Invalid iPhone 4s storage geometry response");
            preparing = true;
            prepare(v.getUint32(0, true), Number(v.getBigUint64(4, true))).catch(e => { error = e; });
        },
        read(length)
        {
            pending ||= records.next().value;
            if(!pending) return null;
            const bytes = pending.subarray(0, length);
            pending = bytes.length < pending.length ? pending.subarray(bytes.length) : null;
            return bytes;
        },
        close() {
            result.complete = terminated && !pending;
        },
    };
    function frame(at, bytes)
    {
        const n = Math.ceil(bytes.length / SECTOR) * SECTOR, data = new Uint8Array(12 + n), v = new DataView(data.buffer);
        v.setBigUint64(0, BigInt(at), true); v.setUint32(8, n, true); data.set(bytes, 12);
        return data;
    }
    async function prepare(block_size, count)
    {
        const capacity = block_size * count;
        if(block_size !== SECTOR || !Number.isSafeInteger(capacity) || capacity <= size)
            throw new Error("Invalid iPhone 4s storage geometry");
        const chunk = 2 ** Math.ceil(Math.log2(capacity / 1024)), first = 1 + Math.ceil(size / chunk);
        const end = Math.floor(capacity / chunk) - 8;
        if(first >= end) throw new Error("The iPhone 4s system does not fit its NAND");
        const data = system_overlay(() => new Uint8Array(0), 0), ranges = new Map();
        await write_hfsx_data(system, (end - first) * chunk, (at, bytes) => {
            data.write(at, bytes);
            for(let start = Math.floor(at / SECTOR) * SECTOR; start < at + bytes.length; start += SECTOR)
                ranges.set(start, true);
        }, files);
        records = (function* () {
            for(let at = 0; at < size; at += PPN_DATA)
            {
                if(at % (4 << 20) === 0) progress("Installing iPhone 4s system", at, size);
                yield frame(chunk + at, system.read(at, Math.min(PPN_DATA, size - at)));
            }
            progress("Installing iPhone 4s system", size, size);
            let done = 0;
            for(const at of ranges.keys())
            {
                yield frame(first * chunk + at, data.read(at, SECTOR));
                if(++done % 256 === 0) progress("Preparing iPhone 4s data", done, ranges.size);
            }
            yield frame(0, lwvm_header(first, capacity, "N94"));
            progress("Finishing iPhone 4s storage", 0, 1);
            terminated = true;
            yield new Uint8Array(12);
        })();
    }
    return result;
}

export async function assemble_n94(ipsw, key_source, boot, nand, library, helper, V86, wasm_path, progress = () => {}, cellular = false)
{
    const profile = N94_IOS6_RESTORE, restore = select_ipsw_restore(ipsw, profile);
    const keys = restore_keys(ipsw, key_source, profile, restore.components);
    if(library) check_guest_library(library);
    const files = await restore_boot_files(ipsw, keys, profile, progress);
    boot.resize(ios_media_size(profile));
    const root = keys.images.RootFileSystem, entry = ipsw.member(root.file);
    const extracted = await extract_system_partition(ipsw, root, (at, bytes) => boot.write(SYSTEM_OFFSET + at, bytes),
        (stage, done) => progress(stage === "check" ? "Checking root filesystem" : "Extracting system volume", done, entry.compressed_size));
    if(extracted.size !== profile.system_bytes) throw new Error("Incorrect iPhone 4s system size");
    const overlay = system_overlay((at, size) => boot.read(SYSTEM_OFFSET + at, size), profile.system_bytes);
    progress("Preparing iPhone 4s system", 0, 1);
    const prepared = await prepare_system_volume(overlay.read, overlay.write, !!library, undefined, true, library, null, false);
    // VirtualAudio's HAL property callbacks deadlock the original media
    // service on this virtual board, repeatedly restarting SpringBoard.
    await rename_system_entry(prepared.volume, overlay.write,
        "/Library/Audio/Plug-Ins/HAL/VirtualAudio.plugin", "VirtualAudio.v86off");
    const trusted = [...prepared.daemons, prepared.lockdown, library].filter(Boolean).flatMap(cdhashes);
    const tree = dt_parse(files.tree), defaults = dt_find(tree, "/defaults");
    if(!defaults) throw new Error("Missing iPhone 4s device defaults");
    dt_set(defaults, "no-effaceable-storage", new Uint8Array(0));
    files.tree = dt_serialize(tree);
    write_ios_media_header(boot, profile, { kernel: n94_trust_kernel(files.kernel, trusted), tree: files.tree,
        ...(files.logo ? { logo: files.logo } : {}) });
    const data_files = [
        { path: "/keybags/systembag.kb", bytes: systembag("N94", false), dir_mode: 0o700, mode: 0o600 },
        offline_setup_file(), offline_radio_file(!cellular),
        { path: "/mobile/Library/Preferences/com.apple.springboard.plist", uid: 501, gid: 501,
            dir_mode: 0o755, mode: 0o600, bytes: new TextEncoder().encode('<?xml version="1.0"?><plist version="1.0"><dict><key>SBLockSound</key><false/></dict></plist>') },
        { path: "/mobile/Library/Preferences/com.apple.preferences.sounds.plist", uid: 501, gid: 501,
            dir_mode: 0o755, mode: 0o600, bytes: new TextEncoder().encode('<?xml version="1.0"?><plist version="1.0"><dict><key>keyboard</key><false/></dict></plist>') },
    ];
    if(library) data_files.push({ path: "/v86/libv86gles.dylib", bytes: library, dir_mode: 0o755, mode: 0o755 });
    if(cellular) data_files.push(cellular_roaming_file(), cellular_apn_file());
    const system = prepared.volume;
    const source = n94_volume_source(system, system.block_size * system.total_blocks, data_files, progress);
    progress("Preparing iPhone 4s storage", 0, 1);
    await restore_n94_native(V86, files, nand, helper, source, progress, wasm_path);
    progress("Finishing iPhone 4s storage", 1, 1);
}
