// Local preparation of restore images. N90 has a bootable NAND layout.
import { check_payload, extract_system_partition, ipsw_check, ipsw_image, ipsw_restore_key, keys_parse,
    read_restore_tree, select_ipsw_restore } from "./ipsw.js";
import { complzss_decompress } from "./lzss.js";
import { prepare_system_volume } from "./system_volume.js";
import { check_guest_library, graphics_kernel, has_offline_lockdown, LOCKDOWN_DAEMON } from "./guest_load.js";
import { offline_setup_file, offline_radio_file, systembag } from "./provision.js";
import { write_hfsx_data } from "./hfsx_data.js";
import { HFSPlus } from "./hfsplus.js";
import { write_bootstrap_pages } from "./nand_layout.js";
import { data_capacity, write_volumes } from "./nand_volumes.js";
import { write_nand_boot } from "./nand_boot.js";
import { initial_install_state, install_allowlist } from "./install_trust.js";
import { NAND_BYTES, NAND_SLOT, nand_offset } from "../apple/nand_geometry.js";
import { N90_RESTORE } from "./catalog.js";
import { ios_media_size, SYSTEM_OFFSET, write_ios_media_header } from "./boot_media.js";

export function restore_keys(ipsw, source, profile, components)
{
    const keys = keys_parse(source, profile);
    for(const name of ["Kernelcache", "DeviceTree", "RestoreRamdisk", "RootFileSystem"])
        ipsw_restore_key(ipsw, components, keys, name);
    if(keys.images.AppleLogo) ipsw_restore_key(ipsw, components, keys, "AppleLogo");
    return keys;
}

export async function verify_restore_keys(ipsw, source, expected, report, progress = () => {})
{
    const { profile, components } = select_ipsw_restore(ipsw, expected);
    const keys = restore_keys(ipsw, source, profile, components);
    return ipsw_check(ipsw, keys, report, (name, done) => {
        const entry = ipsw.member(keys.images[name].file);
        progress("Checking " + name, done, entry.compressed_size);
    }, profile);
}

export async function restore_boot_files(ipsw, keys, profile, progress)
{
    async function payload(name)
    {
        const image = keys.images[name], result = await ipsw_image(ipsw, image);
        check_payload(result.type, result.data);
        return result.data;
    }
    progress("Decrypting boot files", 0, 1);
    const tree = await payload("DeviceTree");
    read_restore_tree(tree, profile);
    const kernel = complzss_decompress(await payload("Kernelcache"));
    const ramdisk = await payload("RestoreRamdisk");
    const logo = keys.images.AppleLogo ? await payload("AppleLogo") : undefined;
    return { kernel, tree, ramdisk, ...(logo ? { logo } : {}) };
}

export async function prepare_ios_boot_media(ipsw, source, profile, progress = () => {})
{
    const { components } = select_ipsw_restore(ipsw, profile);
    const keys = restore_keys(ipsw, source, profile, components);
    const { ramdisk, ...parts } = await restore_boot_files(ipsw, keys, profile, progress);
    const root = keys.images.RootFileSystem;
    const entry = ipsw.member(root.file);
    return async media => {
        const system = await extract_system_partition(ipsw, root, (offset, bytes) => {
            if(offset + bytes.length > profile.system_bytes) throw new Error("The system partition exceeds the selected iPhone profile");
            media.write(SYSTEM_OFFSET + offset, bytes);
        }, (stage, done) => progress(stage === "check" ? "Checking root filesystem" : "Extracting system volume", done, entry.compressed_size));
        if(system.size !== profile.system_bytes) throw new Error("The system partition size differs from the selected iPhone profile");
        media.resize(ios_media_size(profile));
        write_ios_media_header(media, profile, parts);
    };
}

