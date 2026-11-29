// Prepare a local N94 installation. Only changed system sectors
// need an overlay; the immutable boot medium retains the owner's source.
import { restore_keys, restore_boot_files } from "./assemble.js";
import { select_ipsw_restore, extract_system_partition } from "./ipsw.js";
import { N94_IOS6_RESTORE, N94_IOS9_RESTORE } from "./catalog.js";
import { ios_media_size, SYSTEM_OFFSET, write_ios_media_header, write_ios_install_boot } from "./boot_media.js";
import { prepare_system_volume, prepare_install_components, prepare_system_mounts, rename_system_entry, install_system_file, rewrite_daemon, uncompress_system_file } from "./system_volume.js";
import { check_install_components } from "./install_components.js";
import { initial_install_state, install_allowlist } from "./install_trust.js";
import { SHA256 } from "../image/sha256.js";
import { check_guest_library, cdhashes, DISPLAY_DAEMONS, SYSTEM_GL_LIBRARY, LOCKDOWN_DAEMON, link_guest_gles } from "./guest_load.js";
import { n94_offline_lockdown } from "./n94_offline.js";
import { N94_COMMCENTER, n94_cellular_commcenter } from "./n94_cellular.js";
import { prepare_n94_firmware } from "./n94_firmware.js";
import { HFSPlus } from "./hfsplus.js";
import { n94_data_source } from "./n94_data.js";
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

