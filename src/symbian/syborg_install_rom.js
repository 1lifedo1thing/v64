import { sha256_hex } from "../image/sha256.js";
import { INSTALL_BOOTSTRAP, INSTALL_EXE } from "./syborg_install_binary.js";
import { INSTALL_BOOTSTRAP as BELLE_BOOTSTRAP, INSTALL_EXE as BELLE_EXE } from "./syborg_install_belle_binary.js";
import { SYBORG_N8_PROFILE, SYBORG_PROFILE } from "./syborg_profile.js";
import { BELLE_TRANSFER_WINDOW } from "./syborg_file_transfer.js";

const WINDOW_NAME = "v86_transfer.bin";
const ENTRY = "v86_install.exe";
const BRIDGES = new Map([
    [SYBORG_PROFILE, {
        hash: "c6f852048198facd63788bdae3f2cd723fc4e5aedf8c2f356745cdc96e30c289",
        close_import: 0x8078EE28, close: 0x80299829, exe: INSTALL_EXE, bootstrap: INSTALL_BOOTSTRAP,
    }],
    [SYBORG_N8_PROFILE, {
        hash: "8d165470c150c12af2a959070390bb7ea1dd4f405d7cfa86846fdb2530b36f47",
        close_import: 0x80A8F0FC, close: 0x8046A039, exe: BELLE_EXE, bootstrap: BELLE_BOOTSTRAP,
    }],
]);
const align = (size, boundary) => Math.ceil(size / boundary) * boundary;
const decode = value => Uint8Array.from(globalThis.atob(value), byte => byte.charCodeAt(0));

// Add the small open-source helper to the ROM filesystem for this boot. The
// original package and installation server are never written by the host.
export function syborg_install_rom(rom, xip, limit, profile = SYBORG_PROFILE)
{
    const bridge = BRIDGES.get(profile);
    const base = xip.header.rom_base, { files, folders } = xip.directory;
    const image = xip.images.get(files.get("sys/bin/estart.exe")?.address);
    const efile = files.get("sys/bin/efile.exe");
    const bin = folders.get("sys/bin/"), resources = folders.get("resource/");
    const old = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
    if(!bridge || !image || !efile || !bin?.entry || files.has("sys/bin/" + ENTRY) || (profile === SYBORG_N8_PROFILE && (!resources?.entry || files.has("resource/" + WINDOW_NAME))) ||
        sha256_hex(rom.subarray(image.code - base, image.code - base + image.code_size)) !== bridge.hash ||
        old.getUint32(bridge.close_import - base, true) !== bridge.close)
        return null;

    const exe = decode(bridge.exe), bootstrap = decode(bridge.bootstrap);
    const exe_at = align(rom.length, 4), bootstrap_at = align(exe_at + exe.length, 4);
    const bin_at = align(bootstrap_at + bootstrap.length, 4);
    function added_file(at, directory, name)
    {
        const size = directory.size + align(10 + 2 * name.length, 4);
        const table = at + 4 + size;
        return { at, directory, name, size, table, end: align(table + 4 + (directory.subdirs + directory.files + 1) * 2, 4) };
    }
    const app = added_file(bin_at, bin, ENTRY);
    const inbox = profile === SYBORG_N8_PROFILE ? added_file(app.end, resources, WINDOW_NAME) : null;
    const data_at = align(inbox?.end ?? app.end, 4096);
    const length = data_at + (inbox ? BELLE_TRANSFER_WINDOW : 0);
    if(length > limit || bin.size / 4 > 0xFFFF || inbox && resources.size / 4 > 0xFFFF) return null;

    const result = new Uint8Array(length);
    result.set(rom);
    result.set(exe, exe_at);
    result.set(bootstrap, bootstrap_at);
    const view = new DataView(result.buffer);
    const names = new TextDecoder("utf-16le");
    function write_directory({ at, directory, name, size, table }, payload, payload_size)
    {
        const original = directory.address - base, old_table = original + 4 + directory.size;
        result.set(rom.subarray(original, old_table), at);
        const entry = at + 4 + directory.size;
        view.setUint32(entry, payload_size, true);
        view.setUint32(entry + 4, base + payload, true);
        result[entry + 8] = 1;
        result[entry + 9] = name.length;
        for(let i = 0; i < name.length; i++) view.setUint16(entry + 10 + i * 2, name.charCodeAt(i), true);
        const count = directory.subdirs + directory.files;
        let i = directory.subdirs;
        for(; i < count; i++)
        {
            const child = original + 4 + old.getUint16(old_table + 4 + i * 2, true) * 4;
            const other = names.decode(rom.subarray(child + 10, child + 10 + rom[child + 9] * 2));
            if(other.toLowerCase() > name) break;
        }
        result.set(rom.subarray(old_table, old_table + 4 + i * 2), table);
        view.setUint16(table + 4 + i * 2, directory.size / 4, true);
        result.set(rom.subarray(old_table + 4 + i * 2, old_table + 4 + count * 2), table + 6 + i * 2);
        view.setUint16(table + 2, directory.files + 1, true);
        view.setUint32(at, size, true);
        view.setUint32(directory.entry - base + 4, base + at, true);
    }
    write_directory(app, exe_at, exe.length);
    if(inbox) write_directory(inbox, data_at, BELLE_TRANSFER_WINDOW);
    view.setUint32(0xA4, efile.directory_entry - bin.address + base + bin_at, true);
    for(const offset of [0x90, 0xF0, 0xF4]) view.setUint32(offset, length, true);
    view.setUint32(bridge.close_import - base, base + bootstrap_at, true);
    return result;
}