// The system scratch store is a seekable zero-filled file. The data volume
// touches only a few blocks; its sparse scratch store can live in memory.
function sparse_data()
{
    const blocks = new Map(), unit = 4096;
    function visit(at, bytes, f)
    {
        for(let i = 0; i < bytes.length;)
        {
            const n = Math.floor((at + i) / unit), offset = (at + i) % unit;
            const size = Math.min(bytes.length - i, unit - offset);
            f(n, offset, bytes.subarray(i, i + size));
            i += size;
        }
    }
    return {
        write(at, bytes) {
            visit(at, bytes, (n, off, part) => {
                if(!blocks.has(n)) blocks.set(n, new Uint8Array(unit));
                blocks.get(n).set(part, off);
            });
        },
        read(at, size) {
            const bytes = new Uint8Array(size);
            visit(at, bytes, (n, off, part) => {
                const block = blocks.get(n);
                if(block) part.set(block.subarray(off, off + part.length));
            });
            return bytes;
        },
    };
}

export async function assemble_n90(ipsw, keySource, scratch, nand, library, progress = () => {}, components = null, cellular = false)
{
    const restore = select_ipsw_restore(ipsw, N90_RESTORE);
    const keys = restore_keys(ipsw, keySource, restore.profile, restore.components);
    if(library) check_guest_library(library);
    const { kernel: original, tree, logo } = await restore_boot_files(ipsw, keys, restore.profile, progress);
    let kernel = original;
    const root = keys.images.RootFileSystem, entry = ipsw.member(root.file);
    const system = await extract_system_partition(ipsw, root, scratch.write, (stage, done) =>
        progress(stage === "check" ? "Checking root filesystem" : "Extracting system volume", done, entry.compressed_size));
    scratch.resize(system.size);
    progress("Preparing system and data volumes", 0, 1);
    const { volume, daemons, lockdown, install_trusted } = await prepare_system_volume(scratch.read, scratch.write, !!library, undefined, true, library, components);
    kernel = graphics_kernel(kernel, daemons, library, components ? null : lockdown, install_trusted);
    const install = components ? initial_install_state(kernel) : null;
    await write_prepared_n90(scratch.read, nand, { kernel, tree, logo, library, install, cellular }, progress, volume);
}

export async function write_prepared_n90(read, nand, boot, progress, volume = null)
{
    volume ||= await new HFSPlus(read).open();
    const { kernel, tree, logo, library, install, cellular } = boot;
    const files = [{ path: "/keybags/systembag.kb", bytes: systembag(), dir_mode: 0o700, mode: 0o600 }];
    if(library) files.push({ path: "/v86/libv86gles.dylib", bytes: library, dir_mode: 0o755, mode: 0o755 });
    const lockdownd = await volume.lookup(LOCKDOWN_DAEMON);
    if(install?.offline || lockdownd && has_offline_lockdown(await volume.contents(lockdownd)))
        files.push(offline_setup_file(), offline_radio_file(!cellular));
    if(install)
    {
        for(const path of ["/mobile/Library/Logs/.v86", "/mobile/Library/Logs/MobileInstallation/.v86"])
            files.push({ path, bytes: new Uint8Array(0), dir_mode: 0o755, mode: 0o644, uid: 501, gid: 501 });
        files.push({ path: "/v86/install-token", bytes: Uint8Array.from(install.token.match(/../g), h => parseInt(h, 16)), dir_mode: 0o755, mode: 0o600 });
        files.push({ path: "/v86/install-trust.bin", bytes: install_allowlist(install), dir_mode: 0o755, mode: 0o644 });
    }
    const data = sparse_data();
    await write_hfsx_data(volume, data_capacity(volume.block_size * volume.total_blocks), data.write, files);
    nand.resize(NAND_BYTES);
    const slot = new Uint8Array(NAND_SLOT);
    function put(bus, ce, row, raw)
    {
        for(let i = 0; i < raw.length; i++) slot[i] = ~raw[i];
        nand.write(nand_offset(bus, ce, row), slot);
    }
    write_bootstrap_pages(put);
    write_nand_boot(put, kernel, tree, logo || undefined, library || undefined, install);
    await write_volumes(put, read, data.read, (done, total) => progress("Writing NAND image", done, total), true);
}