export function n94_volume_source(system, size, files, progress, native_data = false)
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
        if(!native_data) await write_hfsx_data(system, (end - first) * chunk, (at, bytes) => {
            data.write(at, bytes);
            for(let start = Math.floor(at / SECTOR) * SECTOR; start < at + bytes.length; start += SECTOR)
                ranges.set(start, true);
        }, files);
        records = (function* () {
            const transfer = native_data ? 128 << 10 : PPN_DATA;
            for(let at = 0; at < size; at += transfer)
            {
                if(at % (4 << 20) === 0) progress("Installing iPhone 4s system", at, size);
                yield frame(chunk + at, system.read(at, Math.min(transfer, size - at)));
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

export async function assemble_n94(ipsw, key_source, boot, nand, library, helper, V86, wasm_path, progress = () => {}, cellular = false,
    profile = N94_IOS6_RESTORE, data_helper = null, platform_helper = null, components = null)
{
    if(profile !== N94_IOS6_RESTORE && profile !== N94_IOS9_RESTORE) throw Error("Unsupported N94 restore profile");
    const ios9 = profile === N94_IOS9_RESTORE, restore = select_ipsw_restore(ipsw, profile);
    if(ios9 && !data_helper) throw Error("Missing iOS 9 protected Data helper");
    if(!platform_helper) throw Error("Missing iPhone 4s virtual platform helper");
    if(components) check_install_components(components);
    const keys = restore_keys(ipsw, key_source, profile, restore.components);
    if(library) check_guest_library(library, profile.build);
    const files = await restore_boot_files(ipsw, keys, profile, progress);
    boot.resize(ios_media_size(profile));
    const root = keys.images.RootFileSystem, entry = ipsw.member(root.file);
    const extracted = await extract_system_partition(ipsw, root, (at, bytes) => boot.write(SYSTEM_OFFSET + at, bytes),
        (stage, done) => progress(stage === "check" ? "Checking root filesystem" : "Extracting system volume", done, entry.compressed_size));
    if(extracted.size !== profile.system_bytes) throw new Error("Incorrect iPhone 4s system size");
    const overlay = system_overlay((at, size) => boot.read(SYSTEM_OFFSET + at, size), profile.system_bytes);
    progress("Preparing iPhone 4s system", 0, 1);
    const compress = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream()
        .pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    let prepared;
    if(ios9)
    {
        const volume = await new HFSPlus(overlay.read).open(), daemons = [];
        await prepare_system_mounts(volume, overlay.write, undefined, true);
        // The first-boot voice migration encounters native decmpfs errors on
        // this large archive. Store its exact original CPIO as ordinary data.
        const voice = await uncompress_system_file(volume, overlay.write,
            "/System/Library/PreinstalledAssets/com_apple_MobileAsset_VoiceServices_CustomVoice.cpio");
        if(new SHA256().update(voice).hex() !== "ed6d6d6305a1945fe844596b1ae45878f962771ecb92b83202256722c015961f")
            throw Error("Unexpected original iOS 9 voice archive");
        if(library)
        {
            await install_system_file(volume, overlay.write, SYSTEM_GL_LIBRARY, library, 0o755);
            // Native Siri enrollment and media HDR initialization create EAGL contexts.
            // They need the same provider as SpringBoard before creating those contexts.
            for(const path of [...DISPLAY_DAEMONS, "/Applications/Setup.app/Setup", "/usr/sbin/mediaserverd"])
                daemons.push(await rewrite_daemon(volume, overlay.write, path, compress,
                bytes => link_guest_gles(bytes, SYSTEM_GL_LIBRARY)));
        }
        const lockdown = await rewrite_daemon(volume, overlay.write, LOCKDOWN_DAEMON, compress, n94_offline_lockdown);
        prepared = { volume, daemons, lockdown };
    }
    else prepared = await prepare_system_volume(overlay.read, overlay.write, !!library, undefined, true, library, components, false);
    if(ios9 && components)
    {
        const installed = await prepare_install_components(prepared.volume, overlay.write, components, compress, profile.build);
        prepared.lockdown = installed.lockdown; prepared.install_trusted = installed.trusted;
    }
    const platform_path = "/usr/lib/libv86n94platform.dylib";
    await install_system_file(prepared.volume, overlay.write, platform_path, platform_helper, 0o755);
    prepared.daemons.push(await rewrite_daemon(prepared.volume, overlay.write, "/System/Library/CoreServices/powerd.bundle/powerd", compress, bytes => {
        const expected = ios9 ? "e36a91e04ac6a53cdaa2eaebd1922010193b26819584e1f191ec5e884a34c096" :
            "18373713db9cb0b3883f03e31fc773facd2427dbde9a700baae6cfd8ed713ce4";
        if(new SHA256().update(bytes).hex() !== expected) throw Error("Expected the original iPhone 4s " + profile.build + " powerd");
        return link_guest_gles(bytes, platform_path);
    }));
    if(cellular) await prepare_n94_firmware(prepared.volume, overlay.write, profile.build);
    if(cellular)
        prepared.daemons.push(await rewrite_daemon(prepared.volume, overlay.write, N94_COMMCENTER, compress,
            bytes => n94_cellular_commcenter(bytes, profile.build)));
    // iOS 6 uses its original HAL with the AE2 control and I2S devices.
    // Keep the iOS 9 compatibility preparation until its audio is verified.
    if(ios9) await rename_system_entry(prepared.volume, overlay.write,
        "/Library/Audio/Plug-Ins/HAL/VirtualAudio.plugin", "VirtualAudio.v86off");
    const trusted = [...prepared.daemons, prepared.lockdown, library, platform_helper, ...(prepared.install_trusted || [])].filter(Boolean).flatMap(cdhashes);
    const tree = dt_parse(files.tree), defaults = dt_find(tree, "/defaults");
    if(!defaults) throw new Error("Missing iPhone 4s device defaults");
    dt_set(defaults, "no-effaceable-storage", new Uint8Array(0));
    files.tree = dt_serialize(tree);
    const kernel = n94_trust_kernel(files.kernel, trusted, profile.build);
    const install = components ? initial_install_state(kernel, true, profile) : null;
    const inputs = { kernel, tree: files.tree, ...(files.logo ? { logo: files.logo } : {}), ...(library ? { library } : {}) };
    if(install) await write_ios_install_boot(boot, profile, { ...inputs, install });
    else write_ios_media_header(boot, profile, inputs);
    const data_files = [
        ...(!ios9 ? [{ path: "/keybags/systembag.kb", bytes: systembag("N94", false), dir_mode: 0o700, mode: 0o600 }] : []),
        offline_setup_file(ios9 ? 10 : 3), offline_radio_file(!cellular),
        ...(ios9 ? [{ path: "/mobile/Library/Preferences/com.apple.springboard.plist", uid: 501, gid: 501,
            dir_mode: 0o755, mode: 0o600, bytes: new TextEncoder().encode('<?xml version="1.0"?><plist version="1.0"><dict><key>SBLockSound</key><false/></dict></plist>') },
        { path: "/mobile/Library/Preferences/com.apple.preferences.sounds.plist", uid: 501, gid: 501,
            dir_mode: 0o755, mode: 0o600, bytes: new TextEncoder().encode('<?xml version="1.0"?><plist version="1.0"><dict><key>keyboard</key><false/></dict></plist>') }] : []),
    ];
    if(library && !ios9) data_files.push({ path: "/v86/libv86gles.dylib", bytes: library, dir_mode: 0o755, mode: 0o755 });
    if(cellular) data_files.push(cellular_roaming_file(), cellular_apn_file());
    if(install)
    {
        for(const path of ["/mobile/Library/Logs/.v86", "/mobile/Library/Logs/MobileInstallation/.v86"])
            data_files.push({ path, bytes: new Uint8Array(0), dir_mode: 0o755, mode: 0o644, uid: 501, gid: 501 });
        data_files.push({ path: "/v86/install-token", bytes: Uint8Array.from(install.token.match(/../g), h => parseInt(h, 16)), dir_mode: 0o755, mode: 0o600 });
        data_files.push({ path: "/v86/install-trust.bin", bytes: install_allowlist(install), dir_mode: 0o755, mode: 0o644 });
    }
    const system = prepared.volume;
    const source = n94_volume_source(system, system.block_size * system.total_blocks, data_files, progress, ios9);
    progress("Preparing iPhone 4s storage", 0, 1);
    await restore_n94_native(V86, files, nand, helper, source, progress, wasm_path, { profile });
    if(ios9)
    {
        const root = await system.lookup("/private/var"), entries = await system.list(root.id);
        const data = n94_data_source(entries.map(entry => entry.name), data_files, progress);
        progress("Formatting protected iPhone 4s data", 0, 1);
        await restore_n94_native(V86, files, nand, data_helper, data, progress, wasm_path, { profile, data: true });
    }
    progress("Finishing iPhone 4s storage", 1, 1);
}
